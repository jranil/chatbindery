for (const lib of ['format', 'model', 'health', 'library', 'html', 'store', 'obsidian', 'backup'])
  require('../extension/' + lib + '.js');
const A = globalThis.Archive;
function directory(name = 'sandbox') {
  const map = new Map();
  const missing = () => new DOMException('Not found', 'NotFoundError');
  const dir = {
    name,
    kind: 'directory',
    map,
    async *values() {
      yield* map.values();
    },
    async getDirectoryHandle(n, { create = false } = {}) {
      if (!map.has(n) && create) map.set(n, directory(n));
      if (!map.has(n)) throw missing();
      return map.get(n);
    },
    async getFileHandle(n, { create = false } = {}) {
      if (!map.has(n) && create) {
        let current = new File([], n);
        const f = {
          name: n,
          kind: 'file',
          getFile: async () => current,
          createWritable: async () => {
            let next;
            return {
              async write(data) {
                next = new File([data], n);
              },
              async close() {
                if (f.fail) throw Error('disk full');
                current = next;
              },
              async abort() {},
            };
          },
        };
        map.set(n, f);
      }
      if (!map.has(n)) throw missing();
      return map.get(n);
    },
  };
  return dir;
}
const msg = (id, body = 'Body ' + id) => ({
  id,
  body,
  unknown: false,
  sender: 'S',
  stamp: '[16:00, 11/27/2026] S: ',
  mine: false,
});
const callFor =
  (pages, records = []) =>
  async (op, data) => {
    records.push(op);
    if (op === 'list') return { items: [{ index: 0, name: 'A', area: 'all' }], count: 1 };
    if (op === 'open') return { group: false };
    if (op === 'page') return { data: pages.shift(), atEnd: !pages.length };
  };
const collect = (s, pages, records, scan = false) =>
  new A.Backup(s, callFor(pages, records), () => {}).run(scan);
const read = async (dir, file) => (await (await dir.getFileHandle(file)).getFile()).text();
const setup = () => A.Store.connect(directory());
function runList(store, items, handler) {
  let current;
  const calls = [];
  const job = new A.Backup(
    store,
    async (op, t) => {
      if (op === 'list') return { items, count: items.length };
      if (op === 'open') {
        current = t;
        calls.push(t.name);
        return handler?.(t, job) || { group: !!t.group };
      }
      if (op === 'page') return { data: [msg(current.name)], atEnd: true };
    },
    () => {},
  );
  return { job, calls };
}
module.exports = { A, directory, msg, callFor, collect, read, setup, runList };
