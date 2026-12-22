(() => {
  'use strict';
  const A = Archive;
  const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's');
  const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  const enc = (s) => String(s).split('/').map(encodeURIComponent).join('/');
  const js = (x) =>
    JSON.stringify(x)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  const style = `*{box-sizing:border-box}body{max-width:850px;margin:auto;padding:0 20px 60px;font:15px/1.55 system-ui,sans-serif;background:#f6f9f8;color:#182339;overflow-wrap:anywhere}a{color:#086656;text-decoration:none}a:hover{text-decoration:underline}header{position:sticky;top:0;background:#f6f9f8;padding:20px 0 12px;border-bottom:1px solid #dde2ec;z-index:2}h1{font-size:23px;letter-spacing:-.6px;margin:8px 0 0}small,time{font-size:13px;color:#627087}input{display:block;width:100%;font:inherit;padding:10px 14px;border:1px solid #cfd6e1;background:white;border-radius:8px;margin-top:13px}.chat,article{display:block;padding:14px 16px;background:white;border-bottom:1px solid #e2e6ed;color:inherit}article{scroll-margin-top:215px}article:target{background:#fff5d6}article.mine{border-left:3px solid #086656}pre{margin:5px 0;white-space:pre-wrap;font:inherit}b{font-size:14px}time{margin-left:10px}img,video,audio{display:block;max-width:100%;max-height:420px;margin:9px 0;border-radius:6px}.issue{color:#a14413}summary{cursor:pointer}nav{float:right}.tools{display:flex;gap:8px;align-items:stretch;margin-top:12px}input{margin:0;min-width:0}select{font:inherit;background:white;border:1px solid #cfd6e1;border-radius:7px;color:inherit;font-size:13px}.chat time{float:right;font-variant-numeric:tabular-nums}time{white-space:nowrap}@media(max-width:520px){body{padding-inline:10px}.chat time{float:none;margin:0;display:block}.tools input{font-size:13px;padding-inline:8px}}#results:empty{display:none}[hidden]{display:none}`;
  function shell(title, links, info, content, script) {
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; media-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${esc(title)} · ChatBindery</title><style>${style}</style><header><nav>${links}</nav><b>ChatBindery</b><h1 dir="auto">${esc(title)}</h1><small>${esc(info)}</small><div class="tools"><input type="search" id="q" aria-label="Search" placeholder="Search messages, people and files" dir="auto"><select id="order" aria-label="Sort results"><option value="new">Newest first</option><option value="old">Oldest first</option><option value="az">Name A–Z</option><option value="za">Name Z–A</option></select></div></header><div id="results"></div><main>${content}</main><script>const clean=${A.clean.toString()},digits=${A.digits.toString()},fold=${A.fold.toString()},sortRows=${A.sortRows.toString()};${script}</script></html>`;
  }
  function media(f) {
    if (f.missing) return '<small class="issue">' + A.fileLabel(f) + ' · ' + esc(f.name) + '</small>';
    const url = 'files/' + enc(f.path),
      ext = f.path.split('.').pop().toLowerCase(),
      audio = ['voice', 'audio'].includes(f.kind) || f.mime?.startsWith('audio/');
    let preview = '';
    if (/^(jpg|jpeg|png|webp|gif|avif)$/.test(ext))
      preview = `<img loading="lazy" src="${url}" alt="">`;
    else if (!audio && (/^(mp4|webm|mov|m4v|3gp)$/.test(ext) || f.mime?.startsWith('video/')))
      preview = `<video controls preload="none" src="${url}"></video>`;
    else if (audio || /^(ogg|opus|wav|mp3|m4a|oga|aac|flac|webm)$/.test(ext))
      preview = `<audio controls preload="none" src="${url}"></audio>`;
    return `<div>${preview}<a download href="${url}" dir="auto">${esc(f.name)}</a> <small>${A.fileLabel(f)} · ${A.bytes(f.size)}</small></div>`;
  }
  // This code runs only in a self-contained file the user opens offline.
  function browse(data) {
    const q = document.querySelector('#q'),
      order = document.querySelector('#order'),
      main = document.querySelector('main'),
      results = document.querySelector('#results');
    let timer;
    function search() {
      const s = fold(q.value);
      if (!data) {
        for (const row of main.children) row.hidden = !!s && !fold(row.textContent).includes(s);
        return;
      }
      main.hidden = !!s;
      results.replaceChildren();
      if (!s) return;
      const matches = [];
      for (const [name, url, at, rows] of data) {
        if (fold(name).includes(s)) matches.push({ name, at, i: 0, url, caption: 'Open chat' });
        rows.forEach(([text, date], i) => {
          const j = fold(text).indexOf(s);
          if (j >= 0)
            matches.push({
              name,
              at: date,
              i,
              url: url + '#m' + i,
              caption: text.slice(Math.max(0, j - 65), j + 110),
            });
        });
      }
      sortRows(matches, order.value);
      for (const hit of matches.slice(0, 300)) {
        const a = document.createElement('a');
        a.className = 'chat';
        a.href = hit.url;
        a.dir = 'auto';
        a.textContent = hit.name + ' · ' + hit.caption;
        results.append(a);
      }
      if (matches.length > 300) results.append('First 300 matches. Narrow your search.');
      if (!matches.length) results.textContent = 'No matches';
    }
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(search, 120);
    };
    order.onchange = () => {
      const rows = Array.from(main.children, (el) => ({
        el,
        name: el.dataset.name,
        at: el.dataset.at,
        i: Number(el.dataset.i),
      }));
      const fragment = document.createDocumentFragment();
      for (const row of sortRows(rows, order.value)) fragment.append(row.el);
      main.append(fragment);
      search();
    };
  }
  function chatHTML(c) {
    const blocks = A.libraryRows([c], { thread: c.key }).map(({ m, i, at, name }) => {
      const issue = A.status(m);
      return `<article id="m${i}" data-at="${esc(at)}" data-name="${esc(name)}" data-i="${i}" class="${m.mine ? 'mine' : ''}"><b dir="auto">${esc(name || 'Unknown sender')}</b><time dir="ltr">${esc(A.displayDate(at) || '—')}</time>
<pre dir="auto">${esc(m.body)}</pre>${m.previous?.length ? '<details><summary>Previous text</summary>' + m.previous.map((p) => '<pre dir="auto">' + esc(p) + '</pre>').join('') + '</details>' : ''}
${(m.files || []).map(media).join('')}${issue && issue !== 'Web image' ? '<small class="issue">' + esc([m.kind, m.name, issue].filter(Boolean).join(' · ')) + '</small>' : ''}</article>`;
    });
    return shell(
      c.name,
      '<a href="../../index.html">All chats</a> &nbsp; <a href="messages.json">JSON</a>',
      (c.group ? 'Group' : 'Chat') + ' · ' + count(blocks.length, 'message') + ' · ' + c.coverage,
      blocks.join('\n'),
      '(' + browse.toString() + ')(null);',
    );
  }
  function indexHTML(chats) {
    const totals = A.aggregate(chats);
    const sorted = A.libraryRows(chats);
    const links = sorted
      .map(({ c, at, i }) => {
        const s = A.summary(c);
        return `<a class="chat" data-at="${esc(at)}" data-name="${esc(c.name)}" data-i="${i}" href="${enc(c.dir)}/index.html"><time dir="ltr">${esc(A.displayDate(at) || '—')}</time><b dir="auto">${esc(c.name)}</b><br><small>${c.group ? 'Group' : 'Chat'} · ${count(s.messages, 'message')} · ${count(s.files, 'file')}${s.warnings ? ' · ' + s.warnings + ' to check' : ''}</small></a>`;
      })
      .join('\n');
    const data = sorted.map(({ c, at }) => [
      c.name,
      enc(c.dir) + '/index.html',
      at,
      c.messages.map((m) => [A.searchable({ ...m, at: A.displayDate(m.at) }), A.dateKey(m.at)]),
    ]);
    return shell(
      'Archive',
      '<a href="index.json">JSON</a> &nbsp; <a href="contacts.json">Contacts</a>',
      [
        count(totals.chats, 'conversation'),
        count(totals.groups, 'group'),
        count(totals.messages, 'message'),
        count(totals.files, 'file'),
      ].join(' · '),
      links,
      '(' + browse.toString() + ')(' + js(data) + ');',
    );
  }
  Object.assign(A, { esc, chatHTML, indexHTML });
})();
