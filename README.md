# ChatBindery — WhatsApp backup for Chrome

Save WhatsApp chats, groups and media to a folder on your computer. Search messages offline, even after you clear a conversation in WhatsApp.

**[Download ChatBindery.zip](https://github.com/jranil/chatbindery/releases/latest/download/ChatBindery.zip)** · [Install](#install-in-chrome) · [User guide](extension/README.md) · [Release notes](CHANGELOG.md)

Free and open source. Use WhatsApp Web or import a chat from your phone. No API key, WhatsApp Business account or cloud storage required.

## WhatsApp backup and export formats

| Format | What you get |
| --- | --- |
| [HTML](extension/README.md#search-the-html-archive) | Open `index.html` to search chats and play voice notes and videos offline. |
| [JSON](extension/README.md#read-the-json-files) | One `messages.json` per chat, plus `index.json` and `contacts.json`. |
| [CSV](extension/README.md#export-whatsapp-messages-and-contacts-to-csv) | Messages, search results or contacts with available phone numbers in UTF-8. |
| [Markdown for Obsidian](extension/README.md#open-whatsapp-chats-in-obsidian) | A vault with one note per chat, a contacts index and linked attachments. |

Each backup includes HTML, JSON and a `files/` folder per chat for available photos, [albums](extension/README.md#back-up-photo-albums), audio, videos and documents. Use **Export** for CSV or Obsidian.

## Install in Chrome

1. Extract `ChatBindery.zip` into a folder you’ll keep.
2. Open `chrome://extensions` in Chrome 116 or later. Turn on **Developer mode**.
3. Click **Load unpacked** and select the folder containing `manifest.json`.
4. Open ChatBindery from the toolbar and choose a separate, private folder for your backups.

Already installed? [Update the extension without moving your archive](extension/README.md#update-chatbindery).

## Back up WhatsApp chats

Open [WhatsApp Web](https://web.whatsapp.com/) and select **Chats → All**. In ChatBindery, choose **Back up open chat**, **Choose chats** or **Back up all**. Keep the tab visible. Opening chats can send read receipts, and automated access carries account risk.

Use **Update backup** to add new messages while keeping saved history. If a run stops, choose **Resume backup**.

**From a phone** — [Import a WhatsApp chat ZIP](extension/README.md#import-a-whatsapp-chat-from-your-phone) offline, or [try a sample](https://github.com/jranil/chatbindery/raw/refs/heads/main/tests/WhatsApp%20Chat%20with%20Test.zip) with fictional messages.

![Offline search results for “winter” across four sample WhatsApp chats in ChatBindery](store/search.png)

## Before clearing a chat

Check **Gaps** and open the oldest messages you need. Run **Check files → Verify files** to detect missing or damaged copies. **Retry missing files** can recover attachments that WhatsApp Web still offers.

WhatsApp Web may omit older messages or show image previews. ChatBindery cannot restore chats into WhatsApp. Your archive is unencrypted. Anyone with folder access can read it.

[Privacy](PRIVACY.md) · [Report a bug](CONTRIBUTING.md#report-a-bug) · [Security](SECURITY.md) · [Build and test](CONTRIBUTING.md#build-and-test) · [GPLv3](LICENSE)

ChatBindery is independent of WhatsApp, Meta and Obsidian.
