#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import tools from "./tools.js";
import { getRuntimeInfo } from "./utils/runtime-info.js";

interface WebSearchArgs {
  query: string;
}

const UNSUPPORTED_MAILBOX_STRUCTURE_OPERATION_MESSAGE =
  "Unsupported: structural mailbox operations are not supported via Apple Mail Automation. Create, delete, rename, or move mailboxes manually in Apple Mail or use a robust server-side mail API. Moving messages with moveMessage to existing mailboxes remains supported.";

const UNSUPPORTED_MAILBOX_STRUCTURE_OPERATIONS = [
  "createMailbox",
  "deleteMailbox",
  "renameMailbox",
  "moveMailbox",
] as const;

function isUnsupportedMailboxStructureOperation(
  operation: string,
): operation is (typeof UNSUPPORTED_MAILBOX_STRUCTURE_OPERATIONS)[number] {
  return UNSUPPORTED_MAILBOX_STRUCTURE_OPERATIONS.includes(
    operation as (typeof UNSUPPORTED_MAILBOX_STRUCTURE_OPERATIONS)[number],
  );
}

// Safe mode implementation - lazy loading of modules
let useEagerLoading = true;
let loadingTimeout: NodeJS.Timeout | null = null;
let safeModeFallback = false;

console.error("Starting apple-mcp server...");

// Placeholders for modules - will either be loaded eagerly or lazily
let contacts: typeof import('./utils/contacts.js').default | null = null;
let notes: typeof import('./utils/notes.js').default | null = null;
let message: typeof import('./utils/message.js').default | null = null;
let mail: typeof import('./utils/mail.js').default | null = null;
let reminders: typeof import('./utils/reminders.js').default | null = null;
let webSearch: typeof import('./utils/webSearch.js').default | null = null;
let calendar: typeof import('./utils/calendar.js').default | null = null;
let maps: typeof import('./utils/maps.js').default | null = null;
let photos: typeof import('./utils/photos.js').default | null = null;
let music: typeof import('./utils/music.js').default | null = null;

// Type map for module names to their types
type ModuleMap = {
  contacts: typeof import('./utils/contacts.js').default;
  notes: typeof import('./utils/notes.js').default;
  message: typeof import('./utils/message.js').default;
  mail: typeof import('./utils/mail.js').default;
  reminders: typeof import('./utils/reminders.js').default;
  webSearch: typeof import('./utils/webSearch.js').default;
  calendar: typeof import('./utils/calendar.js').default;
  maps: typeof import('./utils/maps.js').default;
  photos: typeof import('./utils/photos.js').default;
  music: typeof import('./utils/music.js').default;
};

// Helper function for lazy module loading
async function loadModule<T extends 'contacts' | 'notes' | 'message' | 'mail' | 'reminders' | 'webSearch' | 'calendar' | 'maps' | 'photos' | 'music'>(moduleName: T): Promise<ModuleMap[T]> {
  if (safeModeFallback) {
    console.error(`Loading ${moduleName} module on demand (safe mode)...`);
  }
  
  try {
    switch (moduleName) {
      case 'contacts':
        if (!contacts) contacts = (await import('./utils/contacts.js')).default;
        return contacts as ModuleMap[T];
      case 'notes':
        if (!notes) notes = (await import('./utils/notes.js')).default;
        return notes as ModuleMap[T];
      case 'message':
        if (!message) message = (await import('./utils/message.js')).default;
        return message as ModuleMap[T];
      case 'mail':
        if (!mail) mail = (await import('./utils/mail.js')).default;
        return mail as ModuleMap[T];
      case 'reminders':
        if (!reminders) reminders = (await import('./utils/reminders.js')).default;
        return reminders as ModuleMap[T];
      case 'webSearch':
        if (!webSearch) webSearch = (await import('./utils/webSearch.js')).default;
        return webSearch as ModuleMap[T];
      case 'calendar':
        if (!calendar) calendar = (await import('./utils/calendar.js')).default;
        return calendar as ModuleMap[T];
      case 'maps':
        if (!maps) maps = (await import('./utils/maps.js')).default;
        return maps as ModuleMap[T];
      case 'photos':
        if (!photos) photos = (await import('./utils/photos.js')).default;
        return photos as ModuleMap[T];
      case 'music':
        if (!music) music = (await import('./utils/music.js')).default;
        return music as ModuleMap[T];
      default:
        throw new Error(`Unknown module: ${moduleName}`);
    }
  } catch (e) {
    console.error(`Error loading module ${moduleName}:`, e);
    throw e;
  }
}

// Set a timeout to switch to safe mode if initialization takes too long
loadingTimeout = setTimeout(() => {
  console.error("Loading timeout reached. Switching to safe mode (lazy loading...)");
  useEagerLoading = false;
  safeModeFallback = true;
  
  // Clear the references to any modules that might be in a bad state
  contacts = null;
  notes = null;
  message = null;
  mail = null;
  reminders = null;
  webSearch = null;
  calendar = null;
  
  // Proceed with server setup
  initServer();
}, 5000); // 5 second timeout

// Eager loading attempt
async function attemptEagerLoading() {
  try {
    console.error("Attempting to eagerly load modules...");
    
    // Try to import all modules
    contacts = (await import('./utils/contacts.js')).default;
    console.error("- Contacts module loaded successfully");
    
    notes = (await import('./utils/notes.js')).default;
    console.error("- Notes module loaded successfully");
    
    message = (await import('./utils/message.js')).default;
    console.error("- Message module loaded successfully");
    
    mail = (await import('./utils/mail.js')).default;
    console.error("- Mail module loaded successfully");
    
    reminders = (await import('./utils/reminders.js')).default;
    console.error("- Reminders module loaded successfully");

    webSearch = (await import('./utils/webSearch.js')).default;
    console.error("- WebSearch module loaded successfully");

    calendar = (await import('./utils/calendar.js')).default;
    console.error("- Calendar module loaded successfully");

    maps = (await import('./utils/maps.js')).default;
    console.error("- Maps module loaded successfully");

    photos = (await import('./utils/photos.js')).default;
    console.error("- Photos module loaded successfully");

    music = (await import('./utils/music.js')).default;
    console.error("- Music module loaded successfully");
    
    // If we get here, clear the timeout and proceed with eager loading
    if (loadingTimeout) {
      clearTimeout(loadingTimeout);
      loadingTimeout = null;
    }
    
    console.error("All modules loaded successfully, using eager loading mode");
    initServer();
  } catch (error) {
    console.error("Error during eager loading:", error);
    console.error("Switching to safe mode (lazy loading)...");
    
    // Clear any timeout if it exists
    if (loadingTimeout) {
      clearTimeout(loadingTimeout);
      loadingTimeout = null;
    }
    
    // Switch to safe mode
    useEagerLoading = false;
    safeModeFallback = true;
    
    // Clear the references to any modules that might be in a bad state
    contacts = null;
    notes = null;
    message = null;
    mail = null;
    reminders = null;
    webSearch = null;
    calendar = null;
    maps = null;
    photos = null;
    music = null;

    // Initialize the server in safe mode
    initServer();
  }
}

// Attempt eager loading first
attemptEagerLoading();

// Main server object
let server: Server;

