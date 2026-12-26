(() => {
  'use strict';
  const A = Archive;
  const needsFile = (m) =>
    m.albumSize
      ? A.albumSlots(m).some((f) => !f || f.missing || f.preview)
      : !!m.kind && m.kind !== 'view once' && !m.files?.some((f) => !f.missing && !f.preview);
  const retryable = (m, previews = false) =>
    needsFile(m) &&
    !m.id.startsWith('file:') &&
    !m.id.startsWith('export:') &&
    (previews ||
      (m.albumSize
        ? A.albumSlots(m).some((f) => !f || f.missing)
        : !m.files?.some((f) => f.preview && !f.missing) ||
          m.files.some((f) => !f.preview && f.missing)));

  const reasons = {
    absent: 'Saved file missing. Restore it or retry the download.',
    size: 'File size changed. Check the disk or retry the download.',
    checksum: 'File contents changed. Restore a good copy or retry.',
    unverified: 'No reference checksum. Compare with the source.',
    disabled: 'Downloads were off. Enable them in Backup options.',
    timeout: 'Download timed out. Check the connection and retry.',
    control: 'WhatsApp showed no download control. Try opening the file manually.',
    unavailable: 'No file available on Web. Check the phone.',
    unsaved: 'No download recorded. Retry while the chat is on WhatsApp Web.',
    unlisted: 'Chat absent from the current WhatsApp list. Saved history kept.',
    row: 'Message not found on Web. Check the phone.',
    read: 'Could not read the download. Retry with WhatsApp visible.',
    changed: 'The download differs from the saved original. Check the file manually.',
    unsupported: 'Unrecognized message. Check it in WhatsApp.',
    cut: 'Shortened text. Rescan the chat.',
    history: 'History has a gap. Rescan older messages.',
    phone: 'Older history is only on the phone.',
    selection: 'Chat selection changed. Choose the chat again.',
    profile: 'Contact info unavailable. Check the profile in WhatsApp.',
    tab: 'Lost connection to WhatsApp Web. Reopen the tab and resume.',
    waiting: 'WhatsApp Web stopped responding. Reload the tab.',
    permission: 'Folder access denied. Reconnect the folder.',
    space: 'Storage full. Free disk space before resuming.',
    conflict: 'Archive changed. Reload the folder before resuming.',
    write: 'File write failed verification. Check the drive.',
    folder: 'Could not read archive data. Check the folder.',
    transcript: 'Transcript checksum mismatch. Restore messages.json from a trusted copy.',
    unreadable: 'Transcript missing or unreadable. Restore messages.json from a trusted copy.',
    listing: 'Chat list incomplete. Widen WhatsApp and select All.',
    anchor: 'Checkpoint moved. Rechecked from the latest messages.',
    other: 'Unexpected failure. See the local run details.',
  };
  function classify(error) {
    const text = error?.message || '';
    if (/transcript checksum/i.test(text)) return 'transcript';
    if (/transcript missing|messages\.json/i.test(text)) return 'unreadable';
    if (error?.name === 'QuotaExceededError' || /disk full|not enough space/i.test(text))
      return 'space';
    if (
      ['NotAllowedError', 'SecurityError', 'NoModificationAllowedError'].includes(error?.name) ||
      /access to the backup folder/i.test(text)
    )
      return 'permission';
    if (/changed in another|would remove/i.test(text)) return 'conflict';
    if (/Incomplete file|Different file|write verification/i.test(text)) return 'write';
    if (
      /WhatsApp Web closed|no tab with id|cannot access contents|session changed|active tab|connect to WhatsApp/i.test(
        text,
      )
    )
      return 'tab';
    if (/stopped responding|timed out reading/i.test(text)) return 'waiting';
    if (/moved|chat changed|selection|open a chat/i.test(text)) return 'selection';
    if (/older history on phone/i.test(text)) return 'phone';
    if (/no chats|chat list/i.test(text)) return 'listing';
    if (/messages|scroll|overlap/i.test(text)) return 'history';
    if (/folder|archive|\.json/i.test(text)) return 'folder';
    return 'other';
  }
  function record(report, code) {
    report.causes ||= {};
    report.causes[code] = (report.causes[code] || 0) + 1;
  }
  function fileCause(m) {
    if (!m.fileIssue) return 'unsaved';
    if (m.fileIssue === 'retry-timeout') return 'timeout';
    if (m.fileIssue === 'menu') return 'control';
    return ['timeout', 'control', 'read', 'row', 'disabled', 'changed'].includes(m.fileIssue)
      ? m.fileIssue
      : 'unavailable';
  }
  function inventory(chats) {
    const counts = {
      originals: 0,
      previews: 0,
      missing: 0,
      unsaved: 0,
      corrupt: 0,
      unverified: 0,
      retry: 0,
      previewOnly: 0,
      viewOnce: 0,
    };
    const issues = {};
    const add = (code) => (issues[code] = (issues[code] || 0) + 1);
    for (const c of chats) {
      const paths = new Set();
      if (c.coverage === 'Older history on phone') add('phone');
      if (c.renderedRows === false) add('history');
      for (const m of c.messages) {
        if (m.kind === 'view once') counts.viewOnce++;
        if (m.cut) add('cut');
        if (m.unknown && !m.body && !m.kind && !m.files?.length) add('unsupported');
        if (c.source === 'web' && retryable(m, true)) {
          if (retryable(m)) counts.retry++;
          else counts.previewOnly++;
        }
        const unsaved = m.albumSize
          ? A.albumSlots(m).filter((f) => !f).length
          : Number(needsFile(m) && !m.files?.length);
        if (unsaved) {
          counts.unsaved += unsaved;
          for (let i = 0; i < unsaved; i++) add(fileCause(m));
        }
        for (const f of m.files || []) {
          if (paths.has(f.path)) continue;
          paths.add(f.path);
          if (f.damage) {
            counts.corrupt++;
            add(f.damage === 'size' ? 'size' : 'checksum');
          } else if (f.missing) {
            counts.missing++;
            add('absent');
          } else {
            counts[f.preview ? 'previews' : 'originals']++;
            if (f.unverified) {
              counts.unverified++;
              add('unverified');
            }
          }
        }
      }
    }
    return { counts, issues };
  }
  // Reconstruct every field. Never serialize local reports, paths, IDs or errors.
  function diagnostics(store, lastError) {
    const number = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
    const fields = (obj, keys) => Object.fromEntries(keys.map((k) => [k, number(obj?.[k])]));
    const report = store?.last;
    const causes = fields(report?.causes, Object.keys(reasons));
    if (lastError) causes[classify(lastError)]++;
    for (const key of Object.keys(causes)) if (!causes[key]) delete causes[key];
    const current = inventory(store?.chats || []);
    if (store?.damaged?.size) current.issues.transcript = store.damaged.size;
    const codes = new Set([...Object.keys(current.issues), ...Object.keys(causes)]);
    return {
      version: '0.3.6',
      ...current,
      explanations: Object.fromEntries([...codes].map((key) => [key, reasons[key]])),
      lastVerification: store?.verification
        ? fields(store.verification, [
            'checked',
            'verified',
            'missing',
            'corrupt',
            'unverified',
            'transcripts',
            'damagedTranscripts',
            'legacyTranscripts',
          ])
        : null,
      lastRun: {
        action:
          ['all', 'current', 'retry', 'picked'].find((mode) => mode === report?.mode) || 'unknown',
        resumed: report?.resumed === true,
        rescan: report?.rescan === true,
        announcements: Array.isArray(report?.announcements) ? report.announcements.length : 0,
        manual: Array.isArray(report?.manual) ? report.manual.length : 0,
        unlisted: Array.isArray(report?.unlisted) ? report.unlisted.length : 0,
        ...fields(report, [
          'listed',
          'saved',
          'added',
          'downloaded',
          'skipped',
          'failed',
          'unchanged',
          'targets',
          'recovered',
          'unresolved',
        ]),
        stopped: report?.stopped === true,
        resumable: !!store?.resume,
        causes,
      },
    };
  }
  Object.assign(A, {
    needsFile,
    retryable,
    inventory,
    diagnostics,
    reasons,
    classify,
    record,
    fileCause,
  });
})();
