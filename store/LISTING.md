# ChatBindery — Offline Chat Backup

## Summary

Save WhatsApp Web chats and available files in a local folder. Search offline and export messages and contacts to CSV.

## Store description

Save WhatsApp chats, group conversations and available attachments to a folder on your computer. Import a chat export from your phone or back up selected conversations from WhatsApp Web.

Search offline by message, sender or filename. Open HTML transcripts in your browser. Export messages and contacts to UTF-8 CSV.

Updates keep older messages. Search contacts by name or number. Turn off Contact info lookup in Backup options. Copy the whole folder to move your archive.

ChatBindery is free. It has no ads or tracking and sends no archive data to the developer. Messages, sender names, visible phone numbers, files and CSV exports are stored unencrypted.

Web backup opens chats and can send read receipts. WhatsApp may restrict automated access. Phone imports work without site access.

Check your backup before clearing WhatsApp. Older messages and files may be missing. Some images are previews. You cannot restore this archive into WhatsApp.

ChatBindery is independent of WhatsApp and Meta.

## Single purpose

Create and read a user-controlled, local archive of WhatsApp chats, with offline search and export.

## Permission explanations

| Permission | Reason |
| --- | --- |
| `sidePanel` | Keep progress, stop and skip controls beside the user’s active chat tab. Also provide local import, search and CSV export. |
| `scripting` | Run the bundled reader in the authorized WhatsApp Web tab when the user chooses chats or starts a scan. |
| `https://web.whatsapp.com/*` (optional) | Verify the active site and read visible chat names, contact numbers, messages and available file blobs from that site. Offline use and phone imports need no host access. |

## Remote code

None. All executable code is in the package. The reader accesses existing WhatsApp blob URLs for available attachments. Standalone HTML includes the bundled offline search logic and escaped archive data.

## Reviewer instructions

1. Click the toolbar icon, select a new test folder and choose **Import chat export**. The offline workflow needs no service account.
2. Download the [sample chat](https://github.com/jranil/chatbindery/raw/refs/heads/main/tests/WhatsApp%20Chat%20with%20Test.zip). Choose day first. Expect three messages, two files and one missing attachment. Search for `invoice.pdf`, change sort order and export messages and contacts.
3. Open `ChatBindery Archive/index.html` locally. Check the transcript and files. Reimport the same ZIP under the same name and verify the count stays at three.
4. Optional web workflow requires an authorized WhatsApp Web session. Open **Chats → All**, then **Backup options → Choose chats**. Grant site access, select a test chat and run backup. Stay on that tab. Switching away pauses reading. Return to continue. Click **Update backup** to repeat.
5. A denied site permission leaves offline import and browsing available. No credentials are embedded in the package.