// Initialize the server and set up handlers
function initServer() {
  console.error(`Initializing server in ${safeModeFallback ? 'safe' : 'standard'} mode...`);
  
  server = new Server(
    {
      name: "Apple MCP tools",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const { name, arguments: args } = request.params;

      if (!args && name !== "runtimeInfo") {
        throw new Error("No arguments provided");
      }

      switch (name) {
        case "runtimeInfo": {
          const info = await getRuntimeInfo();
          return {
            content: [{
              type: "text",
              text: JSON.stringify(info, null, 2),
            }],
            runtimeInfo: info,
            isError: false,
          };
        }

        case "contacts": {
          if (!isContactsArgs(args)) {
            throw new Error("Invalid arguments for contacts tool");
          }

          try {
            const contactsModule = await loadModule('contacts');
            const operation = args.operation ?? "search";

            // Helper: normalize string|array multi-value fields for update
            function normalizeFields(input: string | Array<{ label: string; value: string }> | undefined): Array<{ label: string; value: string }> | undefined {
              if (input === undefined || input === null) return undefined;
              if (typeof input === "string") return [{ label: "work", value: input }];
              return input;
            }

            // Helper: format a ContactRecord into readable text
            function formatContactRecord(contact: { id: string; firstName: string; lastName?: string; organization?: string; jobTitle?: string; department?: string; birthday?: string; phones: Array<{ label: string; value: string }>; emails: Array<{ label: string; value: string }>; urls: Array<{ label: string; value: string }>; addresses: Array<{ label: string; street?: string; city?: string; zip?: string; state?: string; country?: string }> }): string {
              const parts: string[] = [];
              const fullName = contact.lastName ? `${contact.firstName} ${contact.lastName}` : contact.firstName;
              parts.push(`${fullName} (ID: ${contact.id})`);
              if (contact.organization) parts.push(`Organization: ${contact.organization}`);
              if (contact.jobTitle) parts.push(`Job Title: ${contact.jobTitle}`);
              if (contact.department) parts.push(`Department: ${contact.department}`);
              if (contact.birthday) parts.push(`Birthday: ${contact.birthday}`);
              if (contact.phones.length > 0) {
                parts.push(`Phones: ${contact.phones.map(p => `${p.label}: ${p.value}`).join(", ")}`);
              }
              if (contact.emails.length > 0) {
                parts.push(`Emails: ${contact.emails.map(e => `${e.label}: ${e.value}`).join(", ")}`);
              }
              if (contact.urls.length > 0) {
                parts.push(`URLs: ${contact.urls.map(u => `${u.label}: ${u.value}`).join(", ")}`);
              }
              if (contact.addresses.length > 0) {
                parts.push(`Addresses: ${contact.addresses.map(a => {
                  const addrParts: string[] = [];
                  if (a.street) addrParts.push(a.street);
                  if (a.zip && a.city) addrParts.push(`${a.zip} ${a.city}`);
                  else if (a.city) addrParts.push(a.city);
                  else if (a.zip) addrParts.push(a.zip);
                  if (a.state) addrParts.push(a.state);
                  if (a.country) addrParts.push(a.country);
                  return `${a.label}: ${addrParts.join(", ")}`;
                }).join("; ")}`);
              }
              // contact.note intentionally not exposed — requires
              // com.apple.developer.contacts.notes entitlement.
              return parts.join("\n");
            }

            switch (operation) {
              case "create": {
                if (!args.firstName) {
                  throw new Error("firstName is required for create operation");
                }

                const result = await contactsModule.createContact({
                  firstName: args.firstName,
                  lastName: args.lastName,
                  phones: args.phones ?? args.phone,
                  emails: args.emails ?? args.email,
                  urls: args.urls ?? args.url,
                  organization: args.organization,
                  jobTitle: args.jobTitle,
                  department: args.department,
                  birthday: args.birthday,
                  addresses: args.addresses ?? (args.address ? [{ label: "work", ...args.address }] : undefined),
                });

                if (result.success && result.contact) {
                  return {
                    content: [{
                      type: "text",
                      text: `Created contact ${formatContactRecord(result.contact)}${result.warnings?.length ? `\nWarnings:\n- ${result.warnings.join("\n- ")}` : ""}`
                    }],
                    isError: false
                  };
                }

                return {
                  content: [{
                    type: "text",
                    text: `Failed to create contact: ${result.error ?? "unknown error"}`
                  }],
                  isError: true
                };
              }

              case "update": {
                if (!args.id) {
                  throw new Error("id is required for update operation");
                }

                const result = await contactsModule.updateContact({
                  id: args.id,
                  firstName: args.firstName,
                  lastName: args.lastName,
                  phones: normalizeFields(args.phones ?? args.phone),
                  emails: normalizeFields(args.emails ?? args.email),
                  urls: normalizeFields(args.urls ?? args.url),
                  organization: args.organization,
                  jobTitle: args.jobTitle,
                  department: args.department,
                  birthday: args.birthday,
                  addresses: args.addresses ?? (args.address ? [{ label: "work", ...args.address }] : undefined),
                });

                if (result.success && result.contact) {
                  return {
                    content: [{
                      type: "text",
                      text: `Updated contact ${formatContactRecord(result.contact)}${result.warnings?.length ? `\nWarnings:\n- ${result.warnings.join("\n- ")}` : ""}`
                    }],
                    isError: false
                  };
                }

                return {
                  content: [{
                    type: "text",
                    text: `Failed to update contact: ${result.error ?? "unknown error"}`
                  }],
                  isError: true
                };
              }

              case "delete": {
                if (!args.id) {
                  throw new Error("id is required for delete operation");
                }

                const result = await contactsModule.deleteContact(args.id);
                return {
                  content: [{
                    type: "text",
                    text: result.success ? "Contact deleted" : `Failed to delete contact: ${result.error ?? "unknown error"}`
                  }],
                  isError: !result.success
                };
              }

              case "search":
              default: {
                // If name, email, or phone specified, use searchContacts for rich results
                if (args.name || args.email || args.phone) {
                  const contacts = await contactsModule.searchContacts({
                    name: args.name,
                    email: args.email,
                    phone: args.phone,
                  });

                  if (contacts.length === 0) {
                    const searchTerms: string[] = [];
                    if (args.name) searchTerms.push(`name "${args.name}"`);
                    if (args.email) searchTerms.push(`email "${args.email}"`);
                    if (args.phone) searchTerms.push(`phone "${args.phone}"`);
                    return {
                      content: [{
                        type: "text",
                        text: `No contacts found matching ${searchTerms.join(", ")}. Try a different search term or use no parameters to list all contacts.`
                      }],
                      isError: false
                    };
                  }

                  const formatted = contacts.map(c => formatContactRecord(c));
                  return {
                    content: [{
                      type: "text",
                      text: `Found ${contacts.length} contact${contacts.length === 1 ? "" : "s"}:\n\n${formatted.join("\n\n---\n\n")}`
                    }],
                    isError: false
                  };
                }

                // No search criteria: list all (existing behavior)
                const allNumbers = await contactsModule.getAllNumbers();
                const contactCount = Object.keys(allNumbers).length;

                if (contactCount === 0) {
                  return {
                    content: [{
                      type: "text",
                      text: "No contacts found in the address book. Please make sure you have granted access to Contacts."
                    }],
                    isError: false
                  };
                }

                const formattedContacts = Object.entries(allNumbers)
                  .filter(([_, phones]) => phones.length > 0)
                  .map(([name, phones]) => `${name}: ${phones.join(", ")}`);

                return {
                  content: [{
                    type: "text",
                    text: formattedContacts.length > 0 ?
                      `Found ${contactCount} contacts:\n\n${formattedContacts.join("\n")}` :
                      "Found contacts but none have phone numbers. Try searching by name to see more details."
                  }],
                  isError: false
                };
              }
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error accessing contacts: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }
        
        case "notes": {
          if (!isNotesArgs(args)) {
            throw new Error("Invalid arguments for notes tool");
          }

          try {
            const notesModule = await loadModule('notes');
            const { operation } = args;
            
            const scope = {
              accountName: args.accountName,
              folderName: args.folderName,
            };
            const scopeSuffix =
              scope.accountName && scope.folderName
                ? ` in ${scope.accountName}/${scope.folderName}`
                : scope.accountName
                  ? ` in account "${scope.accountName}"`
                  : scope.folderName
                    ? ` in folder "${scope.folderName}"`
                    : "";

            switch (operation) {
              case "search": {
                if (!args.searchText) {
                  throw new Error("Search text is required for search operation");
                }

                const foundNotes = await notesModule.findNote(args.searchText, scope);
                return {
                  content: [{
                    type: "text",
                    text: foundNotes.length ?
                      foundNotes.map(formatNoteForOutput).join("\n\n") :
                      `No notes found for "${args.searchText}"${scopeSuffix}`
                  }],
                  isError: false
                };
              }

              case "list": {
                const allNotes = await notesModule.getAllNotes(scope);
                return {
                  content: [{
                    type: "text",
                    text: allNotes.length ?
                      allNotes.map(formatNoteForOutput)
                      .join("\n\n") :
                      `No notes found${scopeSuffix}.`
                  }],
                  isError: false
                };
              }

              case "get": {
                if (!args.noteId) {
                  throw new Error("noteId is required for get operation");
                }

                const note = await notesModule.getNote(args.noteId, scope);
                return {
                  content: [{
                    type: "text",
                    text: formatNoteForOutput(note),
                  }],
                  isError: false,
                };
              }

              case "create": {
                if (!args.title || !args.body) {
                  throw new Error("Title and body are required for create operation");
                }

                const result = await notesModule.createNote(
                  args.title,
                  args.body,
                  args.folderName,
                  args.accountName,
                );

                const accountSuffix = result.accountName ? ` (${result.accountName})` : "";
                return {
                  content: [{
                    type: "text",
                    text: result.success ?
                      `Created note "${args.title}" in folder "${result.folderName}"${accountSuffix}${result.usedDefaultFolder ? ' (created new folder)' : ''}.\n\n${result.note ? formatNoteForOutput(result.note) : ""}` :
                      `Failed to create note: ${result.message}`
                  }],
                  isError: !result.success
                };
              }

              case "update": {
                if (!args.noteId || typeof args.body !== "string") {
                  throw new Error("noteId and body are required for update operation");
                }

                const result = await notesModule.updateNote(args.noteId, args.body, {
                  ...scope,
                  expectedName: args.expectedName,
                  expectedPlaintextContains: args.expectedPlaintextContains,
                  expectedModificationDate: args.expectedModificationDate,
                  dryRun: args.dryRun,
                });

                return {
                  content: [{
                    type: "text",
                    text: result.success ?
                      `${result.dryRun ? "Dry run: would update" : "Updated"} note "${result.note?.name ?? args.noteId}".\n\n${result.note ? formatNoteForOutput(result.note) : ""}` :
                      `Failed to update note: ${result.message}`,
                  }],
                  isError: !result.success,
                };
              }

              case "delete": {
                if (!args.noteId) {
                  throw new Error("noteId is required for delete operation");
                }

                const result = await notesModule.deleteNote(args.noteId, {
                  ...scope,
                  expectedName: args.expectedName,
                  expectedPlaintextContains: args.expectedPlaintextContains,
                  expectedModificationDate: args.expectedModificationDate,
                  dryRun: args.dryRun,
                });

                return {
                  content: [{
                    type: "text",
                    text: result.success ?
                      `${result.dryRun ? "Dry run: would delete" : "Deleted"} note "${result.note?.name ?? args.noteId}".\n\n${result.note ? formatNoteForOutput(result.note) : ""}` :
                      `Failed to delete note: ${result.message}`,
                  }],
                  isError: !result.success,
                };
              }

              case "accounts": {
                const accounts = await notesModule.listAccounts();
                return {
                  content: [{
                    type: "text",
                    text: accounts.length ? accounts.join("\n") : "No Apple Notes accounts found.",
                  }],
                  isError: false,
                };
              }

              case "folders": {
                const folders = await notesModule.listFolders(args.accountName);
                const where = args.accountName ? ` in account "${args.accountName}"` : "";
                return {
                  content: [{
                    type: "text",
                    text: folders.length ? folders.join("\n") : `No folders found${where}.`,
                  }],
                  isError: false,
                };
              }

              default:
                throw new Error(`Unknown operation: ${operation}`);
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error accessing notes: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        case "messages": {
          if (!isMessagesArgs(args)) {
            throw new Error("Invalid arguments for messages tool");
          }

          try {
            const messageModule = await loadModule('message');
            
            switch (args.operation) {
              case "send": {
                if (!args.phoneNumber || !args.message) {
                  throw new Error("Phone number and message are required for send operation");
                }
                await messageModule.sendMessage(args.phoneNumber, args.message);
                return {
                  content: [{ type: "text", text: `Message sent to ${args.phoneNumber}` }],
                  isError: false
                };
              }

              case "read": {
                if (!args.phoneNumber) {
                  throw new Error("Phone number is required for read operation");
                }
                const messages = await messageModule.readMessages(args.phoneNumber, args.limit, args.startDate, args.endDate);
                return {
                  content: [{ 
                    type: "text", 
                    text: messages.length > 0 ?
                      messages.map(msg =>
                        `[${msg.date}] ${msg.is_from_me ? 'Me' : msg.sender}: ${msg.content}`
                      ).join("\n") :
                      "No messages found"
                  }],
                  isError: false
                };
              }

              case "schedule": {
                if (!args.phoneNumber || !args.message || !args.scheduledTime) {
                  throw new Error("Phone number, message, and scheduled time are required for schedule operation");
                }
                const scheduledMsg = await messageModule.scheduleMessage(
                  args.phoneNumber,
                  args.message,
                  new Date(args.scheduledTime)
                );
                return {
                  content: [{ 
                    type: "text", 
                    text: `Message scheduled to be sent to ${args.phoneNumber} at ${scheduledMsg.scheduledTime}` 
                  }],
                  isError: false
                };
              }

              case "unread": {
                const messages = await messageModule.getUnreadMessages(args.limit);
                
                // Look up contact names for all messages
                const contactsModule = await loadModule('contacts');
                const messagesWithNames = await Promise.all(
                  messages.map(async msg => {
                    // Only look up names for messages not from me
                    if (!msg.is_from_me) {
                      const contactName = await contactsModule.findContactByPhone(msg.sender);
                      return {
                        ...msg,
                        displayName: contactName || msg.sender // Use contact name if found, otherwise use phone/email
                      };
                    }
                    return {
                      ...msg,
                      displayName: 'Me'
                    };
                  })
                );

                return {
                  content: [{ 
                    type: "text", 
                    text: messagesWithNames.length > 0 ? 
                      `Found ${messagesWithNames.length} unread message(s):\n` +
                      messagesWithNames.map(msg => 
                        `[${new Date(msg.date).toLocaleString()}] From ${msg.displayName}:\n${msg.content}`
                      ).join("\n\n") :
                      "No unread messages found"
                  }],
                  isError: false
                };
              }

              default:
                throw new Error(`Unknown operation: ${args.operation}`);
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error with messages operation: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        case "mail": {
          if (!isMailArgs(args)) {
            throw new Error("Invalid arguments for mail tool");
          }

          if (isUnsupportedMailboxStructureOperation(args.operation)) {
            return {
              content: [{
                type: "text",
                text: UNSUPPORTED_MAILBOX_STRUCTURE_OPERATION_MESSAGE,
              }],
              isError: true,
            };
          }

          try {
            const mailModule = await loadModule('mail');
            
            switch (args.operation) {
              case "unread": {
                let emails;
                if (args.account && args.mailbox) {
                  // Specific account + mailbox: use listMessages with unreadOnly
                  emails = await mailModule.listMessages(args.account, args.mailbox, {
                    limit: args.limit || 10,
                    unreadOnly: true,
                    includeHeaders: args.includeHeaders,
                    headerFilter: args.headerFilter,
                  });
                } else {
                  // All accounts or specific account: single JXA call with .whose({readStatus: false})
                  emails = await mailModule.getUnreadMails(
                    args.limit,
                    args.includeHeaders,
                    args.headerFilter,
                    args.account,
                  );
                }
                
                let textContent = "";
                if (emails.length > 0) {
                  if (args.includeHeaders) {
                    // Detailed format when headers are requested
                    textContent = emails.map((email: any, index: number) => {
                      let msgText = `=== Message ${index + 1} ===\n`;
                      msgText += `From: ${email.sender}\n`;
                      msgText += `Date: ${email.dateSent}\n`;
                      msgText += `Subject: ${email.subject}\n`;
                      msgText += `Mailbox: ${email.mailbox}\n`;
                      
                      if (email.messageLink) {
                        msgText += `Link: ${email.messageLink}\n`;
                      }
                      
                      if (email.content) {
                        msgText += `\nContent:\n${email.content}\n`;
                      }
                      
                      if (args.includeHeaders && email.headers) {
                        msgText += `\nHeaders:\n${email.headers}\n`;
                      }
                      
                      return msgText;
                    }).join("\n\n");
                  } else {
                    // Simple format
                    textContent = `Found ${emails.length} unread email(s)${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? ` and mailbox "${args.mailbox}"` : ''}:\n\n` +
                      emails.map((email: any) => 
                        `[${email.dateSent}] From: ${email.sender}\nMailbox: ${email.mailbox}\nSubject: ${email.subject}\n${email.content.substring(0, 500)}${email.content.length > 500 ? '...' : ''}`
                      ).join("\n\n");
                  }
                } else {
                  textContent = `No unread emails found${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? ` and mailbox "${args.mailbox}"` : ''}`;
                }
                
                return {
                  content: [{ type: "text", text: textContent }],
                  emails,
                  isError: false
                };
              }

              case "latest": {
                let emails;
                const limit = args.limit || 10;
                if (args.account && args.mailbox) {
                  emails = await mailModule.listMessages(args.account, args.mailbox, {
                    limit,
                    includeHeaders: args.includeHeaders,
                    headerFilter: args.headerFilter,
                  });
                } else if (args.account) {
                  const mailboxes = await mailModule.getMailboxesForAccount(args.account);
                  emails = [];
                  for (const mbName of mailboxes) {
                    if (emails.length >= limit) break;
                    const msgs = await mailModule.listMessages(args.account, mbName, {
                      limit: limit - emails.length,
                      includeHeaders: args.includeHeaders,
                      headerFilter: args.headerFilter,
                    });
                    emails.push(...msgs);
                  }
                } else {
                  // No account specified — get first account automatically
                  const accounts = await mailModule.getAccounts();
                  if (accounts.length === 0) {
                    return {
                      content: [{ type: "text", text: "No mail accounts found" }],
                      isError: true,
                    };
                  }
                  const defaultAccount = accounts[0];
                  const mailboxes = await mailModule.getMailboxesForAccount(defaultAccount);
                  emails = [];
                  for (const mbName of mailboxes) {
                    if (emails.length >= limit) break;
                    const msgs = await mailModule.listMessages(defaultAccount, mbName, {
                      limit: limit - emails.length,
                      includeHeaders: args.includeHeaders,
                      headerFilter: args.headerFilter,
                    });
                    emails.push(...msgs);
                  }
                }

                let textContent = "";
                if (emails.length > 0) {
                  textContent = `Found ${emails.length} latest email(s)${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? `, mailbox "${args.mailbox}"` : ''}:\n\n` +
                    emails.map((email: any, index: number) => {
                      let msgText = `=== Message ${index + 1} ===\n`;
                      msgText += `From: ${email.sender}\n`;
                      msgText += `Date: ${email.dateSent}\n`;
                      msgText += `Subject: ${email.subject}\n`;
                      msgText += `Read: ${email.isRead ? 'Yes' : 'No'}\n`;
                      msgText += `Mailbox: ${email.mailbox}\n`;
                      if (email.messageLink) {
                        msgText += `Link: ${email.messageLink}\n`;
                      }
                      if (email.content) {
                        msgText += `\nContent:\n${email.content}\n`;
                      }
                      if (args.includeHeaders && email.headers) {
                        msgText += `\nHeaders:\n${email.headers}\n`;
                      }
                      return msgText;
                    }).join("\n\n");
                } else {
                  textContent = `No emails found${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? `, mailbox "${args.mailbox}"` : ''}`;
                }

                return {
                  content: [{ type: "text", text: textContent }],
                  emails,
                  isError: false,
                };
              }

              case "search": {
                if (!args.searchTerm) {
                  throw new Error("Search term is required for search operation");
                }
                const emails = await mailModule.searchMails(args.searchTerm, args.limit, args.includeHeaders, args.headerFilter, args.timeoutMs);
                
                let textContent = "";
                if (emails.length > 0) {
                  if (args.includeHeaders) {
                    // Detailed format when headers are requested
                    textContent = emails.map((email: any, index: number) => {
                      let msgText = `=== Message ${index + 1} ===\n`;
                      msgText += `From: ${email.sender}\n`;
                      msgText += `Date: ${email.dateSent}\n`;
                      msgText += `Subject: ${email.subject}\n`;
                      msgText += `Read: ${email.isRead ? 'Yes' : 'No'}\n`;
                      msgText += `Mailbox: ${email.mailbox}\n`;
                      
                      if (email.messageLink) {
                        msgText += `Link: ${email.messageLink}\n`;
                      }
                      
                      if (email.content) {
                        msgText += `\nContent:\n${email.content}\n`;
                      }
                      
                      if (args.includeHeaders && email.headers) {
                        msgText += `\nHeaders:\n${email.headers}\n`;
                      }
                      
                      return msgText;
                    }).join("\n\n");
                  } else {
                    // Simple format
                    textContent = `Found ${emails.length} email(s) for "${args.searchTerm}"${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? ` and mailbox "${args.mailbox}"` : ''}:\n\n` +
                      emails.map((email: any) => 
                        `[${email.dateSent}] From: ${email.sender}\nMailbox: ${email.mailbox}\nSubject: ${email.subject}\n${email.content.substring(0, 200)}${email.content.length > 200 ? '...' : ''}`
                      ).join("\n\n");
                  }
                } else {
                  textContent = `No emails found for "${args.searchTerm}"${args.account ? ` in account "${args.account}"` : ''}${args.mailbox ? ` and mailbox "${args.mailbox}"` : ''}`;
                }
                
                return {
                  content: [{ type: "text", text: textContent }],
                  emails,
                  isError: false
                };
              }

              case "send": {
                if (!args.to || !args.subject || !args.body) {
                  throw new Error("Recipient (to), subject, and body are required for send operation");
                }
                const result = await mailModule.sendMail(args.to, args.subject, args.body, args.cc, args.bcc);
                return {
                  content: [{ type: "text", text: result }],
                  isError: false
                };
              }

              case "mailboxes": {
                if (args.account) {
                  const mailboxes = await mailModule.getMailboxesForAccount(args.account);
                  return {
                    content: [{ 
                      type: "text", 
                      text: mailboxes.length > 0 ? 
                        `Found ${mailboxes.length} mailboxes for account "${args.account}":\n\n${mailboxes.join("\n")}` :
                        `No mailboxes found for account "${args.account}". Make sure the account name is correct.`
                    }],
                    isError: false
                  };
                } else {
                  const mailboxes = await mailModule.getMailboxes();
                  return {
                    content: [{ 
                      type: "text", 
                      text: mailboxes.length > 0 ? 
                        `Found ${mailboxes.length} mailboxes:\n\n${mailboxes.join("\n")}` :
                        "No mailboxes found. Make sure Mail app is running and properly configured."
                    }],
                    isError: false
                  };
                }
              }

              case "accounts": {
                const accounts = await mailModule.getAccounts();
                return {
                  content: [{
                    type: "text",
                    text: accounts.length > 0 ?
                      `Found ${accounts.length} email accounts:\n\n${accounts.join("\n")}` :
                      "No email accounts found. Make sure Mail app is configured with at least one account."
                  }],
                  isError: false
                };
              }

              case "accountSummaries": {
                const summaries = await mailModule.getAccountSummaries();
                const formatted = summaries.map(acc =>
                  `${acc.name} (${acc.type}) - ${acc.enabled ? "enabled" : "disabled"}`
                ).join("\n");
                return {
                  content: [{
                    type: "text",
                    text: summaries.length > 0 ?
                      `Accounts:\n\n${formatted}` :
                      "No accounts found."
                  }],
                  accounts: summaries,
                  isError: false
                };
              }

              case "accountDetails": {
                const details = await mailModule.getAccountDetails(args.account!);
                if (!details) {
                  return { content: [{ type: "text", text: `Account '${args.account}' not found` }], isError: true };
                }
                const text = `Account: ${details.name}\nType: ${details.type}\nServer: ${details.server}:${details.port}\nSSL: ${details.usesSSL}\nAddresses: ${details.addresses.join(", ")}`;
                return {
                  content: [{ type: "text", text }],
                  account: details,
                  isError: false
                };
              }

              case "mailboxTree": {
                const tree = await mailModule.getAccountMailboxTree(args.account!, {
                  mailboxCounts: args.mailboxCounts,
                  mailboxStructure: args.mailboxStructure,
                  timeoutMs: args.timeoutMs,
                });
                const formatTree = (boxes: any[], indent = 0): string =>
                  boxes.map(b => {
                    const unread = b.directUnreadCount ?? b.unreadCount;
                    const total = b.directMessageCount ?? b.totalCount;
                    const childCount = b.directChildCount ?? (Array.isArray(b.children) && b.children.length > 0 ? b.children.length : "?");
                    const label = b.path && b.path !== b.name ? `${b.name} [${b.path}]` : b.name;
                    const countText = unread === null && total === null ? "counts: skipped" : `${unread ?? "?"}/${total ?? "?"}`;
                    return `${" ".repeat(indent)}- ${label} (${countText}, children: ${childCount})\n${formatTree(b.children ?? [], indent + 2)}`;
                  }).join("");
                return {
                  content: [{ type: "text", text: formatTree(tree).trim() }],
                  mailboxes: tree,
                  isError: false
                };
              }

              case "mailboxProps": {
                const info = await mailModule.getMailboxProperties(args.account!, args.mailbox!, {
                  mailboxCounts: args.mailboxCounts,
                  timeoutMs: args.timeoutMs,
                });
                if (!info) {
                  return { content: [{ type: "text", text: `Mailbox '${args.mailbox}' not found` }], isError: true };
                }
                const countText = info.unreadCount === null && info.totalCount === null
                  ? "counts skipped"
                  : `${info.unreadCount ?? "?"} unread of ${info.totalCount ?? "?"}`;
                const text = `${info.name}: ${countText}, children: ${info.directChildCount}`;
                return { content: [{ type: "text", text }], mailbox: info, isError: false };
              }

              case "messages": {
                if (!args.account || !args.mailbox) {
                  throw new Error("Account and mailbox are required for messages operation");
                }
                const opts = {
                  limit: args.limit,
                  unreadOnly: args.unreadOnly,
                  startDate: args.startDate,
                  endDate: args.endDate,
                  includeAttachments: args.includeAttachments,
                  includeHeaders: args.includeHeaders,
                  headerFilter: args.headerFilter,
                  timeoutMs: args.timeoutMs,
                };
                const messages = await mailModule.listMessages(args.account, args.mailbox, opts);
                
                let textContent = "";
                if (messages.length > 0) {
                  if (args.includeHeaders || args.includeAttachments) {
                    // Detailed format when headers or attachments are requested
                    textContent = messages.map((m, index) => {
                      let msgText = `=== Message ${index + 1} ===\n`;
                      msgText += `From: ${m.sender}\n`;
                      msgText += `Date: ${m.dateSent}\n`;
                      msgText += `Subject: ${m.subject}\n`;
                      msgText += `Read: ${m.isRead ? 'Yes' : 'No'}\n`;
                      msgText += `Mailbox: ${m.mailbox}\n`;
                      
                      if (m.messageLink) {
                        msgText += `Link: ${m.messageLink}\n`;
                      }
                      
                      if (m.content) {
                        msgText += `\nContent:\n${m.content}\n`;
                      }
                      
                      if (args.includeAttachments && m.attachments && m.attachments.length > 0) {
                        msgText += `\nAttachments (${m.attachments.length}):\n`;
                        m.attachments.forEach(att => {
                          msgText += `  - ${att.name} (${att.mimeType}, ${att.fileSize} bytes)\n`;
                        });
                      }
                      
                      if (args.includeHeaders && m.headers) {
                        msgText += `\nHeaders:\n${m.headers}\n`;
                      }
                      
                      return msgText;
                    }).join("\n\n");
                  } else {
                    // Simple format for regular listing
                    textContent = messages.map(m => `[${m.dateSent}] ${m.sender}: ${m.subject}`).join("\n");
                  }
                } else {
                  textContent = "No messages found";
                }
                
                return {
                  content: [{
                    type: "text",
                    text: textContent
                  }],
                  structuredContent: { messages },
                  isError: false
                };
              }

              case "messageMetadata": {
                if (!args.account || !args.mailbox) {
                  throw new Error("Account and mailbox are required for messageMetadata operation");
                }
                const opts = {
                  limit: args.limit,
                  unreadOnly: args.unreadOnly,
                  startDate: args.startDate,
                  endDate: args.endDate,
                  includeAttachmentNames: args.includeAttachmentNames,
                  includeHeaders: args.includeHeaders,
                  headerFilter: args.headerFilter,
                  sort: args.sort,
                  cursor: args.cursor,
                  timeoutMs: args.timeoutMs,
                };
                const page = await mailModule.listMessageMetadata(args.account, args.mailbox, opts);
                const messages = page.messages;
                const pageInfo = page.pageInfo;

                const metadataText = messages.length > 0
                  ? messages.map((m, index) => {
                    let msgText = `=== Message ${index + 1} ===\n`;
                    msgText += `From: ${m.sender}\n`;
                    msgText += `Date: ${m.dateSent}\n`;
                    msgText += `Subject: ${m.subject}\n`;
                    msgText += `Read: ${m.isRead ? "Yes" : "No"}\n`;
                    if (m.flagColor !== undefined) {
                      msgText += `Flag: ${m.flagColor} (${m.flagIndex ?? -1})\n`;
                    }
                    msgText += `Mailbox: ${m.mailbox}\n`;
                    if (m.messageReference) {
                      msgText += `Reference: mailObjectId=${m.messageReference.mailObjectId}`;
                      if (m.messageReference.messageId) {
                        msgText += ` messageId=${m.messageReference.messageId}`;
                      }
                      msgText += "\n";
                    }
                    if (m.messageLink) {
                      msgText += `Link: ${m.messageLink}\n`;
                    }
                    if (args.includeAttachmentNames && m.attachmentNames) {
                      msgText += `Attachments (${m.attachmentCount ?? m.attachmentNames.length}): ${m.attachmentNames.join(", ") || "none"}\n`;
                    }
                    return msgText;
                  }).join("\n")
                  : "No messages found";
                const nextCursorText = pageInfo.nextCursor
                  ? `\nNext Cursor: ${JSON.stringify(pageInfo.nextCursor)}`
                  : "";
                const textContent =
                  `Page: returned=${pageInfo.returnedCount} scanned=${pageInfo.scannedCount} hasMore=${pageInfo.hasMore} sort=${pageInfo.sort}${nextCursorText}\n\n${metadataText}`;

                return {
                  content: [{ type: "text", text: textContent }],
                  structuredContent: { messages, pageInfo },
                  isError: false
                };
              }

              case "searchMetadata": {
                if (!args.account || !args.mailbox || !args.searchTerm || !args.startDate || !args.endDate) {
                  throw new Error("Account, mailbox, searchTerm, startDate, and endDate are required for searchMetadata operation");
                }
                const opts = {
                  limit: args.limit,
                  unreadOnly: args.unreadOnly,
                  startDate: args.startDate,
                  endDate: args.endDate,
                  includeAttachmentNames: args.includeAttachmentNames,
                  includeHeaders: args.includeHeaders,
                  headerFilter: args.headerFilter,
                  sort: args.sort,
                  cursor: args.cursor,
                  searchFields: args.searchFields,
                  timeoutMs: args.timeoutMs,
                };
                const page = await mailModule.searchMessageMetadata(args.account, args.mailbox, args.searchTerm, opts);
                const messages = page.messages;
                const pageInfo = page.pageInfo;

                const metadataText = messages.length > 0
                  ? messages.map((m, index) => {
                    let msgText = `=== Message ${index + 1} ===\n`;
                    msgText += `From: ${m.sender}\n`;
                    msgText += `Date: ${m.dateSent}\n`;
                    msgText += `Subject: ${m.subject}\n`;
                    msgText += `Read: ${m.isRead ? "Yes" : "No"}\n`;
                    if (m.flagColor !== undefined) {
                      msgText += `Flag: ${m.flagColor} (${m.flagIndex ?? -1})\n`;
                    }
                    msgText += `Mailbox: ${m.mailbox}\n`;
                    if (m.messageReference) {
                      msgText += `Reference: mailObjectId=${m.messageReference.mailObjectId}`;
                      if (m.messageReference.messageId) {
                        msgText += ` messageId=${m.messageReference.messageId}`;
                      }
                      msgText += "\n";
                    }
                    if (m.messageLink) {
                      msgText += `Link: ${m.messageLink}\n`;
                    }
                    if (args.includeAttachmentNames && m.attachmentNames) {
                      msgText += `Attachments (${m.attachmentCount ?? m.attachmentNames.length}): ${m.attachmentNames.join(", ") || "none"}\n`;
                    }
                    return msgText;
                  }).join("\n")
                  : "No messages found";
                const nextCursorText = pageInfo.nextCursor
                  ? `\nNext Cursor: ${JSON.stringify(pageInfo.nextCursor)}`
                  : "";
                const textContent =
                  `Search: ${args.searchTerm} fields=${(pageInfo.searchFields ?? []).join(",")}\n` +
                  `Page: returned=${pageInfo.returnedCount} scanned=${pageInfo.scannedCount} hasMore=${pageInfo.hasMore} sort=${pageInfo.sort}${nextCursorText}\n\n${metadataText}`;

                return {
                  content: [{ type: "text", text: textContent }],
                  structuredContent: { messages, pageInfo },
                  isError: false
                };
              }

              case "setMessageFlag": {
                if (!args.account || !args.mailbox || !args.mailObjectId || !args.flagColor) {
                  throw new Error("Account, mailbox, mailObjectId, and flagColor are required for setMessageFlag operation");
                }

                const result = await mailModule.setMessageFlag(
                  args.account,
                  args.mailbox,
                  args.mailObjectId,
                  args.flagColor,
                  { timeoutMs: args.timeoutMs },
                );
                const text =
                  `Message ${result.current.mailObjectId} flag: ` +
                  `${result.previous.flagColor} (${result.previous.flagIndex}) -> ` +
                  `${result.current.flagColor} (${result.current.flagIndex})\n` +
                  `Subject: ${result.current.subject}\n` +
                  `Mailbox: ${result.current.mailboxPath}`;

                return {
                  content: [{ type: "text", text }],
                  messageFlag: result,
                  isError: false
                };
              }

              case "exportMessageArtifacts": {
                if (!args.account || !args.mailbox || !args.mailObjectId) {
                  throw new Error("Account, mailbox, and mailObjectId are required for exportMessageArtifacts operation");
                }

                const result = await mailModule.exportMessageArtifacts(
                  args.account,
                  args.mailbox,
                  args.mailObjectId,
                  {
                    exportDirectory: args.exportDirectory,
                    includeMessageSource: args.includeMessageSource,
                    includeAttachments: args.includeAttachments,
                    dryRun: args.dryRun,
                    timeoutMs: args.timeoutMs,
                  },
                );
                const messageStatus = result.messageFile
                  ? `message=${result.messageFile.skipped ? "skipped" : result.messageFile.path}`
                  : "message=not requested";
                const text =
                  `Export directory: ${result.exportDirectory}\n` +
                  `Dry run: ${result.dryRun ? "yes" : "no"}\n` +
                  `Subject: ${result.messageReference.subject}\n` +
                  `${messageStatus}\n` +
                  `Attachments exported: ${result.attachments.length}\n` +
                  `Attachments skipped: ${result.skippedAttachments.length}`;

                return {
                  content: [{ type: "text", text }],
                  exportResult: result,
                  isError: false
                };
              }

              case "moveMessage": {
                if (!args.account || !args.mailbox || !args.mailObjectId || !args.targetMailbox) {
                  throw new Error("Account, mailbox, mailObjectId, and targetMailbox are required for moveMessage operation");
                }

                const result = await mailModule.moveMessage(
                  args.account,
                  args.mailbox,
                  args.mailObjectId,
                  args.targetMailbox,
                  {
                    dryRun: args.dryRun,
                    timeoutMs: args.timeoutMs,
                  },
                );
                const text =
                  `Message ${result.messageReference.mailObjectId} ` +
                  `${result.dryRun ? "would move" : "moved"}: ` +
                  `${result.sourceMailbox} -> ${result.targetMailbox}\n` +
                  `Subject: ${result.messageReference.subject}`;

                return {
                  content: [{ type: "text", text }],
                  moveResult: result,
                  isError: false
                };
              }

              default:
                throw new Error(`Unknown operation: ${args.operation}`);
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error with mail operation: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        case "reminders": {
          if (!isRemindersArgs(args)) {
            throw new Error("Invalid arguments for reminders tool");
          }

          try {
            const remindersModule = await loadModule('reminders');
            
            const { operation } = args;

            if (operation === "list") {
              if (args.listName) {
                // List reminders from a specific list
                const reminders = await remindersModule.getAllReminders(args.listName);
                return {
                  content: [{
                    type: "text",
                    text: reminders.length > 0
                      ? `Found ${reminders.length} reminders in "${args.listName}":\n${reminders.map(r =>
                          `- ${r.name}${r.completed ? ' ✓' : ''}${r.dueDate ? ` (due: ${new Date(r.dueDate).toLocaleDateString()})` : ''}`
                        ).join("\n")}`
                      : `No reminders found in "${args.listName}".`
                  }],
                  reminders,
                  isError: false
                };
              }

              // List all reminder lists (not all reminders — that's too slow with 200+ reminders)
              const lists = await remindersModule.getAllLists();
              return {
                content: [{
                  type: "text",
                  text: lists.length > 0
                    ? `Found ${lists.length} reminder lists:\n${lists.map(l => `- ${l.name} (ID: ${l.id})`).join("\n")}\n\nUse list with listName to see reminders in a specific list.`
                    : "No reminder lists found."
                }],
                lists,
                isError: false
              };
            }
            else if (operation === "search") {
              // Search for reminders
              const { searchText } = args;
              const results = await remindersModule.searchReminders(searchText!);
              return {
                content: [{
                  type: "text",
                  text: results.length > 0 
                    ? `Found ${results.length} reminders matching "${searchText}".` 
                    : `No reminders found matching "${searchText}".`
                }],
                reminders: results,
                isError: false
              };
            } 
            else if (operation === "open") {
              // Open a reminder
              const { searchText } = args;
              const result = await remindersModule.openReminder(searchText!);
              return {
                content: [{
                  type: "text",
                  text: result.success 
                    ? `Opened Reminders app. Found reminder: ${result.reminder?.name}` 
                    : result.message
                }],
                ...result,
                isError: !result.success
              };
            } 
            else if (operation === "create") {
              // Create a reminder
              const { name, listName, notes, dueDate } = args;
              const result = await remindersModule.createReminder(name!, listName, notes, dueDate);
              return {
                content: [{
                  type: "text",
                  text: `Created reminder "${result.name}" ${listName ? `in list "${listName}"` : ''}.`
                }],
                success: true,
                reminder: result,
                isError: false
              };
            }
            else if (operation === "listById") {
              // Get reminders from a specific list by ID
              const { listId, props } = args;
              const results = await remindersModule.getRemindersFromListById(listId!, props);
              return {
                content: [{
                  type: "text",
                  text: results.length > 0 
                    ? `Found ${results.length} reminders in list with ID "${listId}".` 
                    : `No reminders found in list with ID "${listId}".`
                }],
                reminders: results,
                isError: false
              };
            }

            return {
              content: [{
                type: "text",
                text: "Unknown operation"
              }],
              isError: true
            };
          } catch (error) {
            console.error("Error in reminders tool:", error);
            return {
              content: [{
                type: "text",
                text: `Error in reminders tool: ${error}`
              }],
              isError: true
            };
          }
        }

        case "webSearch": {
          if (!isWebSearchArgs(args)) {
            throw new Error("Invalid arguments for web search tool");
          }

          const webSearchModule = await loadModule('webSearch');
          const result = await webSearchModule.webSearch(args.query);
          return {
            content: [{
              type: "text",
              text: result.results.length > 0 ? 
                `Found ${result.results.length} results for "${args.query}". ${result.results.map(r => `[${r.displayUrl}] ${r.title} - ${r.snippet} \n content: ${r.content}`).join("\n")}` : 
                `No results found for "${args.query}".`
            }],
            isError: false
          };
        }

        case "calendar": {
          if (!isCalendarArgs(args)) {
            throw new Error("Invalid arguments for calendar tool");
          }
          
          try {
            const calendarModule = await loadModule("calendar");
            const { operation } = args;
            
            
            switch (operation) {
              case "search": {
                const { searchText, limit, fromDate, toDate, calendarName } = args;
                const events = await calendarModule.searchEvents(searchText!, limit, fromDate, toDate, calendarName);
                
                return {
                  content: [{
                    type: "text",
                    text: events.length > 0 ? 
                      `Found ${events.length} events matching "${searchText}":\n\n${events.map(event => 
                        `${event.title} (${new Date(event.startDate!).toLocaleString()} - ${new Date(event.endDate!).toLocaleString()})\n` +
                        `Location: ${event.location || 'Not specified'}\n` +
                        `Calendar: ${event.calendarName}\n` +
                        `ID: ${event.id}\n` +
                        `${event.notes ? `Notes: ${event.notes}\n` : ''}`
                      ).join("\n\n")}` : 
                      `No events found matching "${searchText}".`
                  }],
                  isError: false
                };
              }
              
              case "open": {
                const { eventId } = args;
                const result = await calendarModule.openEvent(eventId!);
                
                return {
                  content: [{
                    type: "text",
                    text: result.success ? 
                      result.message : 
                      `Error opening event: ${result.message}`
                  }],
                  isError: !result.success
                };
              }
              
              case "list": {
                const { limit, fromDate, toDate, calendarName } = args;
                const events = await calendarModule.getEvents(limit, fromDate, toDate, calendarName);
                
                const startDateText = fromDate ? new Date(fromDate).toLocaleDateString() : 'today';
                const endDateText = toDate ? new Date(toDate).toLocaleDateString() : 'next 7 days';
                
                return {
                  content: [{
                    type: "text",
                    text: events.length > 0 ? 
                      `Found ${events.length} events from ${startDateText} to ${endDateText}:\n\n${events.map(event => 
                        `${event.title} (${new Date(event.startDate!).toLocaleString()} - ${new Date(event.endDate!).toLocaleString()})\n` +
                        `Location: ${event.location || 'Not specified'}\n` +
                        `Calendar: ${event.calendarName}\n` +
                        `ID: ${event.id}`
                      ).join("\n\n")}` : 
                      `No events found from ${startDateText} to ${endDateText}.`
                  }],
                  isError: false
                };
              }
              
              case "create": {
                const { title, startDate, endDate, location, notes, isAllDay, calendarName } = args;
                const result = await calendarModule.createEvent(title!, startDate!, endDate!, location, notes, isAllDay, calendarName);
                return {
                  content: [{
                    type: "text",
                    text: result.success ? 
                      `${result.message} Event scheduled from ${new Date(startDate!).toLocaleString()} to ${new Date(endDate!).toLocaleString()}${result.eventId ? `\nEvent ID: ${result.eventId}` : ''}` : 
                      `Error creating event: ${result.message}`
                  }],
                  isError: !result.success
                };
              }
              
              default:
                throw new Error(`Unknown calendar operation: ${operation}`);
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error in calendar tool: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }
        
        case "maps": {
          if (!isMapsArgs(args)) {
            throw new Error("Invalid arguments for maps tool");
          }
          
          try {
            const mapsModule = await loadModule("maps");
            const { operation } = args;
            
            switch (operation) {
              case "search": {
                const { query, limit } = args;
                if (!query) {
                  throw new Error("Search query is required for search operation");
                }
                
                const result = await mapsModule.searchLocations(query, limit);
                
                return {
                  content: [{
                    type: "text",
                    text: result.success ? 
                      `${result.message}\n\n${result.locations.map(location => 
                        `Name: ${location.name}\n` +
                        `Address: ${location.address}\n` +
                        `${location.latitude && location.longitude ? `Coordinates: ${location.latitude}, ${location.longitude}\n` : ''}`
                      ).join("\n\n")}` : 
                      `${result.message}`
                  }],
                  isError: !result.success
                };
              }
              
              case "save": {
                const { name, address } = args;
                if (!name || !address) {
                  throw new Error("Name and address are required for save operation");
                }
                
                const result = await mapsModule.saveLocation(name, address);
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              case "pin": {
                const { name, address } = args;
                if (!name || !address) {
                  throw new Error("Name and address are required for pin operation");
                }
                
                const result = await mapsModule.dropPin(name, address);
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              case "directions": {
                const { fromAddress, toAddress, transportType } = args;
                if (!fromAddress || !toAddress) {
                  throw new Error("From and to addresses are required for directions operation");
                }
                
                const result = await mapsModule.getDirections(fromAddress, toAddress, transportType as 'driving' | 'walking' | 'transit');
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              case "listGuides": {
                const result = await mapsModule.listGuides();
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              case "addToGuide": {
                const { address, guideName } = args;
                if (!address || !guideName) {
                  throw new Error("Address and guideName are required for addToGuide operation");
                }
                
                const result = await mapsModule.addToGuide(address, guideName);
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              case "createGuide": {
                const { guideName } = args;
                if (!guideName) {
                  throw new Error("Guide name is required for createGuide operation");
                }
                
                const result = await mapsModule.createGuide(guideName);
                
                return {
                  content: [{
                    type: "text",
                    text: result.message
                  }],
                  isError: !result.success
                };
              }
              
              default:
                throw new Error(`Unknown maps operation: ${operation}`);
            }
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error in maps tool: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        case "photos": {
          if (!isPhotosArgs(args)) {
            throw new Error("Invalid arguments for photos tool");
          }

          try {
            const photosModule = await loadModule('photos');
            const { operation } = args;

            if (operation === "search") {
              const { query, limit } = args;
              if (!query) {
                throw new Error("Search query is required for search operation");
              }
              const result = await photosModule.searchPhotos(query, limit);
              return {
                content: [{ type: "text", text: result.message }],
                photos: result.photos,
                isError: !result.success,
              };
            } else if (operation === "open") {
              const { identifier } = args;
              if (!identifier) {
                throw new Error("Identifier is required for open operation");
              }
              const result = await photosModule.openPhoto(identifier);
              return {
                content: [{ type: "text", text: result.message }],
                isError: !result.success,
              };
            }

            throw new Error(`Unknown photos operation: ${operation}`);
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error in photos tool: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        case "music": {
          if (!isMusicArgs(args)) {
            throw new Error("Invalid arguments for music tool");
          }

          try {
            const musicModule = await loadModule('music');
            const { operation } = args;

            if (operation === "search") {
              const { query, limit } = args;
              if (!query) {
                throw new Error("Search query is required for search operation");
              }
              const result = await musicModule.searchSongs(query, limit);
              return {
                content: [{ type: "text", text: result.message }],
                tracks: result.tracks,
                isError: !result.success,
              };
            } else if (operation === "play") {
              const { identifier } = args;
              if (!identifier) {
                throw new Error("Identifier is required for play operation");
              }
              const result = await musicModule.playSong(identifier);
              return {
                content: [{ type: "text", text: result.message }],
                isError: !result.success,
              };
            }

            throw new Error(`Unknown music operation: ${operation}`);
          } catch (error) {
            return {
              content: [{
                type: "text",
                text: `Error in music tool: ${error instanceof Error ? error.message : String(error)}`
              }],
              isError: true
            };
          }
        }

        default:
          return {
            content: [{ type: "text", text: `Unknown tool: ${name}` }],
            isError: true,
          };
      }
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  });

  // Start the server transport
  console.error("Setting up MCP server transport...");

  (async () => {
    try {
      console.error("Initializing transport...");
      const transport = new StdioServerTransport();

      // Ensure stdout is only used for JSON messages
      console.error("Setting up stdout filter...");
      const originalStdoutWrite = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk: any, encoding?: any, callback?: any) => {
        // Only allow JSON messages to pass through
        if (typeof chunk === "string" && !chunk.startsWith("{")) {
          console.error("Filtering non-JSON stdout message");
          return true; // Silently skip non-JSON messages
        }
        return originalStdoutWrite(chunk, encoding, callback);
      };

      console.error("Connecting transport to server...");
      await server.connect(transport);
      console.error("Server connected successfully!");
    } catch (error) {
      console.error("Failed to initialize MCP server:", error);
      process.exit(1);
    }
  })();
}

// Helper functions for argument type checking
function isContactsArgs(args: unknown): args is {
  operation?: "search" | "create" | "update" | "delete";
  name?: string;
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  phones?: string | Array<{ label: string; value: string }>;
  emails?: string | Array<{ label: string; value: string }>;
  urls?: string | Array<{ label: string; value: string }>;
  organization?: string;
  jobTitle?: string;
  department?: string;
  birthday?: string;
  url?: string;
  address?: {
    street?: string;
    city?: string;
    zip?: string;
    state?: string;
    country?: string;
  };
  addresses?: Array<{
    label?: string;
    street?: string;
    city?: string;
    zip?: string;
    state?: string;
    country?: string;
  }>;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const a = args as Record<string, unknown>;

  if ("operation" in a && !["search", "create", "update", "delete"].includes(a.operation as string)) {
    return false;
  }

  const stringFields = ["name", "id", "firstName", "lastName", "email", "phone", "organization", "jobTitle", "department", "birthday", "url"];
  for (const field of stringFields) {
    if (field in a && typeof a[field] !== "string") {
      return false;
    }
  }

  // phones/emails/urls can be string or array
  for (const field of ["phones", "emails", "urls"]) {
    if (field in a && typeof a[field] !== "string" && !Array.isArray(a[field])) {
      return false;
    }
  }

  if ("address" in a && (typeof a.address !== "object" || a.address === null)) {
    return false;
  }

  if ("addresses" in a && !Array.isArray(a.addresses)) {
    return false;
  }

  return true;
}

function formatNoteForOutput(note: {
  id?: string;
  name?: string;
  title?: string;
  content?: string;
  plaintext?: string;
  body?: string;
  accountName?: string | null;
  folderName?: string | null;
  creationDate?: string | null;
  modificationDate?: string | null;
}): string {
  const lines = [
    `id: ${note.id ?? ""}`,
    `name: ${note.name ?? note.title ?? ""}`,
  ];

  if (note.accountName || note.folderName) {
    lines.push(`location: ${note.accountName ?? "unknown"}/${note.folderName ?? "unknown"}`);
  }
  if (note.creationDate) {
    lines.push(`creationDate: ${note.creationDate}`);
  }
  if (note.modificationDate) {
    lines.push(`modificationDate: ${note.modificationDate}`);
  }

  lines.push(`plaintext:\n${note.plaintext ?? note.content ?? ""}`);
  if (note.body !== undefined) {
    lines.push(`body:\n${note.body}`);
  }

  return lines.join("\n");
}

function isNotesArgs(args: unknown): args is {
  operation: "search" | "list" | "get" | "create" | "update" | "delete" | "accounts" | "folders";
  noteId?: string;
  searchText?: string;
  title?: string;
  body?: string;
  folderName?: string;
  accountName?: string;
  expectedName?: string;
  expectedPlaintextContains?: string;
  expectedModificationDate?: string;
  dryRun?: boolean;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as { operation?: unknown };
  if (typeof operation !== "string") {
    return false;
  }

  if (!["search", "list", "get", "create", "update", "delete", "accounts", "folders"].includes(operation)) {
    return false;
  }

  // Validate fields based on operation
  if (operation === "search") {
    const { searchText } = args as { searchText?: unknown };
    if (typeof searchText !== "string" || searchText === "") {
      return false;
    }
  }

  if (operation === "create") {
    const { title, body } = args as { title?: unknown, body?: unknown };
    if (typeof title !== "string" || title === "" ||
        typeof body !== "string") {
      return false;
    }
  }

  if (operation === "get" || operation === "update" || operation === "delete") {
    const { noteId } = args as { noteId?: unknown };
    if (typeof noteId !== "string" || noteId === "") {
      return false;
    }
  }

  if (operation === "update") {
    const { body } = args as { body?: unknown };
    if (typeof body !== "string") {
      return false;
    }
  }

  // Validate optional scope fields uniformly across all operations.
  const {
    folderName,
    accountName,
    expectedName,
    expectedPlaintextContains,
    expectedModificationDate,
    dryRun,
  } = args as {
    folderName?: unknown;
    accountName?: unknown;
    expectedName?: unknown;
    expectedPlaintextContains?: unknown;
    expectedModificationDate?: unknown;
    dryRun?: unknown;
  };
  if (folderName !== undefined && (typeof folderName !== "string" || folderName === "")) {
    return false;
  }
  if (accountName !== undefined && (typeof accountName !== "string" || accountName === "")) {
    return false;
  }
  if (expectedName !== undefined && typeof expectedName !== "string") {
    return false;
  }
  if (expectedPlaintextContains !== undefined && typeof expectedPlaintextContains !== "string") {
    return false;
  }
  if (expectedModificationDate !== undefined && typeof expectedModificationDate !== "string") {
    return false;
  }
  if (dryRun !== undefined && typeof dryRun !== "boolean") {
    return false;
  }

  return true;
}

function isMessagesArgs(args: unknown): args is {
  operation: "send" | "read" | "schedule" | "unread";
  phoneNumber?: string;
  message?: string;
  limit?: number;
  scheduledTime?: string;
  startDate?: string;
  endDate?: string;
} {
  if (typeof args !== "object" || args === null) return false;

  const { operation, phoneNumber, message, limit, scheduledTime, startDate, endDate } = args as any;

  if (!operation || !["send", "read", "schedule", "unread"].includes(operation)) {
    return false;
  }

  // Validate required fields based on operation
  switch (operation) {
    case "send":
    case "schedule":
      if (!phoneNumber || !message) return false;
      if (operation === "schedule" && !scheduledTime) return false;
      break;
    case "read":
      if (!phoneNumber) return false;
      break;
    case "unread":
      // No additional required fields
      break;
  }

  // Validate field types if present
  if (phoneNumber && typeof phoneNumber !== "string") return false;
  if (message && typeof message !== "string") return false;
  if (limit && typeof limit !== "number") return false;
  if (scheduledTime && typeof scheduledTime !== "string") return false;
  if (startDate && typeof startDate !== "string") return false;
  if (endDate && typeof endDate !== "string") return false;

  return true;
}

function isMailArgs(args: unknown): args is {
  operation:
    | "unread"
    | "latest"
    | "search"
    | "searchMetadata"
    | "setMessageFlag"
    | "exportMessageArtifacts"
    | "moveMessage"
    | "send"
    | "mailboxes"
    | "accounts"
    | "accountSummaries"
    | "accountDetails"
    | "mailboxTree"
    | "mailboxProps"
    | "messages"
    | "messageMetadata"
    | "createMailbox"
    | "deleteMailbox"
    | "renameMailbox"
    | "moveMailbox";
  account?: string;
  mailbox?: string;
  parentMailbox?: string;
  name?: string;
  newName?: string;
  targetParent?: string;
  targetMailbox?: string;
  limit?: number;
  unreadOnly?: boolean;
  startDate?: string;
  endDate?: string;
  searchTerm?: string;
  searchFields?: Array<"subject" | "sender" | "attachmentNames">;
  mailObjectId?: string;
  flagColor?: "none" | "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "gray";
  exportDirectory?: string;
  includeMessageSource?: boolean;
  dryRun?: boolean;
  to?: string;
  subject?: string;
  body?: string;
  cc?: string;
  bcc?: string;
  includeAttachments?: boolean;
  includeAttachmentNames?: boolean;
  includeHeaders?: boolean;
  headerFilter?: string[];
  mailboxCounts?: "none" | "unread" | "all";
  mailboxStructure?: "flat" | "nested";
  timeoutMs?: number;
  sort?: "dateSentAsc" | "dateSentDesc";
  cursor?: {
    dateSent: string;
    mailObjectId?: string;
  };
} {
  if (typeof args !== "object" || args === null) return false;

  const {
    operation,
    account,
    mailbox,
    parentMailbox,
    name,
    newName,
    targetParent,
    targetMailbox,
    limit,
    unreadOnly,
    startDate,
    endDate,
    searchTerm,
    searchFields,
    mailObjectId,
    flagColor,
    exportDirectory,
    includeMessageSource,
    dryRun,
    to,
    subject,
    body,
    cc,
    bcc,
    includeAttachments,
    includeAttachmentNames,
    includeHeaders,
    headerFilter,
    mailboxCounts,
    mailboxStructure,
    timeoutMs,
    sort,
    cursor,
  } = args as any;

  if (!operation || ![
    "unread",
    "latest",
    "search",
    "searchMetadata",
    "setMessageFlag",
    "exportMessageArtifacts",
    "moveMessage",
    "send",
    "mailboxes",
    "accounts",
    "accountSummaries",
    "accountDetails",
    "mailboxTree",
    "mailboxProps",
    "messages",
    "messageMetadata",
    "createMailbox",
    "deleteMailbox",
    "renameMailbox",
    "moveMailbox",
  ].includes(operation)) {
    return false;
  }
  
  // Validate required fields based on operation
  switch (operation) {
    case "search":
      if (!searchTerm || typeof searchTerm !== "string") return false;
      break;
    case "searchMetadata":
      if (!account || typeof account !== "string") return false;
      if (!mailbox || typeof mailbox !== "string") return false;
      if (!searchTerm || typeof searchTerm !== "string") return false;
      if (!startDate || typeof startDate !== "string") return false;
      if (!endDate || typeof endDate !== "string") return false;
      if (unreadOnly !== undefined && typeof unreadOnly !== "boolean") return false;
      if (includeAttachmentNames !== undefined && typeof includeAttachmentNames !== "boolean") return false;
      if (sort !== undefined && !["dateSentAsc", "dateSentDesc"].includes(sort)) return false;
      if (
        cursor !== undefined &&
        (
          typeof cursor !== "object" ||
          cursor === null ||
          typeof cursor.dateSent !== "string" ||
          (cursor.mailObjectId !== undefined && typeof cursor.mailObjectId !== "string")
        )
      ) return false;
      if (
        searchFields !== undefined &&
        (
          !Array.isArray(searchFields) ||
          !searchFields.every((field) => ["subject", "sender", "attachmentNames"].includes(field))
        )
      ) return false;
      break;
    case "setMessageFlag":
      if (!account || typeof account !== "string") return false;
      if (!mailbox || typeof mailbox !== "string") return false;
      if (!mailObjectId || typeof mailObjectId !== "string") return false;
      if (
        !flagColor ||
        typeof flagColor !== "string" ||
        !["none", "red", "orange", "yellow", "green", "blue", "purple", "gray"].includes(flagColor)
      ) return false;
      break;
    case "exportMessageArtifacts":
      if (!account || typeof account !== "string") return false;
      if (!mailbox || typeof mailbox !== "string") return false;
      if (!mailObjectId || typeof mailObjectId !== "string") return false;
      if (exportDirectory !== undefined && typeof exportDirectory !== "string") return false;
      if (includeMessageSource !== undefined && typeof includeMessageSource !== "boolean") return false;
      if (includeAttachments !== undefined && typeof includeAttachments !== "boolean") return false;
      if (dryRun !== undefined && typeof dryRun !== "boolean") return false;
      break;
    case "moveMessage":
      if (!account || typeof account !== "string") return false;
      if (!mailbox || typeof mailbox !== "string") return false;
      if (!mailObjectId || typeof mailObjectId !== "string") return false;
      if (!targetMailbox || typeof targetMailbox !== "string") return false;
      if (dryRun !== undefined && typeof dryRun !== "boolean") return false;
      break;
    case "send":
      if (!to || typeof to !== "string" ||
          !subject || typeof subject !== "string" ||
          !body || typeof body !== "string") return false;
      break;
    case "accountDetails":
      if (!account || typeof account !== "string") return false;
      break;
    case "mailboxTree":
      if (!account || typeof account !== "string") return false;
      if (mailboxCounts !== undefined && !["none", "unread", "all"].includes(mailboxCounts)) return false;
      if (mailboxStructure !== undefined && !["flat", "nested"].includes(mailboxStructure)) return false;
      if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs))) return false;
      break;
    case "mailboxProps":
      if (!account || typeof account !== "string" || !mailbox || typeof mailbox !== "string") return false;
      if (mailboxCounts !== undefined && !["none", "unread", "all"].includes(mailboxCounts)) return false;
      if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs))) return false;
      break;
    case "messages":
      if (!account || typeof account !== "string" || !mailbox || typeof mailbox !== "string") return false;
      if (startDate && typeof startDate !== "string") return false;
      if (endDate && typeof endDate !== "string") return false;
      if (unreadOnly !== undefined && typeof unreadOnly !== "boolean") return false;
      break;
    case "messageMetadata":
      if (!account || typeof account !== "string" || !mailbox || typeof mailbox !== "string") return false;
      if (startDate && typeof startDate !== "string") return false;
      if (endDate && typeof endDate !== "string") return false;
      if (unreadOnly !== undefined && typeof unreadOnly !== "boolean") return false;
      if (includeAttachmentNames !== undefined && typeof includeAttachmentNames !== "boolean") return false;
      if (sort !== undefined && !["dateSentAsc", "dateSentDesc"].includes(sort)) return false;
      if (
        cursor !== undefined &&
        (
          typeof cursor !== "object" ||
          cursor === null ||
          typeof cursor.dateSent !== "string" ||
          (cursor.mailObjectId !== undefined && typeof cursor.mailObjectId !== "string")
        )
      ) return false;
      break;
    case "createMailbox":
    case "deleteMailbox":
    case "renameMailbox":
    case "moveMailbox":
      // Legacy operation names are accepted so the handler can return a clear
      // unsupported response instead of a generic argument validation error.
      break;
    case "unread":
    case "mailboxes":
    case "accounts":
    case "accountSummaries":
      // No additional required fields
      break;
  }
  
  // Validate field types if present
  if (account && typeof account !== "string") return false;
  if (mailbox && typeof mailbox !== "string") return false;
  if (limit && typeof limit !== "number") return false;
  if (unreadOnly !== undefined && typeof unreadOnly !== "boolean") return false;
  if (startDate && typeof startDate !== "string") return false;
  if (endDate && typeof endDate !== "string") return false;
  if (cc && typeof cc !== "string") return false;
  if (bcc && typeof bcc !== "string") return false;
  if (includeAttachments !== undefined && typeof includeAttachments !== "boolean") return false;
  if (includeHeaders !== undefined && typeof includeHeaders !== "boolean") return false;
  if (headerFilter !== undefined && (!Array.isArray(headerFilter) || !headerFilter.every(h => typeof h === "string"))) return false;
  if (mailboxCounts !== undefined && !["none", "unread", "all"].includes(mailboxCounts)) return false;
  if (mailboxStructure !== undefined && !["flat", "nested"].includes(mailboxStructure)) return false;
  if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs))) return false;
  if (searchFields !== undefined && (!Array.isArray(searchFields) || !searchFields.every(field => ["subject", "sender", "attachmentNames"].includes(field)))) return false;
  if (mailObjectId !== undefined && typeof mailObjectId !== "string") return false;
  if (flagColor !== undefined && (typeof flagColor !== "string" || !["none", "red", "orange", "yellow", "green", "blue", "purple", "gray"].includes(flagColor))) return false;
  if (exportDirectory !== undefined && typeof exportDirectory !== "string") return false;
  if (includeMessageSource !== undefined && typeof includeMessageSource !== "boolean") return false;
  if (dryRun !== undefined && typeof dryRun !== "boolean") return false;
  if (sort !== undefined && !["dateSentAsc", "dateSentDesc"].includes(sort)) return false;
  if (parentMailbox && typeof parentMailbox !== "string") return false;
  if (name && typeof name !== "string") return false;
  if (newName && typeof newName !== "string") return false;
  if (targetParent && typeof targetParent !== "string") return false;
  if (targetMailbox && typeof targetMailbox !== "string") return false;
  
  return true;
}

function isRemindersArgs(args: unknown): args is {
  operation: "list" | "search" | "open" | "create" | "listById";
  searchText?: string;
  name?: string;
  listName?: string;
  listId?: string;
  props?: string[];
  notes?: string;
  dueDate?: string;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as any;
  if (typeof operation !== "string") {
    return false;
  }

  if (!["list", "search", "open", "create", "listById"].includes(operation)) {
    return false;
  }

  // For search and open operations, searchText is required
  if ((operation === "search" || operation === "open") && 
      (typeof (args as any).searchText !== "string" || (args as any).searchText === "")) {
    return false;
  }

  // For create operation, name is required
  if (operation === "create" && 
      (typeof (args as any).name !== "string" || (args as any).name === "")) {
    return false;
  }
  
  // For listById operation, listId is required
  if (operation === "listById" && 
      (typeof (args as any).listId !== "string" || (args as any).listId === "")) {
    return false;
  }

  return true;
}

function isWebSearchArgs(args: unknown): args is WebSearchArgs {
  return (
    typeof args === "object" &&
    args !== null &&
    typeof (args as WebSearchArgs).query === "string"
  );
}

function isCalendarArgs(args: unknown): args is {
  operation: "search" | "open" | "list" | "create";
  searchText?: string;
  eventId?: string;
  limit?: number;
  fromDate?: string;
  toDate?: string;
  title?: string;
  startDate?: string;
  endDate?: string;
  location?: string;
  notes?: string;
  isAllDay?: boolean;
  calendarName?: string;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as { operation?: unknown };
  if (typeof operation !== "string") {
    return false;
  }

  if (!["search", "open", "list", "create"].includes(operation)) {
    return false;
  }

  // Check that required parameters are present for each operation
  if (operation === "search") {
    const { searchText } = args as { searchText?: unknown };
    if (typeof searchText !== "string") {
      return false;
    }
  }

  if (operation === "open") {
    const { eventId } = args as { eventId?: unknown };
    if (typeof eventId !== "string") {
      return false;
    }
  }

  if (operation === "create") {
    const { title, startDate, endDate } = args as { 
      title?: unknown; 
      startDate?: unknown; 
      endDate?: unknown;
    };
    
    if (typeof title !== "string" || typeof startDate !== "string" || typeof endDate !== "string") {
      return false;
    }
  }

  return true;
}

function isMapsArgs(args: unknown): args is {
  operation: "search" | "save" | "directions" | "pin" | "listGuides" | "addToGuide" | "createGuide";
  query?: string;
  limit?: number;
  name?: string;
  address?: string;
  fromAddress?: string;
  toAddress?: string;
  transportType?: string;
  guideName?: string;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as { operation?: unknown };
  if (typeof operation !== "string") {
    return false;
  }

  if (!["search", "save", "directions", "pin", "listGuides", "addToGuide", "createGuide"].includes(operation)) {
    return false;
  }

  // Check that required parameters are present for each operation
  if (operation === "search") {
    const { query } = args as { query?: unknown };
    if (typeof query !== "string" || query === "") {
      return false;
    }
  }

  if (operation === "save" || operation === "pin") {
    const { name, address } = args as { name?: unknown; address?: unknown };
    if (typeof name !== "string" || name === "" || typeof address !== "string" || address === "") {
      return false;
    }
  }

  if (operation === "directions") {
    const { fromAddress, toAddress } = args as { fromAddress?: unknown; toAddress?: unknown };
    if (typeof fromAddress !== "string" || fromAddress === "" || typeof toAddress !== "string" || toAddress === "") {
      return false;
    }

    // Check transportType if provided
    const { transportType } = args as { transportType?: unknown };
    if (transportType !== undefined && 
        (typeof transportType !== "string" || !["driving", "walking", "transit"].includes(transportType))) {
      return false;
    }
  }
  
  if (operation === "createGuide") {
    const { guideName } = args as { guideName?: unknown };
    if (typeof guideName !== "string" || guideName === "") {
      return false;
    }
  }
  
  if (operation === "addToGuide") {
    const { address, guideName } = args as { address?: unknown; guideName?: unknown };
    if (typeof address !== "string" || address === "" || typeof guideName !== "string" || guideName === "") {
      return false;
    }
  }

  return true;
}

function isPhotosArgs(args: unknown): args is {
  operation: "search" | "open";
  query?: string;
  identifier?: string;
  limit?: number;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as { operation?: unknown };
  if (typeof operation !== "string" || !["search", "open"].includes(operation)) {
    return false;
  }

  if (operation === "search") {
    const { query } = args as { query?: unknown };
    if (typeof query !== "string" || query === "") {
      return false;
    }
  }

  if (operation === "open") {
    const { identifier } = args as { identifier?: unknown };
    if (typeof identifier !== "string" || identifier === "") {
      return false;
    }
  }

  const { limit } = args as { limit?: unknown };
  if (limit !== undefined && typeof limit !== "number") {
    return false;
  }

  return true;
}

function isMusicArgs(args: unknown): args is {
  operation: "search" | "play";
  query?: string;
  identifier?: string;
  limit?: number;
} {
  if (typeof args !== "object" || args === null) {
    return false;
  }

  const { operation } = args as { operation?: unknown };
  if (typeof operation !== "string" || !["search", "play"].includes(operation)) {
    return false;
  }

  if (operation === "search") {
    const { query } = args as { query?: unknown };
    if (typeof query !== "string" || query === "") {
      return false;
    }
  }

  if (operation === "play") {
    const { identifier } = args as { identifier?: unknown };
    if (typeof identifier !== "string" || identifier === "") {
      return false;
    }
  }

  const { limit } = args as { limit?: unknown };
  if (limit !== undefined && typeof limit !== "number") {
    return false;
  }

  return true;
}
