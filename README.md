# ChatBindery

A free Chrome extension for backing up **WhatsApp chats and groups** to your computer.

Save available attachments alongside each conversation. Search the archive offline, open the HTML transcripts in a browser, or export messages and contacts to CSV.

[Download the extension](https://github.com/jranil/chatbindery/releases/latest/download/ChatBindery.zip) · [User guide](extension/README.md) · [Privacy](PRIVACY.md) · [GPLv3](LICENSE)

![ChatBindery showing a sample archive sorted by the latest message in each chat](store/library.png)

## Install

1. Unzip `ChatBindery.zip` into a folder you plan to keep.
2. In Chrome 116 or later, open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`. If you cloned this repository, select [extension/](extension/).
4. Open ChatBindery and choose a private backup folder. For updates, replace the unpacked extension files, click **Reload** in Chrome and use the same backup folder. Existing **Dayfile Archive** folders still work.

## Back up your chats

**From WhatsApp Web** — Open **Chats → All**, then click **Back up all** in the side panel. To pick conversations first, use **Backup options → Choose chats**. On later runs, **Update backup** checks unread chats first and reads back to saved messages. **Stop** keeps completed chats. Use **Rescan older messages and files** to retry gaps. Earlier messages stay in the archive even if you clear them in WhatsApp.

**From your phone** — Use **Export chat** in WhatsApp. In ChatBindery, click **Import chat export** and select the ZIP. This works without granting access to WhatsApp Web.

## Read or move the archive

Open `ChatBindery Archive/index.html` to search offline without the extension. Each conversation has an HTML transcript, JSON data and any available files. Copy the whole folder to move it.

The latest messages appear first. Sort by date or name, or filter the list before choosing **Export CSV**. Dates use `YYYY-MM-DD`. Search contacts by name or number. **Export CSV → Contacts with phone numbers** saves only numbered entries. Backup can read visible numbers from a direct chat’s **Contact info**. You can turn this off under **Backup options**.

## Before you clear WhatsApp

**Check your oldest messages and open important attachments.** WhatsApp Web can omit history or show image previews. ChatBindery cannot restore a backup into WhatsApp.

Files are unencrypted. Use a private folder outside cloud sync. ChatBindery has no ads, subscriptions, analytics or upload service.

Web backup opens chats and can send read receipts. WhatsApp may restrict automated access. This independent project has no affiliation with WhatsApp or Meta. See [WhatsApp’s terms](https://www.whatsapp.com/legal/terms-of-service).

## Development

No npm dependencies or compilation step. Use Node.js 22.6+ and PowerShell 7 for packaging.

| Command | Purpose |
| --- | --- |
| `npm test` | Run regression tests |
| `npm run build` | Check syntax, run tests and verify each entry in `dist/ChatBindery.zip` |
| `npm run dev` | Serve the browser fixture on loopback |
| `npm run icons` | Regenerate the notebook icons |
| `npm run store` | Render store images in a temporary Chrome profile using synthetic chats. Set `CHROME` to override the executable |

Keep real exports, screenshots, archive data and test profiles outside Git. The sample ZIP in `tests/` contains synthetic text, a small image and an audio fixture.

<details>
<summary>Browser tests</summary>


Run `npm run dev` and open [the recovery fixture](http://127.0.0.1:41790/tests/folder.html?recovery) on a fresh test origin. It uses a local browser test folder, synthetic chat markup and a simulated Chrome permission and scripting bridge.

1. Choose the folder and start backup. Hide the test chat for over 15 seconds during a read. Show it again and check the folder. Expect seven saved chats, one skipped announcement, 32 messages and two files.
2. Use **Export CSV**. The fixture inspects the download in memory. Expect 32 message rows and seven contact rows, each with a UTF-8 signature. Filtering to contacts with numbers gives six rows.
3. Click **Append and clear one old message**, then update. Expect 33 messages. Update again and confirm zero new messages. Search offline for both “New update” and “Original sample”.
4. Confirm sorting, old archive migration, site permission denial and a small authorized live capture before public distribution.

</details>

[Release checklist](store/PUBLISH.md) · [Report a security issue](SECURITY.md)

Copyright © 2026 ChatBindery contributors. Free software under [GPL-3.0-only](LICENSE).
