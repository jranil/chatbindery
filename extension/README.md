# ChatBindery 0.3.0

Save WhatsApp conversations on your computer. The archive works offline.

## Install or update

1. Unzip `ChatBindery.zip` into a permanent folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`.
3. Open ChatBindery from the toolbar. Choose a private, local backup folder for one account.

For updates, replace the extension files in the same folder. Close the panel, click **Reload** in Chrome and reconnect your existing backup folder. Older **Dayfile Archive** folders still work. Use **Backup options → Rebuild offline HTML** to refresh older pages.

## Back up

Open WhatsApp Web and keep it visible. Switching tabs pauses the backup. **Stop** keeps completed chats. **Skip chat** moves on.

| Action | What it saves |
| --- | --- |
| Back up open chat | The conversation on screen, including retries for missing files |
| Choose chats | Your selection for this run |
| Back up all | Chats and groups in **Chats → All** and available archived chats |
| Update backup | New messages, visible edits and available files in your default selection |

Set **Default chats** under **Backup options**. ChatBindery skips recognized announcement groups by default. It may briefly open one to check its header.

The first update records a fingerprint of the dated preview. Later updates can skip complete chats with matching previews. Unread chats and recent or unclear previews still get checked. Use **Choose chats** to check specific conversations or **Rescan older messages and files** to check earlier history.

**Import from a phone** — Use WhatsApp’s **Export chat**. Include media if needed. Click **Import chat export** in ChatBindery and choose the ZIP or the text file and attachments together. Confirm the name, group setting and date order. Use the same name and group setting to update a phone import. Phone imports stay separate from web backups.

## Read and verify

Open `ChatBindery Archive/index.html` to search offline. Each conversation has its own HTML page, `messages.json` and a `files/` folder for saved attachments. Copy the whole archive to move it.

Messages appear newest first. Dates use `YYYY-MM-DD`. Use **WhatsApp date order** for ambiguous input dates. **Contact info** can supply a visible phone number for direct chats. Turn it off in **Backup options** or rescan to refresh numbers.

**Download media and files** is on by default. ChatBindery waits for WhatsApp to fetch a document before saving it. Updates retry older document timeouts once. To retry a specific chat, open it and choose **Back up open chat**. Files already saved are skipped.

Check **Gaps** before clearing WhatsApp. Use **Attach file** to add a missing file from your computer. Some images are previews. Older history and view-once media may be unavailable.

## CSV

Choose **Export → CSV**. Select messages, contacts or contacts with phone numbers. Open a chat or search first to export matching results. CSV uses UTF-8 and includes all matching rows.

## Obsidian

1. Choose **Export → Obsidian folder** and click **Export Obsidian folder**. This exports the entire saved archive, including local file copies.
2. In Obsidian, use **Open folder as vault** and select `ChatBindery Archive/Obsidian`. You can also copy that whole folder into another vault.
3. Open `ChatBindery.md`. Follow links to **Chats**, **Groups** and `Contacts.md`. Notes are grouped by date. Media and documents link to `Attachments/`.

Export again after updating the backup. Generated notes refresh in place. If you edit a note, ChatBindery keeps it and reports its path. Rename it to generate a fresh copy. Copies in another vault need to be copied again. Keep the hidden `.chatbindery.json` marker in the original export folder.

## Privacy and limits

Anyone with folder access can read the files. Vault sync can upload copies. Opening chats may send read receipts. WhatsApp may restrict automated access. Clearing WhatsApp leaves your archive intact. ChatBindery cannot restore chats into WhatsApp. See [Privacy](privacy.html).
