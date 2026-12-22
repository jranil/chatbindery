# ChatBindery — Offline Chat Backup

## Summary

Back up WhatsApp chats and media locally. Search offline and export to HTML, JSON, CSV or Markdown for Obsidian.

## Store description

Back up one WhatsApp conversation, selected groups or the chats available on WhatsApp Web. You can also import a chat ZIP from your phone.

Search messages, senders and filenames offline. Open HTML transcripts in a browser and play saved recordings. Each conversation has a JSON transcript and a local folder for available photos, voice notes, videos, PDFs and other documents.

Export messages or contacts to UTF-8 CSV. Open your archive in Obsidian as linked Markdown notes with local attachments.

Updates keep earlier messages. Resume interrupted backups, check saved files for damage and retry missing downloads.

ChatBindery is free. No ads or tracking. Your archive is unencrypted and stays on your computer unless you share or sync it.

Web backup opens chats and can send read receipts. WhatsApp may restrict automated access. Check for missing messages, image previews and unavailable files before clearing a chat. The archive cannot be restored into WhatsApp.

ChatBindery is independent of WhatsApp, Meta and Obsidian.

## Single purpose

Create and read a user-controlled, local archive of WhatsApp chats, with offline search and export.

## Permission explanations

| Permission | Reason |
| --- | --- |
| `sidePanel` | Keep progress, stop and skip controls beside the user’s active chat tab. Also provide local import, search, CSV and Obsidian export. |
| `scripting` | Run the bundled reader in the authorized WhatsApp Web tab when the user chooses chats or starts a scan. |
| `https://web.whatsapp.com/*` (optional) | Verify the active site and read visible chat names, contact numbers, messages and available file blobs from that site. Offline use and phone imports need no host access. |

## Remote code

None. All executable code is in the package. The reader uses visible Download controls and reads WhatsApp blob URLs for available attachments. Standalone HTML includes the bundled offline search logic and escaped archive data.

## Reviewer instructions

1. Click the toolbar icon, select a new test folder and choose **Import chat export**. The offline workflow needs no service account.
2. Download the [sample chat](https://github.com/jranil/chatbindery/raw/refs/heads/main/tests/WhatsApp%20Chat%20with%20Test.zip). Choose day first. Expect three messages, two files and one missing attachment. Search for `invoice.pdf`, change sort order and export messages and contacts.
3. Open `ChatBindery Archive/index.html` locally. Check the transcript and files. Reimport the same ZIP under the same name and verify the count stays at three.
4. Choose **Export → Obsidian folder**. Open `Obsidian/ChatBindery.md` inside the archive. Follow a conversation link and check the saved files. Export again to verify the notes are reused.
5. Optional web workflow requires an authorized WhatsApp Web session. Open **Chats → All**, then **Choose chats**. Grant site access, select a test chat and run backup. Stay on that tab. Switching away pauses reading. Return to continue. Use **Back up open chat** to repeat just that conversation.
6. A denied site permission leaves offline import and browsing available. No credentials are embedded in the package.
