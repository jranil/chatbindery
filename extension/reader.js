// Runs in Chrome's isolated world on the selected tab. No site storage or internal APIs.
(() => {
  'use strict';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s, p = document) => p?.querySelector(s);
  const all = (s, p = document) => [...(p?.querySelectorAll(s) || [])];
  const visible = (e) => !!e?.getClientRects().length;
  const tidy = (s) =>
    (s || '')
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .trim()
      .normalize();
  const text = (e) => tidy(e?.innerText || e?.textContent);
  function plain(e) {
    if (!e) return '';
    const copy = e.cloneNode(true);
    for (const n of all(
      '[data-testid*="quoted"],[data-testid="msg-meta"],button,[hidden],[aria-hidden="true"]:not(img)',
      copy,
    ))
      n.remove();
    for (const n of all('img[alt]', copy)) n.replaceWith(n.alt);
    for (const n of all('br', copy)) n.replaceWith('\n');
    for (const n of all('p,div', copy)) if (n.nextSibling) n.append('\n');
    return tidy(copy.textContent);
  }
  const ignore =
    '[data-testid*="quoted"],[data-testid*="profile-picture"],[data-testid*="avatar"],[data-testid*="reaction"],[data-testid*="link-preview"],[data-testid="reply-context"],footer,[hidden]';
  const match = (s, p) => all(s, p).find((e) => !e.closest(ignore));
  const cleanTitle = (el) => tidy(el?.title || plain(el));
  const pane = () => $('#pane-side') || $('[data-testid=chat-list]')?.parentElement;
  const panel = () =>
    $('#main [data-testid=conversation-panel-messages]') || $('#main [role=application]');
  const title = () =>
    cleanTitle(
      $('#main header [data-testid=conversation-info-header-chat-title]') ||
        $('#main header span[title]') ||
        $('#main header span[dir=auto]'),
    );
  const hasGroup = (e) =>
    !!$('[data-testid*=subgroup],[data-testid=group-chat-profile-picture],[data-icon*=group]', e) ||
    all('svg title', e).some((t) => /(?:^|-)group(?:-|$)/.test(text(t)));
  // Use only identity markers. A mention in a recent message isn't a group type.
  const announcementIcon = /(?:^|[-_ ])(?:announc(?:e|ement|ements)|megaphone|bullhorn)(?:[-_ ]|$)/i;
  const announcementTitle =
    /^(?:announcements?|community announcements?|اعلان[‌ ]?ها|اطلاعیه[‌ ]?ها|اعلانات|الإعلانات|إعلانات|Anuncios|Annonces|Ankündigungen)$/i;
  function isAnnouncement(container, name) {
    if (!container) return false;
    if (announcementTitle.test(tidy(name).replace(/^[📢📣\s]+/u, ''))) return true;
    return all('[data-icon],[data-testid],svg title,[aria-label]', container).some((el) => {
      if (el.closest('[data-testid=cell-frame-secondary],[data-testid=last-msg-status],[data-id]'))
        return false;
      return (
        announcementIcon.test(el.dataset.icon || '') ||
        announcementIcon.test(el.dataset.testid || '') ||
        (el.localName === 'title' && announcementIcon.test(text(el))) ||
        announcementTitle.test(tidy(el.getAttribute('aria-label')))
      );
    });
  }
  let area = 'all',
    current,
    turn = 0,
    stopped = false,
    inArchive = false;
  const blobs = new Map();
  // Keep the running operation and its scroll position while the user is away.
  // Waking a cancelled read must never click a control in the next chat.
  const waiting = new Set();
  function wake() {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function visibility() {
    chrome.runtime.sendMessage({ type: 'dayfile-visibility', hidden: document.hidden }).catch(() => {});
    if (!document.hidden) wake();
  }
  async function check(token = turn) {
    while (document.hidden && token === turn && !stopped) {
      visibility();
      await new Promise((resolve) => waiting.add(resolve));
    }
    if (token !== turn) throw Error('Chat skipped.');
    if (stopped) throw Error('Stopped');
  }
  async function until(test, ms, message, token = turn) {
    for (let elapsed = 0; elapsed < ms; elapsed += 120) {
      await check(token);
      const value = test();
      if (value) return value;
      await sleep(120);
    }
    await check(token);
    const value = test();
    if (value) return value;
    throw Error(message);
  }
  function press(el) {
    if (!visible(el)) throw Error('WhatsApp control unavailable.');
    const box = el.getBoundingClientRect();
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const EventClass = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      el.dispatchEvent(
        new EventClass(type, {
          bubbles: true,
          cancelable: true,
          view: window,
          button: 0,
          pointerType: 'mouse',
          isPrimary: true,
          clientX: box.x + box.width / 2,
          clientY: box.y + box.height / 2,
          buttons: type.endsWith('down') ? 1 : 0,
          detail: 1,
        }),
      );
    }
  }
  const archButton = () =>
    all(
      '[data-testid="archived"],[data-testid="archived-chat-list"],[data-testid="archived-chats"],button,[role=button],[tabindex="0"]',
    ).find(
      (el) =>
        visible(el) &&
        !el.closest('#main,[role=row],nav') &&
        (/^(Archived|بایگانی شده|بایگانی‌شده|بایگانی|الدردشات المؤرشفة|المؤرشفة|Archivados|Archiviert)(?:\s*\d+)?$/i.test(
          tidy(el.getAttribute('aria-label') || text(el)),
        ) ||
          /^(archived|archived-chat-list|archived-chats)$/.test(el.dataset.testid)),
    );
  function rowInfo(el) {
    const marker = el.querySelector('[data-chatlist-index]') || el;
    const index = Number(
      marker.dataset.chatlistIndex ??
        el.dataset.testid?.match(/list-item-(\d+)/)?.[1] ??
        Number(el.getAttribute('aria-rowindex')) - 1,
    );
    const target =
      $('[data-testid=cell-frame-title] span[title]', el) ||
      $('[data-testid=cell-frame-title]', el) ||
      $('span[title][dir]', el);
    const name = cleanTitle(target);
    if (!name || !Number.isInteger(index) || index < 0) return null;
    const summary = $('[data-testid=cell-frame-secondary]', el);
    const group = hasGroup(el) || !!(summary && all('span', summary).some((n) => text(n) === ':'));
    const unread = !!$('[data-testid=icon-unread-count],[aria-label*="unread" i]', el);
    const announcement = isAnnouncement(el, name);
    return { name, index, group, unread, announcement, area, el, marker, target };
  }
  const rows = () => all('[role=row]', pane()).filter(visible).map(rowInfo).filter(Boolean);
  async function back() {
    if (!inArchive) return;
    await check();
    const btn = all('button,[role=button]').find(
      (el) =>
        visible(el) &&
        !el.closest('#main,[role=row]') &&
        (/^(Back|بازگشت|رجوع|Atrás|Zurück)$/i.test(el.getAttribute('aria-label') || el.title) ||
          !!$('[data-icon=back],[data-testid=back]', el)),
    );
    if (!btn) throw Error('Return to All chats in WhatsApp.');
    press(btn);
    await until(archButton, 4000, 'Return to All chats in WhatsApp.');
    inArchive = false;
    area = 'all';
  }
  async function list(which, retry = true) {
    await check();
    current = null;
    if (which === 'archived' && !inArchive) {
      const btn = archButton();
      if (!btn) throw Error('Archived chats could not be opened.');
      const old = rows()[0]?.el;
      press(btn);
      await until(
        () => !archButton() && (rows()[0]?.el !== old || !old?.isConnected),
        5500,
        'Check Archived in WhatsApp.',
      );
      inArchive = true;
    } else if (which === 'all') {
      await back();
      const search = $(
        '#side [contenteditable=true][role=textbox], [data-testid=chat-list-search] [contenteditable=true]',
      );
      if (search && text(search)) throw Error('Clear the WhatsApp search first.');
      const allFilter = all('button,[role=button],[role=tab]').find(
        (el) =>
          !el.closest('#main,[role=row]') &&
          /^(All|همه|الكل|Todos|Toutes|Alle)$/i.test(tidy(el.getAttribute('aria-label') || text(el))),
      );
      if (
        allFilter &&
        (allFilter.getAttribute('aria-pressed') === 'false' ||
          allFilter.getAttribute('aria-selected') === 'false')
      ) {
        press(allFilter);
        await sleep(400);
      }
    }
    area = which;
    const p = await until(
      () => visible(pane()) && pane(),
      3500,
      'Open WhatsApp Web → Chats → All. Widen the window if needed.',
    );
    p.scrollTop = 0;
    await until(
      () => rows().length,
      5000,
      'Chat list unavailable. Open Chats → All and clear the search.',
    );
    await sleep(230);
    await check();
    const archived = which === 'all' && !!archButton();
    const map = new Map();
    let count = 0,
      last = -1,
      bottom = 0;
    function sample() {
      if (!p.isConnected) throw Error('The chat list changed. Run the backup again.');
      count = Math.max(count, Number($('[role=grid]', p)?.getAttribute('aria-rowcount')) || 0);
      for (const { el, marker, target, ...item } of rows()) {
        item.top = p.scrollTop + el.getBoundingClientRect().top - p.getBoundingClientRect().top;
        const old = map.get(item.index);
        if (old && old.name !== item.name) {
          if (retry) return false;
          throw Error('Chat order changed. Try again when the list settles.');
        }
        count = Math.max(count, item.index + 1);
        map.set(item.index, item);
      }
      return true;
    }
    for (let step = 0; step < 8000; step++) {
      await check();
      if (!sample()) return list(which, false);
      if (p.scrollTop + p.clientHeight >= p.scrollHeight - 3) {
        if (++bottom >= 2) break;
        p.scrollTop = p.scrollHeight;
        await sleep(450);
      } else {
        bottom = 0;
        if (last === p.scrollTop) break;
        last = p.scrollTop;
        p.scrollTop += Math.max(60, p.clientHeight * 0.72);
        await sleep(170);
      }
    }
    // A virtual list can change height or paint a row after scrolling.
    // Seek missing positions before accepting a shorter list.
    await check();
    for (let pass = 0; pass < 2 && map.size < count; pass++) {
      const missing = [];
      for (let i = 0; i < count && missing.length < 24; i++) if (!map.has(i)) missing.push(i);
      for (const i of missing) {
        if (map.has(i)) continue;
        const y =
          i === count - 1 ? p.scrollHeight : (p.scrollHeight * (i + 0.5)) / count - p.clientHeight / 2;
        p.scrollTop = Math.max(0, y);
        await sleep(320);
        await check();
        if (!sample()) return list(which, false);
      }
    }
    p.scrollTop = 0;
    const items = [...map.values()].sort((a, b) => a.index - b.index);
    const freq = new Map();
    for (const t of items) freq.set(t.name, (freq.get(t.name) || 0) + 1);
    for (const t of items) t.duplicate = freq.get(t.name) > 1;
    return { archived, items, count: Math.max(count, items.length, items.at(-1)?.index + 1 || 0) };
  }

  const same = (row, t) => row.name === t.name && (!t.duplicate || row.index === t.index);
  async function guard(token = turn) {
    await check(token);
    if (!current || title() !== current.title || !panel())
      throw Error('Chat changed. Skipped this chat.');
    const selected = rows().find((r) => r.marker.getAttribute('aria-selected') === 'true');
    if (selected && !same(selected, current)) throw Error('Chat selection changed.');
  }
  const payload =
    '[data-testid=msg-container],[data-pre-plain-text],.message-in .selectable-text,.message-out .selectable-text,[data-testid=conversation-text]';
  const messageRows = (p) =>
    all('[data-id]', p).filter(
      (e) =>
        !e.parentElement.closest('[data-id]') &&
        !e.closest(ignore) &&
        (e.matches('[data-testid^=conv-msg],.message-in,.message-out') || e.querySelector(payload)),
    );
  // WhatsApp keeps empty conv-msg containers outside the rendered window.
  // They identify positions, but must never replace a real message or stop an update.
  const populated = (e) =>
    !!e.querySelector(payload) || (e.matches('.message-in,.message-out') && !!e.textContent.trim());
  const messages = (p) => messageRows(p).filter(populated);
  function pendingRows(p) {
    const viewport = p.getBoundingClientRect();
    return messageRows(p)
      .filter((e) => {
        if (populated(e) || text(e)) return false;
        const r = e.getBoundingClientRect();
        return r.height > 0 && r.bottom > viewport.top && r.top < viewport.bottom;
      })
      .map((e) => e.dataset.id);
  }
  async function settle(p, token) {
    for (let n = 0; n < 8 && pendingRows(p).length; n++) {
      await sleep(120);
      await guard(token);
    }
  }
  async function open(t) {
    const token = ++turn;
    await check(token);
    const currentTitle = title();
    current = null;
    blobs.clear();
    if (t.area !== area) throw Error('Chat list changed.');
    const p = pane();
    if (!p?.clientHeight) throw Error('Widen WhatsApp Web to show the chat list.');
    let row;
    for (const offset of [0, -0.68, 0.68, -1.36, 1.36]) {
      p.scrollTop = Math.max(0, t.top - p.clientHeight * (0.38 + offset));
      await sleep(165);
      await check(token);
      row = rows().find((r) => same(r, t));
      if (row) break;
    }
    if (!row) throw Error('Chat moved or disappeared.');
    if (t.skipAnnouncements && row.announcement) return { announcement: true };
    row.el.scrollIntoView({ block: 'nearest' });
    const old = messages(panel())[0];
    const isActive = row.marker.getAttribute('aria-selected') === 'true' && title() === t.name;
    if (!isActive) {
      press(row.target);
      const ready = await until(
        () => {
          const r = rows().find((i) => same(i, t));
          if (
            t.skipAnnouncements &&
            r?.marker.getAttribute('aria-selected') === 'true' &&
            title() !== currentTitle &&
            isAnnouncement($('#main header'), title())
          )
            return 'announcement';
          return (
            title() === t.name &&
            panel() &&
            (!r?.marker.hasAttribute('aria-selected') ||
              r.marker.getAttribute('aria-selected') === 'true') &&
            (!old || !old.isConnected || old !== messages(panel())[0])
          );
        },
        5500,
        'Could not confirm the chat title and selection.',
        token,
      );
      if (ready === 'announcement') return { announcement: true };
    }
    await check(token);
    current = { ...t, title: t.name };
    await sleep(360);
    await guard(token);
    if (t.skipAnnouncements && isAnnouncement($('#main header'), title()))
      return { announcement: true };
    const latest = $(
      '#main [data-testid="down"], #main [data-icon="down"], #main [aria-label="Scroll to bottom"]',
    );
    if (visible(latest) && !latest.closest('[data-id],footer,header')) {
      press(latest.closest('button,[role=button]') || latest);
      await sleep(380);
      await guard(token);
    }
    const body = panel();
    body.scrollTop = body.scrollHeight;
    for (let i = 0; i < 12 && !messages(body).length; i++) await sleep(210);
    await guard(token);
    panel().scrollTop = panel().scrollHeight;
    await sleep(380);
    await guard(token);
    return {
      group:
        row.group ||
        hasGroup($('#main header')) ||
        !!$('[data-testid=group-chat-profile-picture]', panel()),
    };
  }

  const dayLabels =
    /^(?:today|yesterday|امروز|دیروز|اليوم|أمس|sunday|monday|tuesday|wednesday|thursday|friday|saturday|[\d۰-۹٠-٩]{1,4}[./-][\d۰-۹٠-٩]{1,2}[./-][\d۰-۹٠-٩]{1,4})$/i;
  function media(d, id) {
    const has = (s) => match(s, d);
    if (has('[data-testid*=view-once],[data-icon*=view-once],[data-icon*=viewonce]'))
      return { kind: 'view once' };
    const doc = has('[data-testid=document-thumb],[data-testid=document-thumb-details]');
    const voice = has('[data-testid*=ptt],[data-testid*=voice-note]');
    const video = has(
      'video,[data-testid*=video-thumb],[data-testid*=video-play],[data-icon=video-play]',
    );
    const audio = has('audio,[data-testid*=audio]');
    const sticker = has('[data-testid*=sticker]');
    const photo = has('[data-testid=image-thumb],[data-testid=media-url-provider]');
    const link = has('a[download]');
    const kind = voice
      ? 'voice'
      : video
        ? 'video'
        : audio
          ? 'audio'
          : doc || link
            ? 'document'
            : sticker
              ? 'sticker'
              : photo
                ? 'photo'
                : has('[data-testid*=media-state-download]')
                  ? 'file'
                  : '';
    if (!kind) return {};
    const name = tidy(
      link?.download || (doc && ($('span[title]', doc)?.title || text(doc).split('\n')[0])),
    );
    const candidates = all('audio,video,a[download],img', d)
      .filter(
        (e) =>
          !e.closest(ignore) &&
          (e.tagName !== 'IMG' ||
            ((kind === 'photo' || kind === 'sticker') &&
              e.naturalWidth > 40 &&
              !e.hasAttribute('data-plain-text'))),
      )
      .sort((a, b) => (b.naturalWidth || 100000) - (a.naturalWidth || 100000));
    for (const e of candidates) {
      const url = e.href || e.currentSrc || e.src || $('source', e)?.src;
      if (!url?.startsWith('blob:' + location.origin + '/')) continue;
      blobs.set(id, { url });
      return { kind, name, available: true, preview: e.tagName === 'IMG' };
    }
    return { kind, name };
  }
  function rowData(d, day) {
    const id = d.getAttribute('data-id');
    const stampNode = match('[data-pre-plain-text]', d);
    const stamp = tidy(stampNode?.dataset.prePlainText);
    const body = match('[data-testid=msg-container]', d) || d;
    const box = body.getBoundingClientRect(),
      outer = d.getBoundingClientRect();
    const mine =
      !!match('[data-testid=tail-out],.message-out', d) ||
      d.matches('.message-out') ||
      (!match('[data-testid=tail-in]', d) &&
        !d.matches('.message-in') &&
        (id.startsWith('true_') ||
          (box.left - outer.left > outer.right - box.right + 8 && !id.startsWith('false_'))));
    const author = match('[data-testid=author]', body);
    const sender = tidy(stamp.match(/\]\s*(.+?):\s*$/)?.[1] || plain(author) || (mine ? 'You' : ''));
    const scope = stampNode || body;
    const parts = all(
      '[data-testid~=selectable-text],.selectable-text,[data-testid=conversation-text],[data-testid*=caption]',
      scope,
    ).filter((e) => !e.closest(ignore + ', [data-testid=author]'));
    const content =
      parts
        .filter((e) => !parts.some((p) => p !== e && p.contains(e)))
        .map(plain)
        .filter(Boolean)
        .join('\n') || (stampNode ? plain(stampNode) : '');
    const time =
      text(match('[data-testid=msg-meta]', d)).match(
        /[\d۰-۹٠-٩]{1,2}:[\d۰-۹٠-٩]{2}(?:\s?[ap]m)?/i,
      )?.[0] || '';
    const file = media(d, id);
    return {
      id,
      stamp,
      day,
      time,
      mine,
      sender,
      body: content,
      ...file,
      cut: !!match('[data-testid=read-more],[data-testid=read-more-button]', d),
      unknown: !file.kind && !content,
      group: !!author && !mine,
    };
  }
  async function page(older) {
    const token = turn;
    await guard(token);
    blobs.clear();
    let p = panel(),
      atEnd = false;
    if (older === 'retry') {
      // A new viewport can replace the old one while a chat is loading.
      for (let n = 0; n < 10 && !messages(p).length; n++) {
        await sleep(240);
        await guard(token);
        p = panel();
      }
    } else if (older) {
      const first = messageRows(p)[0]?.dataset.id;
      const pos = p.scrollTop;
      const prior = new Set(messages(p).map((el) => el.dataset.id));
      p.scrollTop = Math.max(0, pos - p.clientHeight * 0.58);
      await sleep(350);
      await guard(token);
      p = panel();
      // When virtualization drops the overlap, try a smaller step before
      // reporting a genuine gap. Don't scroll past the original position.
      if (prior.size && !messages(p).some((el) => prior.has(el.dataset.id))) {
        await settle(p, token);
        if (p.scrollTop < pos && !messages(p).some((el) => prior.has(el.dataset.id))) {
          p.scrollTop = Math.min(pos, p.scrollTop + p.clientHeight * 0.28);
          await sleep(320);
          await guard(token);
          p = panel();
        }
      }
      if (p.scrollTop <= 2) {
        for (let n = 0; n < 8 && messageRows(p)[0]?.dataset.id === first && p.scrollTop <= 2; n++) {
          if (/older messages|end-to-end encrypted/i.test(p.innerText.slice(0, 170)) && n >= 2) break;
          await sleep(230);
          await guard(token);
        }
        atEnd = p.scrollTop <= 2 && messageRows(p)[0]?.dataset.id === first;
      }
    }
    await settle(p, token);
    const more = all('[data-testid=read-more],[data-testid=read-more-button]', p).filter(
      (e) => !e.closest(ignore) && !e.closest('a') && visible(e),
    );
    for (const el of more) press(el);
    if (more.length) await sleep(200);
    await guard(token);
    if (p !== panel()) throw Error('Chat view changed. Retry this chat.');
    const labels = all('span,div', p).filter(
      (e) => !e.children.length && !e.closest('[data-id]') && dayLabels.test(text(e)),
    );
    let day = '',
      i = 0;
    const data = messages(p).map((d) => {
      while (i < labels.length && labels[i].compareDocumentPosition(d) & 4) day = text(labels[i++]);
      return rowData(d, day);
    });
    const banner = p.innerText.slice(0, 190);
    const pending = pendingRows(p);
    const ids = new Set([...pending, ...data.map((m) => m.id)]);
    return {
      data,
      pending,
      order: messageRows(p)
        .map((el) => el.dataset.id)
        .filter((id) => ids.has(id)),
      atEnd,
      top: p.scrollTop <= 2,
      phone: /older messages|روی تلفن|پیام‌های قدیمی‌تر/i.test(banner),
      pos: Math.round(p.scrollTop),
      height: p.scrollHeight,
    };
  }
  async function chunk({ id, offset }) {
    await guard();
    const source = blobs.get(id);
    if (!source || !Number.isSafeInteger(offset) || offset < 0) return null;
    try {
      if (!source.blob) {
        const res = await fetch(source.url, { credentials: 'omit', redirect: 'error' });
        if (!res.ok) return null;
        source.blob = await res.blob();
      }
      const { blob } = source;
      if (!blob.size || offset >= blob.size) return null;
      const part = blob.slice(offset, offset + 768 * 1024);
      const encoded = await new Promise((resolve, reject) => {
        const f = new FileReader();
        f.onerror = reject;
        f.onload = () => resolve(f.result.split(',')[1]);
        f.readAsDataURL(part);
      });
      if (offset + part.size >= blob.size) delete source.blob;
      return { encoded, size: blob.size, mime: blob.type };
    } catch {
      return null;
    }
  }
  const methods = {
    list,
    open,
    page,
    chunk,
    cancel: () => {
      turn++;
      current = null;
      blobs.clear();
      wake();
    },
    back,
    stop: () => {
      stopped = true;
      blobs.clear();
      wake();
    },
    end: () => {
      turn++;
      stopped = true;
      document.removeEventListener('visibilitychange', visibility);
      wake();
      blobs.clear();
      current = null;
    },
  };
  globalThis.DayfileReader?.('end').catch(() => {});
  document.addEventListener('visibilitychange', visibility);
  globalThis.DayfileReader = async (op, data) => {
    if (!Object.hasOwn(methods, op)) throw Error('Unknown operation.');
    return methods[op](data);
  };
})();
