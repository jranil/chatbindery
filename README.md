# ChatBindery

A free Chrome extension that saves WhatsApp chats, groups and attachments to a local folder. Search offline, open the HTML archive or export to CSV and Obsidian.

[Download ChatBindery.zip](https://github.com/jranil/chatbindery/releases/latest/download/ChatBindery.zip) · [User guide](extension/README.md) · [Release notes](CHANGELOG.md) · [Privacy](PRIVACY.md)

![ChatBindery showing fictional conversations sorted by recent activity](store/library.png)

## Install

1. Extract `ChatBindery.zip` into a folder you’ll keep.
2. In Chrome 116 or later, open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the folder containing `manifest.json`. For a Git checkout, select [extension/](extension/).
4. Open ChatBindery from the toolbar and choose a private backup folder.

To upgrade, close the panel, replace the extension files and click **Reload** in Chrome. Reconnect your existing backup folder. Run **Check files → Verify files** once to check older attachments and record checksums.

## Back up

- **Back up open chat** saves the conversation on screen.
- **Choose chats** selects chats and groups for one run.
- **Back up all** starts from WhatsApp Web → **Chats → All**. Change the selection under **Backup options → Default chats**.
- **Update backup** checks unread chats first. It can skip complete chats with unchanged previews. **Rescan older messages and files** checks earlier history.
- **Resume backup** continues an interrupted run. For an open-chat backup, reopen the same chat first.
- **Import chat export** reads a WhatsApp ZIP from your phone, including any media. This works offline.

WhatsApp Web must stay visible during capture. Opening chats can send read receipts. Automated access carries account risk. See [WhatsApp’s terms](https://www.whatsapp.com/legal/terms-of-service).

## Use your archive

| Format | Where to find it |
| --- | --- |
| HTML | Open `ChatBindery Archive/index.html` for offline search and playback. |
| JSON | Each chat has `messages.json`. The archive includes `index.json` and `contacts.json`. |
| Attachments | Open the conversation’s `files/` folder for saved photos, recordings, PDFs and other files. |
| CSV | **Export → CSV** saves messages, contacts or filtered results in UTF-8. |
| Obsidian | **Export → Obsidian folder** creates linked Markdown notes and local attachment copies. |

### Open in Obsidian

Open the exported `Obsidian/` folder [as a vault](https://obsidian.md/help/vault) or copy it into an existing vault. Start with `ChatBindery.md`. Chats and groups have separate folders. Each note groups messages by date, newest first. [Embedded media](https://obsidian.md/help/embeds) and file links use relative paths.

Run the export again after updating your backup. Edited notes are kept. Rename them to generate fresh copies. See [the export guide](extension/README.md#obsidian).

## Before clearing WhatsApp

1. Open **Check files → Verify files**. Review missing files, previews and checksum failures.
2. With WhatsApp Web visible, choose **Retry missing files**. To replace previews with available originals, select **Try originals**.
3. Check **Gaps**, your oldest messages and important attachments. WhatsApp can omit history. Verification only covers data already saved. ChatBindery cannot restore chats into WhatsApp.

For bug reports, use **Check files → Download diagnostics**. Keep the archive and its local run reports private.

Files are unencrypted. Use a private folder for each account. To move a backup, copy the whole archive. ChatBindery has no analytics, subscriptions or upload service.

## Development

Use Node.js 22.6+ and PowerShell 7. The extension has no runtime dependencies.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the Node tests. |
| `npm run build` | Check scripts, run tests and verify `dist/ChatBindery.zip`. |
| `npm run dev` | Serve the [synthetic test chat](http://127.0.0.1:41790/tests/folder.html?recovery) on loopback. |
| `node tests/media.browser.cjs` | Test downloads, offline playback, exports, corruption detection and repair in Chrome. Requires Playwright. |
| `node tests/resume.browser.cjs` | Close and reopen the panel during a group backup in Chrome. Requires Playwright. |
| `npm run store` | Render store screenshots with fictional data. |

Keep real chats and backup folders outside Git. The [release checklist](store/PUBLISH.md) covers packaging and store review.

[GPL-3.0-only](LICENSE) · [Report a security issue](SECURITY.md) · Independent of WhatsApp, Meta and Obsidian.
