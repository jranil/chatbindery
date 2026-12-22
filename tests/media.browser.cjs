// Optional local integration test. Requires Playwright and Chrome, no real WhatsApp session.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
// A voice note may only expose a menu. Its generated link can be detached
// and revoked immediately. Record synthetic media without microphone or camera.
async function notes() {
  // 20 silent 20 ms Opus packets in an Ogg stream. Works without an audio device.
  const voice = new Blob(
    [
      Uint8Array.from(
        atob(
          'T2dnUwACAAAAAAAAAAA0EgAAAAAAAAhGq4wBE09wdXNIZWFkAQEAAIC7AAAAAABPZ2dTAAAAAAAAAAAAADQSAAABAAAAHBZ+fgEbT3B1c1RhZ3MLAAAAQ2hhdEJpbmRlcnkAAAAAT2dnUwAEAEsAAAAAAAA0EgAAAgAAAEq9c4AUAwMDAwMDAwMDAwMDAwMDAwMDAwP4//74//74//74//74//74//74//74//74//74//74//74//74//74//74//74//74//74//74//74//4=',
        ),
        (c) => c.charCodeAt(0),
      ),
    ],
    { type: 'audio/ogg;codecs=opus' },
  );
  const canvas = document.createElement('canvas');
  const paint = canvas.getContext('2d');
  const video = canvas.captureStream(15);
  const timer = setInterval(() => paint.fillRect(0, 0, 50, 50), 30);
  const record = (stream, mimeType) =>
    new Promise((resolve) => {
      const recorder = new MediaRecorder(stream, { mimeType });
      const parts = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      recorder.onstop = () => resolve(new Blob(parts, { type: mimeType }));
      recorder.start();
      setTimeout(() => recorder.stop(), 480);
    });
  const clip = await record(video, 'video/webm;codecs=vp8');
  clearInterval(timer);
  video.getTracks().forEach((t) => t.stop());
  const pdf = new Blob(['%PDF-1.7 rendered document\n%%EOF'], { type: 'application/pdf' });
  const pane = document.querySelector('[data-testid=conversation-panel-messages]');
  pane.innerHTML =
    '<div data-id="voice1"><div data-testid="msg-container"><button data-testid="ptt_audio_body">Voice</button></div></div>' +
    '<div data-id="clip1"><div data-testid="msg-container"><button aria-label="Picture-in-picture mode">0:08</button></div></div>' +
    '<div data-id="doc1"><div data-testid="msg-container"><button title="View &quot;2026 Meeting (1).pdf&quot;"><span data-icon="document">PDF</span><span>2026 Meeting</span><span> (1).pdf</span></button></div></div>' +
    '<div data-id="call1"><div data-testid="msg-container"><button>Video call<br>Answered on another device<br>19:42</button></div></div>' +
    '<div data-id="missing"><div data-testid="msg-container"><button data-testid="ptt_audio_body">No download</button></div></div>';
  const unrelated = document.createElement('button');
  unrelated.role = 'menuitem';
  unrelated.textContent = 'Download';
  unrelated.onclick = () => {
    throw Error('Wrong menu');
  };
  document.body.append(unrelated);
  for (const row of pane.children) {
    row.querySelector('button').onclick = () => {
      throw Error('Unexpected playback');
    };
    if (row.dataset.id === 'missing' || row.dataset.id === 'call1') continue;
    const doc = row.dataset.id === 'doc1';
    if (row.dataset.id === 'clip1') {
      // The first control loads a MediaSource stream. Only the menu gives a file.
      const load = document.createElement('button');
      load.setAttribute('aria-label', 'Download');
      load.textContent = 'Load';
      load.onclick = () => {
        const streaming = document.createElement('video');
        streaming.hidden = true;
        streaming.preload = 'none';
        streaming.src = URL.createObjectURL(new MediaSource());
        load.replaceWith(streaming);
      };
      row.firstChild.append(load);
    }
    const audio = row.dataset.id === 'voice1';
    const openMenu = () => {
      const list = document.createElement('div');
      list.setAttribute('role', 'menu');
      list.innerHTML = audio
        ? '<button role="menuitem">Reply</button><button role="menuitem">Download</button><button role="menuitem">Forward</button>'
        : '<ul><li><div role="button">دانلود</div></li></ul>';
      if (!audio) list.dataset.animateDropdown = 'true';
      document.body.append(list);
      const download = audio ? list.children[1] : list.querySelector('[role=button]');
      list.onclick = (e) => {
        if (e.target !== download) throw Error('Clicked a different menu action');
      };
      download.onclick = () => {
        list.remove();
        console.log('download:' + row.dataset.id);
        row.replaceWith(row.cloneNode(true));
        setTimeout(() => {
          const a = document.createElement('a');
          a.download = doc
            ? '2026 Meeting (1).pdf'
            : audio
              ? 'WhatsApp Ptt 2026-12-15 at 12.00.00.ogg'
              : 'WhatsApp Video 2026-12-15 at 12.00.00.webm';
          // A generated link belonging to another message must stay untouched.
          const other = document.createElement('a');
          other.download = a.download;
          other.href = URL.createObjectURL(new Blob(['unrelated']));
          pane.querySelector('[data-id=missing]').append(other);
          other.onclick = (e) => {
            if (e.defaultPrevented) throw Error('Captured another message');
            e.preventDefault();
          };
          other.click();
          other.remove();
          URL.revokeObjectURL(other.href);
          a.href = URL.createObjectURL(doc ? pdf : audio ? voice : clip);
          if (!audio) document.body.append(a);
          a.click();
          URL.revokeObjectURL(a.href);
          a.remove();
        }, 90);
      };
    };
    if (audio) {
      row.firstChild.onmouseover = () => {
        if (row.querySelector('[aria-haspopup]')) return;
        const button = document.createElement('button');
        button.setAttribute('aria-label', 'Context menu for message from Ada');
        button.setAttribute('aria-haspopup', 'menu');
        button.textContent = 'Options';
        button.onclick = openMenu;
        row.firstChild.append(button);
      };
    } else {
      row.firstChild.oncontextmenu = (event) => {
        if (event.button !== 2) throw Error('Expected a right click');
        event.preventDefault();
        openMenu();
      };
    }
  }
  return [
    Array.from(new Uint8Array(await voice.arrayBuffer())),
    Array.from(new Uint8Array(await clip.arrayBuffer())),
  ];
}
async function checkNotes(page, samples) {
  const saved = await page.evaluate(async () => {
    const root = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('ChatBindery Archive');
    const read = async (dir, name) => (await dir.getFileHandle(name)).getFile();
    const index = JSON.parse(await (await read(root, 'index.json')).text());
    let chat = root;
    for (const p of index.chats.find((c) => c.name === 'Ada').dir.split('/'))
      chat = await chat.getDirectoryHandle(p);
    const html = await (await read(chat, 'index.html')).text();
    const files = await chat.getDirectoryHandle('files');
    const messages = JSON.parse(await (await read(chat, 'messages.json')).text()).messages;
    const call = messages.find((m) => m.id === 'call1');
    if (call?.body !== 'Video call Answered on another device' || call.unknown || call.kind)
      throw Error('Call classified as an attachment or missing');
    const documentFile = messages.find((m) => m.id === 'doc1')?.files?.[0];
    if (
      !documentFile ||
      documentFile.name !== '2026 Meeting (1).pdf' ||
      !html.includes('files/' + encodeURIComponent(documentFile.path)) ||
      (await (await read(files, documentFile.path)).text()) !== '%PDF-1.7 rendered document\n%%EOF'
    )
      throw Error('Missing or incorrect document');
    const entries = [];
    for (const id of ['voice1', 'clip1']) {
      const rows = messages.filter((m) => m.id === id);
      if (rows.length !== 1 || rows[0].files?.length !== 1)
        throw Error('Unresolved note: ' + JSON.stringify(rows));
      const [meta] = rows[0].files;
      const file = await read(files, meta.path);
      entries.push({
        name: meta.path,
        kind: rows[0].kind,
        data: Array.from(new Uint8Array(await file.arrayBuffer())),
      });
    }
    return { html, entries };
  });
  assert.deepEqual(
    saved.entries.map((f) => f.kind),
    ['voice', 'video'],
  );
  assert.match(saved.html, /Download option missing/);
  const fs = require('node:fs/promises');
  const { pathToFileURL } = require('node:url');
  const local = await page.context().browser().newPage();
  const dir = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'chatbindery-test-'));
  const created = [];
  try {
    await fs.mkdir(path.join(dir, 'files'));
    for (const [i, f] of saved.entries.entries()) {
      assert.deepEqual(f.data, samples[i]);
      assert.ok(f.data.length > 150);
      assert.equal(path.basename(f.name), f.name);
      const filename = path.join(dir, 'files', f.name);
      await fs.writeFile(filename, Buffer.from(f.data));
      created.push(filename);
    }
    const index = path.join(dir, 'index.html');
    await fs.writeFile(index, saved.html);
    created.push(index);
    local.on('requestfailed', (r) =>
      console.log('Local read error', r.failure()?.errorText, r.url().split('/').pop()),
    );
    local.on('console', (m) => {
      if (m.type() === 'error') console.log('Local error', m.text());
    });
    await local.goto(pathToFileURL(index).href);
    for (const [i, file] of saved.entries.entries()) {
      const media = local.locator(
        (i ? 'video' : 'audio') + '[src="files/' + encodeURIComponent(file.name) + '"]',
      );
      await media.evaluate(
        (el) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Could not play local file')), 4000);
            el.muted = true;
            el.ontimeupdate = () => {
              if (el.currentTime <= 0) return;
              clearTimeout(timer);
              el.pause();
              resolve();
            };
            el.onerror = () =>
              reject(
                Error(
                  [el.localName, el.error.code, el.error.message, el.getAttribute('src')].join(' '),
                ),
              );
            el.play().catch(reject);
          }),
        null,
        { timeout: 6000 },
      );
    }
  } finally {
    await local.close();
    for (const file of created) await fs.unlink(file);
    await fs.rmdir(path.join(dir, 'files'));
    await fs.rmdir(dir);
  }
  console.log('PASS · Voice and video notes match source bytes and play in the offline file');
}
// A cold document first loads into WhatsApp. The button has no Download
// label while the spinner is present and can cancel the transfer if pressed.
function documents() {
  const pane = document.querySelector('[data-testid=conversation-panel-messages]');
  pane.replaceChildren();
  for (const [id, name, delay, automatic] of [
    ['jpeg', 'Camera.JPG.jpeg', 320, false],
    ['heic', 'Camera.HEIC', 6900, false],
    ['auto', 'Plans.pdf', 180, true],
    ['card', 'Group.JPG.jpeg', 0, false],
    ['inert', 'Group.HEIC', 0, false],
    ['photo', 'WhatsApp Image 2026-03-10 at 12.00.00.jpeg', 0, false],
  ]) {
    const row = document.createElement('div');
    row.dataset.id = id;
    pane.append(row);
    const save = () => {
      console.log('download:' + id);
      const link = document.createElement('a');
      link.download = name;
      link.href = URL.createObjectURL(new Blob([id, new Uint8Array(900000), name]));
      link.click();
      URL.revokeObjectURL(link.href);
    };
    const render = (ready) => {
      const button = document.createElement('div');
      button.role = 'button';
      button.title = 'Download "' + name + '"';
      const marker = id === 'inert' ? 'document-thumb' : 'document-thumb-details';
      button.innerHTML = '<div data-testid="' + marker + '"><span>' + name + '</span></div>';
      row.replaceChildren(button);
      button.onclick = () => {
        if (id === 'card') throw Error('Should prefer the message menu on document cards');
        if (id === 'inert') return;
        if (ready) return save();
        console.log('download:load-' + id);
        button.removeAttribute('title');
        button.innerHTML += '<span data-testid="loading-spinner"><svg role="status"></svg></span>';
        button.onclick = () => {
          throw Error('Cancelled an active transfer');
        };
        setTimeout(() => {
          render(true);
          if (automatic) setTimeout(save, 60);
        }, delay);
      };
    };
    if (id === 'card' || id === 'inert' || id === 'photo') {
      row.oncontextmenu = (event) => {
        event.preventDefault();
        const item = document.createElement('button');
        item.role = 'menuitem';
        item.textContent = 'Download';
        item.onclick = () => {
          item.remove();
          save();
        };
        document.body.append(item);
      };
    }
    if (id === 'photo')
      row.innerHTML =
        '<div data-testid="msg-container"><div data-testid="image-thumb">Photo</div></div>';
    else render(false);
  }
}
async function checkDocuments(page) {
  await page.evaluate(async () => {
    const root = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle('ChatBindery Archive');
    const read = async (dir, name) => (await dir.getFileHandle(name)).getFile();
    const index = JSON.parse(await (await read(root, 'index.json')).text());
    let chat = root;
    for (const p of index.chats.find((c) => c.name === 'Ada').dir.split('/'))
      chat = await chat.getDirectoryHandle(p);
    const messages = JSON.parse(await (await read(chat, 'messages.json')).text()).messages;
    const files = await chat.getDirectoryHandle('files');
    const html = await (await read(chat, 'index.html')).text();
    for (const id of ['jpeg', 'heic', 'auto', 'card', 'inert', 'photo']) {
      const msg = messages.find((m) => m.id === id);
      if (msg?.files?.length !== 1 || msg.fileIssue) throw Error(id + ': ' + msg?.fileIssue);
      const [meta] = msg.files;
      const file = await read(files, meta.path);
      if (
        meta.name !== msg.name ||
        !html.includes('files/' + encodeURIComponent(meta.path)) ||
        file.size !== 900000 + id.length + msg.name.length ||
        (await file.slice(0, id.length).text()) !== id ||
        (await file.slice(-msg.name.length).text()) !== msg.name
      )
        throw Error('Document mismatch: ' + id);
    }
  });
}
async function run() {
  const server = spawn(process.execPath, ['tools/serve.cjs', '41812', '--tests'], {
    cwd: path.join(__dirname, '..'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser, page, panel;
  try {
    const first = await Promise.race([once(server.stdout, 'data'), once(server, 'exit')]);
    assert.match(String(first[0]), /Listening on/);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    page = await browser.newPage({
      viewport: { width: 1110, height: 870 },
      acceptDownloads: false,
    });
    const clicks = [],
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('download', (d) =>
      errors.push('Unexpected separate browser download: ' + d.suggestedFilename()),
    );
    page.on('console', (m) => {
      if (m.text().startsWith('download:')) clicks.push(m.text().slice(9));
    });
    await page.goto('http://127.0.0.1:41812/tests/folder.html?media');
    panel = page.frameLocator('iframe[title="ChatBindery"]');
    const button = (name) => panel.getByRole('button', { name, exact: true });
    const click = (name) => button(name).click({ timeout: 5500 });
    const done = async () => {
      await button('Back up open chat').waitFor({ state: 'visible', timeout: 45000 });
      const summary = await panel.locator('#last').innerText();
      console.log(summary);
      assert.doesNotMatch(summary, /failed|Review/);
      assert.deepEqual(errors, []);
    };
    const stored = () =>
      page.evaluate(async () => {
        const archive = await (
          await navigator.storage.getDirectory()
        ).getDirectoryHandle('ChatBindery Archive');
        const read = async (dir, name) => (await dir.getFileHandle(name)).getFile();
        const index = JSON.parse(await (await read(archive, 'index.json')).text());
        const ada = index.chats.find((t) => t.name === 'Ada');
        let dir = archive;
        for (const p of ada.dir.split('/')) dir = await dir.getDirectoryHandle(p);
        const chat = JSON.parse(await (await read(dir, 'messages.json')).text());
        const html = await (await read(dir, 'index.html')).text();
        const files = await dir.getDirectoryHandle('files');
        const bytes = {};
        for (const msg of chat.messages) {
          for (const meta of msg.files || []) {
            const file = await read(files, meta.path);
            if (!html.includes(encodeURIComponent(meta.path)))
              throw Error('Missing link: ' + meta.name);
            if (file.size !== meta.size) throw Error('Incomplete file');
            bytes[meta.path.split('.').at(-1)] = file.size > 100 ? file.size : await file.text();
          }
        }
        return {
          names: index.chats.map((c) => c.name).sort(),
          bytes,
          warnings: index.totals.warnings,
        };
      });
    await click('Choose folder');
    await click('Back up open chat');
    await panel.getByText('Open a chat in WhatsApp Web first.').waitFor({ timeout: 3500 });
    await page.getByRole('row', { name: 'Ada', exact: true }).click();
    const toggle = async () => {
      await click('Backup options');
      await panel.getByRole('checkbox', { name: 'Download media and files' }).click();
      await click('Save options');
    };
    await toggle();
    await click('Back up open chat');
    await done();
    assert.deepEqual(clicks, []);
    await toggle();
    await click('Back up open chat');
    await done();
    assert.match(await panel.locator('#last').innerText(), /5 files/);
    const result = await stored();
    console.log(result);
    assert.deepEqual(result.names, ['Ada']);
    assert.deepEqual(result.bytes, {
      ogg: 'voice bytes',
      mp3: 'audio bytes',
      mp4: 900000,
      pdf: '%PDF-1.5 document',
      txt: 'hello',
    });
    assert.deepEqual(clicks, ['voice', 'audio', 'video', 'pdf', 'menu']);
    assert.equal(result.warnings, 1);
    await click('Back up open chat');
    await done();
    assert.deepEqual(await stored(), result);
    assert.equal(clicks.length, 5);
    const samples = await page.evaluate(notes);
    await toggle();
    await click('Back up open chat');
    await done();
    assert.equal(clicks.length, 5);
    await toggle();
    await click('Back up open chat');
    await done();
    assert.deepEqual(clicks.slice(5), ['voice1', 'clip1', 'doc1']);
    await checkNotes(page, samples);
    await page.evaluate(documents);
    await click('Back up open chat');
    await done();
    await checkDocuments(page);
    const expected = [
      'load-jpeg',
      'jpeg',
      'load-heic',
      'heic',
      'load-auto',
      'auto',
      'card',
      'inert',
      'photo',
    ];
    assert.deepEqual(clicks.slice(8), expected);
    await click('Back up open chat');
    await done();
    assert.deepEqual(clicks.slice(8), expected);
    console.log('PASS · Two-stage documents, slow progress, automatic save and repeat backup');
    await click('Backup options');
    await click('Default chats');
    await button('Save selection · 4 / 4').waitFor({ timeout: 10000 });
    await panel.getByRole('checkbox', { name: 'Design group Group' }).uncheck();
    await click('Save selection · 3 / 4');
    await click('Choose chats');
    await button('Back up 0 chats').waitFor({ timeout: 10000 });
    assert.equal(await button('Back up 0 chats').isDisabled(), true);
    await panel.getByRole('checkbox', { name: 'Design group Group' }).check();
    await button('Back up 1 chat').waitFor({ timeout: 2500 });
    await panel.getByRole('checkbox', { name: 'Archived chat Archived' }).check();
    await click('Back up 2 chats');
    await done();
    assert.deepEqual((await stored()).names, ['Ada', 'Archived chat', 'Design group']);
    assert.equal(await button('Update selected').isVisible(), true);
    await click('Export');
    await panel.locator('#format').selectOption('obsidian');
    await click('Export Obsidian folder');
    await panel.getByRole('heading', { name: 'Obsidian folder' }).waitFor({ timeout: 15000 });
    const vault = await page.evaluate(async () => {
      const root = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('ChatBindery Archive');
      const vault = await root.getDirectoryHandle('Obsidian');
      const read = async (dir, name) => (await (await dir.getFileHandle(name)).getFile()).text();
      const index = await read(vault, 'ChatBindery.md');
      const notes = await vault.getDirectoryHandle('Chats');
      const note = decodeURIComponent(index.match(/\[Ada\]\(Chats\/([^)]*)\)/)[1]);
      const text = await read(notes, note);
      const assets = await vault.getDirectoryHandle('Attachments');
      const sizes = [];
      for (const [, path] of text.matchAll(/!\[\]\(\.\.\/Attachments\/([^)]+)\)/g)) {
        const f = await (await assets.getFileHandle(decodeURIComponent(path))).getFile();
        sizes.push(f.size);
      }
      return {
        groups: index.includes('Design group'),
        hasPdf: text.includes('2026 Meeting (1).pdf'),
        sizes,
      };
    });
    assert.ok(vault.groups && vault.hasPdf);
    assert.ok(samples.every((bytes) => vault.sizes.includes(bytes.length)));
    await click('Close');
    await click('Export');
    await panel.locator('#scope').selectOption('contacts');
    await click('Download CSV');
    await page.locator('#out').filter({ hasText: 'UTF-8 BOM' }).waitFor({ timeout: 5000 });
    assert.deepEqual(errors, []);
    console.log('PASS · Obsidian folder, media links and contacts CSV');
    await click('Backup options');
    await click('Default chats · 1 excluded');
    await button('Save selection · 3 / 4').waitFor({ timeout: 10000 });
    assert.equal(
      await panel.getByRole('checkbox', { name: 'Design group Group' }).isChecked(),
      false,
    );
    console.log('PASS · Single chat, five downloads, repeat update, one-off group and archive');
    await click('Close');
    await page.evaluate(async () => {
      const root = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('ChatBindery Archive');
      const json = async (dir, name) =>
        JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
      const ada = (await json(root, 'index.json')).chats.find((c) => c.name === 'Ada');
      let dir = root;
      for (const part of ada.dir.split('/')) dir = await dir.getDirectoryHandle(part);
      const files = await dir.getDirectoryHandle('files');
      const meta = (await json(dir, 'messages.json')).messages.find((m) => m.id === 'ABC08')
        .files[0];
      const write = await (await files.getFileHandle(meta.path)).createWritable();
      await write.write(new Uint8Array(meta.size));
      await write.close();
    });
    await click('Check files');
    await click('Verify files');
    await panel
      .locator('#verified')
      .filter({ hasText: 'files verified' })
      .waitFor({ timeout: 10000 });
    assert.equal(await panel.locator('.health-grid dt:has-text("Corrupt") + dd').innerText(), '1');
    assert.equal(await panel.locator('.health-grid dt:has-text("Missing from disk") + dd').innerText(), '0');
    assert.equal(await panel.locator('.health-grid dt:has-text("Not downloaded") + dd').innerText(), '3');
    assert.match(await panel.locator('#retryHint').innerText(), /4 messages in the archive/);
    await click('Download diagnostics');
    await page.locator('#out').filter({ hasText: 'diagnostics.json' }).waitFor({ timeout: 5000 });
    const text = await page.locator('#out').getAttribute('data-diagnostics');
    assert.equal(JSON.parse(text).lastVerification.corrupt, 1);
    assert.doesNotMatch(text, /Ada|ABC0|\.pdf|group|Archive\//i);
    const n = clicks.length;
    await click('Retry missing files');
    await button('Back up open chat').waitFor({ state: 'visible', timeout: 30000 });
    assert.deepEqual(errors, []);
    assert.deepEqual(clicks.slice(n), ['pdf']);
    // The voice note named "missing" from notes() has since disappeared from Web.
    assert.match(
      await panel.locator('#last').innerText(),
      /1 recovered · 1 unresolved · 1 skipped/,
    );
    assert.match(await panel.locator('#details').textContent(), /Message not found on Web/);
    await click('Check files');
    await click('Verify files');
    await panel
      .locator('#verified')
      .filter({ hasText: 'files verified' })
      .waitFor({ timeout: 10000 });
    assert.equal(await panel.locator('.health-grid dt:has-text("Corrupt") + dd').innerText(), '0');
    await click('Close');
    console.log('PASS · Same-size corruption, diagnostics, targeted PDF recovery and verification');
    await click('Backup options');
    await click('Rescan older messages and files');
    await panel
      .locator('#step')
      .filter({ hasText: /page 1/ })
      .waitFor({ timeout: 12000 });
    await click('Stop');
    await button('Resume backup').waitFor({ timeout: 7000 });
    await click('Reload folder');
    await click('Resume backup');
    await done();
    assert.equal(await button('Resume backup').isVisible(), false);
    assert.deepEqual((await stored()).names, [
      'Ada',
      'Archived chat',
      'Case files',
      'Design group',
    ]);
    console.log('PASS · Stop, reopen folder, resume rescan, preserve excluded group');
  } catch (err) {
    if (panel)
      console.error(
        await panel
          .locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => ''),
      );
    throw err;
  } finally {
    await browser?.close();
    server.kill();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
