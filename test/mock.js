// Mock of the claude.use runtime: db (with rules), user, downloads.
(() => {
  const role = new URLSearchParams(location.search).get('role') || 'owner'; // owner | team | viewer | nodb
  if (role === 'nodb') return;
  const uid = 'u_' + role;
  const load = () => JSON.parse(localStorage.getItem('mockdb') || '{}');
  const save = o => localStorage.setItem('mockdb', JSON.stringify(o));
  const listeners = [];
  const level = { owner: 3, team: 1, viewer: 0 }[role];
  const canWrite = path => {
    if (level >= 3) return true;
    if (path.startsWith('data/users/')) return level >= 1 && path.startsWith('data/users/' + uid + '/');
    if (path.startsWith('req/') || path.startsWith('real_req/')) return level >= 1;
    return false;
  };
  const canRead = path => { if (path.startsWith('req/') || path.startsWith('real_req/')) return level >= 1; if (path.startsWith('data/users/')) return path.startsWith('data/users/' + uid + '/'); return true; };
  const snapOf = (col) => { const o = load(); const docs = Object.keys(o).filter(k => k.startsWith(col + '/') && k.split('/').length === col.split('/').length + 1 && canRead(k)).sort().map(k => ({ id: k.split('/').pop(), exists: true, data: () => o[k], metadata: { fromCache: false, hasPendingWrites: false } })); return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] }; };
  const notify = () => setTimeout(() => listeners.forEach(l => l.next(snapOf(l.col))), 5);
  window.__writes = [];
  const docRef = path => ({
    id: path.split('/').pop(), path,
    async get() { const o = load(); const ok = canRead(path) && o[path]; return { id: path.split('/').pop(), exists: !!ok, data: () => ok ? o[path] : undefined, metadata: { fromCache: false } }; },
    async set(d) { await new Promise(r => setTimeout(r, 3)); if (!canWrite(path)) throw { code: 'invalid_argument', message: 'denied' }; const o = load(); o[path] = JSON.parse(JSON.stringify(d)); save(o); window.__writes.push(path); notify(); },
    async update(d) { const o = load(); if (!o[path]) throw { code: 'invalid_argument' }; if (!canWrite(path)) throw { code: 'invalid_argument' }; Object.assign(o[path], d); save(o); notify(); },
    async delete() { if (!canWrite(path)) throw { code: 'invalid_argument', message: 'denied' }; const o = load(); delete o[path]; save(o); notify(); },
  });
  const colRef = col => ({ path: col, doc: id => docRef(col + '/' + (id || Math.random().toString(36).slice(2))), onSnapshot(next, error) { const l = { col, next, error }; listeners.push(l); setTimeout(() => next(snapOf(col)), 20); return () => listeners.splice(listeners.indexOf(l), 1); } });
  const db = { doc: docRef, collection: colRef };
  const user = { isOwner: async () => role === 'owner', canEdit: async () => role === 'owner', can: async () => null, id: async () => uid, me: async () => ({ id: uid }),
    profiles: async ids => Object.fromEntries([].concat(ids).map(i => [i, { id: i, name: { u_team: 'Team Member', u_owner: 'Owner' }[i] || '' }])) };
  window.__saved = [];
  const downloads = { save: async ({ filename, data }) => { const buf = new Uint8Array(await data.arrayBuffer()); let b = ''; for (let i = 0; i < buf.length; i += 8192) b += String.fromCharCode.apply(null, buf.subarray(i, i + 8192)); window.__saved.push(filename); if (window.__saveFile) await window.__saveFile(filename, btoa(b)); return { status: 'saved' }; } };
  window.__assets = { up: [], del: [] };
  const assets = role !== 'owner' ? null : { upload: async (blob, opt) => { const id = Array.from(crypto.getRandomValues(new Uint8Array(16))).map(b => b.toString(16).padStart(2, '0')).join(''); window.__assets.up.push({ id, type: (opt && opt.type) || blob.type, size: blob.size }); return { id, url: '/_blob/' + id, sizeBytes: blob.size, contentType: 'image/jpeg' }; },
    delete: async id => { window.__assets.del.push(id); return { deleted: true }; }, list: async () => ({ assets: [], usage: {} }) };
  window.claude = { use: async n => ({ db, user, downloads, assets }[n] || null) };
})();
