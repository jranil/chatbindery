# ChatBindery — Offline Chat Backup

Back up WhatsApp chats and available attachments to your computer. Search offline and export messages or contacts to CSV.

## Install or update

1. Extract the ZIP into a permanent directory or use the repository's `extension/` folder.
2. Open `chrome://extensions`, enable **Developer mode** and choose **Load unpacked**. Select the folder containing `manifest.json`. For an existing installation in the same folder, close the panel and click **Reload**.
3. Pin ChatBindery and open its side panel. Choose a private, non-synced folder for one account. Anyone with folder access can read the files.

If you used Dayfile, choose the existing **Dayfile Archive** folder. Its name and files stay in place. Use **Backup options → Rebuild offline HTML** once to update the saved pages. Old encrypted .dayfile and browser-only databases require the original application.

## Import a phone export

Use WhatsApp's **Export chat** option and include media if needed. Click **Import chat export** in the header and choose the ZIP or the text file and attachments together. Confirm the chat name, group setting and source date order. Use the same name and group setting on future imports to append. Phone imports stay separate from web captures.

## Back up from WhatsApp Web

1. Open [WhatsApp Web](https://web.whatsapp.com/) and select **Chats → All**. Clear search and keep the sidebar visible.
2. Click **Back up all**. Chrome asks for site access when you first use web backup or chat selection. Web capture opens chats and may mark them read or send read receipts. Switching tabs pauses capture. Return to the original tab to continue. Keep the extension panel open.
3. Click **Update backup** to check unread chats first. It reads each selected chat from the newest messages back to a saved message. **Stop** ends scanning and keeps completed writes. **Skip chat** applies to this run.
4. Review the run summary, gaps, attachments and oldest dates before clearing anything. A missing message or file on the web may still be available in a phone export.

Under **Backup options**, choose chats to include or exclude. Exclusions keep old history. New names are included by default. Check selections after renames or reordering. Announcement groups are skipped by default. A group may open briefly if only its header identifies it. Exclude unmarked groups manually. Use **Rescan older messages and files** for older edits, missing files or incomplete scans. Use **Attach file** to link a missing file manually.

## Read, export or move

- Open `index.html` in the archive to search offline. Each conversation has a transcript, `messages.json` and a `files/` directory when files are available. Copy the complete archive folder to migrate.
- The panel and HTML sort newest first by message time. Use **Sort results** or the column headings in the wide reader. Unknown dates appear last. ISO dates use `YYYY-MM-DD`. Use **WhatsApp date order** only for ambiguous source dates. To convert older HTML pages, use **Rebuild offline HTML**.
- **Export CSV** saves messages or contacts to your browser's download location. Open a chat, choose a tab or search first to export a subset. CSV includes every matching row, including those beyond **Show more**.
- CSV files use UTF-8 with a byte order mark, ISO timestamps and quoted cells. File paths are relative to the archive. Formula-like text, including leading plus signs, gets a protective apostrophe. Original text remains in JSON. Import phone columns as text in spreadsheets.
- Contacts come from direct chats and sender labels. For direct chats without a saved number, backup opens **Contact info** to read the displayed number. Turn this off in **Backup options**. Use a rescan to refresh saved numbers. Hidden numbers stay blank. Choose **Contacts with phone numbers** to export only numbered entries.

## Limits and privacy

Files are unencrypted. ChatBindery does not upload your data. Removing it or clearing WhatsApp leaves the archive and CSV downloads in place. See [Privacy](privacy.html).

This independent tool has no affiliation with WhatsApp or Meta. Automated access carries account risk. Follow [WhatsApp’s terms](https://www.whatsapp.com/legal/terms-of-service) and save only data you have permission to keep. Phone imports work without site access.

WhatsApp may omit older messages, locked chats, view-once items, reactions, calls, albums and media. Some images are previews. Voice notes and documents need an accessible file. A clean report cannot establish completeness. The backup cannot be restored into WhatsApp.

Copyright © 2026 ChatBindery contributors. Licensed under [GNU GPL version 3 only](https://www.gnu.org/licenses/gpl-3.0.html), without warranty. The distributed JavaScript is readable source. See LICENSE in the distribution or repository.
