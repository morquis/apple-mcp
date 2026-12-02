import {
  executeJXA,
  JXAConverters,
  JXAExecutionError,
  wrapJXAFunction,
} from "../core/jxa-bridge.js";

function escapeJXAString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

// ---------- Types ----------

export type ContactField = { label: string; value: string };

export type ContactRecord = {
  id: string;
  firstName: string;
  lastName?: string;
  organization?: string;
  jobTitle?: string;
  department?: string;
  birthday?: string;
  // Note: the `note` field is intentionally not part of the public type.
  // Reading/writing CNContact.note requires the Apple-restricted
  // `com.apple.developer.contacts.notes` entitlement (granted only to
  // signed/notarized .app bundles), which is unavailable to MCP-hosted
  // JXA scripts. See https://developer.apple.com/contact/request/contact-note-field
  phones: ContactField[];
  emails: ContactField[];
  urls: ContactField[];
  addresses: Array<{
    label: string;
    street?: string;
    city?: string;
    zip?: string;
    state?: string;
    country?: string;
  }>;
};

export type CreateContactParams = {
  firstName: string;
  lastName?: string;
  phones?: string | ContactField[];
  emails?: string | ContactField[];
  urls?: string | ContactField[];
  organization?: string;
  jobTitle?: string;
  department?: string;
  birthday?: string;
  // `note` intentionally omitted — see ContactRecord comment.
  addresses?: Array<{
    label?: string;
    street?: string;
    city?: string;
    zip?: string;
    state?: string;
    country?: string;
  }>;
};

export type UpdateContactParams = {
  id: string;
  firstName?: string;
  lastName?: string;
  phones?: ContactField[];
  emails?: ContactField[];
  urls?: ContactField[];
  organization?: string;
  jobTitle?: string;
  department?: string;
  birthday?: string;
  // `note` intentionally omitted — see ContactRecord comment.
  addresses?: Array<{
    label?: string;
    street?: string;
    city?: string;
    zip?: string;
    state?: string;
    country?: string;
  }>;
};

export type ContactResult = {
  success: boolean;
  contact?: ContactRecord;
  error?: string;
  /**
   * Non-fatal notes about values the target account cannot store as given
   * (e.g. Exchange drops email labels and keeps a single URL). Present only
   * when there is something to report.
   */
  warnings?: string[];
};

// ---------- Helpers ----------

