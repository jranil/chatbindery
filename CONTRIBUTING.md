# Contributing to ChatBindery

## Report a bug

[Open an issue](https://github.com/jranil/chatbindery/issues/new) with your Chrome and ChatBindery versions, the steps you took, what you expected and what happened. Use fictional examples. For a security issue, follow [SECURITY.md](SECURITY.md).

**Check files → Download diagnostics** saves a report with counts and error codes. Review it before sharing. Keep transcripts, screenshots of real chats, contacts, media, `last-run.json` and `resume.json` private.

## Build and test

Use Node.js 22.6 or later and PowerShell 7. The extension has no runtime dependencies. To run the source directly, load the [extension](extension/) folder at `chrome://extensions`.

| Command | What it checks |
| --- | --- |
| `npm test` | Archive integrity, imports, exports, updates and recovery |
| `npm run build` | JavaScript syntax, tests and every file in `dist/ChatBindery.zip` |
| `npm run dev` | Starts the [local test chat](http://127.0.0.1:41790/tests/folder.html?recovery) with fictional messages |
| `node tests/media.browser.cjs` | Downloads, offline playback, CSV, Obsidian and file repair |
| `node tests/album.browser.cjs` | Photo albums, hidden photos, previews and repeat updates |
| `node tests/resume.browser.cjs` | Closing and reopening the side panel during a group backup |
| `npm run store` | Regenerates screenshots from fictional data |

The browser tests use Chrome and Playwright. Install the test runner with `npm install --no-save --package-lock=false playwright`. They use local test pages and a separate browser profile.

## Submit a change

Keep real backups outside the repository. Add a regression test for bug fixes and run `npm run build` before opening a pull request. See the [release checklist](store/PUBLISH.md) for packaging and publication.
