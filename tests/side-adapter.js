// Test transport only. The actual reader runs against synthetic rendered markup.
window.showDirectoryPicker = () => navigator.storage.getDirectory();
// Inspect the download entirely in memory so fixture checks don't write into Downloads.
document.addEventListener('click', async (event) => {
  const link = event.target.closest('a[download]');
  if (link?.download === 'ChatBindery-diagnostics.json') {
    event.preventDefault();
    const out = parent.document.querySelector('#out');
    out.dataset.diagnostics = await (await fetch(link.href)).text();
    out.textContent = link.download;
    return;
  }
  if (!link?.download.endsWith('.csv')) return;
  event.preventDefault();
  const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const bom = bytes.slice(0, 3).join(',') === '239,187,191';
  parent.document.querySelector('#out').textContent = [
    link.download,
    bom ? 'UTF-8 BOM' : 'BOM missing',
    csv.split('\r\n').length - 2 + ' rows',
    csv.slice(0, 170),
  ].join('\n');
});
window.chrome ||= {};
chrome.permissions = { request: async () => true };
const listeners = new Set();
chrome.runtime = {
  onMessage: {
    addListener: (fn) => listeners.add(fn),
    removeListener: (fn) => listeners.delete(fn),
  },
};
parent.chrome ||= {};
parent.chrome.runtime = {
  onMessage: chrome.runtime.onMessage,
  sendMessage: async (message) => {
    for (const listener of listeners) listener(message, { tab: { id: 1 } });
  },
};
chrome.tabs = {
  sendMessage: async (id, msg) => parent.chrome.runtime.sendMessage(msg),
  query: async () => [{ id: 1, url: 'https://web.whatsapp.com/' }],
};
chrome.scripting = {
  executeScript: async ({ files, args }) => {
    if (files) {
      await parent.resetReader();
      return [{ result: parent.DayfileReader.session }];
    }
    try {
      return [{ result: { value: await parent.DayfileReader(...args) } }];
    } catch (e) {
      return [{ result: { error: e.message } }];
    }
  },
};