async function checkContactsAccess(): Promise<boolean> {
  try {
    const script = wrapJXAFunction(`
      const Contacts = Application("Contacts");
      Contacts.people().length;
      return JSON.stringify(true);
    `);

    const hasAccess = await executeJXA<boolean>(script);
    return hasAccess === true;
  } catch (error) {
    // Do not collapse every failure into a permission hint: a Contacts.app
    // that is still launching or busy fails here too, and the cause is the
    // only way to tell the two apart.
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot access Contacts app (${cause}). If this is a permission problem, grant access in System Settings > Privacy & Security > Contacts; otherwise retry once Contacts.app has finished launching.`,
    );
  }
}

/**
 * Generates a JXA expression string that reads a contact person object into a ContactRecord.
 * The returned string is an IIFE that evaluates to a plain object.
 */
function buildReadContactJXA(personVarName: string): string {
  return `(function() {
    var p = ${personVarName};
    var _lblXlat = ${buildSentinelLookupJXA()};
    var record = { id: "", firstName: "", phones: [], emails: [], urls: [], addresses: [] };
    try { record.id = String(p.id()); } catch(e) {}
    try { record.firstName = String(p.firstName()); } catch(e) {}
    try { var ln = p.lastName(); if (ln) record.lastName = String(ln); } catch(e) {}
    try { var org = p.organization(); if (org) record.organization = String(org); } catch(e) {}
    try { var jt = p.jobTitle(); if (jt) record.jobTitle = String(jt); } catch(e) {}
    try { var dep = p.department(); if (dep) record.department = String(dep); } catch(e) {}
    // CNContact.note intentionally not read — see ContactRecord type comment.
    try {
      var bd = p.birthDate();
      if (bd) {
        var d = new Date(bd);
        record.birthday = d.getFullYear() + "-" +
          ("0" + (d.getMonth() + 1)).slice(-2) + "-" +
          ("0" + d.getDate()).slice(-2);
      }
    } catch(e) {}
    try {
      var phs = p.phones();
      for (var ph = 0; ph < phs.length; ph++) {
        try { record.phones.push({ label: _lblXlat(String(phs[ph].label())), value: String(phs[ph].value()) }); } catch(e) {}
      }
    } catch(e) {}
    try {
      var ems = p.emails();
      for (var em = 0; em < ems.length; em++) {
        try { record.emails.push({ label: _lblXlat(String(ems[em].label())), value: String(ems[em].value()) }); } catch(e) {}
      }
    } catch(e) {}
    try {
      var us = p.urls();
      for (var ur = 0; ur < us.length; ur++) {
        try { record.urls.push({ label: _lblXlat(String(us[ur].label())), value: String(us[ur].value()) }); } catch(e) {}
      }
    } catch(e) {}
    try {
      var addrs = p.addresses();
      for (var ad = 0; ad < addrs.length; ad++) {
        try {
          var a = {};
          a.label = _lblXlat(String(addrs[ad].label()));
          try { var v = addrs[ad].street(); if (v) a.street = String(v); } catch(e2) {}
          try { var v = addrs[ad].city(); if (v) a.city = String(v); } catch(e2) {}
          try { var v = addrs[ad].zip(); if (v) a.zip = String(v); } catch(e2) {}
          try { var v = addrs[ad].state(); if (v) a.state = String(v); } catch(e2) {}
          try { var v = addrs[ad].country(); if (v) a.country = String(v); } catch(e2) {}
          record.addresses.push(a);
        } catch(e) {}
      }
    } catch(e) {}
    return record;
  })()`;
}

/**
 * Normalizes a field that can be a string shorthand or an array of {label, value}.
 * String becomes [{label: "", value: str}], which is written with the default
 * "work" label.
 */
function normalizeMultiValueField(
  input: string | ContactField[] | undefined,
): ContactField[] | undefined {
  if (input === undefined || input === null) return undefined;
  // An empty label resolves to the default "work" label on write; it is
  // kept empty here so a plain string never counts as an explicit label.
  if (typeof input === "string") return [{ label: "", value: input }];
  return input;
}

// ---------- Legacy functions (kept for backwards compat) ----------

async function getAllNumbers() {
  try {
    if (!(await checkContactsAccess())) {
      return {};
    }

    const script = wrapJXAFunction(`
      var Contacts = Application("Contacts");
      var names = Contacts.people.name();
      var allPhones = Contacts.people.phones.value();
      var phoneNumbers = {};

      for (var i = 0; i < names.length; i++) {
        var name = names[i] || "";
        var phones = allPhones[i];
        if (!phones || phones.length === 0) continue;

        if (!Object.prototype.hasOwnProperty.call(phoneNumbers, name)) {
          phoneNumbers[name] = [];
        }

        for (var j = 0; j < phones.length; j++) {
          var value = String(phones[j] || "");
          if (value) {
            phoneNumbers[name].push(value);
          }
        }
      }

      return JSON.stringify(phoneNumbers);
    `);

    const nums = await executeJXA<{ [key: string]: string[] }>(script);
    return nums && typeof nums === "object" ? nums : {};
  } catch (error) {
    throw new Error(
      `Error accessing contacts: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function findNumber(name: string) {
  try {
    if (!(await checkContactsAccess())) {
      return [];
    }

    const escapedName = escapeJXAString(name);
    const script = wrapJXAFunction(`
      const Contacts = Application("Contacts");
      const searchName = "${escapedName}";

      // First try exact .whose() match (fast)
      var people = Contacts.people.whose({ name: { _contains: searchName } })();

      // If no match, try case-insensitive partial match via firstName/lastName
      if (people.length === 0) {
        people = Contacts.people.whose({
          _or: [
            { firstName: { _contains: searchName } },
            { lastName: { _contains: searchName } },
          ],
        })();
      }

      if (people.length === 0) {
        return JSON.stringify([]);
      }

      var phones = people[0].phones();
      var result = [];

      for (var i = 0; i < phones.length; i++) {
        var value = ${JXAConverters.toString("phones[i].value()", '""')};

        if (value) {
          result.push(value);
        }
      }

      return JSON.stringify(result);
    `);

    return await executeJXA<string[]>(script);
  } catch (error) {
    throw new Error(
      `Error finding contact: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function findContactByPhone(phoneNumber: string): Promise<string | null> {
  try {
    if (!(await checkContactsAccess())) {
      return null;
    }

    const normalizedPhoneNumber = phoneNumber.replace(/[^0-9+]/g, "");
    const escapedPhoneNumber = escapeJXAString(normalizedPhoneNumber);
    const script = wrapJXAFunction(`
      var Contacts = Application("Contacts");
      var searchNumber = "${escapedPhoneNumber}";
      var names = Contacts.people.name();
      var allPhones = Contacts.people.phones.value();

      for (var i = 0; i < names.length; i++) {
        var phones = allPhones[i];
        if (!phones) continue;

        for (var j = 0; j < phones.length; j++) {
          var normalizedNumber = String(phones[j]).replace(/[^0-9+]/g, "");

          if (
            normalizedNumber === searchNumber ||
            normalizedNumber === "+" + searchNumber ||
            normalizedNumber === "+1" + searchNumber ||
            "+1" + normalizedNumber === searchNumber
          ) {
            return JSON.stringify(names[i]);
          }
        }
      }

      return JSON.stringify(null);
    `);

    const result = await executeJXA<string | null>(script);
    return result ?? null;
  } catch (_) {
    return null;
  }
}

// ---------- CNContact label mapping ----------
// The Scripting Bridge silently drops phones on write (macOS bug).
// We use the CNContacts ObjC framework for all writes and the Scripting Bridge for reads.
//
// Apple uses sentinel strings of the form `_$!<...>!$_` for the well-known
// CNLabel* constants (CNLabelWork, CNLabelPhoneNumberMobile,
// CNLabelPhoneNumberWorkFax, etc.). When MCP clients pass user-facing labels
// like "work" or "workFax", we translate to the sentinel for writes; on reads
// we translate back so clients never see the raw sentinel.

const USER_LABEL_TO_SENTINEL: Record<string, string> = {
  work: "_$!<Work>!$_",
  home: "_$!<Home>!$_",
  other: "_$!<Other>!$_",
  mobile: "_$!<Mobile>!$_",
  main: "_$!<Main>!$_",
  iphone: "_$!<Mobile>!$_",
  // URL label used by Exchange accounts (their single "home page" slot).
  homepage: "_$!<HomePage>!$_",
  // Fax labels (CNLabelPhoneNumberWorkFax / HomeFax / OtherFax). Apple has no
  // unqualified "fax" sentinel — we alias bare "fax" to WorkFax because that
  // is by far the most common usage; clients that need home/other fax can
  // pass the qualified label.
  //
  // NOTE: Apple's Scripting Bridge expects the ABPerson-legacy uppercase FAX
  // form (`_$!<WorkFAX>!$_`), not the CN-API form `_$!<WorkFax>!$_`.
  // Empirically verified 2026-05-08: writing the CN form silently falls back
  // to `_$!<EX-AssistantPhone>!$_` (the Assistant label!), while reading a
  // fax that was set manually in Contacts.app returns the uppercase FAX form.
  workfax: "_$!<WorkFAX>!$_",
  homefax: "_$!<HomeFAX>!$_",
  otherfax: "_$!<OtherFAX>!$_",
  fax: "_$!<WorkFAX>!$_",
};

// Inverse map: sentinel → canonical user-facing label. Built once from the
// forward map so both directions stay in sync. We pick a canonical user label
// for each sentinel rather than reverse-mapping every alias (e.g. sentinel
// `_$!<Mobile>!$_` resolves to "mobile", not "iphone"; bare "fax" never
// appears on reads because we always emit "workFax" for `_$!<WorkFAX>!$_`).
//
// We accept BOTH sentinel forms for fax on the read path:
//   - `_$!<WorkFAX>!$_` (uppercase FAX, ABPerson-legacy form Apple actually
//     stores when a user adds a fax in Contacts.app — this is the canonical
//     form going forward)
//   - `_$!<WorkFax>!$_` (camelCase, the CN-API form documented by Apple but
//     not honored by the Scripting Bridge — kept defensively so any contacts
//     written by older builds of this MCP or by other CN-API clients still
//     read back as "workFax" instead of leaking the raw sentinel).
const SENTINEL_TO_USER_LABEL: Record<string, string> = {
  "_$!<Work>!$_": "work",
  "_$!<Home>!$_": "home",
  "_$!<Other>!$_": "other",
  "_$!<Mobile>!$_": "mobile",
  "_$!<Main>!$_": "main",
  "_$!<HomePage>!$_": "homepage",
  "_$!<WorkFAX>!$_": "workFax",
  "_$!<HomeFAX>!$_": "homeFax",
  "_$!<OtherFAX>!$_": "otherFax",
  // Defensive: legacy CN-API form, in case any data was written with it.
  "_$!<WorkFax>!$_": "workFax",
  "_$!<HomeFax>!$_": "homeFax",
  "_$!<OtherFax>!$_": "otherFax",
};

function cnLabelForUserLabel(label: string): string {
  return USER_LABEL_TO_SENTINEL[label.toLowerCase()] ?? "_$!<Work>!$_";
}

/**
 * Translates an Apple CNLabel sentinel (e.g. `_$!<WorkFax>!$_`) back to the
 * canonical user-facing label (`"workFax"`). Unknown labels (custom user
 * labels, unmapped sentinels) are returned unchanged so the client at least
 * sees what Apple delivered instead of a misleading default like "work".
 */
export function userLabelForCNLabel(sentinel: string): string {
  if (!sentinel) return sentinel;
  return SENTINEL_TO_USER_LABEL[sentinel] ?? sentinel;
}

/**
 * Returns a JXA expression that, given a JXA local variable name holding a
 * sentinel string, evaluates to the canonical user-facing label. This must
 * stay in sync with SENTINEL_TO_USER_LABEL — it is embedded into the
 * read-path scripts so the client receives "workFax" instead of
 * "_$!<WorkFax>!$_".
 */
function buildSentinelLookupJXA(): string {
  const entries = Object.entries(SENTINEL_TO_USER_LABEL)
    .map(([sentinel, user]) => `${JSON.stringify(sentinel)}: ${JSON.stringify(user)}`)
    .join(", ");
  return `(function(_lbl) { var _m = {${entries}}; return (_lbl && _m[_lbl]) ? _m[_lbl] : _lbl; })`;
}

// ---------- Container-aware value preparation ----------
//
// Contacts writes land in an account container. Exchange containers
// (CNContainerTypeExchange) have a fixed schema that the server sync
// enforces some seconds AFTER a successful local save:
//   - email addresses are unlabeled slots; writing two labeled emails
//     ("work" + "other") left only the last one after the sync,
//     while two unlabeled emails both survived;
//   - URLs collapse into a single "home page" slot; of two URLs only the
//     last one survived.
// We therefore adapt the values up front and report what the account
// cannot store, instead of letting the sync drop data silently.

export type ContainerKind = "local" | "exchange" | "cardDAV" | "unknown";

/** Maps CNContainerType (0 unassigned, 1 local, 2 exchange, 3 cardDAV). */
export function containerKindFromCNType(type: number | null | undefined): ContainerKind {
  switch (type) {
    case 1:
      return "local";
    case 2:
      return "exchange";
    case 3:
      return "cardDAV";
    default:
      return "unknown";
  }
}

/** A multi-value entry whose label is already an Apple label string ("" = no label). */
export type ResolvedField = { cnLabel: string; value: string };

export type ResolvedAddress = {
  cnLabel: string;
  street?: string;
  city?: string;
  zip?: string;
  state?: string;
  country?: string;
};

export type ResolvedMultiValues = {
  phones?: ResolvedField[];
  emails?: ResolvedField[];
  urls?: ResolvedField[];
  addresses?: ResolvedAddress[];
  warnings: string[];
};

const EXCHANGE_URL_LABEL = "_$!<HomePage>!$_";
const EXCHANGE_MAX_EMAILS = 3;

/**
 * Resolves user-facing labels to Apple labels and adapts the values to what
 * the target container can store. Fields that are `undefined` stay
 * `undefined` (= leave unchanged on update).
 */
export function resolveMultiValuesForContainer(
  kind: ContainerKind,
  input: {
    phones?: ContactField[];
    emails?: ContactField[];
    urls?: ContactField[];
    addresses?: CreateContactParams["addresses"];
  },
): ResolvedMultiValues {
  const warnings: string[] = [];
  const resolve = (items: ContactField[] | undefined): ResolvedField[] | undefined =>
    items?.map((item) => ({ cnLabel: cnLabelForUserLabel(item.label ?? ""), value: item.value }));

  const out: ResolvedMultiValues = {
    phones: resolve(input.phones),
    emails: resolve(input.emails),
    urls: resolve(input.urls),
    addresses: input.addresses?.map((a) => ({
      cnLabel: cnLabelForUserLabel(a.label || "work"),
      street: a.street,
      city: a.city,
      zip: a.zip,
      state: a.state,
      country: a.country,
    })),
    warnings,
  };

  if (kind !== "exchange") return out;

  if (input.emails !== undefined) {
    out.emails = input.emails.map((item) => ({ cnLabel: "", value: item.value }));
    if (input.emails.some((item) => item.label)) {
      warnings.push("Exchange accounts do not store email labels; the emails were saved without labels.");
    }
    if (input.emails.length > EXCHANGE_MAX_EMAILS) {
      warnings.push(
        `Exchange accounts hold at most ${EXCHANGE_MAX_EMAILS} email addresses; the server may drop the rest.`,
      );
    }
  }

  if (input.urls !== undefined && input.urls.length > 0) {
    const [first, ...rest] = input.urls;
    out.urls = [{ cnLabel: EXCHANGE_URL_LABEL, value: first.value }];
    if (rest.length > 0) {
      warnings.push(
        `Exchange accounts store a single URL; saved "${first.value}", not saved: ${rest.map((u) => `"${u.value}"`).join(", ")}.`,
      );
    }
  }

  return out;
}

// ---------- CNContacts script builders ----------

function cnLabelExpr(cnLabel: string): string {
  // An empty label is written as the empty string, not nil. Measured on an
  // Exchange container: two emails with nil labels collapsed to one after
  // the server sync (like labeled ones), two emails with "" labels both
  // survived. A plain JS `null` would be bridged to NSNull and rejected.
  return `$("${escapeJXAString(cnLabel)}")`;
}

function buildCNLabeledValues(items: ResolvedField[], wrapValue: string): string {
  // wrapValue: JXA expression wrapping the value, e.g. "$.CNPhoneNumber.phoneNumberWithStringValue($(\"{v}\"))"
  // or just "$(\"{v}\")" for emails/urls
  //
  // IMPORTANT: We must NOT pass an array of CNLabeledValue objects to
  // $.NSArray.arrayWithArray([...]). JXA serializes ObjC objects that
  // travel through a JS array literal into __NSDictionaryM, which then
  // fails CNContact's type check with:
  //   "Labeled value {} has incorrect type __NSDictionaryM for key
  //    phoneNumbers. It should be CNLabeledValue."
  // Build an NSMutableArray and use addObject() instead — the bridge
  // keeps the CNLabeledValue identity intact on that path.
  if (items.length === 0) return "$.NSArray.array";
  const adds = items.map((item) => {
    // split/join instead of String.replace: a replacement string would
    // interpret "$&", "$'" etc. inside user values.
    const valueExpr = wrapValue.split("{v}").join(escapeJXAString(item.value));
    return `_lv.addObject($.CNLabeledValue.labeledValueWithLabelValue(${cnLabelExpr(item.cnLabel)}, ${valueExpr}));`;
  });
  return `(function() { var _lv = $.NSMutableArray.alloc.init; ${adds.join(" ")} return _lv; })()`;
}

function buildCNAddresses(addresses: ResolvedAddress[]): string {
  // Same constraint as buildCNLabeledValues — see comment there.
  if (addresses.length === 0) return "$.NSArray.array";
  const adds = addresses.map((a) => {
    const lines: string[] = [];
    lines.push("var _a = $.CNMutablePostalAddress.alloc.init;");
    if (a.street) lines.push(`_a.street = $("${escapeJXAString(a.street)}");`);
    if (a.city) lines.push(`_a.city = $("${escapeJXAString(a.city)}");`);
    if (a.zip) lines.push(`_a.postalCode = $("${escapeJXAString(a.zip)}");`);
    if (a.state) lines.push(`_a.state = $("${escapeJXAString(a.state)}");`);
    if (a.country) lines.push(`_a.country = $("${escapeJXAString(a.country)}");`);
    return `(function() { ${lines.join(" ")} _lv.addObject($.CNLabeledValue.labeledValueWithLabelValue(${cnLabelExpr(a.cnLabel)}, _a)); })();`;
  });
  return `(function() { var _lv = $.NSMutableArray.alloc.init; ${adds.join(" ")} return _lv; })()`;
}

function parseBirthday(value: string): { year: number; month: number; day: number } | null {
  const parts = value.split("-");
  if (parts.length < 2) return null;
  const month = parseInt(parts[parts.length === 3 ? 1 : 0], 10);
  const day = parseInt(parts[parts.length === 3 ? 2 : 1], 10);
  const year = parts.length === 3 ? parseInt(parts[0], 10) : 0;
  if (!Number.isFinite(month) || !Number.isFinite(day)) return null;
  return { year: Number.isFinite(year) ? year : 0, month, day };
}

function buildCNBirthday(target: string, value: string): string {
  const bd = parseBirthday(value);
  if (!bd) return "";
  return `
    var bday = $.NSDateComponents.alloc.init;
    ${bd.year > 0 ? `bday.year = ${bd.year};` : ""}
    bday.month = ${bd.month};
    bday.day = ${bd.day};
    ${target}.birthday = bday;
  `;
}

// NOTE on CNContactStore.executeSaveRequestError: when the save fails, the
// NSError out-parameter must NOT be dereferenced from JXA. Observed on
// macOS 27: reading the out-parameter (`error` index 0) after a refused save crashes osascript with
// SIGSEGV (objc_retain on a released object), so the caller only ever saw
// the CoreData log line from stderr. The scripts therefore report a refused
// save as a status and never touch the error object.

const CN_SAVE_REFUSED = "refused";

/**
 * JXA snippet that reads a CNContact (fetched with CN_READ_KEYS) into a
 * ContactRecord. CN returns the stored label exactly (nil → ""), unlike the
 * Scripting Bridge, which substitutes a localized display name for
 * unlabeled values.
 */
function buildReadCNContactJXA(contactVar: string): string {
  return `(function() {
    var c = ${contactVar};
    var _lblXlat = ${buildSentinelLookupJXA()};
    function _s(v) { var u = ObjC.unwrap(v); return (u === undefined || u === null) ? "" : String(u); }
    var r = { id: _s(c.identifier), firstName: _s(c.givenName), phones: [], emails: [], urls: [], addresses: [] };
    var ln = _s(c.familyName); if (ln) r.lastName = ln;
    var org = _s(c.organizationName); if (org) r.organization = org;
    var jt = _s(c.jobTitle); if (jt) r.jobTitle = jt;
    var dep = _s(c.departmentName); if (dep) r.department = dep;
    try {
      var b = c.birthday;
      if (b && !b.isNil()) {
        var m = Number(b.month), d = Number(b.day), y = Number(b.year);
        if (m > 0 && m < 13 && d > 0 && d < 32) {
          var md = ("0" + m).slice(-2) + "-" + ("0" + d).slice(-2);
          r.birthday = (y > 0 && y < 10000) ? (y + "-" + md) : md;
        }
      }
    } catch (e) {}
    var i, lv;
    for (i = 0; i < c.phoneNumbers.count; i++) { lv = c.phoneNumbers.objectAtIndex(i); r.phones.push({ label: _lblXlat(_s(lv.label)), value: _s(lv.value.stringValue) }); }
    for (i = 0; i < c.emailAddresses.count; i++) { lv = c.emailAddresses.objectAtIndex(i); r.emails.push({ label: _lblXlat(_s(lv.label)), value: _s(lv.value) }); }
    for (i = 0; i < c.urlAddresses.count; i++) { lv = c.urlAddresses.objectAtIndex(i); r.urls.push({ label: _lblXlat(_s(lv.label)), value: _s(lv.value) }); }
    for (i = 0; i < c.postalAddresses.count; i++) {
      lv = c.postalAddresses.objectAtIndex(i); var pa = lv.value; var a = { label: _lblXlat(_s(lv.label)) };
      var v;
      v = _s(pa.street); if (v) a.street = v;
      v = _s(pa.city); if (v) a.city = v;
      v = _s(pa.postalCode); if (v) a.zip = v;
      v = _s(pa.state); if (v) a.state = v;
      v = _s(pa.country); if (v) a.country = v;
      r.addresses.push(a);
    }
    return r;
  })()`;
}

const CN_KEYS_JXA = `
      // Keys built via NSMutableArray.addObject — JS-array literals fed into
      // $.NSArray.arrayWithArray([...]) are coerced to __NSDictionaryM,
      // which silently breaks the predicate fetch.
      var keys = $.NSMutableArray.alloc.init;
      keys.addObject($.CNContactGivenNameKey);
      keys.addObject($.CNContactFamilyNameKey);
      keys.addObject($.CNContactOrganizationNameKey);
      keys.addObject($.CNContactJobTitleKey);
      keys.addObject($.CNContactDepartmentNameKey);
      // CNContactNoteKey intentionally NOT requested — requires
      // com.apple.developer.contacts.notes entitlement.
      keys.addObject($.CNContactPhoneNumbersKey);
      keys.addObject($.CNContactEmailAddressesKey);
      keys.addObject($.CNContactUrlAddressesKey);
      keys.addObject($.CNContactPostalAddressesKey);
      keys.addObject($.CNContactBirthdayKey);
      keys.addObject($.CNContactIdentifierKey);
`;

// ---------- CRUD functions ----------

/**
 * Checks Contacts authorization via the Contacts framework. Unlike
 * checkContactsAccess this does not need Contacts.app to be running.
 * CNAuthorizationStatus: 0 notDetermined, 1 restricted, 2 denied,
 * 3 authorized, 4 limited.
 */
async function checkContactsAuthorization(): Promise<string | null> {
  const script = wrapJXAFunction(`
    ObjC.import("Contacts");
    return JSON.stringify({ status: Number($.CNContactStore.authorizationStatusForEntityType($.CNEntityTypeContacts)) });
  `);
  const result = await executeJXA<{ status: number }>(script);
  const status = result?.status;
  if (status === 1 || status === 2) {
    return "Contacts access is denied or restricted. Grant access in System Settings > Privacy & Security > Contacts.";
  }
  return null;
}

/**
 * Looks up the container of an existing contact, or the default container
 * when `contactId` is null.
 */
async function getContainerKind(contactId: string | null): Promise<{ found: boolean; kind: ContainerKind }> {
  const lookup = contactId === null
    ? `var cid = store.defaultContainerIdentifier;
       var pred = $.CNContainer.predicateForContainersWithIdentifiers($.NSArray.arrayWithObject(cid));`
    : `var pred = $.CNContainer.predicateForContainerOfContactWithIdentifier($("${escapeJXAString(contactId)}"));`;
  const script = wrapJXAFunction(`
    ObjC.import("Contacts");
    var store = $.CNContactStore.alloc.init;
    var error = Ref();
    ${lookup}
    var containers = store.containersMatchingPredicateError(pred, error);
    if (!containers || containers.count === 0) return JSON.stringify({ found: false, type: null });
    return JSON.stringify({ found: true, type: Number(containers.objectAtIndex(0).type) });
  `);
  const result = await executeJXA<{ found: boolean; type: number | null }>(script);
  return { found: result?.found === true, kind: containerKindFromCNType(result?.type) };
}

/**
 * Reads a contact by identifier through the Contacts framework. Used after
 * writes to return the persisted state with exact labels.
 */
async function readContactById(contactId: string): Promise<ContactRecord | null> {
  const script = wrapJXAFunction(`
    ObjC.import("Contacts");
    var store = $.CNContactStore.alloc.init;
    var error = Ref();
    ${CN_KEYS_JXA}
    var predicate = $.CNContact.predicateForContactsWithIdentifiers($.NSArray.arrayWithObject($("${escapeJXAString(contactId)}")));
    var contacts = store.unifiedContactsMatchingPredicateKeysToFetchError(predicate, keys, error);
    if (!contacts || contacts.count === 0) return JSON.stringify(null);
    return JSON.stringify(${buildReadCNContactJXA("contacts.objectAtIndex(0)")});
  `);
  return await executeJXA<ContactRecord | null>(script);
}

function describeWriteFailure(operation: "create" | "update", error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof JXAExecutionError && error.timedOut) {
    return `${message}. The save may already have been executed — the contact can be partially ${operation === "create" ? "created" : "updated"}; search for it before retrying.`;
  }
  return message;
}

async function readBack(
  id: string,
  fallback: ContactRecord,
  warnings: string[],
): Promise<ContactRecord> {
  try {
    const contact = await readContactById(id);
    if (contact) return contact;
    warnings.push("The contact was saved but could not be read back.");
  } catch (error) {
    warnings.push(
      `The contact was saved but reading it back failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return fallback;
}

function withWarnings(result: ContactResult, warnings: string[]): ContactResult {
  return warnings.length > 0 ? { ...result, warnings } : result;
}

async function createContact(params: CreateContactParams): Promise<ContactResult> {
  try {
    const denied = await checkContactsAuthorization();
    if (denied) return { success: false, error: denied };

    const { kind } = await getContainerKind(null);
    const resolved = resolveMultiValuesForContainer(kind, {
      phones: normalizeMultiValueField(params.phones),
      emails: normalizeMultiValueField(params.emails),
      urls: normalizeMultiValueField(params.urls),
      addresses: params.addresses,
    });
    const warnings = [...resolved.warnings];

    const scalar: string[] = [`contact.givenName = $("${escapeJXAString(params.firstName)}");`];
    if (params.lastName) scalar.push(`contact.familyName = $("${escapeJXAString(params.lastName)}");`);
    if (params.organization) scalar.push(`contact.organizationName = $("${escapeJXAString(params.organization)}");`);
    if (params.jobTitle) scalar.push(`contact.jobTitle = $("${escapeJXAString(params.jobTitle)}");`);
    if (params.department) scalar.push(`contact.departmentName = $("${escapeJXAString(params.department)}");`);
    // CNContact.note intentionally NOT set — requires the Apple-restricted
    // com.apple.developer.contacts.notes entitlement (granted only to
    // signed/notarized .app bundles). Setting it from an MCP-hosted JXA
    // script previously triggered SIGSEGV in osascript on save.

    const script = wrapJXAFunction(`
      ObjC.import("Contacts");

      var store = $.CNContactStore.alloc.init;
      var error = Ref();

      var contact = $.CNMutableContact.alloc.init;
      ${scalar.join("\n      ")}

      contact.phoneNumbers = ${buildCNLabeledValues(resolved.phones ?? [], '$.CNPhoneNumber.phoneNumberWithStringValue($("{v}"))')};
      contact.emailAddresses = ${buildCNLabeledValues(resolved.emails ?? [], '$("{v}")')};
      contact.urlAddresses = ${buildCNLabeledValues(resolved.urls ?? [], '$("{v}")')};
      contact.postalAddresses = ${buildCNAddresses(resolved.addresses ?? [])};
      ${params.birthday ? buildCNBirthday("contact", params.birthday) : ""}

      var saveReq = $.CNSaveRequest.alloc.init;
      saveReq.addContactToContainerWithIdentifier(contact, null);
      if (!store.executeSaveRequestError(saveReq, error)) {
        // Do not read the NSError out-parameter — see CN_SAVE_REFUSED note.
        return JSON.stringify({ status: "${CN_SAVE_REFUSED}" });
      }
      return JSON.stringify({ status: "saved", id: ObjC.unwrap(contact.identifier) });
    `);

    const saved = await executeJXA<{ status: string; id?: string }>(script, { timeout: 30_000 });
    if (saved?.status !== "saved" || !saved.id) {
      return { success: false, error: "Failed to create contact: the Contacts framework refused the save request." };
    }

    const contact = await readBack(
      saved.id,
      { id: saved.id, firstName: params.firstName, phones: [], emails: [], urls: [], addresses: [] },
      warnings,
    );
    return withWarnings({ success: true, contact }, warnings);
  } catch (error) {
    return { success: false, error: `Failed to create contact: ${describeWriteFailure("create", error)}` };
  }
}

/** Writes an update through the Contacts framework. */
async function updateContactViaCN(params: UpdateContactParams, resolved: ResolvedMultiValues): Promise<"saved" | "refused" | "notFound"> {
  const setProps: string[] = [];
  if (params.firstName !== undefined) setProps.push(`mc.givenName = $("${escapeJXAString(params.firstName)}");`);
  if (params.lastName !== undefined) setProps.push(`mc.familyName = $("${escapeJXAString(params.lastName)}");`);
  if (params.organization !== undefined) setProps.push(`mc.organizationName = $("${escapeJXAString(params.organization)}");`);
  if (params.jobTitle !== undefined) setProps.push(`mc.jobTitle = $("${escapeJXAString(params.jobTitle)}");`);
  if (params.department !== undefined) setProps.push(`mc.departmentName = $("${escapeJXAString(params.department)}");`);
  // CNContact.note intentionally NOT writable — see createContact comment.
  if (params.birthday !== undefined) {
    setProps.push(params.birthday ? buildCNBirthday("mc", params.birthday) : "mc.birthday = null;");
  }
  if (resolved.phones !== undefined) setProps.push(`mc.phoneNumbers = ${buildCNLabeledValues(resolved.phones, '$.CNPhoneNumber.phoneNumberWithStringValue($("{v}"))')};`);
  if (resolved.emails !== undefined) setProps.push(`mc.emailAddresses = ${buildCNLabeledValues(resolved.emails, '$("{v}")')};`);
  if (resolved.urls !== undefined) setProps.push(`mc.urlAddresses = ${buildCNLabeledValues(resolved.urls, '$("{v}")')};`);
  if (resolved.addresses !== undefined) setProps.push(`mc.postalAddresses = ${buildCNAddresses(resolved.addresses)};`);

  const script = wrapJXAFunction(`
    ObjC.import("Contacts");

    var store = $.CNContactStore.alloc.init;
    var error = Ref();

    // The CNContact .identifier is the FULL "UUID:ABPerson" string — the
    // same string the Scripting Bridge reports as id. Do not strip the
    // suffix; the predicate fetch silently returns 0 matches if you do.
    ${CN_KEYS_JXA}

    var predicate = $.CNContact.predicateForContactsWithIdentifiers($.NSArray.arrayWithObject($("${escapeJXAString(params.id)}")));
    var contacts = store.unifiedContactsMatchingPredicateKeysToFetchError(predicate, keys, error);
    if (!contacts || contacts.count === 0) return JSON.stringify({ status: "notFound" });

    var mc = contacts.objectAtIndex(0).mutableCopy;
    ${setProps.join("\n    ")}

    var saveReq = $.CNSaveRequest.alloc.init;
    saveReq.updateContact(mc);
    if (!store.executeSaveRequestError(saveReq, error)) {
      // Do not read the NSError out-parameter — see CN_SAVE_REFUSED note.
      return JSON.stringify({ status: "${CN_SAVE_REFUSED}" });
    }
    return JSON.stringify({ status: "saved" });
  `);

  const result = await executeJXA<{ status: "saved" | "refused" | "notFound" }>(script, { timeout: 30_000 });
  return result?.status ?? "refused";
}

/**
 * Writes an update through Contacts.app (Scripting Bridge). Used for
 * Exchange contacts: on macOS 27 the Contacts framework refuses updates to
 * synced Exchange contacts from osascript (CoreData faulting error 134092,
 * save returns NO), while Contacts.app applies the same changes and maps
 * them onto the Exchange schema itself. Multi-value fields are replaced:
 * existing entries are deleted, then the new ones appended.
 */
async function updateContactViaScriptingBridge(params: UpdateContactParams, resolved: ResolvedMultiValues, warnings: string[]): Promise<"saved" | "notFound"> {
  const lines: string[] = [];
  const setScalar = (prop: string, value: string | undefined) => {
    if (value !== undefined) lines.push(`p.${prop} = "${escapeJXAString(value)}";`);
  };
  setScalar("firstName", params.firstName);
  setScalar("lastName", params.lastName);
  setScalar("organization", params.organization);
  setScalar("jobTitle", params.jobTitle);
  setScalar("department", params.department);

  if (params.birthday !== undefined) {
    const bd = params.birthday ? parseBirthday(params.birthday) : null;
    if (!params.birthday) {
      lines.push("try { p.birthDate = null; } catch (e) { _warn.push('Clearing the birthday is not supported for this account.'); }");
    } else if (bd && bd.year > 0) {
      lines.push(`p.birthDate = new Date(${bd.year}, ${bd.month - 1}, ${bd.day}, 12, 0, 0);`);
    } else {
      warnings.push("A birthday without year cannot be written for this account; the birthday was left unchanged.");
    }
  }

  const replaceList = (collection: string, ctor: string, entries: string[]) => {
    lines.push(`(function() { var cur = p.${collection}(); for (var k = cur.length - 1; k >= 0; k--) cur[k].delete(); })();`);
    for (const entry of entries) lines.push(`p.${collection}.push(C.${ctor}(${entry}));`);
  };
  const labelProp = (cnLabel: string) => (cnLabel ? `label: "${escapeJXAString(cnLabel)}", ` : "");
  const fieldEntries = (items: ResolvedField[]) =>
    items.map((item) => `{ ${labelProp(item.cnLabel)}value: "${escapeJXAString(item.value)}" }`);

  if (resolved.phones !== undefined) replaceList("phones", "Phone", fieldEntries(resolved.phones));
  if (resolved.emails !== undefined) replaceList("emails", "Email", fieldEntries(resolved.emails));
  if (resolved.urls !== undefined) replaceList("urls", "Url", fieldEntries(resolved.urls));
  if (resolved.addresses !== undefined) {
    replaceList("addresses", "Address", resolved.addresses.map((a) => {
      const props = [labelProp(a.cnLabel).replace(/, $/, "")];
      if (a.street) props.push(`street: "${escapeJXAString(a.street)}"`);
      if (a.city) props.push(`city: "${escapeJXAString(a.city)}"`);
      if (a.zip) props.push(`zip: "${escapeJXAString(a.zip)}"`);
      if (a.state) props.push(`state: "${escapeJXAString(a.state)}"`);
      if (a.country) props.push(`country: "${escapeJXAString(a.country)}"`);
      return `{ ${props.filter(Boolean).join(", ")} }`;
    }));
  }

  const script = wrapJXAFunction(`
    var C = Application("Contacts");
    var _warn = [];
    var matches = C.people.whose({ id: "${escapeJXAString(params.id)}" })();
    if (matches.length === 0) return JSON.stringify({ status: "notFound" });
    var p = matches[0];
    ${lines.join("\n    ")}
    C.save();
    return JSON.stringify({ status: "saved", warnings: _warn });
  `);

  const result = await executeJXA<{ status: "saved" | "notFound"; warnings?: string[] }>(script, { timeout: 30_000 });
  if (result?.warnings) warnings.push(...result.warnings);
  return result?.status === "saved" ? "saved" : "notFound";
}

async function updateContact(params: UpdateContactParams): Promise<ContactResult> {
  try {
    const denied = await checkContactsAuthorization();
    if (denied) return { success: false, error: denied };

    const { found, kind } = await getContainerKind(params.id);
    if (!found) return { success: false, error: `Contact not found with ID: ${params.id}` };

    const resolved = resolveMultiValuesForContainer(kind, {
      phones: params.phones,
      emails: params.emails,
      urls: params.urls,
      addresses: params.addresses,
    });
    const warnings = [...resolved.warnings];

    let status: "saved" | "refused" | "notFound";
    if (kind === "exchange") {
      status = await updateContactViaScriptingBridge(params, resolved, warnings);
    } else {
      status = await updateContactViaCN(params, resolved);
      if (status === "refused") {
        // Same failure mode as Exchange, seen on other account types too:
        // let Contacts.app apply the change. Replacing all given fields is
        // idempotent, so a partially applied CN save is overwritten.
        warnings.push("The Contacts framework refused the update; it was applied through Contacts.app instead.");
        status = await updateContactViaScriptingBridge(params, resolved, warnings);
      }
    }

    if (status === "notFound") return { success: false, error: `Contact not found with ID: ${params.id}` };

    const contact = await readBack(
      params.id,
      { id: params.id, firstName: params.firstName ?? "", phones: [], emails: [], urls: [], addresses: [] },
      warnings,
    );
    return withWarnings({ success: true, contact }, warnings);
  } catch (error) {
    return { success: false, error: `Failed to update contact: ${describeWriteFailure("update", error)}` };
  }
}

async function deleteContact(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const denied = await checkContactsAuthorization();
    if (denied) return { success: false, error: denied };

    const escapedId = escapeJXAString(id);

    const script = wrapJXAFunction(`
      ObjC.import("Contacts");

      var store = $.CNContactStore.alloc.init;
      var error = Ref();

      // The CNContact .identifier IS the full "UUID:ABPerson" string —
      // do NOT strip the suffix; the predicate fetch returns 0 matches if you do.
      var keys = $.NSArray.arrayWithObject($.CNContactIdentifierKey);
      var predicate = $.CNContact.predicateForContactsWithIdentifiers($.NSArray.arrayWithObject($("${escapedId}")));
      var contacts = store.unifiedContactsMatchingPredicateKeysToFetchError(predicate, keys, error);
      if (!contacts || contacts.count === 0) return JSON.stringify({ status: "notFound" });

      var mc = contacts.objectAtIndex(0).mutableCopy;
      var saveReq = $.CNSaveRequest.alloc.init;
      saveReq.deleteContact(mc);
      if (!store.executeSaveRequestError(saveReq, error)) {
        // Do not read the NSError out-parameter — see CN_SAVE_REFUSED note.
        return JSON.stringify({ status: "${CN_SAVE_REFUSED}" });
      }
      return JSON.stringify({ status: "deleted" });
    `);

    const result = await executeJXA<{ status: string }>(script);
    if (result?.status === "deleted") return { success: true };
    if (result?.status === "notFound") return { success: false, error: `Contact not found with ID: ${id}` };
    return { success: false, error: "Failed to delete contact: the Contacts framework refused the delete request." };
  } catch (error) {
    return {
      success: false,
      error: `Failed to delete contact: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function searchContacts(params: {
  name?: string;
  email?: string;
  phone?: string;
}): Promise<ContactRecord[]> {
  try {
    if (!(await checkContactsAccess())) {
      return [];
    }

    const readContactJXA = buildReadContactJXA("people[i]");

    if (params.name) {
      const escapedName = escapeJXAString(params.name);
      const script = wrapJXAFunction(`
        var Contacts = Application("Contacts");
        var searchName = "${escapedName}";

        // First try .whose() match on full name
        var people = Contacts.people.whose({ name: { _contains: searchName } })();

        // If no match, try firstName/lastName
        if (people.length === 0) {
          people = Contacts.people.whose({
            _or: [
              { firstName: { _contains: searchName } },
              { lastName: { _contains: searchName } },
            ],
          })();
        }

        var results = [];
        var limit = Math.min(people.length, 50);
        for (var i = 0; i < limit; i++) {
          try {
            results.push(${readContactJXA});
          } catch(e) {}
        }
        return JSON.stringify(results);
      `);

      const results = await executeJXA<ContactRecord[]>(script);
      return results ?? [];
    }

    if (params.email) {
      const escapedEmail = escapeJXAString(params.email.toLowerCase());
      const script = wrapJXAFunction(`
        var Contacts = Application("Contacts");
        var searchEmail = "${escapedEmail}";
        var allPeople = Contacts.people();
        var people = [];

        for (var j = 0; j < allPeople.length; j++) {
          try {
            var ems = allPeople[j].emails();
            for (var k = 0; k < ems.length; k++) {
              try {
                if (String(ems[k].value()).toLowerCase().indexOf(searchEmail) !== -1) {
                  people.push(allPeople[j]);
                  break;
                }
              } catch(e) {}
            }
          } catch(e) {}
          if (people.length >= 50) break;
        }

        var results = [];
        for (var i = 0; i < people.length; i++) {
          try {
            results.push(${readContactJXA});
          } catch(e) {}
        }
        return JSON.stringify(results);
      `);

      const results = await executeJXA<ContactRecord[]>(script);
      return results ?? [];
    }

    if (params.phone) {
      const normalizedSearch = params.phone.replace(/[^0-9+]/g, "");
      const escapedPhone = escapeJXAString(normalizedSearch);
      const script = wrapJXAFunction(`
        var Contacts = Application("Contacts");
        var searchNumber = "${escapedPhone}";
        var allPeople = Contacts.people();
        var people = [];

        for (var j = 0; j < allPeople.length; j++) {
          try {
            var phs = allPeople[j].phones();
            for (var k = 0; k < phs.length; k++) {
              try {
                var normalized = String(phs[k].value()).replace(/[^0-9+]/g, "");
                if (
                  normalized === searchNumber ||
                  normalized === "+" + searchNumber ||
                  normalized === "+1" + searchNumber ||
                  "+1" + normalized === searchNumber ||
                  normalized.indexOf(searchNumber) !== -1 ||
                  searchNumber.indexOf(normalized) !== -1
                ) {
                  people.push(allPeople[j]);
                  break;
                }
              } catch(e) {}
            }
          } catch(e) {}
          if (people.length >= 50) break;
        }

        var results = [];
        for (var i = 0; i < people.length; i++) {
          try {
            results.push(${readContactJXA});
          } catch(e) {}
        }
        return JSON.stringify(results);
      `);

      const results = await executeJXA<ContactRecord[]>(script);
      return results ?? [];
    }

    // No search criteria — return empty
    return [];
  } catch (error) {
    throw new Error(
      `Error searching contacts: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export default {
  getAllNumbers,
  findNumber,
  findContactByPhone,
  createContact,
  updateContact,
  deleteContact,
  searchContacts,
};
