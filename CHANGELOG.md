# ChatBindery release notes

## 0.3.6

- Fixed photo albums saving only one image. Each album keeps one caption and an ordered list of files.
- Retry missing photos individually. If WhatsApp Web offers only a preview, the archive labels it.
- To repair an older backup, open the affected chat and choose **Back up open chat**. For all chats, use **Backup options → Rescan older messages and files**.

## 0.3.5

- Verify saved attachments and transcripts offline. **Check files** separates missing or damaged files from messages that never downloaded.
- Resume interrupted backups. ChatBindery skips completed chats and checks for new messages before returning to the saved position.
- Retry missing attachments and request originals for image previews. Cleared chats stay in the archive.
- Download diagnostics with counts, error codes and explanations. The report excludes chat content, names, identifiers and paths.

## 0.3.0

- Fixed download timeouts for files sent as documents, including JPEG and HEIC photos. ChatBindery waits for active transfers and handles files that need a second click.
- Added one automatic retry for older document timeouts during an update.
- Added file type detection for JPEG, HEIC, HEIF and AVIF downloads with no file extension.

## 0.2.0

- Added Obsidian export with Markdown notes, a contacts index and local attachments. Repeat exports preserve edited notes.
- Added single-chat and one-time selections. Updates can skip complete conversations with unchanged previews.
- Improved voice note, video and PDF downloads. Offline HTML gained media players.

## 0.1.1

Fixed incremental updates, stopping a backup and announcement filtering. Improved phone number capture and ISO date display.

## 0.1

First release with local WhatsApp backups, offline HTML search and CSV export.
