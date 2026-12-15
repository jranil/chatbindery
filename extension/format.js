(() => {
  'use strict';
  const clean = (s) =>
    String(s ?? '')
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
      .trim();
  const digits = (s) => s.replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) & 15));
  const fold = (s) =>
    digits(clean(s))
      .normalize('NFKC')
      .toLowerCase()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[\s\u200c]+/g, ' ');
  const pad = (n) => String(n).padStart(2, '0');
  const dayPattern = String.raw`\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}`;
  const clockPattern = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:\s*(?:[ap]\.?\s*m\.?|ق\.?\s*ظ\.?|ب\.?\s*ظ\.?|[صم]))?`;
  const boundary = String.raw`(?:\s*[,،]\s*|\s+)`;
  const prefix = new RegExp(
    '^\\[?(?:(' +
      dayPattern +
      ')' +
      boundary +
      '(' +
      clockPattern +
      ')|(' +
      clockPattern +
      ')' +
      boundary +
      '(' +
      dayPattern +
      '))(?:\\s*\\]\\s*(?:[-–]\\s*)?|\\s+[-–]\\s+)',
    'i',
  );

  function splitHeader(line) {
    const source = clean(line);
    // Digit replacement is length-preserving. Keep the original spelling of message bodies.
    const match = prefix.exec(digits(source.slice(0, 80)));
    if (!match) return null;
    const rest = source.slice(match[0].length);
    const who = /^(.{1,200}?):(?:\s+|$)/.exec(rest);
    return {
      date: (match[1] || match[4]).split(/[./-]/),
      time: match[2] || match[3],
      sender: who ? clean(who[1]) : '',
      body: who ? rest.slice(who[0].length) : rest,
    };
  }

  function dateOrder(rows, order = 'auto') {
    let inferred = '',
      ambiguous = false;
    for (const {
      date: [a, b],
    } of rows) {
      if (a.length === 4) continue;
      const hint = +a > 12 ? 'dmy' : +b > 12 ? 'mdy' : '';
      if (hint && inferred && hint !== inferred)
        throw Error('This file mixes incompatible date formats.');
      if (hint) inferred = hint;
      else if (+a !== +b) ambiguous = true;
    }
    const localOrder = new Intl.DateTimeFormat(undefined, {
      calendar: 'gregory',
      month: 'numeric',
      day: 'numeric',
    })
      .formatToParts(new Date(2020, 0, 20))
      .find((p) => ['day', 'month'].includes(p.type))?.type;
    const chosen = order === 'auto' ? inferred || (localOrder === 'month' ? 'mdy' : 'dmy') : order;
    return { order: chosen, ambiguous: order === 'auto' && !inferred && ambiguous };
  }

  // Convert numeric Solar Hijri dates using the browser's own calendar data.
  const solarDates = new Map();
  function solarDay(y, m, d) {
    const key = [y, m, d].join('-');
    if (!solarDates.has(key)) {
      const fmt = new Intl.DateTimeFormat('en-US-u-ca-persian', {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
      });
      const guess = Date.UTC(y + 621, 2, 21 + (m - 1) * 30 + Math.min(6, m - 1) + d - 1);
      for (let offset = -2; offset <= 2; offset++) {
        const dt = new Date(guess + offset * 86400000);
        const parts = Object.fromEntries(fmt.formatToParts(dt).map((p) => [p.type, +p.value]));
        if (parts.year === y && parts.month === m && parts.day === d) {
          solarDates.set(key, dt.toISOString().slice(0, 10));
          break;
        }
      }
    }
    return solarDates.get(key);
  }

  function timestamp(row, order) {
    const [a, b, c] = row.date.map(Number);
    let [y, m, d] = row.date[0].length === 4 ? [a, b, c] : order === 'mdy' ? [c, a, b] : [c, b, a];
    if (y < 100) y += 2000;
    let day;
    if (y >= 1300 && y <= 1500) day = solarDay(y, m, d);
    if (y >= 1900 && y <= 2200) {
      const iso = new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
      if (iso === [y, pad(m), pad(d)].join('-')) day = iso;
    }
    const [, hour, min, sec, half] = /^(\d+):(\d+)(?::(\d+))?\s*(.*)$/.exec(row.time);
    let h = +hour;
    if (!day || h > 23 || +min > 59 || +sec > 59 || (half && (h < 1 || h > 12)))
      throw Error('Invalid date or time. Check the date order before saving.');
    if (half) h = (h % 12) + (/^[pbبم]/i.test(half) ? 12 : 0);
    return day + 'T' + pad(h) + ':' + min + (sec ? ':' + sec : '');
  }

  function parseText(text, order = 'auto') {
    const raw = [];
    let skipped = 0;
    for (const line of text.split(/\r\n?|\n/)) {
      const row = splitHeader(line);
      if (row) raw.push(row);
      else if (raw.length) raw.at(-1).body += '\n' + line;
      else if (line.trim()) skipped++;
    }
    if (!raw.length)
      throw Error(
        'No dated messages found. Choose an extracted WhatsApp .txt file or paste messages with timestamps.',
      );
    const info = dateOrder(raw, order);
    const rows = raw
      .map((r) => ({
        at: timestamp(r, info.order),
        sender: r.sender,
        body: r.body.trim(),
        mine: false,
        source: 'text',
        web: '',
      }))
      .filter((r) => r.body);
    skipped += raw.length - rows.length;
    if (!rows.length) throw Error('There are no non-empty messages to save.');
    return { ...info, rows, skipped };
  }

  const block = 4 * 1024 * 1024;
  const hex = (data) =>
    Array.from(new Uint8Array(data), (x) => x.toString(16).padStart(2, '0')).join('');
  const digest = (bytes) => crypto.subtle.digest('SHA-256', bytes);
  // Fixed-size blocks keep hashing bounded for long videos.
  async function fileHash(blob, onBlock) {
    const hashes = new Uint8Array(32 * Math.ceil(blob.size / block));
    for (let i = 0; i < blob.size; i += block) {
      const bytes = await blob.slice(i, i + block).arrayBuffer();
      hashes.set(new Uint8Array(await digest(bytes)), (i / block) * 32);
      onBlock?.(bytes);
    }
    return hex(await digest(hashes));
  }
  function kind(name, mime = '') {
    if (/\.(?:opus|ogg|oga)$/i.test(name) || /^(?:PTT[-_]|.*-AUDIO-)/i.test(name) || /opus/i.test(mime))
      return 'voice';
    if (/\.(?:jpg|jpeg|png|heic|webp|gif|avif|bmp|tiff?)$/i.test(name) || mime.startsWith('image/'))
      return 'photo';
    if (/\.(?:mp4|webm|mkv|avi|3gp|mov|m4v)$/i.test(name) || mime.startsWith('video/')) return 'video';
    if (/\.(?:m4a|aac|mp3|wav|flac|wma)$/i.test(name) || mime.startsWith('audio/')) return 'audio';
    return 'file';
  }
  const safeName = (name) =>
    clean(name.split(/[\\/]/).at(-1))
      .replace(/[\x00-\x1f<>:"|?*]/g, '_')
      .replace(/[. ]+$/, '') || 'attachment';
  const bytes = (n) => {
    const i = n < 1024 ? 0 : Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
    return +(n / 1024 ** i).toFixed(1) + ' ' + ['B', 'KB', 'MB', 'GB'][i];
  };
  const D = {
    block,
    clean,
    digits,
    fold,
    parseText,
    dateOrder,
    splitHeader,
    timestamp,
    kind,
    safeName,
    bytes,
    fileHash,
    hex,
  };
  const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
    let x = i;
    for (let j = 0; j < 8; j++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0);
    return x >>> 0;
  });
  async function crc32(blob) {
    let crc = -1;
    for (let i = 0; i < blob.size; i += D.block) {
      const piece = new Uint8Array(await blob.slice(i, i + D.block).arrayBuffer());
      for (const byte of piece) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    }
    return (crc ^ -1) >>> 0;
  }
  async function unzip(zip) {
    const read = async (start, n) => new DataView(await zip.slice(start, start + n).arrayBuffer());
    const tail = await read(Math.max(0, zip.size - 65557), 65557);
    const fail = () => {
      throw Error('Unsupported ZIP. Extract it and select the transcript and files together.');
    };
    let end = tail.byteLength - 22;
    while (
      end >= 0 &&
      (tail.getUint32(end, true) !== 0x06054b50 ||
        tail.getUint16(end + 20, true) + end + 22 !== tail.byteLength)
    )
      end--;
    if (end < 0 || tail.getUint32(end + 4, true) !== 0) fail();
    const n = tail.getUint16(end + 10, true),
      length = tail.getUint32(end + 12, true),
      start = tail.getUint32(end + 16, true);
    if (!n || n > 20000 || length > 32 * 1024 * 1024 || start + length > zip.size) fail();
    const dir = await read(start, length);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let p = 0,
      total = 0;
    const entries = [];
    for (let i = 0; i < n; i++) {
      if (p + 46 > length || dir.getUint32(p, true) !== 0x02014b50) fail();
      const short = (k) => dir.getUint16(p + k, true),
        long = (k) => dir.getUint32(p + k, true);
      const method = short(10),
        crc = long(16),
        compressed = long(20),
        size = long(24),
        offset = long(42);
      const path = decoder.decode(new Uint8Array(dir.buffer, p + 46, short(28)));
      if (
        short(8) & 1 ||
        ![0, 8].includes(method) ||
        offset + 30 > start ||
        (total += size) > 4 * 1024 ** 3
      )
        fail();
      p += 46 + short(28) + short(30) + short(32);
      if (path.endsWith('/') || path.startsWith('__MACOSX/') || path.endsWith('.DS_Store')) continue;
      const name = D.safeName(path);
      entries.push({
        name,
        size,
        async open() {
          const header = await read(offset, 30);
          if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(8, true) !== method) fail();
          const begin = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
          if (begin + compressed > start) fail();
          let blob = zip.slice(begin, begin + compressed);
          if (method === 8) {
            const stream = blob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
            let limit = size;
            blob = await new Response(
              stream.pipeThrough(
                new TransformStream({
                  transform(chunk, controller) {
                    if ((limit -= chunk.length) < 0) fail();
                    controller.enqueue(chunk);
                  },
                }),
              ),
            ).blob();
          }
          if (blob.size !== size || (await crc32(blob)) !== crc)
            throw Error('Damaged ZIP entry · ' + name);
          return blob;
        },
      });
    }
    return entries;
  }
  function entries(files) {
    return Array.from(files, (f) => ({ name: D.safeName(f.name), size: f.size, open: async () => f }));
  }
  async function readImport(files) {
    const zipped = files.length === 1 && /\.zip$/i.test(files[0].name);
    const all = zipped ? await unzip(files[0]) : entries(files);
    const txt = all.filter((f) => /\.txt$/i.test(f.name));
    const likely = txt.filter((f) => /^(_chat|whatsapp chat.*)\.txt$/i.test(f.name));
    const transcript = likely.length === 1 ? likely[0] : txt.length === 1 ? txt[0] : null;
    if (!transcript)
      throw Error('Select one chat export. For files alone, open a saved chat and choose Add files.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      await (await transcript.open()).arrayBuffer(),
    );
    const name = (/^_chat\.txt$/i.test(transcript.name) && zipped ? files[0].name : transcript.name)
      .replace(/\.(?:txt|zip)$/i, '')
      .replace(/^WhatsApp Chat (?:with|-)\s*/i, '')
      .replace(/^_chat$/i, '');
    return { name, text, attachments: all.filter((f) => f !== transcript) };
  }
  Object.assign(D, { entries, readImport });
  globalThis.Archive = D;
})();
