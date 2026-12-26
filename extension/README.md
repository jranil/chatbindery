# ChatBindery 0.3.6 — WhatsApp backup and export guide

Save conversations from WhatsApp Web or [import a chat from your phone](#import-a-whatsapp-chat-from-your-phone). Both methods create a searchable folder on your computer.

## Install ChatBindery

1. Extract [ChatBindery.zip](https://github.com/jranil/chatbindery/releases/latest/download/ChatBindery.zip) into a permanent folder.
2. In Chrome 116 or later, open `chrome://extensions`, enable **Developer mode** and click **Load unpacked**.
3. Select the folder containing `manifest.json`. For a source checkout, select `extension/`.
4. Open ChatBindery from the toolbar. Choose a separate, private backup folder for each account.

## Update ChatBindery

Close the side panel and any ChatBindery tabs. Extract the new ZIP over the **extension folder**. Leave the backup folder in place. Click **Reload** on `chrome://extensions`, reopen ChatBindery and reconnect your archive.

Older `Dayfile Archive` folders still work. Run **Check files → Verify files** to record checksums. Use **Backup options → Rebuild offline HTML** to refresh older pages.

## Back up chats from WhatsApp Web

Open [WhatsApp Web](https://web.whatsapp.com/) and select **Chats → All**. Switching tabs pauses the scan. Opening chats can send read receipts. WhatsApp may restrict automated access.

| Action | What it saves |
| --- | --- |
| **Back up open chat** | The conversation on screen, including retries for missing files |
| **Choose chats** | Your selection for one run |
| **Back up all** | The current chat list and available archived chats |
| **Update backup** | New messages, visible edits and available files. Earlier messages stay in the archive. |

Use **Backup options → Default chats** to exclude conversations. ChatBindery skips recognized announcement groups by default. It may open one briefly to check the header.

Media downloads and phone number lookup are on by default. Numbers come from visible contact details in direct chats. Set **WhatsApp date order** for ambiguous input dates.

Updates check unread chats first and can skip chats with unchanged previews. Choose **Rescan older messages and files** to check earlier history.

### Back up photo albums

ChatBindery opens the photo viewer to download each picture. Leave it open during the scan. The archive keeps the photos in order with one caption. **Gaps** lists incomplete albums and previews.

If an earlier version saved only one photo, open the chat and choose **Back up open chat**. To check all chats, use **Backup options → Rescan older messages and files**. Once the album is indexed, **Retry missing files** targets individual photos.

### Resume an interrupted backup

**Stop** saves progress. **Skip chat** moves on. Reopen the same account and archive, then choose **Resume backup** or **Resume retry**. For a single-chat backup, reopen the original chat first.

During long scans, ChatBindery saves progress every 10 pages or 8 downloads. It checks new messages before returning to the saved position. If the saved message IDs have disappeared, it scans those pages again. **Start new** replaces the queue and keeps your history.

## Import a WhatsApp chat from your phone

1. In WhatsApp, use **Export chat**. Include media if needed.
2. Transfer the ZIP to your computer. In ChatBindery, click **Import chat export**. Select the ZIP or the text file and attachments together.
3. Confirm the name, group setting and date order. Click **Import**.

Reuse the name and group setting to update a phone import. Imports stay separate from web backups.

For a test, import the [sample chat ZIP](https://github.com/jranil/chatbindery/raw/refs/heads/main/tests/WhatsApp%20Chat%20with%20Test.zip) using **Day / Month / Year**. Expect three messages, two files and one missing attachment.

## Search the HTML archive

Open `ChatBindery Archive/index.html` in a browser. Search for a sender, phrase or filename. Each chat has a separate HTML page with links to saved files. Messages appear newest first. Dates use `YYYY-MM-DD`.

To move a backup, copy the entire folder so the links keep working.

## Read the JSON files

| File | Contents |
| --- | --- |
| `index.json` | Chat list, folder paths and totals |
| `contacts.json` | Names, available phone numbers, last activity and conversations |
| `Chats/…/messages.json` | Direct messages, dates, senders and file references |
| `Groups/…/messages.json` | Group messages and available sender names |

Attachments sit in `files/` beside each transcript. Edit a copy to avoid checksum errors.

## Export WhatsApp messages and contacts to CSV

Choose **Export → CSV**. Select **All messages**, **All contacts** or **Contacts with phone numbers**, then click **Download CSV**.

For one chat or filtered results, open the chat or search first, then choose that view under **Include**. CSV files use UTF-8. Message rows include file paths and attachment status.

## Open WhatsApp chats in Obsidian

1. Choose **Export → Obsidian folder → Export Obsidian folder** to export the whole archive.
2. In Obsidian, use **Open folder as vault** and select `ChatBindery Archive/Obsidian`. You can also copy the folder into an existing vault.
3. Open `ChatBindery.md`. Each conversation has a Markdown note organized by date. `Contacts.md` links to chats. `Attachments/` holds the media.

Export again to refresh the notes. ChatBindery preserves edited notes and lists their paths. Rename an edited note to generate a fresh copy. Keep `.chatbindery.json` in the original export folder. If you use a separate vault, copy the updated folder there again.

## Check files before clearing WhatsApp

Review **Gaps**, your oldest messages and important files. WhatsApp Web may omit history or offer only previews. You cannot restore this archive into WhatsApp.

**Check files → Verify files** checks saved attachments and transcripts offline. Verification cannot detect messages that WhatsApp never showed.

| Status | Meaning |
| --- | --- |
| Original | A downloaded file or a file you supplied |
| Preview | An image from WhatsApp Web, possibly at lower resolution |
| Not downloaded | A message has no saved attachment |
| Missing from disk | A previously saved file is absent |
| Corrupt | The file size or checksum changed |
| Unverified | No reference checksum is available |

For older attachments, ChatBindery checks the checksum prefix in the filename before recording the full checksum. The first check of an older transcript establishes a baseline. If a transcript fails verification, restore its `messages.json` from a trusted copy before updating.

**Retry missing files** checks affected chats still on WhatsApp Web. Your exclusions apply. Select **Try originals for messages with previews** to request full files. Repairs keep damaged copies on disk.

Use **Attach file** for a local copy. Automatic retries skip phone imports, manual files and view-once messages.

## Privacy and diagnostics

Anyone with folder access can read this unencrypted archive. Cloud or vault sync can upload copies. See the [privacy policy](https://github.com/jranil/chatbindery/blob/main/PRIVACY.md).

**Check files → Download diagnostics** saves counts, error codes and explanations. Review the report before sharing. Keep `last-run.json`, `resume.json`, transcripts and attachments private.
