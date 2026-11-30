// A tiny in-memory stand-in for the parts of the Firestore Admin SDK that the functions use.
// Transactions are optimistic like the real thing: if a document that was read changed before commit, the
// transaction function is run again. That lets the tests prove that two parallel "credit" calls credit only once.
let seq = 0;
const SERVER_TS = Symbol('serverTimestamp');
export const fv = {
  serverTimestamp: () => ({ [SERVER_TS]: true }),
  increment: n => ({ __inc: n })
};

export function createDb() {
  const data = new Map();      // path -> object
  const version = new Map();   // path -> number
  const bump = p => version.set(p, (version.get(p) || 0) + 1);

  const resolve = (old, patch) => {
    const out = { ...(old || {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v && v[SERVER_TS]) out[k] = new Date();
      else if (v && typeof v === 'object' && '__inc' in v) out[k] = (Number(out[k]) || 0) + v.__inc;
      else out[k] = v;
    }
    return out;
  };
  const snap = (path, id) => {
    const d = data.get(path);
    return { _v: version.get(path) || 0, exists: d !== undefined, id, ref: refOf(path, id), data: () => (d === undefined ? undefined : structuredClone(d)) };
  };
  const refOf = (path, id) => ({
    id, path,
    get: async () => snap(path, id),
    set: async v => { data.set(path, resolve({}, v)); bump(path); },
    update: async v => { if (!data.has(path)) throw new Error('NOT_FOUND ' + path); data.set(path, resolve(data.get(path), v)); bump(path); }
  });
  const query = (name, filters = []) => ({
    _q: true, name, filters,
    where(f, op, v) { if (op !== '==') throw new Error('mock supports == only'); return query(name, [...filters, [f, v]]); },
    async get() {
      const docs = [...data.keys()].filter(p => p.startsWith(name + '/'))
        .filter(p => filters.every(([f, v]) => data.get(p)[f] === v)).map(p => snap(p, p.slice(name.length + 1)));
      return { docs, size: docs.length, empty: !docs.length };
    }
  });
  const collection = name => ({
    ...query(name),
    doc: id => { const i = id || `auto${++seq}`; return refOf(`${name}/${i}`, i); }
  });

  const db = {
    collection,
    async runTransaction(fn) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const seen = new Map(), writes = [];
        const note = s => { if (!seen.has(s.ref.path)) seen.set(s.ref.path, s._v); return s; }; // version captured when the data was read
        const tx = {
          async get(x) {
            if (x._q) { const r = await x.get(); r.docs.forEach(note); return r; }
            return note(await x.get());
          },
          async getAll(...refs) { return Promise.all(refs.map(r => tx.get(r))); },
          set: (ref, v) => writes.push(() => ref.set(v)),
          update: (ref, v) => writes.push(() => ref.update(v))
        };
        const out = await fn(tx);
        const stale = [...seen].some(([p, v]) => (version.get(p) || 0) !== v);
        if (stale) continue;                          // somebody else committed first: run again
        for (const w of writes) await w();
        return out;
      }
      throw new Error('transaction kept conflicting');
    }
  };
  return { db, data, seed: (path, v) => { data.set(path, structuredClone(v)); bump(path); } };
}
