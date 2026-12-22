# Release notes

## 0.3.5

- **Check files** verifies attachments and transcripts offline. Original files, previews, missing files and damaged copies have separate labels.
- **Resume backup** restores the interrupted selection, skips completed chats and checks for new messages before returning to the saved position.
- **Retry missing files** targets unresolved attachments. You can also request originals for saved previews.
- **Download diagnostics** saves error codes, explanations and counts without chat content or identifiers.

## 0.3.0

- Fixed document timeouts by using **Download** in the message menu when the file card does not save the original.
- Wait for active transfers and handle documents that need a second click. Photo previews stay labeled **Web image**.
- **Update backup** retries older document timeouts once. **Back up open chat** retries missing files in one conversation.
- Recognize JPEG, HEIC, HEIF and AVIF files when WhatsApp omits the file type.

## 0.2.0

- **Obsidian export** creates a portable folder with a linked index, contacts, chat and group notes, and local attachments. Repeat exports keep edited notes.
- **Back up open chat** saves one conversation. **Choose chats** selects several without changing your defaults.
- **Update backup** can skip complete chats with unchanged previews. It checks unread chats first.
- Voice notes, videos and PDFs now use the message’s Download action when needed. Offline HTML includes media players. Call records appear as text.
- **Export** now contains CSV and Obsidian. Existing archives and permissions carry over.

## 0.1.1

Improved incremental updates, Stop, announcement filtering, phone numbers and ISO date display.

## 0.1

First public release with local WhatsApp archives, offline HTML search and CSV export.
