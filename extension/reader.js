// Runs in Chrome's isolated world on the selected tab. No site storage or internal APIs.
(() => {
  'use strict';
  const session = globalThis.crypto?.randomUUID() || null;
  const pendingTimers = new Map();
  function sleep(ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer);
        resolve();
      }, ms);
      pendingTimers.set(timer, reject);
    });
  }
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
  const outsideMedia =
    '[data-testid*="quoted"],[data-testid*="profile-picture"],[data-testid*="avatar"],[data-testid*="reaction"],[data-testid*="link-preview"],[data-testid="reply-context"],footer';
  const ignore = outsideMedia + ',[hidden]';
  const match = (s, p) => all(s, p).find((e) => !e.closest(ignore));
  const cleanTitle = (el) => tidy(el?.title || plain(el));
  const pane = () => $('#pane-side') || $('[data-testid=chat-list]')?.parentElement;
  function panel() {
    const root = $('#main [data-testid=conversation-panel-messages]') || $('#main [role=application]');
    // In some layouts the message list sits inside the actual scrolling viewport.
    for (let p = root; p && p.id !== 'main'; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))
        return p;
    }
    return root;
  }
  const reversed = (p) => getComputedStyle(p).flexDirection === 'column-reverse';
  const position = (p) =>
    p.scrollTop + (reversed(p) ? Math.max(0, p.scrollHeight - p.clientHeight) : 0);
  function seek(p, y) {
    p.scrollTop = Math.max(0, y) - (reversed(p) ? Math.max(0, p.scrollHeight - p.clientHeight) : 0);
  }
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
  const announcementIcon = /(?:^|[-_ ])(?:announc(?:e|ements?|ing)|megaphone|bullhorn)(?:[-_ ]|$)/i;
  const announcementTitle =
    /^(?:(?:community )?announcements?(?: group| chat)?|اعلان(?: ها|ات)?|اطلاعیه(?: ها)?|اطلاع رسانی|(?:ال)?[اإ]علانات(?: المجتمع)?|Anuncios|Annonces|Ankündigungen|Avisos|Comunicados)$/i;
  function announcementLabel(value) {
    const label = tidy(value)
      .replace(/[\u200c\s]+/g, ' ')
      .replace(/ي/g, 'ی');
    return (
      /^[📣📢]/u.test(label) ||
      label.split(/\s*[·•|:–—]\s*|\s+-\s+|[()]/).some((s) => announcementTitle.test(s.trim()))
    );
  }
  function isAnnouncement(container, name) {
    if (announcementLabel(name)) return true;
    if (!container) return false;
    return [
      container,
      ...all('[data-icon],[data-testid],svg title,[aria-label],[title],img[alt]', container),
    ].some((el) => {
      // Ignore previews and message badges even if the enclosing list row has a data-id.
      if (
        el.closest?.(
          '[data-testid=cell-frame-secondary],[data-testid=last-msg-status],[data-testid*=last-message]',
        )
      )
        return false;
      const icon = (el.dataset?.icon || '') + ' ' + (el.dataset?.testid || '');
      return (
        announcementIcon.test(icon) ||
        (el.localName === 'title' && announcementIcon.test(text(el))) ||
        announcementLabel(el.getAttribute?.('aria-label')) ||
        announcementLabel(el.getAttribute?.('title') || el.alt) ||
        (container.localName === 'header' &&
          el.matches?.('[data-testid*=subtitle],[data-testid*=secondary]') &&
          announcementLabel(text(el)))
      );
    });
  }
  let area = 'all',
    current,
    turn = 0,
    stopped = false,
    inArchive = false;
  const blobs = new Map();
  let transfer;
  function interrupt() {
    transfer?.abort();
    closeAlbum();
    blobs.clear();
    current = null;
    wake();
    for (const [timer, reject] of pendingTimers) {
      clearTimeout(timer);
      reject(Error(stopped ? 'Stopped' : 'Chat skipped.'));
    }
    pendingTimers.clear();
  }
  // Keep the running operation and its scroll position while the user is away.
  // Waking a cancelled read must never click a control in the next chat.
  const waiting = new Set();
  function wake() {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function visibility() {
    chrome.runtime
      .sendMessage({ type: 'dayfile-visibility', session, hidden: document.hidden })
      .catch(() => {});
    if (!document.hidden) wake();
  }
  async function check(token = turn) {
    while (document.hidden && token === turn && !stopped) {
      visibility();
      await new Promise((resolve) => waiting.add(resolve));
    }
    if (stopped) throw Error('Stopped');
    if (token !== turn) throw Error('Chat skipped.');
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
  // Compare dated sidebar previews only when the row is unambiguous. A
  // minute that's still in progress could contain two identical messages.
  function sidebarPreview(el, item) {
    if (!el || item.unread) return '';
    const preview = $('[data-testid=cell-frame-secondary]', el);
    const rest = text(el).replace(item.name, '').trim();
    const stamp = rest
      .split('\n')[0]
      ?.trim()
      .replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) & 15));
    const clock = stamp.match(/^(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?$/i);
    if (!clock && !dayLabels.test(stamp)) return '';
    const now = new Date();
    if (clock) {
      const h = clock[3] ? (Number(clock[1]) % 12) + (/p/i.test(clock[3]) ? 12 : 0) : Number(clock[1]);
      if (h * 60 + Number(clock[2]) >= now.getHours() * 60 + now.getMinutes() - 1) return '';
    }
    const body = preview || el;
    const label = preview ? text(preview) : rest.split('\n').slice(1).join(' ');
    const icons = all('[data-icon],img[alt]', body)
      .map((e) => e.dataset.icon || e.alt)
      .filter(Boolean);
    if (!label && !icons.length) return '';
    const day = /^\d{1,4}[./-]/.test(stamp) ? '' : now.toDateString();
    return JSON.stringify([day, stamp, label, icons]);
  }
  async function previewKey(preview) {
    if (!preview) return '';
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(preview));
    return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
  }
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
        item.previewKey = sidebarPreview(el, item);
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
    await Promise.all(
      items.map(async (item) => {
        item.previewKey = await previewKey(item.previewKey);
      }),
    );
    return { archived, items, count: Math.max(count, items.length, items.at(-1)?.index + 1 || 0) };
  }

  const same = (row, t) => row.name === t.name && (!t.duplicate || row.index === t.index);
  async function guard(token = turn) {
    await check(token);
    if (!current || title() !== current.title || !panel())
      throw Error('Chat changed. Skipped this chat.');
    const selected = selectedRow();
    if (selected && !same(selected, current)) throw Error('Chat selection changed.');
  }
  const voiceNote =
    '[data-testid*=ptt],[data-testid*=voice-note],[data-testid*=voice-message],[data-icon*=ptt],[data-icon*=voice-note],[aria-label*="voice message" i],[aria-label*="voice note" i],[aria-label*="پیام صوتی"]';
  const videoNote =
    '[data-testid*=ptv],[data-icon*=ptv],[data-testid*=video-note],[data-icon*=video-note],[data-testid*=video-message],[aria-label*="Picture-in-picture" i],[title*="Picture-in-picture" i],[data-icon*="picture-in-picture"],[data-icon="video-pip"],[aria-label^="Play video" i],[aria-label*="video message" i],[aria-label*="video note" i],[aria-label*="پیام ویدیویی"]';
  const payload =
    '[data-testid=msg-container],[data-pre-plain-text],.message-in .selectable-text,.message-out .selectable-text,[data-testid=conversation-text],audio,video,a[download],[data-testid*=document-thumb],[data-testid=media-state-download],' +
    voiceNote +
    ',' +
    videoNote;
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
  function selectedRow() {
    return (
      pane() &&
      rows().find(
        (r) =>
          r.marker.getAttribute('aria-selected') === 'true' ||
          r.el.getAttribute('aria-selected') === 'true',
      )
    );
  }
  async function selected() {
    await check();
    const name = title(),
      row = selectedRow();
    if (!name || !panel() || (row && row.name !== name))
      throw Error('Open a chat in WhatsApp Web first.');
    return {
      name,
      openChat: true,
      group: !!row?.group,
      index: row?.index,
      duplicate: !!row && rows().some((r) => r.name === name && r.index !== row.index),
      announcement: !!row?.announcement || isAnnouncement($('#main header'), name),
    };
  }
  async function open(t) {
    const token = ++turn;
    await check(token);
    current = null;
    blobs.clear();
    const row = t.openChat ? await selected() : await selectRow(t, token);
    if (t.openChat && !same(row, t)) throw Error('Chat changed. Try again.');
    if (t.skipAnnouncements && row.announcement) return { announcement: true };
    await check(token);
    current = { ...t, title: t.name };
    await sleep(360);
    await guard(token);
    if (t.skipAnnouncements && isAnnouncement($('#main header'), title()))
      return { announcement: true };
    await latest(token);
    if (t.skipAnnouncements && isAnnouncement($('#main header'), title()))
      return { announcement: true };
    const active = rows().find((r) => same(r, t));
    return {
      previewKey: active ? await previewKey(sidebarPreview(active.el, active)) : '',
      group:
        row.group ||
        row.announcement ||
        isAnnouncement($('#main header'), title()) ||
        hasGroup($('#main header')) ||
        !!$('[data-testid=group-chat-profile-picture]', panel()),
    };
  }
  async function selectRow(t, token) {
    const currentTitle = title();
    if (t.area !== area) throw Error('Chat list changed.');
    const p = pane();
    if (!p?.clientHeight) throw Error('Widen WhatsApp Web to show the chat list.');
    const find = () => rows().find((r) => same(r, t));
    let row = find();
    // Recycled sidebar rows can still be showing the previous viewport after a
    // scroll. Recheck the target position before trying a neighboring window.
    const center = t.top - p.clientHeight * 0.38;
    const offsets = [
      center,
      center - p.clientHeight * 0.65,
      center + p.clientHeight * 0.65,
      center - p.clientHeight * 1.3,
      center + p.clientHeight * 1.3,
      0,
      center,
    ];
    for (const y of offsets) {
      if (row) break;
      p.scrollTop = Math.max(0, y);
      for (let n = 0; n < 3 && !row; n++) {
        await sleep(140);
        await check(token);
        row = find();
      }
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
    return row;
  }

  function bottomControl() {
    return all(
      '#main [data-testid="scroll-to-bottom"],#main [data-icon="scroll-to-bottom"],#main [data-testid="down"],#main [data-icon="down"],#main [aria-label="Scroll to bottom"],#main [aria-label="Jump to latest message"]',
    ).find((el) => visible(el) && !el.closest('[data-id],footer,header,a,[role=menu]'));
  }
  async function latest(token) {
    // A reopened conversation can initially show its old scroll position or
    // the first unread message. Wait for the rendered tail, not just the header.
    let last = '',
      stable = 0,
      jumps = 0;
    for (let i = 0; i < 32; i++) {
      await guard(token);
      const p = panel();
      const button = bottomControl();
      if (button && jumps < 2 && (jumps === 0 || i === 9)) {
        press(button.closest('button,[role=button]') || button);
        jumps++;
        stable = 0;
      } else {
        seek(p, p.scrollHeight - p.clientHeight);
        const tail = messages(p).at(-1)?.dataset.id;
        const key = tail && tail + ':' + p.scrollHeight;
        const bottom = p.scrollHeight - p.clientHeight - position(p) < 3;
        if (key && key === last && bottom && !pendingRows(p).length && !button) {
          if (++stable >= 5) return;
        } else stable = 0;
        last = key;
      }
      await sleep(180);
    }
    await guard(token);
    const p = panel();
    if (bottomControl() || p.scrollHeight - p.clientHeight - position(p) > 3)
      throw Error('Could not reach the newest messages. Retry this chat.');
  }

  // Only inspect a contact's own info panel, never message text or hidden identifiers.
  const infoLabel =
    /^(?:contact info(?:rmation)?|اطلاعات مخاطب|معلومات جهة الاتصال|info\.? del contacto|kontak[t]?info|infos du contact)$/i;
  function contactDrawer() {
    const roots = all(
      '[data-testid="contact-info-drawer"],[data-testid="drawer-right"],[data-testid="contact-info"],[role=dialog],aside',
    );
    const info = roots.find(
      (el) =>
        visible(el) &&
        !el.closest('#main [data-id]') &&
        (el.matches('[data-testid="contact-info-drawer"],[data-testid="contact-info"]') ||
          infoLabel.test(tidy(el.getAttribute('aria-label'))) ||
          all('header,h1,h2,[role=heading]', el).some((h) => infoLabel.test(text(h)))),
    );
    if (info) return info;
    // Some builds omit drawer test IDs but still expose the Contact info header.
    const header = all('header').find(
      (h) => visible(h) && !h.closest('#main,#side') && infoLabel.test(text(h)),
    );
    for (
      let el = header?.parentElement;
      el && el.id !== 'app' && el !== document.body;
      el = el.parentElement
    ) {
      if (el.querySelector('#main,#side,#pane-side')) break;
      if (
        el.matches('section,aside,[role=complementary],[data-testid*=drawer]') ||
        el.querySelector('span[dir=ltr],a[href^="tel:"],[data-testid*="phone"]')
      )
        return el;
    }
    return null;
  }
  function profileNumber(root) {
    const fields = all(
      'a[href^="tel:"],[data-testid*="phone-number"],[data-testid="contact-info-phone"],span[dir=ltr],span.selectable-text',
      root,
    );
    for (const el of fields) {
      if (
        !visible(el) ||
        el.closest(
          '[data-id],[data-testid*=about],[data-testid*=status],[data-testid*=group],[data-testid*=description]',
        )
      )
        continue;
      const value = text(el).replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) & 15));
      const explicit = el.matches('a[href^="tel:"],[data-testid*="phone"]');
      if (
        (explicit || value.startsWith('+')) &&
        /^\+?[\d ().-]+$/.test(value) &&
        /^\+?\d{7,15}$/.test(value.replace(/[ ().-]/g, ''))
      )
        return value;
    }
    return '';
  }
  async function profile() {
    const token = turn;
    await guard(token);
    const header = $('#main header');
    if (!header || hasGroup(header) || contactDrawer()) return '';
    const target =
      $('[data-testid=conversation-info-header-chat-title]', header) ||
      all('span[title],span[dir=auto]', header).find((el) => cleanTitle(el) === current.title);
    if (!visible(target) || cleanTitle(target) !== current.title || target.closest('a,[role=menu]'))
      return '';
    const control = target.closest('button,[role=button]');
    if (control && /call|menu|search|video/i.test(control.getAttribute('aria-label') || control.title))
      return '';
    let drawer;
    try {
      press(target);
      for (let i = 0; i < 16; i++) {
        await sleep(120);
        await guard(token);
        drawer = contactDrawer();
        if (!drawer) continue;
        const number = profileNumber(drawer);
        if (number) return number;
      }
      return '';
    } finally {
      // Leave pre-existing drawers alone. Close only the one this read opened.
      drawer ||= contactDrawer();
      if (drawer?.isConnected && title() === cleanTitle(target)) {
        const close = all('button,[role=button]', drawer).find(
          (b) =>
            visible(b) &&
            (/^(?:Close|Back|بستن|بازگشت|إغلاق|رجوع|Cerrar|Schließen|Fermer)$/i.test(
              b.getAttribute('aria-label') || b.title,
            ) ||
              !!$('[data-icon=back],[data-icon=x],[data-testid=back],[data-icon=close]', b)),
        );
        if (close) press(close);
      }
    }
  }

  const dayLabels =
    /^(?:today|yesterday|امروز|دیروز|اليوم|أمس|sunday|monday|tuesday|wednesday|thursday|friday|saturday|[\d۰-۹٠-٩]{1,4}[./-][\d۰-۹٠-٩]{1,2}[./-][\d۰-۹٠-٩]{1,4})$/i;
  const localBlob = (url) => url?.startsWith('blob:' + location.origin + '/');
  const downloadLabel =
    /^(?:download|دانلود|بارگیری|تنزيل|تحميل|descargar|télécharger|herunterladen|baixar)(?:$|[\s:])/i;
  const downloadIcons =
    '[data-testid="media-state-download"],[data-testid="download"],[data-icon="download"],[data-icon="download-alt"],[data-icon="ic-download"],[data-icon="ic-download-alt"],[data-icon="ptt-download"],[data-icon="video-download"],[data-icon="audio-download"],[data-icon="document-download"],[data-testid="document-download"]';
  const viewOnce =
    '[data-testid*=view-once],[data-icon*=view-once],[data-icon*=viewonce],[data-testid*=viewonce],[aria-label^="View once" i],[title^="View once" i],[data-testid*=view_once],[data-icon*=ptt-once],[aria-label*="فقط یک بار"],[aria-label*="یک‌بار مشاهده"]';
  const downloadName = (el) =>
    tidy(el?.getAttribute('aria-label') || el?.getAttribute('title') || text(el));
  const loading = (row) =>
    !!match(
      '[role=progressbar],[data-testid*=progress],[data-icon*=cancel],[data-testid*=downloading],[data-testid=loading-spinner]',
      row,
    );
  function downloadControl(d) {
    return all(downloadIcons + ',button,[role=button]', d).find((el) => {
      if (
        !visible(el) ||
        el.closest(
          ignore +
            ',a,[disabled],[aria-disabled=true],[contenteditable=true],[data-testid*=quick-reply],[data-testid*=cta-button],[data-testid*=interactive-message]',
        )
      )
        return false;
      if (el.matches(downloadIcons)) return true;
      const label = tidy(el.getAttribute('aria-label') || el.getAttribute('title'));
      // A chat message or a business reply button can also contain "Download".
      return downloadLabel.test(label) && !el.querySelector('a,[data-pre-plain-text]');
    });
  }
  const fileExtension = /\.[a-z0-9]{1,12}$/i;
  function documentName(row, doc, link, control) {
    if (link?.download) return tidy(link.download);
    // WhatsApp can render only an icon as the document marker. The filename
    // and the View "name.pdf" description live on the containing button.
    const label = downloadName(control)
      .replace(downloadLabel, '')
      .trim()
      .replace(/^["“]|["”]$/g, '');
    if (doc) {
      const button = doc.closest('button,[role=button]') || doc;
      const candidates = [button, doc, ...all('[title],[aria-label],[aria-description]', row)].filter(
        (el) => !el.closest(ignore + ',a,.selectable-text'),
      );
      for (const el of candidates) {
        for (const attr of ['title', 'aria-description', 'aria-label']) {
          const desc = tidy(el.getAttribute(attr));
          const quoted = desc.match(/["“«](.+\.[a-z0-9]{1,12})["”»]$/i);
          if (quoted) return tidy(quoted[1]);
        }
      }
      for (const el of [doc, ...all('span[title],span[dir],span,bdi', button), button]) {
        if (el.closest(ignore)) continue;
        const title = tidy(el.getAttribute('title'));
        if (fileExtension.test(title)) return title;
        const line = text(el)
          .split('\n')
          .find((part) => fileExtension.test(tidy(part)));
        if (line) return tidy(line);
      }
    }
    return fileExtension.test(label) ? label : '';
  }
  function media(d, id) {
    const has = (s) => match(s, d);
    if (all(viewOnce, d).some((e) => !e.closest(outsideMedia))) return { kind: 'view once' };
    const doc = has(
      '[data-testid*=document-thumb],[data-testid=document-message],[data-icon=document],[data-testid*=document-title],button[title^="View " i][title*="."],[role=button][title^="View " i][title*="."]',
    );
    const voice = has(voiceNote);
    const round = has(videoNote);
    const source = (selector) => all(selector, d).find((e) => !e.closest(outsideMedia));
    const video = has(
      '[data-testid*=video-thumb],[data-testid*=video-play],[data-icon*=video-play],[data-testid=video-message]',
    );
    const audio = source('audio') || has('[data-testid*=audio],[data-icon*=audio]');
    const sticker = has('[data-testid*=sticker]');
    const photos =
      '[data-testid=image-thumb],[data-testid=media-url-provider],[data-testid=media-album-grid-cell]';
    const photo = d.matches(photos) || has(photos);
    const link = source('a[download]');
    const control = downloadControl(d);
    const kind =
      round || video || source('video')
        ? 'video'
        : voice
          ? 'voice'
          : audio
            ? 'audio'
            : doc || link
              ? 'document'
              : sticker
                ? 'sticker'
                : photo
                  ? 'photo'
                  : control
                    ? 'file'
                    : '';
    if (!kind) return {};
    const name = documentName(d, doc, link, control);
    const candidates = all('audio,video,a[download],img', d)
      .filter(
        (e) =>
          !e.closest(e.tagName === 'IMG' ? ignore : outsideMedia) &&
          (e.tagName !== 'AUDIO' || kind === 'audio' || kind === 'voice') &&
          (e.tagName !== 'IMG' ||
            ((kind === 'photo' || kind === 'sticker') &&
              e.naturalWidth > 40 &&
              !e.hasAttribute('data-plain-text'))),
      )
      .sort((a, b) => (b.naturalWidth || 100000) - (a.naturalWidth || 100000));
    for (const e of candidates) {
      const url = [e.href, e.currentSrc, e.src, $('source', e)?.src].find(localBlob);
      if (!url) continue;
      blobs.set(id, { url });
      const preview = e.tagName === 'IMG';
      return { kind, name, available: true, preview, downloadable: preview && !!control };
    }
    return {
      kind,
      name,
      downloadable: !!control || ['voice', 'audio', 'video', 'document', 'photo'].includes(kind),
    };
  }

  // Only use Download on the requested message. Never play a voice note or video,
  // follow a link, or open a view-once item to try to obtain its contents.
  const messageById = (id) => messageRows(panel()).find((row) => row.dataset.id === id);
  const menuItems = () =>
    all(
      '[role=menuitem],[data-testid=mi-download],[role=menu] [role=button],[data-animate-dropdown] [role=button],[data-animate-dropdown] button,[data-animate-dropdown] li,[data-testid=dropdown] [role=button],[data-animate-dropdown-item]',
    ).filter(visible);
  const mediaTarget = (row) =>
    match(voiceNote + ',' + videoNote, row) || match('[data-testid=msg-container]', row) || row;
  const messageMenu =
    '[aria-label^="Context menu for message" i],[aria-label="Message options" i],[aria-label="گزینه‌های پیام"],[data-testid=msg-dropdown],[data-testid=message-dropdown],[data-icon=down-context],[data-icon$=chevron-down-context],[data-icon=ic-chevron-down],[data-icon=down]';
  function menuToggle(row) {
    return all(messageMenu, row).find(
      (el) =>
        visible(el) &&
        !el.closest(
          ignore +
            ',a,.selectable-text,[contenteditable=true],[data-testid*=interactive-message],[aria-expanded=true],[disabled],[aria-disabled=true]',
        ),
    );
  }
  async function menuDownload(row, token) {
    const id = row.dataset.id;
    const box = mediaTarget(row);
    for (const type of ['pointerover', 'mouseover', 'mousemove']) {
      const EventClass = type === 'pointerover' ? PointerEvent : MouseEvent;
      box.dispatchEvent(new EventClass(type, { bubbles: true, view: window, pointerType: 'mouse' }));
    }
    await sleep(150);
    await guard(token);
    // On narrow layouts the menu button can be clipped or absent. The same
    // menu opens on a contextmenu event on the message, without pressing Play.
    for (const useContext of [false, true]) {
      const live = messageById(id);
      if (!live || live.querySelector(viewOnce)) return null;
      const toggle = menuToggle(live);
      const existing = new Set(menuItems());
      if (useContext) {
        const target = mediaTarget(live);
        if (target.closest('a,[contenteditable=true],[data-testid*=interactive-message]')) return null;
        const bounds = target.getBoundingClientRect();
        target.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            view: window,
            button: 2,
            buttons: 2,
            clientX: Math.min(innerWidth - 1, Math.max(1, bounds.left + bounds.width / 2)),
            clientY: Math.min(innerHeight - 1, Math.max(1, bounds.top + bounds.height / 2)),
          }),
        );
      } else if (toggle) press(toggle);
      else continue;
      let opened = [];
      for (let i = 0; i < 8; i++) {
        await sleep(90);
        await guard(token);
        if (!messageById(id)) return null;
        opened = menuItems().filter((item) => !existing.has(item));
        const action = opened.find(
          (el) =>
            !opened.some((item) => item !== el && el.contains(item)) &&
            !el.closest('a,[aria-disabled=true],[disabled]') &&
            !el.querySelector('a') &&
            (el.dataset.testid === 'mi-download' ||
              downloadLabel.test(downloadName(el)) ||
              !!el.querySelector(downloadIcons)),
        );
        if (action) return action;
        if (i >= 3 && !opened.length && !toggle) break;
      }
      if (opened.length) {
        if (!useContext && visible(toggle)) press(toggle);
        else
          opened[0].dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Escape',
              code: 'Escape',
              bubbles: true,
              cancelable: true,
            }),
          );
        return null;
      }
    }
    return null;
  }
  // Media links created outside the message have generated filenames. Don't
  // associate unrelated downloads (including another message's link) by type alone.
  function matchesFile(info, name) {
    if (info.name && name === info.name) return true;
    if (info.kind === 'photo')
      return /^(?:WhatsApp[ _-]Image[ _-]\d|IMG[-_]\d{8}-WA\d).*?\.(?:jpe?g|png|webp|heic)$/i.test(
        name,
      );
    if (info.kind === 'video')
      return /^(?:WhatsApp[ _-](?:Video|PTV)|(?:PTV|VID)[-_]\d).*?\.(?:mp4|webm|mov|3gp|m4v)$/i.test(
        name,
      );
    if (info.kind === 'voice' || info.kind === 'audio')
      return /^(?:WhatsApp[ _-](?:Audio|PTT|Voice)|(?:PTT|AUD)[-_]\d).*?\.(?:ogg|opus|oga|mp3|m4a|mp4|wav|aac|flac|webm)$/i.test(
        name,
      );
    return false;
  }

  async function readBlob(url) {
    if (!localBlob(url)) return null;
    transfer = new AbortController();
    const res = await fetch(url, { credentials: 'omit', redirect: 'error', signal: transfer.signal });
    return res.ok ? res.blob() : null;
  }
  // Track only a synthetic save generated by the requested control. The page
  // can revoke a detached anchor's URL before its click handler returns.
  function watchDownload(info, token, target) {
    let captured, filename;
    function capture(event, a, url, name) {
      if (
        captured ||
        !localBlob(url) ||
        token !== turn ||
        stopped ||
        title() !== current?.title ||
        a?.closest(outsideMedia)
      )
        return;
      const live = target();
      const owner = a?.closest('[data-id]');
      if (!live || (owner ? !owner.contains(live) || !live.contains(a) : !matchesFile(info, name)))
        return;
      filename = name;
      // Start reading synchronously. The page can revoke the URL as soon as click() returns.
      captured = readBlob(url).catch(() => null);
      event.preventDefault();
    }
    function onDownload(event) {
      const a = event.target.closest?.('a[download]');
      if (!event.isTrusted && a) capture(event, a, a.href, tidy(a.download));
    }
    // A detached anchor's click never bubbles to document. Chrome still emits
    // a navigation event for the download before it releases the blob.
    function onNavigate(event) {
      if (event.userInitiated || event.downloadRequest == null || event.defaultPrevented) return;
      capture(event, event.sourceElement, event.destination.url, tidy(event.downloadRequest));
    }
    document.addEventListener('click', onDownload, true);
    window.navigation?.addEventListener('navigate', onNavigate);
    return {
      get started() {
        return !!captured;
      },
      async result(id) {
        const blob = await captured;
        await guard(token);
        if (!blob?.size) return { issue: 'read' };
        blobs.set(id, { blob });
        return { kind: info.kind, name: filename || info.name, available: true, preview: false };
      },
      close() {
        document.removeEventListener('click', onDownload, true);
        window.navigation?.removeEventListener('navigate', onNavigate);
      },
    };
  }
  // A grid cell can contain several overlapping images, each with its own
  // blob URL. Identify the item by its cell, never by the number of images.
  function albumGrid(row) {
    if (
      !row.querySelector(
        '[data-testid=media-album],[data-testid=media-album-grid-cell],[data-testid=image-thumb]',
      )
    )
      return null;
    const root = match('[data-testid=media-album]', row);
    const tiles = (selector) =>
      all(selector, root || row).filter(
        (el) => !el.closest(ignore + ',a,[data-testid*=interactive-message]'),
      );
    let cells = tiles('[data-testid=media-album-grid-cell]');
    if (!cells.length) cells = tiles('[data-testid=image-thumb],[data-testid=video-thumb]');
    if (cells.length < 2 || cells.length > 1000 || row.querySelector(viewOnce)) return null;
    const plus = text(cells.at(-1)).match(/(?:^|\s)\+\s*([\d۰-۹٠-٩]{1,3})(?:\s|$)/);
    const more = plus ? albumNumber(plus[1]) : 0;
    const size = more ? Math.max(cells.length, cells.length - 1 + more) : cells.length;
    return { cells, size: Math.min(1000, size), more };
  }
  const albumNumber = (s) => Number(s.replace(/[۰-۹٠-٩]/g, (d) => d.charCodeAt(0) & 15));
  const viewerSelector = '[data-testid=media-viewer-modal]';
  const viewerButton = (modal, label) =>
    all('button,[role=button]', modal).find(
      (b) =>
        visible(b) && !b.matches('[disabled],[aria-disabled=true]') && label.test(downloadName(b)),
    );
  let albumView;
  function closeAlbum() {
    const modal = albumView?.modal;
    albumView = null;
    if (!visible(modal)) return;
    const close = viewerButton(modal, /^(Close|بستن|إغلاق|Cerrar|Fermer|Schließen|Fechar)$/i);
    if (close) press(close);
    else modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  async function waitAlbum(test, token, tries = 20) {
    for (let i = 0; i < tries; i++) {
      await guard(token);
      const value = test();
      if (value) return value;
      await sleep(100);
    }
    return null;
  }
  function albumPosition(modal) {
    const label = text($('[data-testid=media-caption]', modal));
    const m = label.match(/^([\d۰-۹٠-٩]{1,3})\s*(?:of|از|من|de|von|sur|\/)\s*([\d۰-۹٠-٩]{1,3})$/i);
    return m && { index: albumNumber(m[1]) - 1, size: albumNumber(m[2]) };
  }
  // Open the requested picture directly. For a "+N" tile, only step forward
  // while WhatsApp's own album counter confirms the position and the bound.
  async function albumViewer(id, grid, index, token) {
    const { cells, more, size } = grid;
    const overflow = more && index >= cells.length - 1;
    const start = overflow ? cells.length - 2 : index;
    const thumb = '[data-testid=image-thumb][role=button],button[data-testid=image-thumb]';
    const cell = cells[start];
    const button = cell?.matches(thumb) ? cell : $(thumb, cell);
    if (!visible(button) || button.closest('a,[contenteditable=true]') || downloadControl(cell))
      return null;
    const valid = (pos) => pos && (pos.size === size || (more && pos.size === size + 1));
    let pos = albumView && albumPosition(albumView.modal);
    if (
      !albumView ||
      albumView.id !== id ||
      !visible(albumView.modal) ||
      !valid(pos) ||
      pos.index !== albumView.index ||
      pos.index >= index
    ) {
      closeAlbum();
      if (
        !(await waitAlbum(() => !$(viewerSelector), token, 10)) ||
        !visible(button) ||
        !messageById(id)?.contains(button) ||
        button.closest('[data-id]')?.querySelector(viewOnce)
      )
        return null;
      press(button);
      const modal = $(viewerSelector) || (await waitAlbum(() => $(viewerSelector), token));
      if (!modal) return null;
      albumView = { id, index: start, modal };
    }
    const view = albumView;
    const live = () => view === albumView && visible(view.modal) && !!messageById(id);
    if (
      !(await waitAlbum(
        () =>
          live() && $('[data-testid=media-image] img[src^="blob:"]', view.modal)?.naturalWidth > 40,
        token,
        35,
      ))
    )
      return null;
    while (view.index < index) {
      pos = albumPosition(view.modal);
      if (!live() || !valid(pos) || pos.index !== view.index || index >= pos.size) return null;
      const next = viewerButton(
        view.modal,
        /^(Next|بعدی|التالي|Siguiente|Suivant|Weiter|Próximo)$/i,
      );
      if (!next) return null;
      const last = $('[data-testid=media-image] img', view.modal)?.src;
      press(next);
      const advanced = await waitAlbum(
        () => {
          const now = albumPosition(view.modal);
          const image = $('[data-testid=media-image] img[src^="blob:"]', view.modal);
          return (
            live() &&
            now?.index === pos.index + 1 &&
            now.size === pos.size &&
            image?.naturalWidth > 40 &&
            image.src !== last
          );
        },
        token,
        35,
      );
      if (!advanced) return null;
      view.index++;
    }
    pos = albumPosition(view.modal);
    if (!live() || (pos && (!valid(pos) || pos.index !== index))) return null;
    return view.modal;
  }
  async function downloadAlbum(row, index, token, loaded = false) {
    const id = row.dataset.id;
    const grid = albumGrid(row);
    if (!grid || !Number.isInteger(index) || index < 0 || index >= grid.size + (grid.more ? 1 : 0))
      return { issue: 'row' };
    blobs.delete(id);
    const cell = grid.cells[index];
    const info = cell ? media(cell, id) : {};
    const kind = info.kind === 'video' ? 'video' : 'photo';
    if (info.available && !info.preview) return info;
    const direct = cell && downloadControl(cell);
    if (direct && albumView) {
      closeAlbum();
      if (!(await waitAlbum(() => !$(viewerSelector), token, 10))) return { issue: 'row' };
    }
    const modal = !direct && kind === 'photo' && (await albumViewer(id, grid, index, token));
    let albumSize = grid.size;
    if (modal && grid.more) albumSize = albumPosition(modal)?.size || grid.size;
    const live = () => {
      const message = messageById(id);
      if (!message || message.querySelector(viewOnce)) return null;
      if (!modal) return albumGrid(message)?.cells[index];
      if (albumView?.modal !== modal || !visible(modal)) return null;
      const pos = albumPosition(modal);
      return !pos || pos.index === index ? modal : null;
    };
    const fallback = (issue) => {
      const image = modal && live() && $('[data-testid=media-image] img[src^="blob:"]', modal);
      if (image?.naturalWidth > 40 && localBlob(image.src)) blobs.set(id, { url: image.src });
      return blobs.has(id)
        ? { available: true, kind, preview: true, albumSize }
        : { issue, albumSize };
    };
    let action = direct;
    if (modal) {
      action = downloadControl(modal);
      if (!action) {
        const menu = $('button[aria-haspopup=menu]', modal);
        if (!visible(menu) || menu.getAttribute('aria-expanded') === 'true')
          return fallback('menu');
        const existing = new Set(menuItems());
        press(menu);
        action = await waitAlbum(
          () =>
            menuItems().find(
              (item) =>
                !existing.has(item) &&
                !item.closest('a,[disabled],[aria-disabled=true]') &&
                !item.querySelector('a') &&
                downloadLabel.test(downloadName(item)),
            ),
          token,
          12,
        );
        if (!action && live() && menu.getAttribute('aria-expanded') === 'true') press(menu);
      }
    }
    if (!visible(action) || !live() || (direct && $(viewerSelector))) return fallback('menu');
    const capture = watchDownload({ kind }, token, live);
    try {
      press(action);
      const ready = await waitAlbum(
        () => {
          if (capture.started) return true;
          const current = live();
          return (
            !current ||
            (direct &&
              !loading(current) &&
              !downloadControl(current) &&
              ($('img[src^="blob:"]', current)?.naturalWidth > 40 ||
                !!$('video[src^="blob:"],a[download]', current)))
          );
        },
        token,
        65,
      );
      if (!ready || !capture.started) {
        if (!modal && live()) {
          const fresh = media(live(), id);
          if (!loaded && fresh.preview && !downloadControl(live())) {
            capture.close();
            return downloadAlbum(messageById(id), index, token, true);
          }
          if (fresh.available) return fresh;
        }
        return fallback('timeout');
      }
      const file = await capture.result(id);
      return file.available ? { ...file, albumSize } : fallback('read');
    } finally {
      capture.close();
    }
  }
  async function download({ id, albumIndex, retry = false, menuOnly = false }) {
    const token = turn;
    await guard(token);
    const row = messageById(id);
    if (!row || row.querySelector(viewOnce)) return { issue: 'row' };
    if (albumIndex != null) return downloadAlbum(row, albumIndex, token);
    const info = media(row, id);
    const player = ['voice', 'audio', 'video'].includes(info.kind);
    if (!retry && !info.downloadable)
      return info.available ? { ...info, fromPlayer: player } : null;
    const unusable = retry && blobs.get(id)?.url;
    const doc = info.kind === 'document' && !!info.name;
    let fetching = doc && loading(row);
    const direct = !menuOnly && !fetching && downloadControl(row);
    // The large document card can ignore a scripted click even though its
    // title says Download. The message menu gives us the original file.
    const card = doc && direct && direct.querySelector('[data-testid=document-thumb-details]');
    const preferMenu = !fetching && (!direct || !!card || info.kind === 'photo');
    const menu = preferMenu && (await menuDownload(row, token));
    await guard(token);
    let message = row;
    const target = () => {
      if (message?.dataset.id !== id || !panel()?.contains(message)) message = messageById(id);
      return message && !message.querySelector(viewOnce) ? message : null;
    };
    const initial = target();
    if (!initial) return { issue: 'row' };
    if (doc && loading(initial)) fetching = true;
    const action = fetching ? null : menu || (direct ? downloadControl(initial) : null);
    if (!fetching && !visible(action)) return { issue: 'menu' };
    const capture = watchDownload(info, token, target);
    let preview,
      retried = false,
      idle = 0,
      triedMenu = preferMenu;
    try {
      if (action) press(action);
      for (let i = 0; i < 160; i++) {
        await guard(token);
        if (capture.started) return capture.result(id);
        const live = target();
        if (!live) return { issue: 'row' };
        const busy = loading(live);
        idle = busy ? 0 : idle + 1;
        if (doc && busy) {
          // The document button cancels the transfer while the spinner is present.
          fetching = true;
          await sleep(250);
          continue;
        }
        const ready = media(live, id);
        if (ready.preview) preview = ready;
        if (ready.available && !ready.preview && blobs.get(id)?.url !== unusable)
          return {
            ...ready,
            name: ready.name || info.name,
            fromPlayer: !triedMenu && player,
          };
        // A cold document can take two steps. WhatsApp fetches the bytes, then
        // restores Download on a replacement button. Give auto-save a chance
        // first and only press a fresh Download for the same named document.
        if (
          fetching &&
          !retried &&
          idle >= 3 &&
          ready.kind === 'document' &&
          ready.name === info.name
        ) {
          const save = downloadControl(live);
          if (save) {
            retried = true;
            idle = 0;
            press(save);
          }
        }
        // Other layouts can leave an inert Download button or load a player.
        // Use the menu at most once, never Play.
        const stalled = doc && idle >= 11 && ready.kind === 'document' && ready.name === info.name;
        if (!triedMenu && (stalled || (player && i >= 3 && !downloadControl(live)))) {
          triedMenu = true;
          const item = await menuDownload(live, token);
          await guard(token);
          if (item && !capture.started && visible(item) && target()) {
            press(item);
            idle = 0;
          }
        }
        if (idle >= 29) break;
        await sleep(i < 10 ? 120 : 275);
      }
      return preview || { issue: 'timeout' };
    } finally {
      capture.close();
    }
  }
  function callEntry(d) {
    const button = all('button,[role=button]', d).find(
      (el) =>
        !el.closest(ignore + ',a,.selectable-text') &&
        /^(?:(?:missed |incoming |outgoing )?(?:video|voice) call|تماس (?:صوتی|تصویری))(?:\s|$)/i.test(
          text(el),
        ),
    );
    if (!button) return null;
    const label = text(button).replace(/\s+/g, ' ');
    const time = label.match(/(?:^|\s)([\d۰-۹٠-٩]{1,2}:[\d۰-۹٠-٩]{2}(?:\s?[ap]m)?)$/i);
    return { body: time ? label.slice(0, time.index) : label, time: time?.[1] || '' };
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
    const call = !content && callEntry(d);
    const grid = !call && albumGrid(d);
    const file = grid
      ? { kind: 'album', albumSize: grid.size, downloadable: true }
      : call
        ? {}
        : media(d, id);
    return {
      id,
      stamp,
      day,
      time: time || call?.time || '',
      mine,
      sender,
      body: content || call?.body || '',
      ...file,
      cut: !!match('[data-testid=read-more],[data-testid=read-more-button]', d),
      unknown: !file.kind && !content && !call,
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
      const pos = position(p);
      const prior = new Set(messages(p).map((el) => el.dataset.id));
      seek(p, pos - p.clientHeight * 0.58);
      await sleep(350);
      await guard(token);
      p = panel();
      // When virtualization drops the overlap, try a smaller step before
      // reporting a genuine gap. Don't scroll past the original position.
      if (prior.size && !messages(p).some((el) => prior.has(el.dataset.id))) {
        await settle(p, token);
        if (position(p) < pos && !messages(p).some((el) => prior.has(el.dataset.id))) {
          seek(p, Math.min(pos, position(p) + p.clientHeight * 0.28));
          await sleep(320);
          await guard(token);
          p = panel();
        }
      }
      if (position(p) <= 2) {
        for (let n = 0; n < 8 && messageRows(p)[0]?.dataset.id === first && position(p) <= 2; n++) {
          if (/older messages|end-to-end encrypted/i.test(p.innerText.slice(0, 170)) && n >= 2) break;
          await sleep(230);
          await guard(token);
        }
        atEnd = position(p) <= 2 && messageRows(p)[0]?.dataset.id === first;
      }
    }
    if (!older && (bottomControl() || p.scrollHeight - p.clientHeight - position(p) > 3)) {
      await latest(token);
      p = panel();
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
      top: position(p) <= 2,
      phone: /older messages|روی تلفن|پیام‌های قدیمی‌تر/i.test(banner),
      pos: Math.round(position(p)),
      height: p.scrollHeight,
      distance: Math.round(p.scrollHeight - p.clientHeight - position(p)),
    };
  }
  // A pixel offset is only a hint. Resume only if a recorded message ID
  // actually renders. On failure restore the current page before scanning on.
  async function checkpoint({ anchors, distance }) {
    const token = turn;
    await guard(token);
    const ids = new Set(anchors);
    const p = panel();
    const bottom = () => p.scrollHeight - p.clientHeight;
    const start = bottom() - position(p);
    const anchor = () => messageRows(p).find((el) => ids.has(el.dataset.id));
    let moved = false;
    for (let n = 0; n < 12; n++) {
      const row = anchor();
      if (row) {
        seek(p, position(p) + row.getBoundingClientRect().top - p.getBoundingClientRect().top);
        moved = true;
        await sleep(250);
        await guard(token);
        const snap = await page('retry');
        if (snap.data.some((m) => ids.has(m.id))) return snap;
        break;
      }
      if (!Number.isFinite(distance) || distance <= start) break;
      const height = bottom();
      seek(p, height - distance);
      moved = true;
      await sleep(330);
      await guard(token);
      if (panel() !== p) throw Error('Chat view changed. Retry this chat.');
      if (!anchor() && height === bottom()) break;
    }
    if (moved) {
      seek(p, bottom() - start);
      await sleep(350);
      await guard(token);
    }
    return null;
  }
  async function chunk({ id, offset }) {
    await guard();
    const source = blobs.get(id);
    if (!source || !Number.isSafeInteger(offset) || offset < 0) return null;
    try {
      if (!source.blob) {
        source.blob = await readBlob(source.url);
        if (!source.blob) return null;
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
    selected,
    open,
    page,
    checkpoint,
    download,
    async closeAlbum() {
      if (!albumView) return;
      closeAlbum();
      if (!(await waitAlbum(() => !$(viewerSelector), turn, 15)))
        throw Error('Close the media viewer and resume the backup.');
    },
    chunk,
    profile,
    cancel() {
      turn++;
      interrupt();
    },
    back,
    stop() {
      stopped = true;
      interrupt();
    },
    end() {
      methods.stop();
      document.removeEventListener('visibilitychange', visibility);
      globalThis.chrome?.runtime?.onMessage?.removeListener(onMessage);
    },
  };
  function onMessage(message) {
    if (message?.type === 'dayfile-stop' && message.session === session) methods.stop();
  }
  globalThis.DayfileReader?.('end').catch(() => {});
  globalThis.chrome?.runtime?.onMessage?.addListener(onMessage);
  document.addEventListener('visibilitychange', visibility);
  globalThis.DayfileReader = async (op, data, owner = session) => {
    if (owner !== session) throw Error('Backup session changed.');
    if (!Object.hasOwn(methods, op)) throw Error('Unknown operation.');
    return methods[op](data);
  };
  globalThis.DayfileReader.session = session;
  return session;
})();
