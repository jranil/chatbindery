# ChatBindery 0.3.5

Save WhatsApp conversations on your computer. The archive works offline.

## Install or update

1. Unzip `ChatBindery.zip` into a permanent folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the folder containing `manifest.json`.
3. Open ChatBindery from the toolbar. Choose a private, local backup folder for one account.

For updates, replace the extension files in the same folder. Close the panel, click **Reload** in Chrome and reconnect your existing backup folder. Older **Dayfile Archive** folders still work. Use **Backup options → Rebuild offline HTML** to refresh older pages.

## Back up

Open WhatsApp Web and keep it visible. Switching tabs pauses the backup. **Stop** saves progress. **Skip chat** moves on.

| Action | What it saves |
| --- | --- |
| Back up open chat | The conversation on screen, including retries for missing files |
| Choose chats | Your selection for this run |
| Back up all | Chats and groups in **Chats → All** and available archived chats |
| Update backup | New messages, visible edits and available files in your default selection |

Set **Default chats** under **Backup options**. ChatBindery skips recognized announcement groups by default. It may briefly open one to check its header.

The first update records a fingerprint of the dated preview. Later updates can skip complete chats with matching previews. Unread chats and recent or unclear previews still get checked. Use **Choose chats** to check specific conversations or **Rescan older messages and files** to check earlier history.

**Import from a phone** — Use WhatsApp’s **Export chat**. Include media if needed. Click **Import chat export** in ChatBindery and choose the ZIP or the text file and attachments together. Confirm the name, group setting and date order. Use the same name and group setting to update a phone import. Phone imports stay separate from web backups.

## Resume

Reopen the same archive and WhatsApp account. Select **Chats → All**, or reopen the original chat for a single-chat backup. Choose **Resume backup** or **Resume retry**. **Start new** replaces the queue and keeps the saved history.

ChatBindery records completed chats in `resume.json`. During a long scan it saves progress every 10 pages or 8 downloads and when you stop. On resume it checks recent messages, then looks for the saved message IDs. If WhatsApp has moved or removed them, it scans overlapping pages again. A crash can leave work since the last checkpoint to repeat.

## Read and verify

Open `ChatBindery Archive/index.html` to search offline. Each conversation has its own HTML page, `messages.json` and a `files/` folder for saved attachments. Copy the whole archive to move it.

Messages appear newest first. Dates use `YYYY-MM-DD`. Use **WhatsApp date order** for ambiguous input dates. **Contact info** can supply a visible phone number for direct chats. Turn it off in **Backup options** or rescan to refresh numbers.

**Download media and files** is on by default. ChatBindery waits for WhatsApp to fetch a document before saving it. Updates retry older document timeouts once. To retry a specific chat, open it and choose **Back up open chat**. Files already saved are skipped.

### Check files

- **Verify files** works offline. It reads saved attachments and checks sizes and content against recorded checksums. It also checks each transcript. A damaged transcript needs a trusted copy of `messages.json` before updates can continue for that chat.
- **Original** means a downloaded file or a file you supplied. **Preview** means an image displayed by WhatsApp Web. **Missing from disk** means a saved file is gone. **Corrupt** means the size or checksum changed. **Not downloaded** counts messages with no saved attachment.
- Older attachments use the checksum prefix in the filename. A match records the full checksum. **Unverified** means there is no reference checksum. The first check of an older transcript records a baseline for future checks.
- **Retry missing files** opens affected chats on WhatsApp Web. Default exclusions and the announcement setting apply. Chats absent from the current list stay in your archive. Enable **Try originals** to include previews. Several messages can share one preview file. A repaired file uses a separate path if the damaged file still exists.
- **Download diagnostics** exports counts, error codes and explanations to `ChatBindery-diagnostics.json`. Share only that file. Local `last-run.json`, `resume.json` and transcripts can identify chats.

Check **Gaps** before clearing WhatsApp. Use **Attach file** for a local copy. Verification cannot tell whether WhatsApp omitted messages or media. Phone imports, manual files and view-once messages are excluded from automatic retries.

## CSV

Choose **Export → CSV**. Select messages, contacts or contacts with phone numbers. Open a chat or search first to export matching results. CSV uses UTF-8 and includes all matching rows.

## Obsidian

1. Choose **Export → Obsidian folder** and click **Export Obsidian folder**. This exports the entire saved archive, including local file copies.
2. In Obsidian, use **Open folder as vault** and select `ChatBindery Archive/Obsidian`. You can also copy that whole folder into another vault.
3. Open `ChatBindery.md`. Follow links to **Chats**, **Groups** and `Contacts.md`. Notes are grouped by date. Media and documents link to `Attachments/`.

Export again after updating the backup. Generated notes refresh in place. If you edit a note, ChatBindery keeps it and reports its path. Rename it to generate a fresh copy. Copies in another vault need to be copied again. Keep the hidden `.chatbindery.json` marker in the original export folder.

## Privacy and limits

Anyone with folder access can read the files. Vault sync can upload copies. Opening chats may send read receipts. WhatsApp may restrict automated access. Clearing WhatsApp leaves your archive intact. ChatBindery cannot restore chats into WhatsApp. See [Privacy](privacy.html).
