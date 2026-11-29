/* ================= Lab management app ================= */
document.documentElement.setAttribute('dir', 'rtl'); document.documentElement.setAttribute('lang', 'he');
const COLS = ['stores', 'items', 'orders', 'moves', 'equip', 'loans', 'repairs', 'batsched', 'batlog', 'req', 'meta'];
const DCOLS = COLS.filter(c => c !== 'meta');            // collections that belong to a dataset
const DATA = { demo: {}, real: {} }; for (const m of ['demo', 'real']) DCOLS.forEach(c => DATA[m][c] = new Map());
const S = {}; COLS.forEach(c => S[c] = new Map());       // the active dataset + shared meta
/* demo data keeps the original collection names; real data lives in real_* collections */
const phys = (col, mode) => col === 'meta' ? 'meta' : (mode === 'real' ? 'real_' + col : col);
const curMode = () => ((S.meta.get('settings') || {}).mode === 'real' ? 'real' : 'demo');
function syncMode() { const m = curMode(); if (m !== ST.mode || DCOLS.some(c => S[c] !== DATA[m][c])) { ST.mode = m; DCOLS.forEach(c => S[c] = DATA[m][c]); ST.ver++; } }
const isDemo = () => ST.mode === 'demo';
const ST = { useSel: (() => { try { return localStorage.getItem('lab-use-sel') || 'all'; } catch (e) { return 'all'; } })(), storeSel: (() => { try { return localStorage.getItem('lab-store-sel') || 'all'; } catch (e) { return 'all'; } })(), mode: 'demo', phase: 'loading', role: 'manager', local: false, preview: false, db: null, user: null, dl: null, myId: null, canReq: null, reqWhy: '', profile: null,
  view: 'dash', tbl: {}, loadedCols: new Set(), stale: false, ver: 0 };
const LS_KEY = 'lab-app-data-v1';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p2 = n => String(n).padStart(2, '0');
const isoOf = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const today = () => isoOf(new Date());
const fmtD = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '';
const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const has = v => v !== undefined && v !== null && v !== '';
const nf = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 });
const mf = new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtN = v => has(v) ? nf.format(num(v)) : '';
const fmtM = v => has(v) ? '₪' + mf.format(num(v)) : '';
const dParse = iso => { const [y, m, d] = String(iso).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const daysBetween = (a, b) => Math.round((dParse(b) - dParse(a)) / 86400000);
function addMonths(iso, n) { const d = dParse(iso); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + Math.round(num(n))); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10); }
function addDays(iso, n) { const d = dParse(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const arr = c => [...S[c].values()];
const settings = () => Object.assign({ soonDays: 30, mailTo: '', labName: '' }, S.meta.get('settings') || {});
const pill = (cls, t) => `<span class="pill ${cls}">${esc(t)}</span>`;
const HEB_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

/* ---------- store ---------- */
const Store = {
  async init() {
    let claude = window.claude;
    const use = n => claude && claude.use ? claude.use(n).catch(() => null) : Promise.resolve(null);
    const [db, user, dl, assets] = await Promise.all([use('db'), use('user'), use('downloads'), use('assets')]);
    ST.db = db; ST.user = user; ST.dl = dl; ST.assets = assets;
    if (!db) { ST.local = true; ST.role = 'manager'; this.loadLocal(); ST.phase = 'ready'; render(); return; }
    ST.myId = user ? await user.id() : null;
    const canEdit = user ? await user.canEdit() : false;
    ST.role = canEdit ? 'manager' : 'team';
    if (ST.role === 'team') ST.view = 'team';
    const timer = setTimeout(() => { if (ST.phase === 'loading') { ST.stale = true; ST.phase = 'ready'; render(); toast('הנתונים עדיין לא נטענו. ייתכן שאין חיבור לשרת. ננסה שוב ברקע.', true); } }, 10000);
    const subs = [['meta', null], ...['demo', 'real'].flatMap(m => DCOLS.map(c => [c, m]))];
    const total = subs.length;
    for (const [c, mode] of subs) {
      const key = phys(c, mode);
      db.collection(key).onSnapshot(snap => {
        const m = new Map(); snap.docs.forEach(d => { if (d.exists) m.set(d.id, Object.assign({}, d.data(), { id: d.id })); });
        if (mode) DATA[mode][c] = m; else S.meta = m;
        ST.ver++; syncMode();
        if (!snap.metadata.fromCache) ST.loadedCols.add(key);
        if (ST.phase === 'loading' && ST.loadedCols.size === total) { clearTimeout(timer); ST.phase = 'ready'; ST.stale = false; }
        if (ST.loadedCols.size === total) ST.stale = false;
        schedule();
      }, err => { ST.loadedCols.add(key); if (ST.phase === 'loading' && ST.loadedCols.size === total) { clearTimeout(timer); ST.phase = 'ready'; } schedule(); if (err.code !== 'revoked') toast('שגיאה בטעינת הנתונים (' + (err.code || '') + ')', true); });
    }
    if (ST.role === 'team') this.probeTeam();
  },
  async probeTeam() {
    if (!ST.myId) { ST.canReq = false; ST.reqWhy = 'noid'; schedule(); return; }
    const ref = ST.db.doc('data/users/' + ST.myId + '/profile');
    try {
      const s = await ref.get();
      if (s.exists) { ST.profile = s.data(); ST.canReq = true; }
      else { await ref.set({ since: today() }); ST.profile = { since: today() }; ST.canReq = true; }
    } catch (e) { ST.canReq = false; ST.reqWhy = 'view'; }
    schedule();
  },
  loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY); if (raw) {
        const o = JSON.parse(raw); const mk = a => new Map((a || []).map(d => [d.id, d]));
        if (o.v === 2) { for (const m of ['demo', 'real']) DCOLS.forEach(c => DATA[m][c] = mk((o[m] || {})[c])); S.meta = mk(o.meta); }
        else { DCOLS.forEach(c => DATA.demo[c] = mk(o[c])); S.meta = mk(o.meta); } // older single-dataset format = demo
      }
    } catch (e) { }
    syncMode();
  },
  saveLocal() {
    try { const o = { v: 2, meta: arr('meta') }; for (const m of ['demo', 'real']) { o[m] = {}; DCOLS.forEach(c => o[m][c] = [...DATA[m][c].values()]); } localStorage.setItem(LS_KEY, JSON.stringify(o)); } catch (e) { toast('לא ניתן לשמור בדפדפן הזה (האחסון המקומי חסום או מלא).', true); }
  },
  async put(col, obj) {
    const doc = Object.assign({}, obj); if (!doc.id) doc.id = newId(); doc.updatedAt = new Date().toISOString();
    for (const k of Object.keys(doc)) if (doc[k] === undefined) delete doc[k];
    if (ST.local) { S[col].set(doc.id, doc); ST.ver++; syncMode(); this.saveLocal(); schedule(); return doc; }
    try { await ST.db.collection(phys(col, ST.mode)).doc(doc.id).set(doc); }
    catch (e) { throw dbErr(e); }
    return doc;
  },
  async del(col, id) {
    if (ST.local) { S[col].delete(id); ST.ver++; this.saveLocal(); schedule(); return; }
    try { await ST.db.collection(phys(col, ST.mode)).doc(id).delete(); } catch (e) { throw dbErr(e); }
  }
};
function dbErr(e) {
  const code = e && e.code;
  const m = code === 'invalid_argument' ? 'אין לך הרשאה לשמור את השינוי הזה, או שהנתונים אינם תקינים.'
    : code === 'quota_exceeded' ? 'מסד הנתונים מלא. מחק רשומות ישנות ונסה שוב.'
    : code === 'resource_exhausted' ? 'יותר מדי פעולות ברגע. המתן כמה שניות ונסה שוב.'
    : code === 'unavailable' ? 'אין חיבור לשרת כרגע. נסה שוב בעוד רגע.'
    : 'השמירה נכשלה' + (code ? ' (' + code + ')' : '') + '.';
  const err = new Error(m); err.code = code; return err;
}

/* ---------- derived state ---------- */
let D = null, Dver = -1, Dday = '';
function derive() {
  const t = today();
  if (D && Dver === ST.ver && Dday === t) return D;
  const soon = num(settings().soonDays) || 30;
  const items = new Map(), equip = new Map();
  const recv = {}, onOrd = {}, mov = {}, bat = {};
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  for (const o of arr('orders')) { if (has(o.recvDate)) add(recv, o.itemId, num(has(o.recvQty) ? o.recvQty : o.qty)); else add(onOrd, o.itemId, num(o.qty)); }
  for (const m of arr('moves')) add(mov, m.itemId, m.type === 'out' ? -Math.abs(num(m.qty)) : m.type === 'in' ? Math.abs(num(m.qty)) : num(m.qty));
  for (const l of arr('batlog')) { const it = l.itemId || (S.batsched.get(l.schedId) || {}).itemId; if (it) add(bat, it, num(l.qty)); }
  for (const i of arr('items')) {
    const qty = num(i.open) + (recv[i.id] || 0) + (mov[i.id] || 0) - (bat[i.id] || 0);
    const oo = onOrd[i.id] || 0, min = num(i.min);
    const st = qty > min ? 'ok' : (qty + oo > min ? 'ord' : (qty <= 0 ? 'out' : 'low'));
    const goal = has(i.target) && num(i.target) > 0 ? num(i.target) : 2 * min;
    let suggest = Math.max(0, Math.ceil(goal - qty - oo));
    if ((st === 'low' || st === 'out') && suggest === 0) suggest = Math.max(1, Math.ceil(min - qty - oo + 1));
    items.set(i.id, { ...i, qty, onOrder: oo, st, suggest, value: Math.max(qty, 0) * num(i.price) });
  }
  const openRep = {}, actLoan = {};
  for (const r of arr('repairs')) if (!['done', 'cancel'].includes(r.status)) openRep[r.equipId] = r;
  for (const l of arr('loans')) if (!has(l.returned)) actLoan[l.equipId] = l;
  const faults = {}; for (const r of arr('req')) if (r.kind === 'fault' && r.status === 'pending') (faults[r.targetId] = faults[r.targetId] || []).push(r);
  for (const e of arr('equip')) equip.set(e.id, { ...e, faults: faults[e.id] || [], st: openRep[e.id] ? 'repair' : actLoan[e.id] ? 'loan' : 'free', rep: openRep[e.id], loan: actLoan[e.id] });
  const loans = arr('loans').map(l => ({ ...l, st: has(l.returned) ? 'back' : (has(l.due) && l.due < t ? 'late' : 'out') }));
  const repairs = arr('repairs').map(r => ({ ...r, days: has(r.opened) ? Math.max(0, daysBetween(r.opened, has(r.closed) ? r.closed : t)) : '', grp: r.status === 'done' ? 'done' : r.status === 'cancel' ? 'cancel' : 'open' }));
  const orders = arr('orders').map(o => ({ ...o, st: has(o.recvDate) ? 'recv' : (has(o.eta) && o.eta < t ? 'late' : 'wait'), total: num(o.qty) * num(o.price) }));
  const lastLog = {};
  for (const l of arr('batlog')) if (!lastLog[l.schedId] || l.date > lastLog[l.schedId]) lastLog[l.schedId] = l.date;
  const sched = arr('batsched').map(s => {
    const last = [s.last, lastLog[s.id]].filter(has).sort().pop() || '';
    const next = last && num(s.months) > 0 ? addMonths(last, s.months) : '';
    const left = next ? daysBetween(t, next) : '';
    const st = !next ? 'ok' : left < 0 ? 'late' : left <= soon ? 'soon' : 'ok';
    return { ...s, lastEff: last, next, left, st };
  });
  const req = arr('req').map(r => ({ ...r }));
  D = { t, soon, items, equip, loans, repairs, orders, sched, req, onOrd };
  Dver = ST.ver; Dday = t; return D;
}
/* warehouses: identified by room code building.floor.room, e.g. 1.1.7 */
const CODE_RE = /^\d+\.-?\d+\.\d+$/;
const cmpCode = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let k = 0; k < 3; k++) if ((x[k] || 0) !== (y[k] || 0)) return (x[k] || 0) - (y[k] || 0); return 0; };
const storesSorted = () => arr('stores').sort((a, b) => cmpCode(a.code, b.code));
const storeCode = id => { const st = id && S.stores.get(id); return st ? st.code : 'ללא מחסן'; };
const storeLabel = id => { const st = id && S.stores.get(id); return st ? st.code + (st.name ? ' · ' + st.name : '') : 'ללא מחסן'; };
const optsStores = () => storesSorted().map(st => [st.id, st.code + (st.name ? ' · ' + st.name : '')]);
function storeSel() { const v = ST.storeSel || 'all'; return v === 'all' || v === 'none' || S.stores.has(v) ? v : 'all'; }
const inStore = r => { const v = storeSel(); return v === 'all' ? true : v === 'none' ? !(r.storeId && S.stores.has(r.storeId)) : r.storeId === v; };
function storeSelect(id) {
  const v = storeSel(); const anyNone = [...S.equip.values(), ...S.items.values()].some(r => !(r.storeId && S.stores.has(r.storeId)));
  return `<label class="stsel"><span>מחסן</span><select id="${id}" data-inp="store" aria-label="סינון לפי מחסן"><option value="all">כל המחסנים</option>${storesSorted().map(st => `<option value="${esc(st.id)}" ${v === st.id ? 'selected' : ''}>${esc(st.code + (st.name ? ' · ' + st.name : ''))}</option>`).join('')}${anyNone || v === 'none' ? `<option value="none" ${v === 'none' ? 'selected' : ''}>ללא מחסן</option>` : ''}</select></label>`;
}
const itemLabel = id => { const i = S.items.get(id); return i ? `${i.sku} · ${i.name}${S.stores.size > 1 && i.storeId ? ' · ' + storeCode(i.storeId) : ''}` : '(פריט שנמחק)'; };
const itemName = id => { const i = S.items.get(id); return i ? i.name : '(פריט שנמחק)'; };
const equipLabel = id => { const e = S.equip.get(id); return e ? `${e.name} · מס״ד ${e.serial || '—'}` : '(מכשיר שנמחק)'; };
const equipFull = e => `${e.name} (מק״ט ${e.code || '—'}, מס״ד ${e.serial || '—'}, מחסן ${storeCode(e.storeId)})`;
const ITEM_ST = { ok: ['ok', 'תקין'], ord: ['info', 'בהזמנה'], low: ['warn', 'להזמין'], out: ['bad', 'אזל'] };
const EQ_ST = { free: ['ok', 'זמין'], loan: ['info', 'מושאל'], repair: ['bad', 'בתיקון'] };
/* device classification: purpose (teaching / research) and whether it may leave its place */
const USE_T = [['teach', 'הוראה'], ['research', 'מחקר']];
const LOANABLE_T = [['yes', 'זמין להשאלה'], ['no', 'נשאר במקומו']];
const canLoan = e => !!e && e.loanable !== 'no';
const usePill = e => e.use === 'teach' ? pill('info', 'הוראה') : e.use === 'research' ? pill('nt', 'מחקר') : '<span class="muted">לא הוגדר</span>';
const loanPill = e => e.loanable === 'no' ? pill('nt', 'נשאר במקומו') : e.loanable === 'yes' ? pill('ok', 'להשאלה') : '<span class="muted">לא הוגדר</span>';
function useSel() { const v = ST.useSel || 'all'; return ['all', 'teach', 'research'].includes(v) ? v : 'all'; }
const inUse = e => useSel() === 'all' || e.use === useSel();
const useSelect = id => `<label class="stsel"><span>ייעוד</span><select id="${id}" data-inp="use" aria-label="סינון לפי ייעוד"><option value="all">הכול</option>${USE_T.map(([k, l]) => `<option value="${k}" ${useSel() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
const LOAN_ST = { out: ['info', 'מושאל'], late: ['bad', 'באיחור'], back: ['ok', 'הוחזר'] };
const ORD_ST = { wait: ['info', 'ממתינה'], late: ['bad', 'באיחור'], recv: ['ok', 'התקבלה'] };
const BAT_ST = { late: ['bad', 'באיחור'], soon: ['warn', 'בקרוב'], ok: ['ok', 'תקין'] };
const REQ_ST = { pending: ['warn', 'ממתינה'], approved: ['ok', 'אושרה'], rejected: ['bad', 'נדחתה'], cancelled: ['nt', 'בוטלה'] };
const REP_STATUS = [['open', 'פתוח'], ['check', 'בבדיקה'], ['part', 'ממתין לחלק'], ['vendor', 'אצל ספק'], ['done', 'הושלם'], ['cancel', 'בוטל']];
const REP_CLS = { open: 'warn', check: 'info', part: 'warn', vendor: 'info', done: 'ok', cancel: 'nt' };
const REP_BY = [['internal', 'פנימי'], ['vendor', 'ספק חיצוני'], ['maker', 'יצרן']];
const MOVE_T = [['out', 'משיכה'], ['in', 'החזרה'], ['adj', 'תיקון ספירה']];
const lbl = (pairs, k) => (pairs.find(p => p[0] === k) || [k, k || ''])[1];

/* ---------- modules / nav ---------- */
const MODS = {
  dash: { t: 'לוח בקרה', c: '--c-dash', sub: 'מה דורש טיפול היום' },
  req: { t: 'בקשות', c: '--c-req', sub: 'בקשות השאלה וקבלת ציוד, ודיווחי תקלות מחברי הצוות' },
  items: { t: 'ציוד מתכלה', c: '--c-items', sub: 'ציוד מתכלה במחסן: כמויות, מינימום ומצב' },
  shop: { t: 'רשימת קניות', c: '--c-shop', sub: 'נבנית אוטומטית מפריטים שצריך להזמין' },
  orders: { t: 'הזמנות', c: '--c-orders', sub: 'הזמנות רכש ומעקב אספקה' },
  moves: { t: 'תנועות מלאי', c: '--c-moves', sub: 'משיכות, החזרות ותיקוני ספירה' },
  stores: { t: 'מחסנים', c: '--c-stores', sub: 'חדרי המחסן לפי קוד בניין.קומה.חדר, ומה יש בכל אחד' },
  equip: { t: 'מכשירים', c: '--c-equip', sub: 'מכשירים במחסן לפי מק״ט ומס״ד, ומצבם' },
  loans: { t: 'השאלות', c: '--c-loans', sub: 'מי מחזיק מה ועד מתי' },
  repairs: { t: 'תיקונים', c: '--c-repairs', sub: 'תקלות, טיפולים ועלויות' },
  bat: { t: 'סוללות', c: '--c-bat', sub: 'לוח החלפות ויומן' },
  settings: { t: 'הגדרות', c: '--c-settings', sub: 'הגדרות, ייצוא ונתונים' },
  team: { t: 'המחסן', c: '--c-team', sub: 'מכשירים להשאלה וציוד מתכלה, ודיווח על תקלה במכשיר. כל בקשה נרשמת כאן ונשלחת במייל למנהל המעבדה.' },
  mine: { t: 'הבקשות שלי', c: '--c-mine', sub: 'סטטוס ותגובות לבקשות ששלחת' },
};
const isTeam = () => ST.role === 'team' || ST.preview;
function navList() { return isTeam() ? ['team', 'mine'] : ['dash', 'req', '#המחסן', 'stores', 'equip', 'items', '#מעקב מכשירים', 'loans', 'repairs', 'bat', '#רכש', 'shop', 'orders', 'moves', '|', 'settings']; }

/* ---------- render ---------- */
let rq = 0;
function schedule() { if (!rq) rq = requestAnimationFrame(() => { rq = 0; render(); }); }
function render() {
  const root = $('#app');
  const ae = document.activeElement; const fid = ae && ae.id; let sel = null;
  try { if (fid && ae.selectionStart != null) sel = [ae.selectionStart, ae.selectionEnd]; } catch (e) { }
  const scrollX = {}; document.querySelectorAll('.tscroll[id]').forEach(e => scrollX[e.id] = e.scrollLeft);
  const dirty = {}; document.querySelectorAll('main input[id]:not([data-inp]),main textarea[id]').forEach(e => { if (e.value !== e.defaultValue) dirty[e.id] = e.value; });
  if (ST.phase === 'loading') { root.innerHTML = `<div class="loading" role="status"><div class="tubes"><i style="--c:var(--c-items)"></i><i style="--c:var(--c-loans)"></i><i style="--c:var(--c-repairs)"></i><i style="--c:var(--c-orders)"></i></div><div>טוען את נתוני המעבדה…</div></div>`; return; }
  if (!isTeam() && !MODS[ST.view]) ST.view = 'dash';
  if (isTeam() && !['team', 'mine'].includes(ST.view)) ST.view = 'team';
  syncMode();
  const showWelcome = !isTeam() && !S.meta.get('settings') && ['demo', 'real'].every(m => DCOLS.every(c => DATA[m][c].size === 0)) && !ST.stale;
  const m = MODS[ST.view];
  const pend = arr('req').filter(r => r.status === 'pending').length;
  const s = settings();
  const nav = navList().map(k => k === '|' ? '<div class="nav-sep" role="separator"></div>' : k[0] === '#' ? `<div class="nav-group">${esc(k.slice(1))}</div>` :
    `<button data-act="nav" data-v="${k}" style="--mc:var(${MODS[k].c})" ${ST.view === k && !showWelcome ? 'aria-current="page"' : ''}><span class="cap"></span>${esc(MODS[k].t)}${k === 'req' && pend ? `<span class="badge">${pend}</span>` : ''}${k === 'mine' ? (() => { const n = myReqs().filter(r => r.status === 'pending').length; return n ? `<span class="badge">${n}</span>` : ''; })() : ''}</button>`).join('');
  const mode = ST.local ? `<span class="mode-chip local"><i></i>מצב מקומי (בדפדפן הזה בלבד)</span>` : `<span class="mode-chip"><i></i>${ST.stale ? 'ממתין לשרת…' : 'מסונכרן'}</span>`;
  let body;
  if (showWelcome) body = viewWelcome();
  else body = (VIEWS[ST.view] || viewDash)();
  root.innerHTML = `<div class="app">
    <aside class="rack"><div class="brand">${LOGO}<div><b>${esc(s.labName || 'המעבדה')}</b><small>${isTeam() ? 'מסך צוות' : 'ניהול מלאי וציוד'}</small></div></div>
      ${!isTeam() && !showWelcome ? dsSwitch('ds-side') : ''}
      <nav class="nav" aria-label="מודולים">${nav}</nav>
      <div class="rack-foot">${mode}${ST.preview ? '<button class="btn sm" data-act="preview-off">חזרה למסך המנהל</button>' : ''}</div></aside>
    <main><div class="wrap" style="--mc:var(${showWelcome ? '--c-dash' : m.c})">${!showWelcome ? dsBanner() : ''}${ST.preview ? `<div class="banner"><span>אתה רואה את המסך כפי שחבר צוות רואה אותו. בקשות שתשלח כאן יירשמו באמת.</span><button class="btn sm" data-act="preview-off">חזרה למסך המנהל</button></div>` : ''}${body}</div></main></div>`;
  if (fid) { const el = document.getElementById(fid); if (el) { el.focus(); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { } } }
  for (const [id, v] of Object.entries(dirty)) { const e = document.getElementById(id); if (e) e.value = v; }
  for (const [id, x] of Object.entries(scrollX)) { const e = document.getElementById(id); if (e) e.scrollLeft = x; }
  fillNames();
}
function dsSwitch(cls) {
  return `<div class="ds ${cls}" role="group" aria-label="איזה נתונים להציג"><button data-act="ds" data-v="demo" aria-pressed="${isDemo()}">נתוני דמה</button><button data-act="ds" data-v="real" aria-pressed="${!isDemo()}">נתוני אמת</button></div>`;
}
function dsBanner() {
  if (!isDemo()) return isTeam() ? '' : `<div class="banner real-m"><span><b>נתוני אמת</b></span><button class="btn sm" data-act="ds" data-v="demo">מעבר לנתוני דמה</button></div>`;
  return `<div class="banner demo"><span><b>נתוני דמה.</b> ${isTeam() ? 'המערכת מציגה כרגע נתונים לדוגמה. בקשות שתשלח יירשמו בנתוני הדמה.' : 'מה שמוצג כאן הוא לדוגמה בלבד. נתוני האמת נשמרים בנפרד, וגם הצוות עובר איתך כשאתה מחליף.'}</span>${isTeam() ? '' : '<button class="btn sm" data-act="ds" data-v="real">מעבר לנתוני אמת</button>'}</div>`;
}
const LOGO = `<svg width="30" height="34" viewBox="0 0 30 34" aria-hidden="true"><rect x="2" y="2" width="7" height="6" rx="1.5" fill="var(--c-items)"/><rect x="11.5" y="2" width="7" height="6" rx="1.5" fill="var(--c-loans)"/><rect x="21" y="2" width="7" height="6" rx="1.5" fill="var(--c-repairs)"/><path d="M3 8h5v19a2.5 2.5 0 0 1-5 0z M12.5 8h5v19a2.5 2.5 0 0 1-5 0z M22 8h5v19a2.5 2.5 0 0 1-5 0z" fill="none" stroke="var(--muted)" stroke-width="1.4"/><path d="M3.7 19h3.6v8a1.8 1.8 0 0 1-3.6 0z" fill="var(--c-items)" opacity=".45"/><path d="M13.2 14h3.6v13a1.8 1.8 0 0 1-3.6 0z" fill="var(--c-loans)" opacity=".45"/><path d="M22.7 22h3.6v5a1.8 1.8 0 0 1-3.6 0z" fill="var(--c-repairs)" opacity=".45"/></svg>`;
/* ---------- device photos ----------
   With db: the image goes to the artifact's file storage (assets) and the device keeps its id.
   Local mode: a smaller JPEG is kept inline as a data: URL. */
const photoSrc = v => !v ? '' : String(v).startsWith('data:') ? String(v) : /^[0-9a-f]{32}$/.test(v) ? '/_blob/' + v : '';
const canPhoto = () => ST.local || !!ST.assets;
async function shrinkImage(file, maxSide, quality) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', quality));
}
const blobToDataURL = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
async function storePhoto(file) {
  if (!/^image\//.test(file.type || '') && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(file.name || '')) throw new Error('הקובץ שנבחר אינו תמונה.');
  let blob;
  try { blob = await shrinkImage(file, ST.local ? 1000 : 1600, ST.local ? 0.72 : 0.85); }
  catch (e) { throw new Error('הדפדפן לא הצליח לקרוא את התמונה. נסה קובץ JPG או PNG.'); }
  if (ST.local) return await blobToDataURL(blob);
  try { const r = await ST.assets.upload(blob, { type: 'image/jpeg' }); return r.id; }
  catch (e) { const c = e && e.code; throw new Error(c === 'quota_or_state' ? 'נגמר מקום האחסון של התמונות. מחק תמונות ישנות ונסה שוב.' : c === 'too_large' ? 'התמונה גדולה מדי.' : c === 'rate_limited' ? 'יותר מדי העלאות ברגע. נסה שוב בעוד כמה שניות.' : c === 'not_granted' ? 'אין לך הרשאה להעלות תמונות.' : 'העלאת התמונה נכשלה' + (c ? ' (' + c + ')' : '') + '.'); }
}
function dropPhoto(v) { if (v && !String(v).startsWith('data:') && ST.assets) ST.assets.delete(v).catch(() => { }); }
function photoThumb(e, size = 40) {
  const f = photoSrc(e.photoFront), b = photoSrc(e.photoBack); const src = f || b; if (!src) return '';
  return `<button class="thumb" data-act="photos" data-id="${esc(e.id)}" style="--s:${size}px" title="תמונות המכשיר" aria-label="תמונות של ${esc(e.name)}"><img src="${esc(src)}" alt="" loading="lazy">${f && b ? '<span>2</span>' : ''}</button>`;
}
function openPhotos(id) {
  const e = S.equip.get(id); if (!e) return; const back = modalState;
  const pic = (v, l) => { const src = photoSrc(v); return `<figure class="pv"><figcaption>${l}</figcaption>${src ? `<img src="${esc(src)}" alt="${esc(e.name)}, ${l}">` : '<div class="pv-empty">אין תמונה</div>'}</figure>`; };
  openModal({ title: e.name, color: '--c-equip', body: `<p class="muted" style="margin:0 0 10px">מק״ט <bdi dir="ltr">${esc(e.code || '—')}</bdi> · מס״ד <bdi dir="ltr">${esc(e.serial || '—')}</bdi> · מחסן <bdi dir="ltr">${esc(storeCode(e.storeId))}</bdi></p><div class="pv-grid">${pic(e.photoFront, 'קדימה')}${pic(e.photoBack, 'אחורה')}</div>`, foot: `<button class="btn" data-act="m-close">סגירה</button>` });
}
const ICON_SEARCH = `<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 11l3.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
function vhead(extra = '') { const m = MODS[ST.view]; return `<header class="vhead"><div><h1><span class="cap" style="--mc:var(${m.c})"></span>${esc(m.t)}</h1><p>${esc(m.sub)}</p></div><div class="actions">${extra}</div></header>`; }

async function fillNames() {
  const els = document.querySelectorAll('[data-uid]'); if (!els.length || !ST.user) return;
  const ids = [...new Set([...els].map(e => e.dataset.uid))];
  try { const ps = await ST.user.profiles(ids); els.forEach(e => { const p = ps[e.dataset.uid]; e.textContent = p && p.name ? 'חשבון: ' + p.name : ''; }); } catch (e) { }
}

/* ---------- table engine ---------- */
function fmtCell(c, v) { if (c.t === 'd') return fmtD(v); if (c.t === 'm') return fmtM(v); if (c.t === 'n' || c.t === 'i') return fmtN(v); return v == null ? '' : String(v); }
function tableRows(key, all) {
  const spec = TABLES[key](); const ts = ST.tbl[key] || (ST.tbl[key] = { q: '', f: 'all' });
  let rows = spec.rows;
  if (!all) {
    if (spec.storeFilter) rows = rows.filter(inStore);
    if (spec.useFilter) rows = rows.filter(inUse);
    if (ts.f !== 'all') rows = rows.filter(r => r._st === ts.f || (ts.f === 'open' && r.grp === 'open'));
    const q = ts.q.trim().toLowerCase();
    if (q) rows = rows.filter(r => spec.cols.some(c => fmtCell(c, c.get(r)).toLowerCase().includes(q)) || (spec.extraSearch && spec.extraSearch(r).toLowerCase().includes(q)));
  }
  return { spec, rows, ts };
}
function renderTable(key, opts = {}) {
  const { spec, rows, ts } = tableRows(key);
  const baseRows = (spec.storeFilter ? spec.rows.filter(inStore) : spec.rows).filter(r => !spec.useFilter || inUse(r));
  const counts = {}; baseRows.forEach(r => { counts[r._st] = (counts[r._st] || 0) + 1; if (r.grp === 'open') counts.open = (counts.open || 0) + 1; });
  const chips = spec.filters ? `<div class="chips" role="group" aria-label="סינון לפי סטטוס"><button class="chip" data-act="tf" data-k="${key}" data-f="all" aria-pressed="${ts.f === 'all'}">הכול<span class="n">${baseRows.length}</span></button>${spec.filters.map(([f, l]) => `<button class="chip" data-act="tf" data-k="${key}" data-f="${f}" aria-pressed="${ts.f === f}">${esc(l)}<span class="n">${counts[f] || 0}</span></button>`).join('')}</div>` : '';
  const head = spec.cols.map(c => `<th class="${['n', 'm', 'i'].includes(c.t) ? 'n' : ''}">${esc(c.label)}</th>`).join('') + (spec.actions ? '<th class="n"><span class="muted">פעולות</span></th>' : '');
  const body = rows.map(r => `<tr tabindex="0" data-act="${spec.rowAct || 'edit'}" data-col="${spec.col || key}" data-id="${esc(r.id)}">${spec.cols.map(c => {
    const v = c.get(r); const cls = ['n', 'm', 'i'].includes(c.t) ? 'n' : c.t === 'd' ? 'd' : c.t === 'code' ? 'mono' : '';
    return `<td class="${cls}">${c.html ? c.html(r) : c.t === 'code' ? `<bdi dir="ltr">${esc(fmtCell(c, v))}</bdi>` : esc(fmtCell(c, v))}</td>`;
  }).join('')}${spec.actions ? `<td class="act">${spec.actions(r)}</td>` : ''}</tr>`).join('');
  const sum = spec.sum ? spec.sum(rows) : '';
  return `<section class="panel" id="p-${key}">
    ${opts.title ? `<div class="panel-h"><span>${esc(opts.title)}</span>${opts.titleExtra || ''}</div>` : ''}
    <div class="tbar"><label class="search"><span class="sr" hidden>חיפוש</span><input id="q-${key}" type="search" placeholder="חיפוש…" value="${esc(ts.q)}" data-inp="q" data-k="${key}" aria-label="חיפוש בטבלה">${ICON_SEARCH}</label>${spec.storeFilter ? storeSelect('st-' + key) : ''}${spec.useFilter ? useSelect('us-' + key) : ''}${chips}<span class="grow"></span>
      <button class="btn sm" data-act="xl" data-k="${key}" title="ייצוא השורות המוצגות ל-Excel"><span class="x">XLSX</span>Excel</button><button class="btn sm" data-act="pdf" data-k="${key}" title="ייצוא השורות המוצגות ל-PDF"><span class="x">PDF</span>PDF</button>${opts.tools || ''}</div>
    ${spec.rows.length ? (rows.length ? `<div class="tscroll" id="ts-${key}"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` : `<div class="empty-t">אין רשומות שמתאימות לחיפוש או לסינון.</div>`) : `<div class="empty-t">${spec.empty || 'אין עדיין רשומות.'}</div>`}
    <div class="tfoot"><span>${rows.length === spec.rows.length ? `${spec.rows.length} רשומות` : `מוצגות ${rows.length} מתוך ${spec.rows.length}`}</span><span>${sum}</span></div></section>`;
}
const B = (act, id, label, cls = '') => `<button class="btn sm ${cls}" data-act="${act}" data-id="${esc(id)}">${esc(label)}</button>`;

const TABLES = {
  items() {
    const d = derive(); return {
      col: 'items', storeFilter: 1, filters: [['ok', 'תקין'], ['ord', 'בהזמנה'], ['low', 'להזמין'], ['out', 'אזל']],
      empty: 'אין עדיין פריטים במלאי. הוסף פריט ראשון בכפתור ״פריט חדש״.',
      rows: [...d.items.values()].map(r => ({ ...r, _st: r.st })).sort((a, b) => String(a.sku).localeCompare(String(b.sku), 'he', { numeric: true })),
      cols: [
        { k: 'sku', label: 'מק״ט', t: 'code', get: r => r.sku }, { k: 'name', label: 'שם', get: r => r.name }, { k: 'cat', label: 'קטגוריה', get: r => r.cat },
        { k: 'store', label: 'מחסן', t: 'code', get: r => storeCode(r.storeId) }, { k: 'loc', label: 'מיקום בחדר', get: r => r.loc }, { k: 'unit', label: 'יחידה', get: r => r.unit }, { k: 'supplier', label: 'ספק', get: r => r.supplier },
        { k: 'price', label: 'מחיר', t: 'm', get: r => has(r.price) ? num(r.price) : '' }, { k: 'qty', label: 'כמות', t: 'n', get: r => r.qty },
        { k: 'onOrder', label: 'בדרך', t: 'n', get: r => r.onOrder || '' }, { k: 'min', label: 'מינימום', t: 'n', get: r => has(r.min) ? num(r.min) : '' },
        { k: 'target', label: 'יעד', t: 'n', get: r => has(r.target) ? num(r.target) : '' },
        { k: 'st', label: 'מצב', get: r => ITEM_ST[r.st][1], html: r => pill(...ITEM_ST[r.st]) },
        { k: 'suggest', label: 'מומלץ להזמנה', t: 'n', get: r => r.suggest || '' }],
      actions: r => B('mv-out', r.id, 'משיכה') + B('mv-in', r.id, 'החזרה'),
      sum: rows => 'שווי: ' + fmtM(rows.reduce((a, r) => a + r.value, 0)),
    };
  },
  shop() {
    const d = derive(); return {
      col: 'items', storeFilter: 1, filters: [['low', 'להזמין'], ['out', 'אזל']],
      empty: 'אין כרגע פריטים שצריך להזמין. הרשימה מתעדכנת לבד כשפריט יורד אל המינימום או מתחתיו.',
      rows: [...d.items.values()].filter(i => i.st === 'low' || i.st === 'out').map(r => ({ ...r, _st: r.st, est: r.suggest * num(r.price) })).sort((a, b) => String(a.supplier || '').localeCompare(String(b.supplier || ''), 'he') || String(a.sku).localeCompare(String(b.sku), 'he', { numeric: true })),
      cols: [
        { label: 'ספק', get: r => r.supplier || 'ללא ספק' }, { label: 'מק״ט', t: 'code', get: r => r.sku }, { label: 'שם', get: r => r.name }, { label: 'מחסן', t: 'code', get: r => storeCode(r.storeId) }, { label: 'יחידה', get: r => r.unit },
        { label: 'כמות', t: 'n', get: r => r.qty }, { label: 'מינימום', t: 'n', get: r => num(r.min) }, { label: 'בדרך', t: 'n', get: r => r.onOrder || '' },
        { label: 'להזמין', t: 'n', get: r => r.suggest }, { label: 'מחיר', t: 'm', get: r => has(r.price) ? num(r.price) : '' }, { label: 'עלות משוערת', t: 'm', get: r => r.est },
        { label: 'מצב', get: r => ITEM_ST[r.st][1], html: r => pill(...ITEM_ST[r.st]) }],
      actions: r => B('ordered', r.id, 'הזמנתי', 'primary'),
      sum: rows => 'סה״כ משוער: ' + fmtM(rows.reduce((a, r) => a + r.est, 0)),
      sumRow: rows => { const r = ['סה״כ', '', '', '', '', '', '', '', '', '', fmtM(rows.reduce((a, r) => a + r.est, 0)), '']; return r; },
    };
  },
  stores() {
    const d = derive(); return {
      col: 'stores', empty: 'אין עדיין מחסנים. הוסף מחסן ראשון בכפתור ״מחסן חדש״, עם קוד החדר שלו (בניין.קומה.חדר).',
      rows: storesSorted().map(st => { const eq = [...d.equip.values()].filter(e => e.storeId === st.id), it = [...d.items.values()].filter(i => i.storeId === st.id); const [b, f, rm] = String(st.code).split('.'); return { ...st, _st: 'all', b, f, rm, nEq: eq.length, nFree: eq.filter(e => e.st === 'free').length, nIt: it.length, nLow: it.filter(i => i.st === 'low' || i.st === 'out').length }; }),
      cols: [{ label: 'מחסן', t: 'code', get: r => r.code }, { label: 'בניין', t: 'n', get: r => r.b }, { label: 'קומה', t: 'n', get: r => r.f }, { label: 'חדר', t: 'n', get: r => r.rm }, { label: 'תיאור', get: r => r.name },
        { label: 'מכשירים', t: 'n', get: r => r.nEq }, { label: 'זמינים', t: 'n', get: r => r.nFree }, { label: 'ציוד מתכלה', t: 'n', get: r => r.nIt }, { label: 'להזמין', t: 'n', get: r => r.nLow, html: r => r.nLow ? pill('warn', fmtN(r.nLow)) : '0' }],
      actions: r => B('store-go', r.id, 'מכשירים') + B('store-go-items', r.id, 'ציוד מתכלה'),
    };
  },
  orders() {
    const d = derive(); return {
      col: 'orders', filters: [['wait', 'ממתינה'], ['late', 'באיחור'], ['recv', 'התקבלה']], empty: 'אין עדיין הזמנות. אפשר ליצור הזמנה מכאן או מרשימת הקניות.',
      rows: d.orders.map(r => ({ ...r, _st: r.st })).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no))),
      cols: [
        { label: 'מס׳', t: 'code', get: r => r.no }, { label: 'תאריך', t: 'd', get: r => r.date }, { label: 'פריט', get: r => itemLabel(r.itemId) },
        { label: 'ספק', get: r => (S.items.get(r.itemId) || {}).supplier || '' }, { label: 'כמות', t: 'n', get: r => num(r.qty) },
        { label: 'מחיר', t: 'm', get: r => has(r.price) ? num(r.price) : '' }, { label: 'סה״כ', t: 'm', get: r => r.total },
        { label: 'אספקה צפויה', t: 'd', get: r => r.eta }, { label: 'התקבלה', t: 'd', get: r => r.recvDate },
        { label: 'כמות שהתקבלה', t: 'n', get: r => has(r.recvDate) ? num(has(r.recvQty) ? r.recvQty : r.qty) : '' },
        { label: 'סטטוס', get: r => ORD_ST[r.st][1], html: r => pill(...ORD_ST[r.st]) }],
      actions: r => r.st !== 'recv' ? B('recv', r.id, 'התקבלה', 'primary') : '',
      sum: rows => 'סה״כ: ' + fmtM(rows.reduce((a, r) => a + r.total, 0)),
    };
  },
  moves() {
    return {
      col: 'moves', filters: MOVE_T, empty: 'אין עדיין תנועות. משיכה או החזרה נרשמות מכאן או מכפתורי הפעולה בטבלת המלאי.',
      rows: arr('moves').map(r => ({ ...r, _st: r.type })).sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.updatedAt).localeCompare(String(a.updatedAt))),
      cols: [{ label: 'תאריך', t: 'd', get: r => r.date }, { label: 'פריט', get: r => itemLabel(r.itemId) }, { label: 'סוג', get: r => lbl(MOVE_T, r.type), html: r => pill(r.type === 'out' ? 'warn' : r.type === 'in' ? 'ok' : 'nt', lbl(MOVE_T, r.type)) },
        { label: 'שינוי בכמות', t: 'n', get: r => r.type === 'out' ? -Math.abs(num(r.qty)) : r.type === 'in' ? Math.abs(num(r.qty)) : num(r.qty) },
        { label: 'מי', get: r => r.who }, { label: 'הערות', get: r => r.notes }],
    };
  },
  equip() {
    const d = derive(); return {
      col: 'equip', storeFilter: 1, useFilter: 1, filters: [['free', 'זמין'], ['loan', 'מושאל'], ['repair', 'בתיקון']], empty: 'אין עדיין מכשירים. הוסף מכשיר ראשון בכפתור ״מכשיר חדש״.',
      rows: [...d.equip.values()].map(r => ({ ...r, _st: r.st })).sort((a, b) => String(a.name).localeCompare(String(b.name), 'he', { numeric: true }) || String(a.serial).localeCompare(String(b.serial), 'he', { numeric: true })),
      cols: [{ label: 'שם', get: r => r.name, html: r => `<div class="nm">${photoThumb(r, 36)}<span>${esc(r.name)}</span></div>` }, { label: 'מק״ט', t: 'code', get: r => r.code }, { label: 'מס״ד', t: 'code', get: r => r.serial }, { label: 'סוג', get: r => r.type }, { label: 'יצרן', get: r => r.maker }, { label: 'דגם', get: r => r.model },
        { label: 'ייעוד', get: r => lbl(USE_T, r.use) || 'לא הוגדר', html: usePill }, { label: 'השאלה', get: r => lbl(LOANABLE_T, r.loanable) || 'לא הוגדר', html: loanPill },
        { label: 'מחסן', t: 'code', get: r => storeCode(r.storeId) }, { label: 'מיקום בחדר', get: r => r.loc }, { label: 'תאריך רכישה', t: 'd', get: r => r.buyDate }, { label: 'אחריות עד', t: 'd', get: r => r.warranty, html: r => r.warranty ? `<span class="${r.warranty < today() ? 'muted' : ''}">${fmtD(r.warranty)}</span>` : '' },
        { label: 'סטטוס', get: r => EQ_ST[r.st][1], html: r => pill(...EQ_ST[r.st]) + (r.faults.length ? ' ' + pill('warn', 'דווחה תקלה') : '') + (r.loan ? `<div class="muted" style="font-size:12.5px">${esc(r.loan.borrower || '')}</div>` : '') }],
      extraSearch: r => r.loan ? r.loan.borrower || '' : '',
      actions: r => r.st === 'free' && canLoan(r) ? B('eq-loan', r.id, 'השאלה') : r.st === 'loan' ? B('loan-back', r.loan.id, 'החזרה', 'primary') : '',
    };
  },
  loans() {
    const d = derive(); return {
      col: 'loans', filters: [['out', 'מושאל'], ['late', 'באיחור'], ['back', 'הוחזר']], empty: 'אין עדיין השאלות.',
      rows: d.loans.map(r => ({ ...r, _st: r.st })).sort((a, b) => (a.st === 'back') - (b.st === 'back') || String(b.date).localeCompare(String(a.date))),
      cols: [{ label: 'מס׳', t: 'code', get: r => r.no }, { label: 'מכשיר', get: r => equipLabel(r.equipId) }, { label: 'שואל', get: r => r.borrower }, { label: 'מחלקה', get: r => r.dept }, { label: 'טלפון', get: r => r.phone, html: r => `<span dir="ltr" style="white-space:nowrap">${esc(r.phone || '')}</span>` },
        { label: 'תאריך השאלה', t: 'd', get: r => r.date }, { label: 'החזרה מתוכננת', t: 'd', get: r => r.due }, { label: 'הוחזר בתאריך', t: 'd', get: r => r.returned },
        { label: 'סטטוס', get: r => LOAN_ST[r.st][1], html: r => pill(...LOAN_ST[r.st]) }],
      actions: r => r.st !== 'back' ? B('loan-back', r.id, 'החזרה', 'primary') : '',
    };
  },
  repairs() {
    const d = derive(); return {
      col: 'repairs', filters: [['open', 'פתוחים'], ['done', 'הושלם'], ['cancel', 'בוטל']], empty: 'אין עדיין תיקונים.',
      rows: d.repairs.map(r => ({ ...r, _st: r.grp })).sort((a, b) => (a.grp !== 'open') - (b.grp !== 'open') || String(b.opened).localeCompare(String(a.opened))),
      cols: [{ label: 'מס׳', t: 'code', get: r => r.no }, { label: 'מכשיר', get: r => equipLabel(r.equipId) }, { label: 'נפתח', t: 'd', get: r => r.opened }, { label: 'תיאור', get: r => r.desc },
        { label: 'מבצע', get: r => lbl(REP_BY, r.by) }, { label: 'טכנאי', get: r => r.tech }, { label: 'סטטוס', get: r => lbl(REP_STATUS, r.status), html: r => pill(REP_CLS[r.status] || 'nt', lbl(REP_STATUS, r.status)) },
        { label: 'הסתיים', t: 'd', get: r => r.closed }, { label: 'עלות', t: 'm', get: r => has(r.cost) ? num(r.cost) : '' }, { label: 'ימים בתיקון', t: 'n', get: r => r.days }],
      actions: r => r.grp === 'open' ? B('rep-done', r.id, 'הושלם') : '',
      sum: rows => 'עלות: ' + fmtM(rows.reduce((a, r) => a + num(r.cost), 0)),
    };
  },
  bat() {
    const d = derive(); return {
      col: 'batsched', filters: [['late', 'באיחור'], ['soon', 'בקרוב'], ['ok', 'תקין']], empty: 'אין עדיין לוח החלפות. הוסף מכשיר ללוח בכפתור ״לוח החלפה חדש״.',
      rows: d.sched.map(r => ({ ...r, _st: r.st })).sort((a, b) => (a.left === '' ? 1e9 : a.left) - (b.left === '' ? 1e9 : b.left)),
      cols: [{ label: 'מכשיר', get: r => equipLabel(r.equipId) }, { label: 'סוללה', get: r => itemLabel(r.itemId) }, { label: 'כמות', t: 'n', get: r => num(r.qty) }, { label: 'כל (חודשים)', t: 'n', get: r => num(r.months) },
        { label: 'ההחלפה האחרונה', t: 'd', get: r => r.lastEff }, { label: 'ההחלפה הבאה', t: 'd', get: r => r.next }, { label: 'ימים שנותרו', t: 'n', get: r => r.left },
        { label: 'סטטוס', get: r => BAT_ST[r.st][1], html: r => pill(...BAT_ST[r.st]) }],
      actions: r => B('bat-do', r.id, 'החלפה', 'primary'),
    };
  },
  batlog() {
    return {
      col: 'batlog', empty: 'עוד לא נרשמו החלפות. כפתור ״החלפה״ בלוח רושם החלפה ומוריד סוללות מהמלאי.',
      rows: arr('batlog').map(r => ({ ...r, _st: 'all' })).sort((a, b) => String(b.date).localeCompare(String(a.date))),
      cols: [{ label: 'תאריך', t: 'd', get: r => r.date }, { label: 'מכשיר', get: r => equipLabel(r.equipId || (S.batsched.get(r.schedId) || {}).equipId) }, { label: 'סוללה', get: r => itemLabel(r.itemId || (S.batsched.get(r.schedId) || {}).itemId) },
        { label: 'כמות', t: 'n', get: r => num(r.qty) }, { label: 'הערות', get: r => r.notes }],
    };
  },
  req() {
    const d = derive(); return {
      col: 'req', rowAct: 'req-view', filters: Object.entries(REQ_ST).map(([k, v]) => [k, v[1]]), empty: 'אין עדיין בקשות. חברי צוות מגישים בקשות ממסך הצוות שלהם.',
      rows: d.req.map(r => ({ ...r, _st: r.status })).sort((a, b) => (a.status !== 'pending') - (b.status !== 'pending') || String(b.created).localeCompare(String(a.created))),
      cols: [{ label: 'מס׳', t: 'code', get: r => r.no || '' }, { label: 'נשלחה', t: 'd', get: r => String(r.created || '').slice(0, 10) }, { label: 'מבקש', get: r => r.name, html: r => `${esc(r.name)}${r.uid && r.uid !== 'local' && r.uid !== 'sample' ? `<div class="muted" style="font-size:12.5px" data-uid="${esc(r.uid)}"></div>` : ''}` },
        { label: 'טלפון', get: r => r.phone, html: r => `<span dir="ltr" style="white-space:nowrap">${esc(r.phone || '')}</span>` }, { label: 'מייל', get: r => r.email, html: r => `<span dir="ltr">${esc(r.email || '')}</span>` }, { label: 'סוג', get: r => KIND_L[r.kind] || '' },
        { label: 'מה', get: r => reqWhat(r) },
        { label: 'פרטים', get: r => r.kind === 'fault' ? lbl(SEV_T, r.sev) : r.kind === 'equip' ? 'עד ' + fmtD(r.due) : fmtN(r.qty) + ' ' + ((S.items.get(r.targetId) || {}).unit || '') },
        { label: 'מטרה / תיאור', get: r => r.kind === 'fault' ? r.desc : r.purpose }, { label: 'סטטוס', get: r => reqSt(r)[1], html: r => pill(...reqSt(r)) }, { label: 'תגובה', get: r => r.reply }],
      actions: r => r.status !== 'pending' ? '' : r.kind === 'fault' ? B('req-ok', r.id, 'פתיחת תיקון', 'primary') + B('req-no', r.id, 'סגירה') : B('req-ok', r.id, 'אישור', 'primary') + B('req-no', r.id, 'דחייה'),
    };
  },
};

/* ---------- views ---------- */
const NO_STORE_NOTE = () => S.stores.size ? '' : `<div class="note info">עוד אין מחסנים. כל מכשיר וכל פריט שייכים למחסן (חדר), לכן כדאי להתחיל ב<button class="btn sm" data-act="nav" data-v="stores">הגדרת מחסנים</button></div>`;
const WH_BTNS = `<button class="btn" data-act="xl-wh" title="מכשירים וציוד מתכלה בחוברת אחת"><span class="x">XLSX</span>רשימת מחסן</button><button class="btn" data-act="pdf-wh" title="מכשירים וציוד מתכלה בדוח אחד"><span class="x">PDF</span>רשימת מחסן</button>`;
const VIEWS = {
  dash: viewDash,
  req: () => vhead() + renderTable('req'),
  items: () => vhead(`<button class="btn primary" data-act="new" data-col="items">פריט מתכלה חדש</button><button class="btn" data-act="new" data-col="moves">תנועה חדשה</button>${WH_BTNS}`) + NO_STORE_NOTE() + renderTable('items'),
  shop: () => vhead(`<button class="btn" data-act="pdf-shop"><span class="x">PDF</span>לפי ספק</button>`) + renderTable('shop'),
  orders: () => vhead(`<button class="btn primary" data-act="new" data-col="orders">הזמנה חדשה</button>`) + renderTable('orders'),
  moves: () => vhead(`<button class="btn primary" data-act="new" data-col="moves">תנועה חדשה</button>`) + renderTable('moves'),
  stores: () => vhead(`<button class="btn primary" data-act="new" data-col="stores">מחסן חדש</button>${WH_BTNS}`) + renderTable('stores'),
  equip: () => vhead(`<button class="btn primary" data-act="new" data-col="equip">מכשיר חדש</button>${WH_BTNS}`) + NO_STORE_NOTE() + renderTable('equip'),
  loans: () => vhead(`<button class="btn primary" data-act="new" data-col="loans">השאלה חדשה</button>`) + renderTable('loans'),
  repairs: () => vhead(`<button class="btn primary" data-act="new" data-col="repairs">תיקון חדש</button>`) + renderTable('repairs'),
  bat: () => vhead(`<button class="btn primary" data-act="new" data-col="batsched">לוח החלפה חדש</button>`) + renderTable('bat', { title: 'לוח החלפות' }) + renderTable('batlog', { title: 'יומן החלפות', tools: `<button class="btn sm" data-act="new" data-col="batlog">רישום החלפה</button>` }),
  settings: viewSettings, team: viewTeam, mine: viewMine,
};

function dashData() {
  const d = derive();
  const pend = d.req.filter(r => r.status === 'pending');
  const toOrder = [...d.items.values()].filter(i => i.st === 'low' || i.st === 'out');
  const lateLoans = d.loans.filter(l => l.st === 'late');
  const bats = d.sched.filter(s => s.st !== 'ok').sort((a, b) => a.left - b.left);
  const openRep = d.repairs.filter(r => r.grp === 'open');
  const transit = d.orders.filter(o => o.st !== 'recv').sort((a, b) => String(a.eta || '9').localeCompare(String(b.eta || '9')));
  const eq = [...d.equip.values()]; const yr = d.t.slice(0, 4);
  const k = {
    dev: eq.length, free: eq.filter(e => e.st === 'free').length, loan: eq.filter(e => e.st === 'loan').length, rep: eq.filter(e => e.st === 'repair').length,
    items: d.items.size, value: [...d.items.values()].reduce((a, i) => a + i.value, 0),
    repCost: d.repairs.filter(r => String(r.closed || r.opened || '').startsWith(yr)).reduce((a, r) => a + num(r.cost), 0)
  };
  return { d, pend, toOrder, lateLoans, bats, openRep, transit, k };
}
function ledeParts(x) {
  const p = [];
  const n = (c, one, many) => c === 1 ? one : `${c} ${many}`;
  { const nf = x.pend.filter(r => r.kind === 'fault').length, nr = x.pend.length - nf; if (nr) p.push(n(nr, 'בקשה אחת ממתינה לאישור', 'בקשות ממתינות לאישור')); if (nf) p.push(n(nf, 'דיווח תקלה חדש', 'דיווחי תקלה חדשים')); }
  const out = x.toOrder.filter(i => i.st === 'out').length;
  if (x.toOrder.length) p.push(n(x.toOrder.length, 'פריט אחד צריך הזמנה', 'פריטים צריכים הזמנה') + (out ? ` (${out === 1 ? 'אחד מהם אזל' : out + ' מהם אזלו'})` : ''));
  if (x.lateLoans.length) p.push(n(x.lateLoans.length, 'השאלה אחת באיחור', 'השאלות באיחור'));
  const bl = x.bats.filter(b => b.st === 'late').length, bs = x.bats.length - bl;
  if (bl) p.push(n(bl, 'החלפת סוללה אחת באיחור', 'החלפות סוללה באיחור'));
  if (bs) p.push(n(bs, 'החלפת סוללה אחת מתקרבת', 'החלפות סוללה מתקרבות'));
  const lo = x.transit.filter(o => o.st === 'late').length;
  if (lo) p.push(n(lo, 'הזמנה אחת מתעכבת', 'הזמנות מתעכבות'));
  return p;
}
function viewDash() {
  const x = dashData(); const d = x.d; const dt = new Date();
  const p = ledeParts(x);
  const joined = p.length <= 1 ? p.join('') : p.slice(0, -1).join(', ') + ' ו' + p[p.length - 1];
  const lede = `היום, יום ${HEB_DAYS[dt.getDay()]} ${fmtD(d.t)}. ` + (p.length ? `מחכים לטיפול: <b>${esc(joined)}</b>.` : 'אין היום שום דבר שדורש טיפול. המלאי תקין, ואין השאלות או החלפות באיחור.') + (x.openRep.length ? ` ${x.openRep.length === 1 ? 'תיקון אחד פתוח' : x.openRep.length + ' תיקונים פתוחים'}.` : '');
  const li = (items, f, empty) => `<ul class="list">${items.length ? items.slice(0, 8).map(f).join('') + (items.length > 8 ? `<li class="empty">ועוד ${items.length - 8}…</li>` : '') : `<li class="empty">${empty}</li>`}</ul>`;
  const P = (title, c, view, n, inner) => `<section class="panel" style="--mc:var(${c})"><div class="panel-h"><span style="display:flex;gap:8px;align-items:center"><span class="cap"></span>${esc(title)} <span class="count">${n}</span></span><button class="btn sm ghost" data-act="nav" data-v="${view}">לכל ה${esc(MODS[view].t)}</button></div>${inner}</section>`;
  const rowLi = (act, col, id, main, sub, right) => `<li data-act="${act}" data-col="${col}" data-id="${esc(id)}"><div class="main"><b>${esc(main)}</b><div class="sub">${esc(sub)}</div></div>${right}</li>`;
  const emptyReal = !isDemo() && DCOLS.every(c => S[c].size === 0);
  return vhead(`<button class="btn" data-act="xl-all"><span class="x">XLSX</span>Excel מלא</button><button class="btn" data-act="pdf-all"><span class="x">PDF</span>דוח מלא</button>`) +
    (emptyReal ? `<section class="panel"><div class="panel-b" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><div><b>נתוני האמת עדיין ריקים.</b> <span class="muted">התחל ברשימת המחסן: הוסף מכשירים וציוד מתכלה. נתוני הדמה נשארים זמינים בכפתור ״נתוני דמה״.</span></div><div class="actions"><button class="btn primary" style="--mc:var(--c-equip)" data-act="new" data-col="equip">מכשיר חדש</button><button class="btn primary" style="--mc:var(--c-items)" data-act="new" data-col="items">פריט מתכלה חדש</button></div></div></section>` : '') +
    `<p class="lede">${lede}</p>
    <div class="grid2">
    ${P('בקשות ודיווחים ממתינים', '--c-req', 'req', x.pend.length, li(x.pend, r => rowLi('req-view', 'req', r.id, (isDev(r) ? equipLabel(r.targetId) : itemName(r.targetId)), `${r.no ? r.no + ' · ' : ''}${r.name || ''} · ${r.kind === 'fault' ? 'תקלה: ' + lbl(SEV_T, r.sev) : reqDetail(r)}`, pill(...reqSt(r))), 'אין בקשות או דיווחים שממתינים לך.'))}
    ${P('פריטים להזמנה', '--c-shop', 'shop', x.toOrder.length, li(x.toOrder, i => rowLi('edit', 'items', i.id, i.name, `${i.sku} · במלאי ${fmtN(i.qty)} ${i.unit || ''} · מומלץ להזמין ${fmtN(i.suggest)}`, pill(...ITEM_ST[i.st])), 'כל הפריטים מעל המינימום.'))}
    ${P('השאלות באיחור', '--c-loans', 'loans', x.lateLoans.length, li(x.lateLoans, l => rowLi('edit', 'loans', l.id, equipLabel(l.equipId), `${l.borrower || ''} · היה אמור לחזור ב־${fmtD(l.due)} (לפני ${daysBetween(l.due, d.t)} ימים)`, pill('bad', 'באיחור')), 'אין השאלות באיחור.'))}
    ${P('סוללות להחלפה', '--c-bat', 'bat', x.bats.length, li(x.bats, s => rowLi('bat-do', 'batsched', s.id, equipLabel(s.equipId), `${itemName(s.itemId)} × ${fmtN(s.qty)} · ${s.left < 0 ? 'באיחור של ' + (-s.left) + ' ימים' : s.left === 0 ? 'היום' : 'בעוד ' + s.left + ' ימים'} (${fmtD(s.next)})`, pill(...BAT_ST[s.st])), `אין החלפות ב־${d.soon} הימים הקרובים.`))}
    ${P('תיקונים פתוחים', '--c-repairs', 'repairs', x.openRep.length, li(x.openRep, r => rowLi('edit', 'repairs', r.id, equipLabel(r.equipId), `${r.no} · ${r.desc || ''} · ${r.days} ימים`, pill(REP_CLS[r.status] || 'nt', lbl(REP_STATUS, r.status))), 'אין תיקונים פתוחים.'))}
    ${P('הזמנות בדרך', '--c-orders', 'orders', x.transit.length, li(x.transit, o => rowLi('edit', 'orders', o.id, itemName(o.itemId), `${o.no} · ${fmtN(o.qty)} יח׳${o.eta ? ' · צפויה ' + fmtD(o.eta) : ''}`, pill(...ORD_ST[o.st])), 'אין הזמנות פתוחות.'))}
    </div>
    <div class="kpis" aria-label="מספרים">${[['מכשירים', x.k.dev], ['זמינים', x.k.free], ['מושאלים', x.k.loan], ['בתיקון', x.k.rep], ['סוגי ציוד מתכלה', x.k.items], ['שווי מלאי', fmtM(x.k.value)], ['עלות תיקונים ' + d.t.slice(0, 4), fmtM(x.k.repCost)]].map(([l, v]) => `<div class="kpi"><div class="v">${typeof v === 'number' ? fmtN(v) : esc(v)}</div><div class="l">${esc(l)}</div></div>`).join('')}</div>`;
}
function viewWelcome() {
  const mods = ['equip', 'items', 'req', 'loans', 'repairs', 'bat', 'shop', 'orders', 'moves'];
  return `<div class="welcome"><div class="rackart" aria-hidden="true">${mods.map(k => `<span style="--mc:var(${MODS[k].c})"><i></i>${esc(MODS[k].t)}</span>`).join('')}</div>
  <h1>ברוכים הבאים למערכת ניהול המעבדה</h1>
  <p>במרכז המערכת רשימת המחסן, בשני חלקים: <b>מכשירים</b>, כל אחד עם מק״ט ומס״ד, ו<b>ציוד מתכלה</b> עם כמויות ומינימום. חברי הצוות רואים מה זמין, ומבקשים להשאיל מכשיר או לקבל ציוד מתכלה. הבקשה נרשמת כאן ונשלחת במייל למנהל המעבדה.</p><p>סביב המחסן: מעקב השאלות, תיקונים וסוללות של המכשירים, ורשימת קניות, הזמנות ותנועות של הציוד המתכלה.</p>
  <p>יש במערכת שני מערכי נתונים נפרדים: <b>נתוני דמה</b> להתנסות, ו<b>נתוני אמת</b> של המעבדה. אפשר לעבור ביניהם בכל רגע בכפתור שבתפריט.</p>
  <div class="actions"><button class="btn primary" data-act="sample" style="--mc:var(--c-items)">טען נתוני דמה</button><button class="btn" data-act="start-empty">התחל עם נתוני אמת</button></div>
  ${ST.local ? `<div class="note warn">מצב מקומי: אין חיבור למסד נתונים משותף, ולכן הנתונים נשמרים רק בדפדפן הזה. ייצוא ל-Excel שומר עותק.</div>` : ''}</div>`;
}
function viewSettings() {
  const s = settings();
  return vhead() + `<section class="panel">
   <div class="setrow"><div class="t"><b>שם המעבדה</b><span>מופיע בראש התפריט ובדוחות.</span></div><input id="set-labName" value="${esc(s.labName)}" placeholder="למשל: מעבדת ביוכימיה" style="flex:1 1 220px;max-width:320px"><button class="btn" data-act="set-save" data-k="labName">שמירה</button></div>
   <div class="setrow"><div class="t"><b>מה נחשב ״בקרוב״ בסוללות</b><span>מספר ימים לפני מועד ההחלפה שבו הסטטוס הופך ל״בקרוב״.</span></div><input id="set-soonDays" type="number" min="1" max="365" value="${esc(s.soonDays)}" style="width:100px"><button class="btn" data-act="set-save" data-k="soonDays">שמירה</button></div>
   <div class="setrow"><div class="t"><b>המייל של מנהל המעבדה</b><span>השאלות ובקשות לציוד מתנהלות במייל מול הכתובת הזו. אחרי שליחת בקשה, חבר הצוות מקבל הודעת מייל מוכנה אליה. עמוד בלי שרת לא שולח מייל לבד, ולכן השליחה נעשית מתוכנת המייל של השולח.</span></div><input id="set-mailTo" type="email" dir="ltr" value="${esc(s.mailTo)}" placeholder="name@example.com" style="flex:1 1 220px;max-width:320px"><button class="btn" data-act="set-save" data-k="mailTo">שמירה</button></div>
  </section>
  <section class="panel"><h2>ייצוא</h2>
   <div class="setrow"><div class="t"><b>חוברת Excel מלאה</b><span>גיליון לכל טבלה, מיושר לימין, עם שורת כותרת קבועה וסינון.</span></div><button class="btn" data-act="xl-all"><span class="x">XLSX</span>הורדה</button></div>
   <div class="setrow"><div class="t"><b>דוח PDF מלא</b><span>סיכום מצב ואחריו כל הטבלאות.</span></div><button class="btn" data-act="pdf-all"><span class="x">PDF</span>הורדה</button></div>
   <div class="setrow"><div class="t"><b>רשימת קניות לפי ספק</b><span>PDF עם עמוד נפרד לכל ספק.</span></div><button class="btn" data-act="pdf-shop"><span class="x">PDF</span>הורדה</button></div>
  </section>
  <section class="panel"><h2>צוות</h2>
   <div class="setrow"><div class="t"><b>תצוגת צוות</b><span>חברי צוות עם הרשאת משתתף (Contributor) רואים רק את רשימת המחסן, ושולחים בקשות. מי שיש לו הרשאת צפייה בלבד יראה הסבר שאין באפשרותו לשלוח. כדאי לבדוק איך המסך נראה להם.</span></div><button class="btn" data-act="preview-on">הצג כחבר צוות</button></div>
  </section>
  <section class="panel"><h2>נתונים</h2>
   <div class="setrow"><div class="t"><b>מצב אחסון</b><span>${ST.local ? 'מצב מקומי: הנתונים נשמרים רק בדפדפן הזה, ואינם משותפים עם הצוות.' : 'הנתונים נשמרים במסד הנתונים של העמוד, ומשותפים לכל מי שיש לו גישה.'}</span></div></div>
   <div class="setrow"><div class="t"><b>אילו נתונים מוצגים</b><span>נתוני הדמה ונתוני האמת נשמרים בנפרד, ואף אחד מהם לא נמחק במעבר. ההגדרות בעמוד הזה משותפות לשניהם. כשאתה מחליף, גם חברי הצוות עוברים לאותם נתונים.</span></div>${dsSwitch('ds-set')}</div>
   ${isDemo() ? `<div class="setrow"><div class="t"><b>טעינת נתוני דמה</b><span>מוסיף לנתוני הדמה מכשירים, ציוד מתכלה והשאלות לדוגמה. לא נוגע בנתוני האמת.</span></div><button class="btn" data-act="sample">טען נתוני דמה</button></div>` : ''}
   <div class="setrow"><div class="t"><b>${isDemo() ? 'מחיקת נתוני הדמה' : 'מחיקת נתוני האמת'}</b><span>${isDemo() ? 'מוחק את כל רשומות הדמה. נתוני האמת וההגדרות לא נפגעים.' : 'מוחק את כל רשומות האמת והבקשות שלהן. אי אפשר לבטל. כדאי לייצא Excel מלא לפני כן. נתוני הדמה וההגדרות לא נפגעים.'}</span></div><button class="btn danger" data-act="wipe">${isDemo() ? 'מחיקת נתוני הדמה' : 'מחיקת נתוני האמת'}</button></div>
  </section>`;
}

/* ---------- team views ---------- */
const myReqs = () => arr('req').filter(r => r.uid === (ST.myId || 'local')).sort((a, b) => String(b.created).localeCompare(String(a.created)));
function reqBlockedNote() {
  if (ST.canReq === null && !ST.preview) return `<div class="note info">בודק אם אפשר להגיש בקשות מהחשבון שלך…</div>`;
  if (ST.canReq === false && !ST.preview) return `<div class="note warn">${ST.reqWhy === 'noid' ? 'לא הצלחנו לזהות את החשבון שלך, ולכן אי אפשר להגיש בקשה. ודא שאתה מחובר ל-Claude ופתח את הדף מחדש.' : 'יש לך הרשאת צפייה בלבד בדף הזה, ולכן אי אפשר להגיש ממנו בקשות. בקש מהמנהל לשנות את ההרשאה שלך ל״משתתף״ (Contributor) בתפריט השיתוף.'}</div>`;
  return '';
}
const canRequest = () => ST.preview || ST.canReq === true;
function viewTeam() {
  const d = derive(); const ts = ST.tbl.team || (ST.tbl.team = { q: '', seg: 'equip' });
  const q = ts.q.trim().toLowerCase();
  const ITEMT = { ok: ['ok', 'זמין'], ord: ['warn', 'מעט במחסן'], low: ['warn', 'מעט במחסן'], out: ['bad', 'אזל'] };
  const mailNote = !settings().mailTo ? `<div class="note info">מנהל המעבדה עוד לא הגדיר כתובת מייל. אפשר לשלוח בקשות, והן יופיעו אצלו במערכת.</div>` : '';
  let body;
  if (ts.seg === 'items') {
    const rows = [...d.items.values()].filter(inStore).filter(i => !q || [i.name, i.sku, i.cat, i.loc].join(' ').toLowerCase().includes(q)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
    body = rows.length ? `<div class="tscroll"><table><thead><tr><th>פריט</th><th>מק״ט</th><th>מחסן</th><th>קטגוריה</th><th>מיקום בחדר</th><th class="n">זמין</th><th>מצב</th><th></th></tr></thead><tbody>${rows.map(i => `<tr data-act="${canRequest() && i.qty > 0 ? 'ask-item' : ''}" data-id="${esc(i.id)}"><td><b>${esc(i.name)}</b></td><td class="mono"><bdi dir="ltr">${esc(i.sku)}</bdi></td><td class="mono"><bdi dir="ltr">${esc(storeCode(i.storeId))}</bdi></td><td>${esc(i.cat || '')}</td><td>${esc(i.loc || '')}</td><td class="n">${fmtN(Math.max(i.qty, 0))} ${esc(i.unit || '')}</td><td>${pill(...(i.qty <= 0 ? ITEMT.out : ITEMT[i.st]))}</td><td class="act"><button class="btn sm primary" data-act="ask-item" data-id="${esc(i.id)}" ${!canRequest() || i.qty <= 0 ? 'disabled' : ''}>בקשה לקבלה</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-t">${d.items.size ? 'לא נמצא ציוד מתכלה.' : 'אין עדיין ציוד מתכלה במחסן.'}</div>`;
  } else {
    const rows = [...d.equip.values()].filter(inStore).filter(inUse).filter(e => !q || [e.name, e.code, e.serial, e.type, e.loc, e.model].join(' ').toLowerCase().includes(q)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'he') || String(a.serial).localeCompare(String(b.serial), 'he', { numeric: true }));
    body = rows.length ? `<div class="tscroll"><table><thead><tr><th>מכשיר</th><th>מק״ט</th><th>מס״ד</th><th>ייעוד</th><th>מחסן</th><th>מיקום בחדר</th><th>מצב</th><th></th></tr></thead><tbody>${rows.sort((a, b) => canLoan(b) - canLoan(a)).map(e => `<tr data-act="${canRequest() && e.st === 'free' && canLoan(e) ? 'ask-equip' : ''}" data-id="${esc(e.id)}"><td><div class="nm">${photoThumb(e, 40)}<div><b>${esc(e.name)}</b>${e.maker || e.model ? `<div class="muted" style="font-size:12.5px">${esc([e.maker, e.model].filter(Boolean).join(' '))}</div>` : ''}</div></div></td><td class="mono"><bdi dir="ltr">${esc(e.code || '')}</bdi></td><td class="mono"><bdi dir="ltr">${esc(e.serial || '')}</bdi></td><td>${usePill(e)}</td><td class="mono"><bdi dir="ltr">${esc(storeCode(e.storeId))}</bdi></td><td>${esc(e.loc || '')}</td><td>${!canLoan(e) ? pill('nt', 'נשאר במקומו') + (e.st === 'repair' ? ' ' + pill('bad', 'בתיקון') : '') : pill(...EQ_ST[e.st])}${e.faults.length ? ' ' + pill('warn', 'דווחה תקלה') : ''}${canLoan(e) && e.st === 'loan' && e.loan.due ? `<div class="muted" style="font-size:12.5px">צפוי לחזור ${fmtD(e.loan.due)}</div>` : ''}</td><td class="act"><button class="btn sm primary" data-act="ask-equip" data-id="${esc(e.id)}" ${!canRequest() || e.st !== 'free' || !canLoan(e) ? 'disabled' : ''} ${!canLoan(e) ? 'title="המכשיר נשאר במקומו ולא מושאל"' : ''}>בקשת השאלה</button> <button class="btn sm" data-act="fault" data-id="${esc(e.id)}" ${!canRequest() ? 'disabled' : ''}>דיווח תקלה</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-t">${d.equip.size ? 'לא נמצאו מכשירים.' : 'אין עדיין מכשירים במחסן.'}</div>`;
  }
  const ne = d.equip.size, ni = d.items.size;
  return vhead() + reqBlockedNote() + mailNote + `<section class="panel"><div class="tbar"><div class="seg" role="group" aria-label="מה להציג"><button data-act="seg" data-v="equip" aria-pressed="${ts.seg === 'equip'}">מכשירים <span class="count">${ne}</span></button><button data-act="seg" data-v="items" aria-pressed="${ts.seg === 'items'}">ציוד מתכלה <span class="count">${ni}</span></button></div><label class="search"><input id="q-team" type="search" placeholder="${ts.seg === 'equip' ? 'חיפוש לפי שם, מק״ט או מס״ד…' : 'חיפוש לפי שם או מק״ט…'}" value="${esc(ts.q)}" data-inp="q" data-k="team" aria-label="חיפוש">${ICON_SEARCH}</label>${S.stores.size > 1 ? storeSelect('st-team') : ''}${ts.seg === 'equip' ? useSelect('us-team') : ''}</div>${body}</section>`;
}
function viewMine() {
  const rs = myReqs();
  return vhead(`<button class="btn" data-act="nav" data-v="team">בקשה חדשה</button>`) + reqBlockedNote() + (rs.length ? `<div class="cards">${rs.map(r => `<article class="rcard"><div class="top"><div><b>${esc(isDev(r) ? equipLabel(r.targetId) : itemLabel(r.targetId))}</b><div class="muted" style="font-size:13px">${r.no ? esc(r.no) + ' · ' : ''}${r.kind === 'fault' ? 'דיווח תקלה · ' + esc(lbl(SEV_T, r.sev)) : esc(reqDetail(r))} · נשלח ${fmtD(String(r.created).slice(0, 10))}</div></div>${pill(...reqSt(r))}</div>
    ${r.kind === 'fault' ? `<div style="font-size:14px">${esc(r.desc || '')}</div>` : r.purpose ? `<div style="font-size:14px">${esc(r.purpose)}</div>` : ''}
    ${r.reply ? `<div class="reply"><span class="muted">תגובת המנהל: </span>${esc(r.reply)}</div>` : ''}
    ${r.status === 'approved' && r.kind === 'item' && has(r.approvedQty) && num(r.approvedQty) !== num(r.qty) ? `<div class="muted" style="font-size:13px">אושרה כמות של ${fmtN(r.approvedQty)}</div>` : ''}
    ${r.status === 'pending' ? `<div><button class="btn sm danger" data-act="req-cancel" data-id="${esc(r.id)}">${r.kind === 'fault' ? 'ביטול הדיווח' : 'ביטול הבקשה'}</button></div>` : ''}</article>`).join('')}</div>` : `<section class="panel"><div class="empty-t">עוד לא שלחת בקשות. בחר מכשיר או ציוד מתכלה במסך ״המחסן״ ולחץ על הבקשה המתאימה.</div></section>`);
}

/* ---------- modal + forms ---------- */
let modalState = null;
function openModal({ title, color = MODS[ST.view] ? MODS[ST.view].c : '--c-dash', body, foot }) {
  closeModal();
  const ov = document.createElement('div'); ov.className = 'overlay'; ov.id = 'overlay';
  ov.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-title" style="--mc:var(${color})"><h3 id="m-title">${esc(title)}</h3><div class="mb">${body}</div><div class="mf">${foot}</div></div>`;
  ov.addEventListener('mousedown', e => { if (e.target === ov) closeModal(); });
  document.body.appendChild(ov);
  const first = ov.querySelector('input:not([type=hidden]),select,textarea'); if (first) first.focus({ preventScroll: true });
  return ov;
}
function closeModal() { const o = $('#overlay'); if (o) o.remove(); if (modalState && modalState.uploads) modalState.uploads.forEach(dropPhoto); modalState = null; }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#overlay')) closeModal(); });

const optsItems = () => [...S.items.values()].sort((a, b) => String(a.sku).localeCompare(String(b.sku), 'he', { numeric: true }) || cmpCode(storeCode(a.storeId), storeCode(b.storeId))).map(i => [i.id, itemLabel(i.id)]);
const optsEquip = () => [...S.equip.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'he', { numeric: true }) || String(a.serial).localeCompare(String(b.serial), 'he', { numeric: true })).map(e => [e.id, `${e.name} · מק״ט ${e.code || '—'} · מס״ד ${e.serial || '—'}`]);
function nextNo(col, prefix) { let mx = 0; for (const r of S[col].values()) { const m = String(r.no || '').match(/(\d+)\s*$/); if (m && String(r.no).startsWith(prefix)) mx = Math.max(mx, +m[1]); } return prefix + String(mx + 1).padStart(3, '0'); }
const uniq = (col, k, v, id) => [...S[col].values()].some(r => r.id !== id && String(r[k] || '').trim().toLowerCase() === String(v).trim().toLowerCase());
const posNum = (v, allowZero = true) => has(v) && (isNaN(+v) || +v < 0 || (!allowZero && +v === 0));

const NEWT = { stores: 'מחסן חדש', items: 'פריט מתכלה חדש', orders: 'הזמנה חדשה', moves: 'תנועת מלאי חדשה', equip: 'מכשיר חדש', loans: 'השאלה חדשה', repairs: 'תיקון חדש', batsched: 'לוח החלפת סוללות חדש', batlog: 'החלפת סוללות חדשה' };
const defStore = () => { const v = storeSel(); if (v !== 'all' && v !== 'none') return v; return S.stores.size === 1 ? [...S.stores.keys()][0] : ''; };
const FORMS = {
  stores: {
    t: 'מחסן', c: '--c-stores', fields: [
      { k: 'code', l: 'קוד החדר', req: 1, hint: 'בניין.קומה.חדר, למשל 1.1.7 או 1.1.12' }, { k: 'name', l: 'תיאור (לא חובה)', hint: 'למשל: מחסן כימיקלים' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    validate(v, id) { const e = {}; if (has(v.code)) { v.code = v.code.replace(/\s+/g, ''); if (!CODE_RE.test(v.code)) e.code = 'הקוד צריך להיות בניין.קומה.חדר במספרים, למשל 1.1.7.'; else if (uniq('stores', 'code', v.code, id)) e.code = 'כבר קיים מחסן עם הקוד הזה.'; } return e; },
    before(v) { v.code = String(v.code).replace(/\s+/g, ''); return v; },
    extra: () => `<div class="calc" id="st-calc"></div>`,
    onChange(f) { const el = $('#st-calc'); if (!el) return; const c = f.code.value.replace(/\s+/g, ''); const p = c.split('.'); el.innerHTML = CODE_RE.test(c) ? `<span>בניין <b>${esc(p[0])}</b></span><span>קומה <b>${esc(p[1])}</b></span><span>חדר <b>${esc(p[2])}</b></span>` : '<span>הקלד קוד בצורה בניין.קומה.חדר</span>'; },
    refs: id => arr('equip').some(e => e.storeId === id) || arr('items').some(i => i.storeId === id),
    refsMsg: 'אי אפשר למחוק מחסן שיש בו מכשירים או ציוד מתכלה. העבר אותם קודם למחסן אחר.',
  },
  items: {
    t: 'פריט מתכלה', c: '--c-items', fields: [
      { k: 'storeId', l: 'מחסן', type: 'select', opts: optsStores, req: 1, full: 1, hint: 'אותו מק״ט יכול להופיע בכמה מחסנים, כפריט נפרד בכל מחסן' },
      { k: 'sku', l: 'מק״ט', req: 1 }, { k: 'name', l: 'שם הפריט', req: 1 }, { k: 'cat', l: 'קטגוריה', list: 'cat' }, { k: 'loc', l: 'מיקום בחדר', list: 'loc', hint: 'ארון, מדף או מגירה' },
      { k: 'unit', l: 'יחידה', list: 'unit', hint: 'למשל: יח׳, קופסה, ליטר' }, { k: 'supplier', l: 'ספק', list: 'supplier' }, { k: 'price', l: 'מחיר ליחידה (₪)', type: 'number', step: 'any' },
      { k: 'open', l: 'כמות פתיחה', type: 'number', step: 'any', hint: 'הכמות שהייתה כשהפריט נוסף למערכת' }, { k: 'min', l: 'מינימום', type: 'number', step: 'any' }, { k: 'target', l: 'כמות יעד', type: 'number', step: 'any', hint: 'ריק = פי 2 מהמינימום' },
      { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ storeId: defStore() }),
    validate(v, id) { const e = {}; if (has(v.sku) && [...S.items.values()].some(r => r.id !== id && (r.storeId || '') === (v.storeId || '') && String(r.sku || '').trim().toLowerCase() === String(v.sku).trim().toLowerCase())) e.sku = 'המק״ט הזה כבר קיים במחסן הזה.'; for (const k of ['price', 'open', 'min', 'target']) if (posNum(v[k])) e[k] = 'יש להזין מספר 0 או יותר.'; return e; },
    extra: rec => { if (!rec) return ''; const i = derive().items.get(rec.id); if (!i) return ''; return `<div class="calc"><span>כמות נוכחית <b>${fmtN(i.qty)}</b></span><span>בדרך <b>${fmtN(i.onOrder)}</b></span><span>מצב ${pill(...ITEM_ST[i.st])}</span><span>מומלץ להזמין <b>${fmtN(i.suggest)}</b></span></div>`; },
    refs: id => arr('orders').some(o => o.itemId === id) || arr('moves').some(m => m.itemId === id) || arr('batsched').some(s => s.itemId === id) || arr('batlog').some(l => l.itemId === id) || arr('req').some(r => r.kind === 'item' && r.targetId === id),
    refsMsg: 'אי אפשר למחוק את הפריט כי הוא מופיע בהזמנות, בתנועות, בלוח הסוללות או בבקשות. אפשר לאפס לו את המינימום במקום.',
  },
  orders: {
    t: 'הזמנה', c: '--c-orders', fields: [
      { k: 'no', l: 'מס׳ הזמנה', req: 1 }, { k: 'date', l: 'תאריך הזמנה', type: 'date', req: 1 }, { k: 'itemId', l: 'פריט', type: 'select', opts: optsItems, req: 1, full: 1 },
      { k: 'qty', l: 'כמות', type: 'number', step: 'any', req: 1 }, { k: 'price', l: 'מחיר ליחידה (₪)', type: 'number', step: 'any' }, { k: 'eta', l: 'אספקה צפויה', type: 'date' },
      { k: 'recvDate', l: 'תאריך קבלה', type: 'date', hint: 'מילוי התאריך מוסיף את הכמות למלאי' }, { k: 'recvQty', l: 'כמות שהתקבלה', type: 'number', step: 'any', hint: 'ריק = כל הכמות שהוזמנה' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ no: nextNo('orders', 'O-'), date: today() }),
    validate(v, id) { const e = {}; if (has(v.no) && uniq('orders', 'no', v.no, id)) e.no = 'מספר ההזמנה כבר קיים.'; if (posNum(v.qty, false)) e.qty = 'כמות חייבת להיות גדולה מ-0.'; if (posNum(v.price)) e.price = 'מחיר לא תקין.'; if (posNum(v.recvQty)) e.recvQty = 'כמות לא תקינה.'; if (has(v.recvQty) && !has(v.recvDate)) e.recvDate = 'כדי לרשום כמות שהתקבלה צריך גם תאריך קבלה.'; return e; },
    onChange(f, k) { if (k === 'itemId') { const it = S.items.get(f.itemId.value); if (it && f.price && !f.price.value && has(it.price)) f.price.value = it.price; } },
  },
  moves: {
    t: 'תנועת מלאי', c: '--c-moves', fields: [
      { k: 'type', l: 'סוג', type: 'select', opts: () => MOVE_T, req: 1 }, { k: 'date', l: 'תאריך', type: 'date', req: 1 }, { k: 'itemId', l: 'פריט', type: 'select', opts: optsItems, req: 1, full: 1 },
      { k: 'qty', l: 'כמות', type: 'number', step: 'any', req: 1, hint: 'בתיקון ספירה: מספר עם סימן, למשל 3 או ‎-2' }, { k: 'who', l: 'מי', list: 'who' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ type: 'out', date: today() }),
    validate(v) { const e = {}; if (has(v.qty)) { if (isNaN(+v.qty) || +v.qty === 0) e.qty = 'יש להזין כמות שונה מ-0.'; else if (v.type !== 'adj' && +v.qty < 0) e.qty = 'במשיכה ובהחזרה הכמות חיובית. לתיקון שלילי בחר ״תיקון ספירה״.'; } return e; },
    warn(v, id) { if (v.type !== 'out') return ''; const i = derive().items.get(v.itemId); if (!i) return ''; const prev = id ? S.moves.get(id) : null; const back = prev && prev.type === 'out' && prev.itemId === v.itemId ? num(prev.qty) : 0; return num(v.qty) > i.qty + back ? `במלאי יש רק ${fmtN(i.qty + back)} ${i.unit || ''}. אחרי המשיכה הכמות תהיה שלילית.` : ''; },
    extra: () => `<div class="calc" id="mv-calc"></div>`,
    onChange(f) { const el = $('#mv-calc'); if (!el) return; const i = derive().items.get(f.itemId.value); el.innerHTML = i ? `<span>במלאי כעת <b>${fmtN(i.qty)} ${esc(i.unit || '')}</b></span><span>מצב ${pill(...ITEM_ST[i.st])}</span>` : '<span>בחר פריט כדי לראות את הכמות במלאי.</span>'; },
  },
  equip: {
    t: 'מכשיר', c: '--c-equip', fields: [
      { k: 'storeId', l: 'מחסן', type: 'select', opts: optsStores, req: 1 }, { k: 'loc', l: 'מיקום בחדר', list: 'loc', hint: 'ארון, מדף או שולחן' },
      { k: 'name', l: 'שם המכשיר', req: 1, full: 1 },
      { k: 'use', l: 'ייעוד', type: 'select', opts: () => USE_T, req: 1 }, { k: 'loanable', l: 'השאלה', type: 'select', opts: () => LOANABLE_T, req: 1, hint: 'מכשיר שנשאר במקומו לא יוצע לצוות להשאלה' }, { k: 'code', l: 'מק״ט', req: 1, hint: 'מספר הקטלוג. כמה יחידות מאותו דגם יכולות לחלוק מק״ט.' }, { k: 'serial', l: 'מס״ד (מספר סידורי)', req: 1, hint: 'ייחודי לכל יחידה' },
      { k: 'type', l: 'סוג', list: 'etype' }, { k: 'maker', l: 'יצרן', list: 'maker' }, { k: 'model', l: 'דגם' },
      { k: 'buyDate', l: 'תאריך רכישה', type: 'date' }, { k: 'warranty', l: 'אחריות עד', type: 'date' },
      { k: 'photoFront', l: 'צילום מקדימה (לא חובה)', type: 'photo' }, { k: 'photoBack', l: 'צילום מאחורה (לא חובה)', type: 'photo' },
      { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ storeId: defStore() }),
    warn(v, id) { if (v.loanable !== 'no' || !id) return ''; const e = derive().equip.get(id); return e && e.loan ? `המכשיר מושאל כרגע ל${e.loan.borrower || 'מישהו'} (${e.loan.no}). ההשאלה הקיימת תישאר עד שיחזיר אותו.` : ''; },
    validate(v, id) { const e = {}; if (has(v.serial) && uniq('equip', 'serial', v.serial, id)) e.serial = 'המס״ד הזה כבר קיים. לכל יחידה יש מס״ד משלה.'; return e; },
    extra: rec => { if (!rec) return ''; const e = derive().equip.get(rec.id); if (!e) return ''; return `<div class="calc"><span>סטטוס ${pill(...EQ_ST[e.st])}</span>${e.loan ? `<span>אצל <b>${esc(e.loan.borrower)}</b> עד ${fmtD(e.loan.due)}</span>` : ''}${e.rep ? `<span>תיקון <b>${esc(e.rep.no)}</b>: ${esc(lbl(REP_STATUS, e.rep.status))}</span>` : ''}</div>`; },
    refs: id => arr('loans').some(l => l.equipId === id) || arr('repairs').some(r => r.equipId === id) || arr('batsched').some(s => s.equipId === id) || arr('req').some(r => r.kind === 'equip' && r.targetId === id),
    refsMsg: 'אי אפשר למחוק את המכשיר כי הוא מופיע בהשאלות, בתיקונים, בלוח הסוללות או בבקשות.',
  },
  loans: {
    t: 'השאלה', c: '--c-loans', fields: [
      { k: 'no', l: 'מס׳ השאלה', req: 1, ro: 1 }, { k: 'equipId', l: 'מכשיר', type: 'select', opts: optsEquip, req: 1 }, { k: 'borrower', l: 'שואל', req: 1, list: 'who' }, { k: 'dept', l: 'מחלקה', list: 'dept' },
      { k: 'phone', l: 'טלפון', type: 'tel' }, { k: 'date', l: 'תאריך השאלה', type: 'date', req: 1 }, { k: 'due', l: 'החזרה מתוכננת', type: 'date' }, { k: 'returned', l: 'תאריך החזרה', type: 'date' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ no: nextNo('loans', 'L-'), date: today(), due: addDays(today(), 14) }),
    validate(v) { const e = {}; if (has(v.due) && has(v.date) && v.due < v.date) e.due = 'תאריך ההחזרה המתוכנן לפני תאריך ההשאלה.'; if (has(v.returned) && has(v.date) && v.returned < v.date) e.returned = 'תאריך ההחזרה לפני תאריך ההשאלה.'; return e; },
    warn(v, id) { if (has(v.returned)) return ''; const e = derive().equip.get(v.equipId); if (!e) return ''; const w = []; if (!canLoan(e) && !(id && S.loans.get(id) && S.loans.get(id).equipId === v.equipId)) w.push('המכשיר מוגדר ״נשאר במקומו״ ולא מיועד להשאלה.'); if (e.rep) w.push(`המכשיר נמצא בתיקון (${e.rep.no}: ${lbl(REP_STATUS, e.rep.status)}).`); if (e.loan && e.loan.id !== id) w.push(`המכשיר כבר מושאל ל${e.loan.borrower || 'מישהו אחר'} (${e.loan.no}).`); return w.join(' '); },
    extra: () => `<div id="ln-warn"></div>`,
    onChange(f, k, id) { const el = $('#ln-warn'); if (!el) return; const w = FORMS.loans.warn({ equipId: f.equipId.value, returned: f.returned.value }, id); el.innerHTML = w ? `<div class="note warn">${esc(w)}</div>` : ''; },
  },
  repairs: {
    t: 'תיקון', c: '--c-repairs', fields: [
      { k: 'no', l: 'מס׳ תיקון', req: 1, ro: 1 }, { k: 'equipId', l: 'מכשיר', type: 'select', opts: optsEquip, req: 1 }, { k: 'opened', l: 'תאריך פתיחה', type: 'date', req: 1 }, { k: 'status', l: 'סטטוס', type: 'select', opts: () => REP_STATUS, req: 1 },
      { k: 'desc', l: 'תיאור התקלה', type: 'textarea', req: 1, full: 1 }, { k: 'by', l: 'מבצע', type: 'select', opts: () => REP_BY }, { k: 'tech', l: 'טכנאי / איש קשר' },
      { k: 'closed', l: 'תאריך סיום', type: 'date' }, { k: 'cost', l: 'עלות (₪)', type: 'number', step: 'any' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ no: nextNo('repairs', 'R-'), opened: today(), status: 'open', by: 'internal' }),
    validate(v) { const e = {}; if (posNum(v.cost)) e.cost = 'עלות לא תקינה.'; if (has(v.closed) && has(v.opened) && v.closed < v.opened) e.closed = 'תאריך הסיום לפני תאריך הפתיחה.'; if (['done', 'cancel'].includes(v.status) && !has(v.closed)) e.closed = 'תיקון שהושלם או בוטל צריך תאריך סיום.'; if (has(v.closed) && !['done', 'cancel'].includes(v.status)) e.status = 'יש תאריך סיום. בחר ״הושלם״ או ״בוטל״, או מחק את התאריך.'; return e; },
    onChange(f, k) { if (k === 'status' && ['done', 'cancel'].includes(f.status.value) && !f.closed.value) f.closed.value = today(); },
  },
  batsched: {
    t: 'לוח החלפת סוללות', c: '--c-bat', fields: [
      { k: 'equipId', l: 'מכשיר', type: 'select', opts: optsEquip, req: 1 }, { k: 'itemId', l: 'סוג סוללה (מהמלאי)', type: 'select', opts: optsItems, req: 1 },
      { k: 'qty', l: 'כמות סוללות להחלפה', type: 'number', step: '1', req: 1 }, { k: 'months', l: 'תדירות (חודשים)', type: 'number', step: '1', req: 1 },
      { k: 'last', l: 'תאריך החלפה אחרון (בסיס)', type: 'date', req: 1, hint: 'ההחלפה האחרונה בפועל היא המאוחרת מבין התאריך הזה והחלפות ביומן' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ qty: 1, months: 12, last: today() }),
    validate(v) { const e = {}; if (posNum(v.qty, false)) e.qty = 'כמות חייבת להיות גדולה מ-0.'; if (posNum(v.months, false)) e.months = 'תדירות חייבת להיות לפחות חודש אחד.'; return e; },
    extra: rec => { if (!rec) return ''; const s = derive().sched.find(x => x.id === rec.id); return s ? `<div class="calc"><span>החלפה אחרונה <b>${fmtD(s.lastEff)}</b></span><span>הבאה <b>${fmtD(s.next)}</b></span><span>ימים שנותרו <b>${s.left}</b></span><span>${pill(...BAT_ST[s.st])}</span></div>` : ''; },
    refs: id => arr('batlog').some(l => l.schedId === id), refsMsg: 'אי אפשר למחוק לוח שיש לו החלפות ביומן. מחק קודם את ההחלפות מהיומן.',
  },
  batlog: {
    t: 'החלפת סוללות', c: '--c-bat', fields: [
      { k: 'schedId', l: 'מכשיר (מהלוח)', type: 'select', opts: () => arr('batsched').map(s => [s.id, equipLabel(s.equipId) + ' · ' + itemName(s.itemId)]), req: 1, full: 1 },
      { k: 'date', l: 'תאריך החלפה', type: 'date', req: 1 }, { k: 'qty', l: 'כמות שהוחלפה', type: 'number', step: '1', req: 1, hint: 'יורד מהמלאי של סוג הסוללה' }, { k: 'notes', l: 'הערות', type: 'textarea', full: 1 }],
    defaults: () => ({ date: today() }),
    validate(v) { const e = {}; if (posNum(v.qty, false)) e.qty = 'כמות חייבת להיות גדולה מ-0.'; return e; },
    warn(v, id) { const s = S.batsched.get(v.schedId); if (!s) return ''; const i = derive().items.get(s.itemId); if (!i) return ''; const prev = id ? S.batlog.get(id) : null; const back = prev ? num(prev.qty) : 0; return num(v.qty) > i.qty + back ? `במלאי יש רק ${fmtN(i.qty + back)} ${i.name}. אחרי הרישום הכמות תהיה שלילית.` : ''; },
    before(v) { const s = S.batsched.get(v.schedId); if (s) { v.itemId = s.itemId; v.equipId = s.equipId; } return v; },
    onChange(f, k) { if (k === 'schedId') { const s = S.batsched.get(f.schedId.value); if (s && f.qty && !f.qty.value) f.qty.value = s.qty; } },
  },
};

function fieldHtml(fd, val, ro) {
  const id = 'f-' + fd.k; const v = val ?? '';
  let inp;
  if (fd.type === 'select' && fd.k !== 'storeId') inp = `<select id="${id}" name="${fd.k}" ${ro ? 'disabled' : ''}><option value="">בחר…</option>${fd.opts().map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if (fd.k === 'storeId') {
    const none = !fd.opts().length; const isNew = v === '__new' || (none && !v);
    inp = `<select id="${id}" name="storeId"><option value="">בחר…</option>${fd.opts().map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}<option value="__new" ${isNew ? 'selected' : ''}>+ מחסן חדש שלא ברשימה…</option></select>
      <div class="newstore" id="f-newstore-box" ${isNew ? '' : 'hidden'}><div class="ns-row"><div class="f" data-f="newStoreCode"><label for="f-newStoreCode">קוד החדר <span class="req">*</span></label><input id="f-newStoreCode" name="newStoreCode" dir="ltr" placeholder="1.1.7" inputmode="decimal" autocomplete="off"><span class="em" hidden></span></div>
      <div class="f" data-f="newStoreName"><label for="f-newStoreName">תיאור (לא חובה)</label><input id="f-newStoreName" name="newStoreName" placeholder="למשל: מחסן כימיקלים"></div></div><span class="hint">בניין.קומה.חדר. המחסן יתווסף לרשימת המחסנים יחד עם השמירה.</span></div>`;
  }
  else if (fd.type === 'photo') {
    const src = photoSrc(v);
    inp = `<input type="hidden" id="${id}" name="${fd.k}" value="${esc(v)}"><div class="ph" data-ph="${fd.k}">
      <div class="ph-img">${src ? `<img src="${esc(src)}" alt="${esc(fd.l)}">` : `<span>${canPhoto() ? 'אין תמונה' : 'העלאת תמונות לא זמינה כאן'}</span>`}</div>
      <div class="ph-act">${canPhoto() ? `<label class="btn sm"><input type="file" accept="image/*" data-photo="${fd.k}" hidden>${src ? 'החלפה' : 'בחירת תמונה'}</label>${src ? `<button type="button" class="btn sm ghost" data-act="ph-clear" data-k="${fd.k}">הסרה</button>` : ''}` : ''}</div></div>`;
  }
  else if (fd.type === 'textarea') inp = `<textarea id="${id}" name="${fd.k}">${esc(v)}</textarea>`;
  else inp = `<input id="${id}" name="${fd.k}" type="${fd.type || 'text'}" ${fd.step ? `step="${fd.step}"` : ''} value="${esc(v)}" ${fd.list ? `list="dl-${fd.list}"` : ''} ${fd.ro ? 'readonly' : ''} ${fd.type === 'tel' || fd.type === 'email' ? 'dir="ltr"' : ''} ${fd.type === 'number' ? 'inputmode="decimal"' : ''}>`;
  return `<div class="f ${fd.full ? 'full' : ''}" data-f="${fd.k}"><label for="${id}">${esc(fd.l)}${fd.req ? ' <span class="req">*</span>' : ''}</label>${inp}${fd.hint ? `<span class="hint">${esc(fd.hint)}</span>` : ''}<span class="em" hidden></span></div>`;
}
const LISTS = { cat: ['items', 'cat'], loc: [['items', 'equip'], 'loc'], unit: ['items', 'unit'], supplier: ['items', 'supplier'], etype: ['equip', 'type'], maker: ['equip', 'maker'], who: [['moves', 'loans'], ['who', 'borrower']], dept: ['loans', 'dept'] };
function datalists(fields) {
  return fields.filter(f => f.list).map(f => { const [cols, keys] = LISTS[f.list]; const vals = new Set(); [].concat(cols).forEach(c => arr(c).forEach(r => [].concat(keys).forEach(k => { if (has(r[k])) vals.add(String(r[k])); }))); return `<datalist id="dl-${f.list}">${[...vals].sort().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`; }).join('');
}
function openForm(col, id, preset = {}, opt = {}) {
  const F = FORMS[col]; const rec = id ? S[col].get(id) : null;
  const vals = Object.assign({}, rec ? rec : (F.defaults ? F.defaults() : {}), preset);
  const body = `<form id="mform" class="form" novalidate>${F.fields.map(fd => fieldHtml(fd, vals[fd.k])).join('')}<div class="full">${F.extra ? F.extra(rec) : ''}<div id="m-warn"></div><div id="m-err"></div></div>${datalists(F.fields)}</form>`;
  const foot = `<button class="btn primary" data-act="m-save" id="m-save">${rec ? 'שמירה' : (opt.saveLabel || 'הוספה')}</button><button class="btn" data-act="m-close">ביטול</button><span class="sp"></span>${rec ? `<button class="btn danger" data-act="m-del" id="m-del">מחיקה</button>` : ''}`;
  openModal({ title: (rec ? 'עריכת ' : (opt.titleNew || NEWT[col])) + (rec ? F.t : ''), color: F.c, body, foot });
  modalState = { kind: 'form', col, id, warned: false, after: opt.after };
  const form = $('#mform');
  const fobj = () => { const o = {}; for (const fd of F.fields) o[fd.k] = form.elements[fd.k]; return o; };
  form.addEventListener('input', e => { if (F.onChange) F.onChange(fobj(), e.target.name, id); if (modalState) { modalState.warned = false; $('#m-save').textContent = rec ? 'שמירה' : (opt.saveLabel || 'הוספה'); $('#m-warn').innerHTML = ''; } const fe = e.target.closest('.f'); if (fe) { fe.classList.remove('err'); const em = fe.querySelector(':scope > .em'); if (em) em.hidden = true; } });
  form.addEventListener('change', e => { if (e.target.name === 'storeId') { const bx = $('#f-newstore-box'); if (bx) { bx.hidden = e.target.value !== '__new'; if (!bx.hidden) $('#f-newStoreCode').focus(); } } if (F.onChange) F.onChange(fobj(), e.target.name, id); });
  form.addEventListener('submit', e => { e.preventDefault(); saveForm(); });
  if (F.onChange) F.onChange(fobj(), null, id);
}
function readForm(F) { const form = $('#mform'); const v = {}; for (const fd of F.fields) { let x = form.elements[fd.k].value; if (typeof x === 'string') x = x.trim(); if (fd.type === 'number' && x !== '') x = +x; v[fd.k] = x; } return v; }
function showErrors(errs) {
  document.querySelectorAll('#mform .f').forEach(f => { const k = f.dataset.f; const em = f.querySelector(':scope > .em'); if (!em) return; if (errs[k]) { f.classList.add('err'); em.textContent = errs[k]; em.hidden = false; } else { f.classList.remove('err'); em.hidden = true; } });
  const first = document.querySelector('#mform .f.err input,#mform .f.err select,#mform .f.err textarea'); if (first) first.focus();
}
async function saveForm() {
  if (!modalState || modalState.kind !== 'form') return;
  const { col, id } = modalState; const F = FORMS[col];
  let v = readForm(F); const errs = {};
  let newStore = null;
  if (v.storeId === '__new') {
    const code = String($('#f-newStoreCode').value || '').replace(/\s+/g, ''); const name = String($('#f-newStoreName').value || '').trim();
    if (!code) errs.newStoreCode = 'יש להזין את קוד החדר.';
    else if (!CODE_RE.test(code)) errs.newStoreCode = 'הקוד צריך להיות בניין.קומה.חדר במספרים, למשל 1.1.7.';
    else { const ex = arr('stores').find(st => st.code === code); if (ex) v.storeId = ex.id; else newStore = { code, name, notes: '' }; }
    if (newStore || errs.newStoreCode) v.storeId = '';
  }
  for (const fd of F.fields) if (fd.req && !has(v[fd.k]) && !(fd.k === 'storeId' && (newStore || errs.newStoreCode))) errs[fd.k] = 'שדה חובה.';
  if (newStore) { const tmp = 'new-' + newId(); v.storeId = tmp; }
  Object.assign(errs, Object.fromEntries(Object.entries(F.validate ? F.validate(v, id) : {}).filter(([k]) => !errs[k])));
  if (Object.keys(errs).length) { showErrors(errs); $('#m-err').innerHTML = `<div class="note bad">יש ${Object.keys(errs).length === 1 ? 'שדה אחד שצריך' : Object.keys(errs).length + ' שדות שצריך'} לתקן.</div>`; return; }
  $('#m-err').innerHTML = '';
  const w = F.warn ? F.warn(v, id) : '';
  if (w && !modalState.warned) { modalState.warned = true; $('#m-warn').innerHTML = `<div class="note warn">${esc(w)} אפשר לשמור בכל זאת.</div>`; $('#m-save').textContent = 'שמירה בכל זאת'; return; }
  if (F.before) v = F.before(v);
  const rec = id ? S[col].get(id) : {};
  const btn = $('#m-save'); btn.disabled = true; btn.textContent = 'שומר…';
  try {
    if (newStore) { const st = await Store.put('stores', newStore); v.storeId = st.id; toast(`נוסף מחסן ${st.code}`); }
    const saved = await Store.put(col, Object.assign({}, rec, v));
    for (const k of ['photoFront', 'photoBack']) if (rec && rec[k] && rec[k] !== saved[k]) dropPhoto(rec[k]);
    if (modalState) modalState.uploads = [];
    const after = modalState && modalState.after; closeModal(); toast(id ? 'השינויים נשמרו' : 'הרשומה נוספה');
    if (after) after(saved);
  } catch (e) { btn.disabled = false; btn.textContent = 'שמירה'; $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
}
function armDanger(btn, label, fn) {
  if (btn.classList.contains('armed')) { clearTimeout(btn._t); btn.classList.remove('armed'); fn(); return; }
  const orig = btn.textContent; btn.classList.add('armed'); btn.textContent = label;
  btn._t = setTimeout(() => { btn.classList.remove('armed'); btn.textContent = orig; }, 4000);
}
async function deleteRecord(btn) {
  const { col, id } = modalState; const F = FORMS[col];
  if (F.refs && F.refs(id)) { $('#m-err').innerHTML = `<div class="note bad">${esc(F.refsMsg)}</div>`; return; }
  armDanger(btn, 'לחץ שוב כדי למחוק', async () => {
    try { const old = S[col].get(id) || {}; await Store.del(col, id); if (col === 'equip') { dropPhoto(old.photoFront); dropPhoto(old.photoBack); } closeModal(); toast('הרשומה נמחקה'); } catch (e) { $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
  });
}

/* ---------- requests ---------- */
const SEV_T = [['down', 'המכשיר לא שמיש'], ['partial', 'עובד חלקית'], ['minor', 'בעיה קלה / הערה']];
const isDev = r => r.kind === 'equip' || r.kind === 'fault';
const KIND_L = { equip: 'השאלת מכשיר', item: 'ציוד מתכלה', fault: 'תקלה במכשיר' };
/* status wording differs for fault reports: approved = repair opened, rejected = closed without repair */
const reqSt = r => r.kind === 'fault' ? ({ pending: ['warn', 'דיווח חדש'], approved: ['ok', 'נפתח תיקון'], rejected: ['nt', 'נסגר בלי תיקון'], cancelled: ['nt', 'בוטל'] }[r.status] || REQ_ST[r.status]) : REQ_ST[r.status];
const reqDetail = r => r.kind === 'fault' ? lbl(SEV_T, r.sev) : r.kind === 'equip' ? 'השאלה עד ' + fmtD(r.due) : 'קבלה של ' + fmtN(r.qty) + ' ' + ((S.items.get(r.targetId) || {}).unit || '');
const reqWhat = r => { if (isDev(r)) { const e = S.equip.get(r.targetId); return e ? equipFull(e) : '(מכשיר שנמחק)'; } const i = S.items.get(r.targetId); return i ? `${i.name} (מק״ט ${i.sku}, מחסן ${storeCode(i.storeId)})` : '(פריט שנמחק)'; };
const reqAmount = r => r.kind === 'fault' ? lbl(SEV_T, r.sev) : r.kind === 'equip' ? `השאלה עד ${fmtD(r.due)}` : `${fmtN(r.qty)} ${(S.items.get(r.targetId) || {}).unit || ''}`.trim();
const mailHref = (to, subj, text) => `mailto:${to ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(text)}`;
function mailBlock(to, subj, text, label) {
  return `<div class="copyrow" style="margin-top:8px"><a class="btn primary" href="${esc(mailHref(to, subj, text))}" target="_blank" rel="noopener">${esc(label)}</a><code id="mail-to">${esc(to)}</code><button class="btn sm" data-act="copy" data-src="mail-to">העתקת כתובת</button><button class="btn sm" data-act="copy" data-src="mail-body">העתקת ההודעה</button></div>
  <p class="muted" style="font-size:13px;margin:6px 0 0">אם תוכנת המייל לא נפתחה, העתק את הכתובת ואת ההודעה ושלח ידנית.</p>
  <pre id="mail-body" style="white-space:pre-wrap;font-family:var(--font);background:var(--surface-2);border-radius:8px;padding:10px;margin:8px 0 0;font-size:13.5px">${esc(text)}</pre>`;
}
function openReqView(id) {
  const r = S.req.get(id); if (!r) return;
  const d = derive(); let note = '';
  if (r.status === 'pending') {
    if (r.kind === 'equip') { const e = d.equip.get(r.targetId); if (!e) note = 'המכשיר כבר לא קיים במערכת.'; else if (!canLoan(e)) note = 'המכשיר מוגדר ״נשאר במקומו״, ולכן אי אפשר לאשר השאלה שלו.'; else if (e.st === 'repair') note = `המכשיר בתיקון (${e.rep.no}), ולכן אי אפשר לאשר עכשיו.`; else if (e.st === 'loan') note = `המכשיר מושאל כרגע ל${e.loan.borrower} עד ${fmtD(e.loan.due)}, ולכן אי אפשר לאשר עכשיו.`; }
    else if (r.kind === 'fault') { const e = d.equip.get(r.targetId); if (!e) note = 'המכשיר כבר לא קיים במערכת.'; else if (e.rep) note = `למכשיר כבר יש תיקון פתוח (${e.rep.no}). אפשר לצרף אליו את הדיווח.`; }
    else { const i = d.items.get(r.targetId); if (!i) note = 'הפריט כבר לא קיים במערכת.'; else if (i.qty < num(r.qty)) note = `במחסן יש רק ${fmtN(i.qty)} ${i.unit || ''}. אפשר לאשר כמות קטנה יותר.`; }
  }
  const body = `<dl class="kv">${r.no ? `<dt>מס׳</dt><dd>${esc(r.no)}</dd>` : ''}<dt>סוג</dt><dd>${r.kind === 'fault' ? 'דיווח על תקלה' : r.kind === 'equip' ? 'השאלת מכשיר' : 'קבלת ציוד מתכלה'}</dd><dt>${isDev(r) ? 'מכשיר' : 'פריט'}</dt><dd>${esc(reqWhat(r))}</dd>
   <dt>${r.kind === 'fault' ? 'חומרה' : r.kind === 'equip' ? 'החזרה צפויה' : 'כמות'}</dt><dd>${r.kind === 'equip' ? fmtD(r.due) : esc(reqAmount(r))}</dd>${r.kind === 'fault' ? `<dt>תיאור התקלה</dt><dd>${esc(r.desc || '')}</dd>` : ''}<dt>מבקש</dt><dd>${esc(r.name)} <span class="muted" ${r.uid && r.uid !== 'local' && r.uid !== 'sample' ? `data-uid="${esc(r.uid)}"` : ''}></span></dd><dt>טלפון</dt><dd dir="ltr" style="text-align:right">${esc(r.phone)}</dd>${r.email ? `<dt>מייל</dt><dd dir="ltr" style="text-align:right">${esc(r.email)}</dd>` : ''}
   ${r.kind === 'fault' ? '' : `<dt>מטרה</dt><dd>${esc(r.purpose)}</dd>`}<dt>נשלח</dt><dd>${fmtD(String(r.created).slice(0, 10))}</dd><dt>סטטוס</dt><dd>${pill(...reqSt(r))}</dd>${r.reply ? `<dt>תגובה</dt><dd>${esc(r.reply)}</dd>` : ''}${r.linkId ? `<dt>נרשם כ</dt><dd>${r.kind === 'fault' ? 'תיקון ' + esc((S.repairs.get(r.linkId) || {}).no || '') : r.kind === 'equip' ? 'השאלה ' + esc((S.loans.get(r.linkId) || {}).no || '') : 'משיכה מהמחסן'}</dd>` : ''}</dl>${note ? `<div class="note warn">${esc(note)}</div>` : ''}<div id="m-err"></div>`;
  const decided = r.status === 'approved' || r.status === 'rejected';
  openModal({ title: (r.kind === 'fault' ? 'דיווח תקלה' : 'בקשה') + (r.no ? ' ' + r.no : ''), color: r.kind === 'fault' ? '--c-repairs' : '--c-req', body, foot: (r.status === 'pending' ? `<button class="btn primary" data-act="req-ok" data-id="${esc(id)}">${r.kind === 'fault' ? 'פתיחת תיקון' : 'אישור'}</button><button class="btn" data-act="req-no" data-id="${esc(id)}">${r.kind === 'fault' ? 'סגירה בלי תיקון' : 'דחייה'}</button>` : '') + (decided && r.email ? `<button class="btn" data-act="req-mail" data-id="${esc(id)}">מייל למבקש</button>` : '') + `<button class="btn" data-act="m-close">סגירה</button><span class="sp"></span><button class="btn danger" data-act="req-del" data-id="${esc(id)}">מחיקה</button>` });
  modalState = { kind: 'req', id }; fillNames();
}
/* after the manager decides: a ready email back to the requester */
function decisionDialog(r, line) {
  const ok = r.status === 'approved'; const F = r.kind === 'fault';
  const rp = F && r.linkId ? S.repairs.get(r.linkId) : null;
  const subj = F ? `${r.no ? 'דיווח תקלה ' + r.no + ': ' : ''}${ok ? 'נפתח תיקון' : 'הטיפול נסגר'}` : `${r.no ? 'בקשה ' + r.no + ': ' : ''}${ok ? 'אושרה' : 'נדחתה'}`;
  const text = [`שלום ${r.name},`, ``, F ? (ok ? `תודה על הדיווח. נפתח תיקון${rp ? ' ' + rp.no : ''} למכשיר.` : 'תודה על הדיווח. הוא נסגר בלי פתיחת תיקון.') : `הבקשה שלך ${ok ? 'אושרה' : 'נדחתה'}.`, `${isDev(r) ? 'מכשיר' : 'פריט'}: ${reqWhat(r)}`, F ? `התקלה שדווחה: ${r.desc || ''}` : r.kind === 'equip' ? `החזרה עד: ${fmtD(r.due)}` : `כמות: ${fmtN(has(r.approvedQty) ? r.approvedQty : r.qty)} ${(S.items.get(r.targetId) || {}).unit || ''}`, r.reply ? `\n${r.reply}` : '', ``, `${settings().labName || 'מנהל המעבדה'}`].filter(x => x !== null).join('\n').replace(/\n{3,}/g, '\n\n');
  openModal({ title: F ? (ok ? 'נפתח תיקון' : 'הדיווח נסגר') : ok ? 'הבקשה אושרה' : 'הבקשה נדחתה', color: F ? '--c-repairs' : ok ? '--c-loans' : '--c-req', body: `<div class="note ${ok ? 'ok' : 'info'}">${esc(line)}</div>${r.email ? `<p style="margin:10px 0 0">עדכן את ${esc(r.name)} במייל:</p>${mailBlock(r.email, subj, text, 'פתיחת מייל למבקש')}` : `<p class="muted" style="margin:10px 0 0">${F ? 'בדיווח' : 'בבקשה'} אין כתובת מייל. אפשר לעדכן את ${esc(r.name)} בטלפון <span dir="ltr">${esc(r.phone || '')}</span>.</p>`}`,
    foot: `<button class="btn" data-act="m-close">סגירה</button>` });
}
function approveReq(id) {
  const r = S.req.get(id); if (!r || r.status !== 'pending') { toast('הבקשה כבר טופלה', true); return; }
  const d = derive();
  if (r.kind === 'fault') {
    const e = d.equip.get(r.targetId); const open = e && e.rep;
    openModal({ title: 'פתיחת תיקון מדיווח', color: '--c-repairs', body: `<p style="margin:0 0 10px">${esc(reqWhat(r))}</p>${!e ? '<div class="note bad">המכשיר כבר לא קיים.</div>' : ''}${open ? `<div class="note warn">למכשיר כבר יש תיקון פתוח: ${esc(open.no)} (${esc(lbl(REP_STATUS, open.status))}). אפשר לצרף אליו את הדיווח במקום לפתוח תיקון נוסף.</div>` : ''}
      <form id="aform" class="form" novalidate><div class="f full"><label for="a-desc">תיאור התיקון</label><textarea id="a-desc">${esc((r.desc || '') + (r.no ? ` (דיווח ${r.no}, ${r.name})` : ''))}</textarea></div>
      <div class="f"><label for="a-by">מבצע</label><select id="a-by">${REP_BY.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div class="f"><label for="a-tech">טכנאי / איש קשר</label><input id="a-tech"></div>
      <div class="f full"><label for="a-reply">הודעה למדווח (לא חובה)</label><textarea id="a-reply"></textarea></div></form><div id="m-err"></div>`,
      foot: `<button class="btn primary" id="a-go" ${!e ? 'disabled' : ''}>פתיחת תיקון חדש</button>${open ? `<button class="btn" id="a-attach">צירוף לתיקון ${esc(open.no)}</button>` : ''}<button class="btn" data-act="m-close">ביטול</button>` });
    const finish = async rep => { const nr = Object.assign({}, r, { status: 'approved', reply: $('#a-reply').value.trim(), decidedAt: new Date().toISOString(), linkId: rep.id }); await Store.put('req', nr); decisionDialog(nr, `הדיווח מקושר לתיקון ${rep.no}. המכשיר מסומן ״בתיקון״ עד שהתיקון ייסגר.`); };
    $('#a-go').onclick = async () => { const b = $('#a-go'); b.disabled = true; b.textContent = 'פותח…';
      try { const rp = await Store.put('repairs', { no: nextNo('repairs', 'R-'), equipId: r.targetId, opened: today(), desc: $('#a-desc').value.trim() || r.desc || 'דיווח תקלה', by: $('#a-by').value, tech: $('#a-tech').value.trim(), status: 'open', closed: '', cost: '', notes: '', reqId: r.id }); await finish(rp); }
      catch (er) { b.disabled = false; b.textContent = 'פתיחת תיקון חדש'; $('#m-err').innerHTML = `<div class="note bad">${esc(er.message)}</div>`; } };
    if (open) $('#a-attach').onclick = async () => { try { const cur = S.repairs.get(open.id); await Store.put('repairs', Object.assign({}, cur, { notes: [cur.notes, `דיווח ${r.no || ''} (${r.name}): ${r.desc || ''}`].filter(Boolean).join('\n') })); await finish(cur); } catch (er) { $('#m-err').innerHTML = `<div class="note bad">${esc(er.message)}</div>`; } };
    return;
  }
  if (r.kind === 'equip') {
    const e = d.equip.get(r.targetId);
    const block = !e ? 'המכשיר כבר לא קיים.' : !canLoan(e) ? 'אי אפשר לאשר: המכשיר מוגדר ״נשאר במקומו״. אפשר לשנות זאת בכרטיס המכשיר.' : e.st === 'repair' ? `אי אפשר לאשר: המכשיר בתיקון (${e.rep.no}).` : e.st === 'loan' ? `אי אפשר לאשר: המכשיר מושאל ל${e.loan.borrower} עד ${fmtD(e.loan.due)}.` : '';
    openModal({ title: 'אישור השאלה', color: '--c-loans', body: `<p style="margin:0 0 10px">${esc(reqWhat(r))} ל${esc(r.name)}. האישור ירשום השאלה חדשה (${nextNo('loans', 'L-')}).</p>${block ? `<div class="note bad">${esc(block)}</div>` : ''}<form id="aform" class="form" novalidate><div class="f"><label for="a-due">החזרה מתוכננת</label><input id="a-due" type="date" value="${esc(r.due || '')}"></div><div class="f full"><label for="a-reply">הודעה למבקש (לא חובה)</label><textarea id="a-reply" placeholder="למשל: אפשר לאסוף מהארון בחדר 214"></textarea></div></form><div id="m-err"></div>`,
      foot: `<button class="btn primary" id="a-go" ${block ? 'disabled' : ''}>אישור ורישום השאלה</button><button class="btn" data-act="m-close">ביטול</button>` });
    $('#a-go').onclick = async () => {
      const b = $('#a-go'); b.disabled = true; b.textContent = 'רושם…';
      const e2 = derive().equip.get(r.targetId); if (!e2 || e2.st !== 'free' || !canLoan(e2)) { $('#m-err').innerHTML = `<div class="note bad">המכשיר כבר לא זמין.</div>`; return; }
      try {
        const loan = await Store.put('loans', { no: nextNo('loans', 'L-'), equipId: r.targetId, borrower: r.name, phone: r.phone, dept: '', date: today(), due: $('#a-due').value, notes: (r.no ? r.no + ': ' : 'מבקשה: ') + (r.purpose || ''), reqId: r.id });
        const nr = Object.assign({}, r, { status: 'approved', reply: $('#a-reply').value.trim(), decidedAt: new Date().toISOString(), linkId: loan.id, due: $('#a-due').value || r.due });
        await Store.put('req', nr);
        decisionDialog(nr, `נרשמה השאלה ${loan.no}. המכשיר מסומן כמושאל.`);
      } catch (e) { b.disabled = false; b.textContent = 'אישור ורישום השאלה'; $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
    };
  } else {
    const i = d.items.get(r.targetId);
    openModal({ title: 'אישור קבלת ציוד מתכלה', color: '--c-moves', body: `<p style="margin:0 0 10px">${esc(reqWhat(r))} ל${esc(r.name)}. האישור ירשום משיכה מהמחסן.</p>${!i ? '<div class="note bad">הפריט כבר לא קיים.</div>' : ''}<form id="aform" class="form" novalidate><div class="f" data-f="qty"><label for="a-qty">כמות שתימסר</label><input id="a-qty" type="number" min="1" step="any" value="${esc(r.qty)}"><span class="hint">במחסן: ${i ? fmtN(i.qty) + ' ' + esc(i.unit || '') : '0'}</span><span class="em" hidden></span></div><div class="f full"><label for="a-reply">הודעה למבקש (לא חובה)</label><textarea id="a-reply"></textarea></div></form><div id="m-err"></div>`,
      foot: `<button class="btn primary" id="a-go" ${!i ? 'disabled' : ''}>אישור ורישום משיכה</button><button class="btn" data-act="m-close">ביטול</button>` });
    $('#a-go').onclick = async () => {
      const q = num($('#a-qty').value); const cur = derive().items.get(r.targetId);
      const fe = $('#aform [data-f=qty]'); const em = fe.querySelector('.em');
      const bad = !(q > 0) ? 'יש להזין כמות גדולה מ-0.' : (!cur || q > cur.qty) ? `אין מספיק במחסן: יש ${fmtN(cur ? cur.qty : 0)}.` : '';
      if (bad) { fe.classList.add('err'); em.textContent = bad; em.hidden = false; return; }
      const b = $('#a-go'); b.disabled = true; b.textContent = 'רושם…';
      try {
        const mv = await Store.put('moves', { type: 'out', date: today(), itemId: r.targetId, qty: q, who: r.name, notes: (r.no ? r.no + ': ' : 'מבקשה: ') + (r.purpose || ''), reqId: r.id });
        const nr = Object.assign({}, r, { status: 'approved', approvedQty: q, reply: $('#a-reply').value.trim(), decidedAt: new Date().toISOString(), linkId: mv.id });
        await Store.put('req', nr);
        decisionDialog(nr, `${fmtN(q)} ${cur.unit || ''} ירדו מהמחסן.`);
      } catch (e) { b.disabled = false; b.textContent = 'אישור ורישום משיכה'; $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; }
    };
  }
}
function rejectReq(id) {
  const r = S.req.get(id); if (!r || r.status !== 'pending') return;
  const F = r.kind === 'fault';
  openModal({ title: F ? 'סגירת דיווח בלי תיקון' : 'דחיית בקשה', color: F ? '--c-repairs' : '--c-req', body: `<p style="margin:0 0 10px">${esc(reqWhat(r))} · ${esc(r.name)}. ${F ? 'לא ייפתח תיקון, והמכשיר נשאר במצבו.' : 'הדחייה לא משנה דבר במחסן.'}</p><div class="f"><label for="r-reply">${F ? 'הסבר למדווח, למשל: נבדק ותקין' : 'סיבה או הודעה למבקש'}</label><textarea id="r-reply"></textarea></div><div id="m-err"></div>`,
    foot: `<button class="btn primary" id="r-go">${F ? 'סגירת הדיווח' : 'דחיית הבקשה'}</button><button class="btn" data-act="m-close">ביטול</button>` });
  $('#r-go').onclick = async () => { try { const nr = Object.assign({}, r, { status: 'rejected', reply: $('#r-reply').value.trim(), decidedAt: new Date().toISOString() }); await Store.put('req', nr); decisionDialog(nr, F ? 'הדיווח נסגר בלי תיקון.' : 'הבקשה סומנה כנדחתה. לא השתנה דבר במחסן.'); } catch (e) { $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`; } };
}
function openAsk(kind, id) {
  if (!canRequest()) { toast(ST.reqWhy === 'view' ? 'יש לך הרשאת צפייה בלבד, ולכן אי אפשר להגיש בקשה.' : 'אי אפשר להגיש בקשה מהחשבון הזה.', true); return; }
  const d = derive(); const t = kind === 'equip' ? d.equip.get(id) : d.items.get(id); if (!t) return;
  const pf = ST.profile || {};
  const body = `<p style="margin:0 0 10px"><b>${esc(t.name)}</b> <span class="muted">${kind === 'equip' ? `מק״ט ${esc(t.code || '—')} · מס״ד ${esc(t.serial || '—')}` : `מק״ט ${esc(t.sku)} · זמין: ${fmtN(t.qty)} ${esc(t.unit || '')}`}</span></p>
  <form id="qform" class="form" novalidate>
   ${kind === 'item' ? `<div class="f" data-f="qty"><label for="q-qty">כמות <span class="req">*</span></label><input id="q-qty" type="number" min="1" step="any" inputmode="decimal"><span class="hint">עד ${fmtN(t.qty)} ${esc(t.unit || '')}</span><span class="em" hidden></span></div>` : `<div class="f" data-f="due"><label for="q-due">תאריך החזרה צפוי <span class="req">*</span></label><input id="q-due" type="date" min="${today()}" value="${addDays(today(), 7)}"><span class="em" hidden></span></div>`}
   <div class="f" data-f="name"><label for="q-name">שם <span class="req">*</span></label><input id="q-name" value="${esc(pf.name || '')}" autocomplete="name"><span class="em" hidden></span></div>
   <div class="f" data-f="phone"><label for="q-phone">טלפון <span class="req">*</span></label><input id="q-phone" type="tel" dir="ltr" value="${esc(pf.phone || '')}" autocomplete="tel"><span class="em" hidden></span></div>
   <div class="f" data-f="email"><label for="q-email">מייל <span class="req">*</span></label><input id="q-email" type="email" dir="ltr" value="${esc(pf.email || '')}" autocomplete="email"><span class="hint">לשם תגיע תשובת המנהל</span><span class="em" hidden></span></div>
   <div class="f full" data-f="purpose"><label for="q-purpose">מטרה <span class="req">*</span></label><textarea id="q-purpose" placeholder="למה צריך את זה ולאיזה ניסוי"></textarea><span class="em" hidden></span></div>
  </form><div id="m-err"></div>`;
  openModal({ title: kind === 'equip' ? 'בקשה להשאלת מכשיר' : 'בקשה לקבלת ציוד מתכלה', color: '--c-mine', body, foot: `<button class="btn primary" id="q-go">רישום הבקשה והכנת המייל</button><button class="btn" data-act="m-close">ביטול</button>` });
  $('#qform').addEventListener('submit', e => e.preventDefault());
  $('#q-go').onclick = async () => {
    const v = { name: $('#q-name').value.trim(), phone: $('#q-phone').value.trim(), email: $('#q-email').value.trim(), purpose: $('#q-purpose').value.trim() };
    const errs = {};
    if (!v.name) errs.name = 'שדה חובה.'; if (!v.phone) errs.phone = 'שדה חובה.'; else if (!/^[\d\s\-+()]{7,}$/.test(v.phone)) errs.phone = 'מספר הטלפון לא נראה תקין.'; if (!v.purpose) errs.purpose = 'שדה חובה.';
    if (!v.email) errs.email = 'שדה חובה.'; else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errs.email = 'כתובת המייל לא נראית תקינה.';
    const cur = kind === 'equip' ? derive().equip.get(id) : derive().items.get(id);
    if (kind === 'item') { v.qty = num($('#q-qty').value); if (!$('#q-qty').value) errs.qty = 'שדה חובה.'; else if (!(v.qty > 0)) errs.qty = 'יש להזין כמות גדולה מ-0.'; else if (v.qty > cur.qty) errs.qty = `אפשר לבקש עד ${fmtN(cur.qty)} ${cur.unit || ''}.`; }
    else { v.due = $('#q-due').value; if (!v.due) errs.due = 'שדה חובה.'; else if (v.due < today()) errs.due = 'התאריך כבר עבר.'; if (cur.st !== 'free') errs.due = 'המכשיר כבר לא זמין.'; if (!canLoan(cur)) errs.due = 'המכשיר נשאר במקומו ולא מושאל.'; }
    document.querySelectorAll('#qform .f').forEach(f => { const k = f.dataset.f, em = f.querySelector('.em'); if (!em) return; if (errs[k]) { f.classList.add('err'); em.textContent = errs[k]; em.hidden = false; } else { f.classList.remove('err'); em.hidden = true; } });
    if (Object.keys(errs).length) return;
    const b = $('#q-go'); b.disabled = true; b.textContent = 'רושם…';
    const doc = { no: nextNo('req', 'B-'), uid: ST.myId || 'local', kind, targetId: id, name: v.name, phone: v.phone, email: v.email, purpose: v.purpose, created: new Date().toISOString(), status: 'pending' };
    if (kind === 'item') doc.qty = v.qty; else doc.due = v.due;
    try {
      await Store.put('req', doc);
      const changed = !ST.profile || ST.profile.name !== v.name || ST.profile.phone !== v.phone || ST.profile.email !== v.email;
      const p = Object.assign({}, ST.profile, { name: v.name, phone: v.phone, email: v.email });
      if (!ST.local && ST.myId && changed) ST.db.doc('data/users/' + ST.myId + '/profile').set(p).then(() => ST.profile = p).catch(() => { });
      else ST.profile = p;
      sentDialog(doc, t);
    } catch (e) {
      b.disabled = false; b.textContent = 'רישום הבקשה והכנת המייל';
      if (e.code === 'invalid_argument') { ST.canReq = false; ST.reqWhy = 'view'; $('#m-err').innerHTML = `<div class="note bad">הבקשה לא נשמרה: לחשבון שלך יש הרשאת צפייה בלבד. בקש מהמנהל הרשאת ״משתתף״ (Contributor).</div>`; schedule(); }
      else $('#m-err').innerHTML = `<div class="note bad">${esc(e.message)}</div>`;
    }
  };
}
function openFault(id) {
  if (!canRequest()) { toast(ST.reqWhy === 'view' ? 'יש לך הרשאת צפייה בלבד, ולכן אי אפשר לדווח מכאן.' : 'אי אפשר לדווח מהחשבון הזה.', true); return; }
  const t = derive().equip.get(id); if (!t) return; const pf = ST.profile || {};
  const open = t.faults.length ? `<div class="note info">כבר יש דיווח פתוח על המכשיר הזה (${esc(t.faults.map(f => f.no).join(', '))}). אם זו אותה תקלה, אין צורך לדווח שוב.</div>` : '';
  openModal({ title: 'דיווח על תקלה במכשיר', color: '--c-repairs', body: `<p style="margin:0 0 10px"><b>${esc(t.name)}</b> <span class="muted">מק״ט <bdi dir="ltr">${esc(t.code || '—')}</bdi> · מס״ד <bdi dir="ltr">${esc(t.serial || '—')}</bdi> · מחסן <bdi dir="ltr">${esc(storeCode(t.storeId))}</bdi></span></p>${open}
    <form id="qform" class="form" novalidate>
     <div class="f full" data-f="sev"><label for="q-sev">מה מצב המכשיר <span class="req">*</span></label><select id="q-sev"><option value="">בחר…</option>${SEV_T.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><span class="em" hidden></span></div>
     <div class="f full" data-f="desc"><label for="q-desc">מה קרה <span class="req">*</span></label><textarea id="q-desc" placeholder="מה לא עובד, מתי זה התחיל, ואיזו הודעה מופיעה אם יש"></textarea><span class="em" hidden></span></div>
     <div class="f" data-f="name"><label for="q-name">שם <span class="req">*</span></label><input id="q-name" value="${esc(pf.name || '')}" autocomplete="name"><span class="em" hidden></span></div>
     <div class="f" data-f="phone"><label for="q-phone">טלפון <span class="req">*</span></label><input id="q-phone" type="tel" dir="ltr" value="${esc(pf.phone || '')}" autocomplete="tel"><span class="em" hidden></span></div>
     <div class="f" data-f="email"><label for="q-email">מייל <span class="req">*</span></label><input id="q-email" type="email" dir="ltr" value="${esc(pf.email || '')}" autocomplete="email"><span class="em" hidden></span></div>
    </form><div id="m-err"></div>`, foot: `<button class="btn primary" id="q-go">רישום הדיווח והכנת המייל</button><button class="btn" data-act="m-close">ביטול</button>` });
  $('#q-go').onclick = async () => {
    const v = { sev: $('#q-sev').value, desc: $('#q-desc').value.trim(), name: $('#q-name').value.trim(), phone: $('#q-phone').value.trim(), email: $('#q-email').value.trim() }; const errs = {};
    if (!v.sev) errs.sev = 'בחר את מצב המכשיר.'; if (!v.desc) errs.desc = 'שדה חובה.'; if (!v.name) errs.name = 'שדה חובה.';
    if (!v.phone) errs.phone = 'שדה חובה.'; else if (!/^[\d\s\-+()]{7,}$/.test(v.phone)) errs.phone = 'מספר הטלפון לא נראה תקין.';
    if (!v.email) errs.email = 'שדה חובה.'; else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errs.email = 'כתובת המייל לא נראית תקינה.';
    document.querySelectorAll('#qform .f').forEach(f => { const k = f.dataset.f, em = f.querySelector('.em'); if (!em) return; if (errs[k]) { f.classList.add('err'); em.textContent = errs[k]; em.hidden = false; } else { f.classList.remove('err'); em.hidden = true; } });
    if (Object.keys(errs).length) return;
    const b = $('#q-go'); b.disabled = true; b.textContent = 'רושם…';
    const doc = { no: nextNo('req', 'B-'), uid: ST.myId || 'local', kind: 'fault', targetId: id, sev: v.sev, desc: v.desc, name: v.name, phone: v.phone, email: v.email, created: new Date().toISOString(), status: 'pending' };
    try {
      await Store.put('req', doc);
      const p = Object.assign({}, ST.profile, { name: v.name, phone: v.phone, email: v.email }); const changed = !ST.profile || ST.profile.name !== v.name || ST.profile.phone !== v.phone || ST.profile.email !== v.email;
      if (!ST.local && ST.myId && changed) ST.db.doc('data/users/' + ST.myId + '/profile').set(p).then(() => ST.profile = p).catch(() => { }); else ST.profile = p;
      sentDialog(doc, t);
    } catch (er) {
      b.disabled = false; b.textContent = 'רישום הדיווח והכנת המייל';
      if (er.code === 'invalid_argument') { ST.canReq = false; ST.reqWhy = 'view'; $('#m-err').innerHTML = `<div class="note bad">הדיווח לא נשמר: לחשבון שלך יש הרשאת צפייה בלבד. בקש מהמנהל הרשאת ״משתתף״ (Contributor).</div>`; schedule(); }
      else $('#m-err').innerHTML = `<div class="note bad">${esc(er.message)}</div>`;
    }
  };
}
function sentDialog(doc, t) {
  if (doc.kind === 'fault') {
    const to = settings().mailTo;
    const subj = `דיווח תקלה ${doc.no}: ${t.name} (${lbl(SEV_T, doc.sev)})`;
    const text = [`שלום,`, ``, `אני מדווח/ת על תקלה במכשיר (דיווח ${doc.no}):`, ``, `מכשיר: ${t.name}`, `מק״ט: ${t.code || '—'}`, `מס״ד: ${t.serial || '—'}`, `מחסן: ${storeLabel(t.storeId)}`, `מצב: ${lbl(SEV_T, doc.sev)}`, ``, `מה קרה: ${doc.desc}`, ``, `${doc.name}`, `טלפון: ${doc.phone}`, `מייל: ${doc.email}`].join('\n');
    openModal({ title: `דיווח ${doc.no} נרשם`, color: '--c-repairs', body: to ? `<div class="note ok">הדיווח נרשם במערכת. השלב הבא: לשלוח אותו במייל למנהל המעבדה.</div>${mailBlock(to, subj, text, 'שליחת הדיווח במייל למנהל')}`
        : `<div class="note ok">הדיווח נרשם במערכת, והמנהל יראה אותו בדף הבקשות.</div><div class="note warn">מנהל המעבדה עוד לא הגדיר כתובת מייל. אפשר להעביר לו את ההודעה בדרך אחרת:</div><pre id="mail-body" style="white-space:pre-wrap;font-family:var(--font);background:var(--surface-2);border-radius:8px;padding:10px;margin:8px 0 0;font-size:13.5px">${esc(text)}</pre><div style="margin-top:8px"><button class="btn sm" data-act="copy" data-src="mail-body">העתקת ההודעה</button></div>`,
      foot: `<button class="btn" data-act="m-close">סגירה</button><button class="btn" data-act="go-mine">להבקשות שלי</button>` });
    return;
  }
  const to = settings().mailTo;
  const subj = `${doc.kind === 'equip' ? 'בקשת השאלה' : 'בקשה לציוד מתכלה'} ${doc.no}: ${t.name}`;
  const text = [`שלום,`, ``, `${doc.kind === 'equip' ? 'אבקש להשאיל מכשיר מהמחסן' : 'אבקש לקבל ציוד מתכלה מהמחסן'} (בקשה ${doc.no}):`, ``,
    doc.kind === 'equip' ? `מכשיר: ${t.name}` : `פריט: ${t.name}`, doc.kind === 'equip' ? `מק״ט: ${t.code || '—'}` : `מק״ט: ${t.sku}`, ...(doc.kind === 'equip' ? [`מס״ד: ${t.serial || '—'}`, `ייעוד: ${lbl(USE_T, t.use) || 'לא הוגדר'}`, `מחסן: ${storeLabel(t.storeId)}`, `החזרה צפויה: ${fmtD(doc.due)}`] : [`מחסן: ${storeLabel(t.storeId)}`, `כמות: ${fmtN(doc.qty)} ${t.unit || ''}`]),
    `מטרה: ${doc.purpose}`, ``, `${doc.name}`, `טלפון: ${doc.phone}`, `מייל: ${doc.email}`].join('\n');
  openModal({ title: `בקשה ${doc.no} נרשמה`, color: '--c-mine', body: to ? `<div class="note ok">הבקשה נרשמה במערכת. השלב הבא: לשלוח אותה במייל למנהל המעבדה.</div>${mailBlock(to, subj, text, 'שליחת הבקשה במייל למנהל')}`
      : `<div class="note ok">הבקשה נרשמה במערכת, והמנהל יראה אותה בדף הבקשות.</div><div class="note warn">מנהל המעבדה עוד לא הגדיר כתובת מייל, ולכן אי אפשר להכין מייל. אפשר להעביר לו את ההודעה בדרך אחרת:</div><pre id="mail-body" style="white-space:pre-wrap;font-family:var(--font);background:var(--surface-2);border-radius:8px;padding:10px;margin:8px 0 0;font-size:13.5px">${esc(text)}</pre><div style="margin-top:8px"><button class="btn sm" data-act="copy" data-src="mail-body">העתקת ההודעה</button></div>`,
    foot: `<button class="btn" data-act="m-close">סגירה</button><button class="btn" data-act="go-mine">להבקשות שלי</button>` });
}

/* ---------- export ---------- */
async function saveFile(name, bytes) {
  if (ST.dl) {
    try { await ST.dl.save({ filename: name, data: new Blob([bytes]) }); toast('הקובץ נשמר: ' + name); }
    catch (e) {
      const c = e && e.code;
      toast(c === 'declined' ? 'ההורדה בוטלה.' : c === 'rate_limited' ? 'כבר פתוחה בקשת הורדה. אשר או סגור אותה ונסה שוב.' : c === 'host_unavailable' ? 'האפליקציה הזו לא יכולה לשמור קבצים. פתח את הדף בדפדפן או במחשב.' : 'לא ניתן לשמור את הקובץ כאן' + (c ? ' (' + c + ')' : '') + '.', c !== 'declined');
    }
    return;
  }
  try { const u = URL.createObjectURL(new Blob([bytes])); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); toast('הקובץ נוצר: ' + name); }
  catch (e) { toast('לא ניתן להוריד קבצים בתצוגה הזו.', true); }
}
const TBL_TITLE = { stores: 'מחסנים', items: 'ציוד מתכלה', shop: 'רשימת קניות', orders: 'הזמנות', moves: 'תנועות מלאי', equip: 'מכשירים', loans: 'השאלות', repairs: 'תיקונים', bat: 'לוח החלפת סוללות', batlog: 'יומן החלפות סוללות', req: 'בקשות' };
const TYPEMAP = { d: 'd', m: 'm', n: 'n', i: 'n' };
function sheetOf(key, all) {
  const { spec, rows } = tableRows(key, all);
  return { name: TBL_TITLE[key], cols: spec.cols.map(c => ({ label: c.label, type: TYPEMAP[c.t] || 's' })), rows: rows.map(r => spec.cols.map(c => { const v = c.get(r); return (c.t === 'n' || c.t === 'm' || c.t === 'i') ? (has(v) ? num(v) : '') : v; })) };
}
function pdfTable(doc, key, all, test) {
  let { spec, rows } = tableRows(key, all); if (test) rows = rows.filter(test);
  doc.table(spec.cols.map(c => ({ label: c.label, num: ['n', 'm', 'i'].includes(c.t), ltr: c.t === 'code' })), rows.map(r => spec.cols.map(c => fmtCell(c, c.get(r)))), { sumRow: spec.sumRow ? spec.sumRow(rows) : null });
  return rows.length;
}
const stamp = () => today();
const lab = () => (settings().labName || 'המעבדה') + (isDemo() ? ' (דמה)' : '');
function filterNote(key) { const ts = ST.tbl[key] || {}; const parts = []; if (ts.q) parts.push(`חיפוש: ״${ts.q}״`); if (ts.f && ts.f !== 'all') { const sp = TABLES[key](); const f = (sp.filters || []).find(x => x[0] === ts.f); if (f) parts.push('סינון: ' + f[1]); } return parts.join(' · '); }
const EXPORT = {
  xl(key) { saveFile(`${TBL_TITLE[key]} ${stamp()}.xlsx`, XLSX.build([sheetOf(key)])); },
  pdf(key) { const d = new PDF.Doc(); const fn = filterNote(key); d.title(`${TBL_TITLE[key]} · ${lab()}`, `הופק בתאריך ${fmtD(today())}${fn ? ' · ' + fn : ''}`); pdfTable(d, key); d.footer(lab()); saveFile(`${TBL_TITLE[key]} ${stamp()}.pdf`, d.build()); },
  xlAll() { saveFile(`${lab()} - כל הנתונים ${stamp()}.xlsx`, XLSX.build(['stores', 'equip', 'items', 'req', 'loans', 'repairs', 'bat', 'batlog', 'shop', 'orders', 'moves'].map(k => sheetOf(k, true)))); },
  pdfAll() {
    const x = dashData(); const d = new PDF.Doc();
    d.title(`דוח מצב · ${lab()}`, `הופק בתאריך ${fmtD(today())}`);
    const p = ledeParts(x); d.para(p.length ? 'דורש טיפול: ' + p.join(', ') + '.' : 'אין היום דבר שדורש טיפול.');
    d.table([['מכשירים'], ['זמינים'], ['מושאלים'], ['בתיקון'], ['סוגי ציוד מתכלה'], ['שווי מלאי'], ['עלות תיקונים השנה']].map(([l]) => ({ label: l, num: true })), [[fmtN(x.k.dev), fmtN(x.k.free), fmtN(x.k.loan), fmtN(x.k.rep), fmtN(x.k.items), fmtM(x.k.value), fmtM(x.k.repCost)]], { size: 10 });
    for (const k of ['stores', 'equip', 'items', 'req', 'loans', 'repairs', 'bat', 'shop', 'orders', 'batlog', 'moves']) { d.heading(TBL_TITLE[k]); pdfTable(d, k, true); }
    d.footer(lab()); saveFile(`${lab()} - דוח מלא ${stamp()}.pdf`, d.build());
  },
  /* warehouse list: one section per warehouse (or only the one chosen in the filter) */
  whScope() { const v = storeSel(); const list = storesSorted().filter(st => v === 'all' || v === st.id).map(st => ({ id: st.id, title: `מחסן ${st.code}${st.name ? ' · ' + st.name : ''}`, test: r => r.storeId === st.id }));
    if ((v === 'all' || v === 'none') && [...S.equip.values(), ...S.items.values()].some(r => !(r.storeId && S.stores.has(r.storeId)))) list.push({ id: 'none', title: 'ללא מחסן', test: r => !(r.storeId && S.stores.has(r.storeId)) });
    return { v, list, suffix: v === 'all' ? '' : ' ' + (v === 'none' ? 'ללא מחסן' : storeCode(v)) }; },
  xlWh() { const sc = this.whScope(); const pick = key => { const sh = sheetOf(key, true); const { rows } = tableRows(key, true); sh.rows = sh.rows.filter((_, k) => sc.list.some(x => x.test(rows[k]))); return sh; };
    saveFile(`רשימת מחסן${sc.suffix} ${stamp()}.xlsx`, XLSX.build([pick('equip'), pick('items'), ...(sc.v === 'all' ? [sheetOf('stores', true)] : [])])); },
  pdfWh() { const sc = this.whScope(); const d = new PDF.Doc(); d.title(`רשימת מחסן${sc.suffix} · ${lab()}`, `הופק בתאריך ${fmtD(today())}`);
    if (!sc.list.length) d.para('אין מחסנים להצגה.');
    sc.list.forEach((x, k) => { if (k) d.newPage(); const ne = [...S.equip.values()].filter(x.test).length, ni = [...S.items.values()].filter(x.test).length; d.heading(`${x.title} · ${ne} מכשירים, ${ni} פריטי ציוד מתכלה`); d.heading('מכשירים'); pdfTable(d, 'equip', true, x.test); d.heading('ציוד מתכלה'); pdfTable(d, 'items', true, x.test); });
    d.footer(lab()); saveFile(`רשימת מחסן${sc.suffix} ${stamp()}.pdf`, d.build()); },
  pdfShop() {
    const { rows } = tableRows('shop', true);
    const by = new Map(); rows.forEach(r => { const s = r.supplier || 'ללא ספק'; if (!by.has(s)) by.set(s, []); by.get(s).push(r); });
    const d = new PDF.Doc({ landscape: false }); let first = true;
    if (!by.size) { d.title(`רשימת קניות · ${lab()}`, `הופק בתאריך ${fmtD(today())}`); d.para('אין כרגע פריטים להזמנה.'); }
    for (const [sup, list] of by) {
      if (!first) d.newPage(); first = false;
      d.title(`רשימת קניות · ${sup}`, `${lab()} · ${fmtD(today())} · ${list.length} פריטים`);
      const total = list.reduce((a, r) => a + r.est, 0);
      d.table([{ label: 'מק״ט' }, { label: 'שם' }, { label: 'יחידה' }, { label: 'במלאי', num: 1 }, { label: 'להזמין', num: 1 }, { label: 'מחיר', num: 1 }, { label: 'עלות משוערת', num: 1 }],
        list.map(r => [r.sku, r.name, r.unit || '', fmtN(r.qty), fmtN(r.suggest), fmtM(r.price), fmtM(r.est)]), { size: 9.5, sumRow: ['סה״כ', '', '', '', '', '', fmtM(total)] });
    }
    d.footer(lab()); saveFile(`רשימת קניות לפי ספק ${stamp()}.pdf`, d.build());
  },
};

/* ---------- sample data ---------- */
async function loadSample() {
  if (!S.meta.get('settings')) { try { await Store.put('meta', { id: 'settings', soonDays: 30, mailTo: '', labName: '', mode: 'demo' }); } catch (e) { toast(e.message, true); return; } }
  else if (!isDemo()) { toast('נתוני דמה נטענים רק כשמוצגים נתוני דמה. עבור לנתוני דמה ונסה שוב.', true); return; }
  await new Promise(r => setTimeout(r, 50)); syncMode();
  const t = today(), D0 = n => addDays(t, n);
  const it = (sku, name, cat, loc, unit, supplier, price, open, min, target) => ({ id: 'i_' + sku.replace(/\W/g, ''), sku, name, cat, loc, unit, supplier, price, open, min, target: target ?? '', notes: '' });
  const items = [
    it('CH-101', 'כפפות ניטריל, מידה M', 'מתכלים', 'ארון 2', 'קופסה', 'מדיליין', 32, 14, 6, 15), it('CH-102', 'כפפות ניטריל, מידה L', 'מתכלים', 'ארון 2', 'קופסה', 'מדיליין', 32, 4, 6, 15),
    it('PL-201', 'טיפים 200µL עם פילטר', 'פלסטיקה', 'מגירה 4', 'מארז', 'לבטק', 78, 9, 5, 12), it('PL-202', 'טיפים 1000µL', 'פלסטיקה', 'מגירה 4', 'מארז', 'לבטק', 64, 2, 4, 10),
    it('PL-210', 'מבחנות 15 מ״ל (צנטריפוגה)', 'פלסטיקה', 'מדף C', 'שקית 50', 'לבטק', 45, 6, 3, ''), it('RE-301', 'אתנול 70%', 'כימיקלים', 'ארון בטיחות', 'ליטר', 'סיגמא ישראל', 28.5, 12, 8, 20),
    it('RE-305', 'PBS בופר 10x', 'כימיקלים', 'מקרר 1', 'בקבוק 500 מ״ל', 'סיגמא ישראל', 120, 1, 2, 4), it('RE-310', 'אגרוז', 'כימיקלים', 'מדף A', 'גרם 100', 'סיגמא ישראל', 390, 0, 1, 2),
    it('BT-AA', 'סוללות AA אלקליין', 'סוללות', 'מגירה 1', 'יח׳', 'אלקטרו-דן', 3.5, 24, 10, 30), it('BT-CR2032', 'סוללת מטבע CR2032', 'סוללות', 'מגירה 1', 'יח׳', 'אלקטרו-דן', 6, 5, 4, 12),
    it('BT-9V', 'סוללה 9V', 'סוללות', 'מגירה 1', 'יח׳', 'אלקטרו-דן', 14, 3, 2, 6), it('PA-401', 'נייר סינון 125 מ״מ', 'מתכלים', 'ארון 3', 'חבילה', 'מדיליין', 55, 3, 2, ''),
  ];
  const eq = (id, code, name, type, maker, model, serial, loc, buyDate, warranty) => ({ id, code, name, type, maker, model, serial, loc, buyDate, warranty, notes: '' });
  const equip = [
    eq('e_EQ001', '3123000055', 'מיקרופיפטה P200', 'פיפטה', 'Eppendorf', 'Research plus', 'Q19533F', 'שולחן 1', '2022-03-14', '2025-03-14'), eq('e_EQ002', '3123000063', 'מיקרופיפטה P1000', 'פיפטה', 'Eppendorf', 'Research plus', 'Q20117K', 'שולחן 1', '2022-03-14', '2025-03-14'),
    eq('e_EQ003', 'HI98107', 'מד pH נייד', 'מד', 'Hanna', 'pHep', 'H7-5521', 'ארון 5', '2023-09-01', '2025-09-01'), eq('e_EQ004', '30429843', 'מאזניים אנליטיים', 'מאזניים', 'Ohaus', 'PX224', '8341209', 'חדר שקילה', '2021-06-20', '2024-06-20'),
    eq('e_EQ005', '5424000410', 'צנטריפוגה שולחנית', 'צנטריפוגה', 'Eppendorf', '5424', '5424ZK1102', 'שולחן 3', '2020-11-02', '2023-11-02'), eq('e_EQ006', '0560 1109', 'מדחום דיגיטלי', 'מד', 'Testo', '110', '61846623', 'ארון 5', '2024-01-10', '2026-01-10'),
    eq('e_EQ007', 'SI-0236', 'מערבל וורטקס', 'מערבל', 'Scientific Industries', 'Vortex-Genie 2', '2-640981', 'שולחן 2', '2019-05-05', ''), eq('e_EQ008', '5007', 'טיימר מעבדה', 'טיימר', 'Traceable', '5007', '231188', 'שולחן 2', '2024-02-02', ''),
    eq('e_EQ009', '3123000055', 'מיקרופיפטה P200', 'פיפטה', 'Eppendorf', 'Research plus', 'Q19541B', 'מחסן, מדף 2', '2022-03-14', '2025-03-14'),
  ];
  const orders = [
    { id: 'o1', no: 'O-001', date: D0(-40), itemId: 'i_PL201', qty: 6, price: 78, eta: D0(-30), recvDate: D0(-31), recvQty: 6, notes: '' },
    { id: 'o2', no: 'O-002', date: D0(-12), itemId: 'i_CH102', qty: 10, price: 32, eta: D0(-3), recvDate: '', recvQty: '', notes: 'הספק עדכן על עיכוב במשלוח' },
    { id: 'o3', no: 'O-003', date: D0(-4), itemId: 'i_RE305', qty: 3, price: 120, eta: D0(5), recvDate: '', recvQty: '', notes: '' },
    { id: 'o4', no: 'O-004', date: D0(-60), itemId: 'i_BTAA', qty: 20, price: 3.5, eta: D0(-50), recvDate: D0(-52), recvQty: 20, notes: '' },
  ];
  const moves = [
    { id: 'm1', date: D0(-20), itemId: 'i_PL201', type: 'out', qty: 4, who: 'נועה לוי', notes: 'ניסוי PCR' }, { id: 'm2', date: D0(-15), itemId: 'i_CH101', type: 'out', qty: 3, who: 'אורי כהן', notes: '' },
    { id: 'm3', date: D0(-10), itemId: 'i_RE301', type: 'out', qty: 5, who: 'נועה לוי', notes: 'ניקוי משטחים' }, { id: 'm4', date: D0(-9), itemId: 'i_RE301', type: 'in', qty: 1, who: 'נועה לוי', notes: 'בקבוק לא נפתח' },
    { id: 'm5', date: D0(-6), itemId: 'i_PL202', type: 'adj', qty: -1, who: 'מנהל', notes: 'ספירת מלאי חודשית' }, { id: 'm6', date: D0(-2), itemId: 'i_PA401', type: 'out', qty: 1, who: 'דנה אברהם', notes: '' },
  ];
  const loans = [
    { id: 'l1', no: 'L-001', equipId: 'e_EQ003', borrower: 'אורי כהן', dept: 'כימיה', phone: '050-1234567', date: D0(-20), due: D0(-6), returned: '', notes: '' },
    { id: 'l2', no: 'L-002', equipId: 'e_EQ001', borrower: 'נועה לוי', dept: 'ביולוגיה', phone: '052-7654321', date: D0(-5), due: D0(9), returned: '', notes: '' },
    { id: 'l3', no: 'L-003', equipId: 'e_EQ006', borrower: 'דנה אברהם', dept: 'מיקרוביולוגיה', phone: '054-5551212', date: D0(-30), due: D0(-16), returned: D0(-17), notes: '' },
  ];
  const repairs = [
    { id: 'r1', no: 'R-001', equipId: 'e_EQ005', opened: D0(-18), desc: 'רעש חזק בסיבוב מעל 10,000 RPM', by: 'vendor', tech: 'שירות לבטק', status: 'part', closed: '', cost: '', notes: 'הוזמן רוטור חלופי' },
    { id: 'r2', no: 'R-002', equipId: 'e_EQ004', opened: D0(-90), desc: 'כיול שנתי', by: 'maker', tech: 'Ohaus ישראל', status: 'done', closed: D0(-84), cost: 650, notes: '' },
    { id: 'r3', no: 'R-003', equipId: 'e_EQ007', opened: D0(-3), desc: 'לא מגיב למגע בראש הערבול', by: 'internal', tech: 'יוסי', status: 'check', closed: '', cost: '', notes: '' },
  ];
  const batsched = [
    { id: 'b1', equipId: 'e_EQ003', itemId: 'i_BTCR2032', qty: 1, months: 6, last: D0(-200), notes: '' }, { id: 'b2', equipId: 'e_EQ006', itemId: 'i_BTAA', qty: 2, months: 12, last: D0(-345), notes: '' },
    { id: 'b3', equipId: 'e_EQ008', itemId: 'i_BTAA', qty: 1, months: 12, last: D0(-100), notes: '' }, { id: 'b4', equipId: 'e_EQ004', itemId: 'i_BT9V', qty: 1, months: 24, last: D0(-800), notes: '' },
  ];
  const batlog = [{ id: 'bl1', schedId: 'b4', equipId: 'e_EQ004', itemId: 'i_BT9V', date: D0(-60), qty: 1, notes: 'הוחלפה בזמן הכיול' }];
  const req = [
    { id: 'q1', no: 'B-001', email: 'maya.r@example.com', uid: 'sample', kind: 'item', targetId: 'i_CH101', qty: 2, name: 'מאיה רוזן', phone: '050-9990001', purpose: 'מעבדת סטודנטים ביום חמישי', created: new Date(Date.now() - 864e5).toISOString(), status: 'pending' },
    { id: 'q2', no: 'B-002', email: 'alon.m@example.com', uid: 'sample', kind: 'equip', targetId: 'e_EQ002', due: D0(5), name: 'אלון מזרחי', phone: '052-3334444', purpose: 'הכנת דילולים לניסוי אנזימים', created: new Date(Date.now() - 36e5).toISOString(), status: 'pending' },
    { id: 'q4', no: 'B-004', email: 'dana.a@example.com', uid: 'sample', kind: 'fault', targetId: 'e_EQ006', sev: 'partial', desc: 'המסך מהבהב והקריאה קופצת בכמה מעלות', name: 'דנה אברהם', phone: '054-5551212', created: new Date(Date.now() - 2 * 36e5).toISOString(), status: 'pending' },
    { id: 'q3', no: 'B-003', email: 'uri.c@example.com', uid: 'sample', kind: 'item', targetId: 'i_RE301', qty: 2, name: 'אורי כהן', phone: '050-1234567', purpose: 'ניקוי', created: new Date(Date.now() - 5 * 864e5).toISOString(), status: 'rejected', reply: 'יש בקבוק פתוח בארון 3, השתמש בו' },
  ];
  const stores = [{ id: 's1', code: '1.1.7', name: 'מחסן מכשירים', notes: '' }, { id: 's2', code: '1.1.12', name: 'מחסן מתכלים', notes: '' }, { id: 's3', code: '2.0.3', name: 'חדר כימיקלים', notes: '' }];
  items.forEach(i => i.storeId = i.cat === 'כימיקלים' ? 's3' : 's2');
  equip.forEach(e => e.storeId = e.id === 'e_EQ009' ? 's2' : 's1');
  const cls = { e_EQ001: ['teach', 'yes'], e_EQ002: ['research', 'yes'], e_EQ003: ['teach', 'yes'], e_EQ004: ['research', 'no'], e_EQ005: ['research', 'no'], e_EQ006: ['teach', 'yes'], e_EQ007: ['teach', 'no'], e_EQ008: ['teach', 'yes'], e_EQ009: ['teach', 'yes'] };
  equip.forEach(e => { [e.use, e.loanable] = cls[e.id] || ['teach', 'yes']; });
  const all = { stores, items, equip, orders, moves, loans, repairs, batsched, batlog, req };
  let n = 0; const tot = Object.values(all).reduce((a, b) => a + b.length, 0);
  ST.busy = true;
  const tt = toast('טוען נתוני דוגמה…');
  try {
    for (const [c, list] of Object.entries(all)) for (const r of list) { if (!S[c].has(r.id)) await Store.put(c, r); n++; if (tt) tt.textContent = `טוען נתוני דוגמה… ${n}/${tot}`; }
    toast('נתוני הדוגמה נטענו');
  } catch (e) { toast(e.message, true); }
  ST.busy = false; ST.view = 'dash'; render();
}
async function wipeAll() {
  const tt = toast('מוחק…');
  try { for (const c of DCOLS) for (const id of [...S[c].keys()]) await Store.del(c, id); toast(isDemo() ? 'נתוני הדמה נמחקו' : 'נתוני האמת נמחקו'); } catch (e) { toast(e.message, true); }
}

/* ---------- toasts ---------- */
function toast(msg, bad) {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  while (box.children.length >= 3) box.firstElementChild.remove();
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg; box.appendChild(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3500); return t;
}

/* ---------- events ---------- */
function refreshPhotoField(k) {
  const fd = FORMS.equip.fields.find(f => f.k === k); const inp = document.getElementById('f-' + k); const wrap = inp && inp.closest('.f'); if (!wrap) return;
  const tmp = document.createElement('div'); tmp.innerHTML = fieldHtml(fd, inp.value); wrap.replaceWith(tmp.firstElementChild);
}
document.addEventListener('change', async e => {
  const fi = e.target.closest('input[type=file][data-photo]'); if (!fi || !fi.files || !fi.files[0]) return;
  const k = fi.dataset.photo; const box = fi.closest('.ph'); const imgBox = box.querySelector('.ph-img'); const lab = fi.closest('label');
  imgBox.innerHTML = '<span>מעלה…</span>'; lab.classList.add('busy');
  try {
    const v = await storePhoto(fi.files[0]);
    const inp = document.getElementById('f-' + k); if (!inp) { dropPhoto(v); return; }
    if (modalState) { modalState.uploads = modalState.uploads || []; if (modalState.uploads.includes(inp.value)) { dropPhoto(inp.value); modalState.uploads = modalState.uploads.filter(x => x !== inp.value); } modalState.uploads.push(v); }
    inp.value = v; refreshPhotoField(k);
  } catch (er) { toast(er.message, true); refreshPhotoField(k); }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.inp === 'use') { ST.useSel = el.value; try { localStorage.setItem('lab-use-sel', el.value); } catch (er) { } render(); return; }
  if (el.dataset.inp !== 'store') return;
  ST.storeSel = el.value; try { localStorage.setItem('lab-store-sel', el.value); } catch (er) { } render();
});
document.addEventListener('input', e => {
  const el = e.target; if (el.dataset.inp !== 'q') return;
  const k = el.dataset.k; (ST.tbl[k] || (ST.tbl[k] = { q: '', f: 'all' })).q = el.value;
  if (k === 'team') { render(); return; }
  const p = document.getElementById('p-' + k); if (!p) return;
  const tmp = document.createElement('div'); tmp.innerHTML = renderTable(k, p.querySelector('.panel-h') ? { title: p.querySelector('.panel-h span').textContent, tools: k === 'batlog' ? `<button class="btn sm" data-act="new" data-col="batlog">רישום החלפה</button>` : '' } : {});
  const np = tmp.firstElementChild; const old = p.querySelector('#q-' + k); const pos = old.selectionStart;
  np.querySelector('#q-' + k).replaceWith(old); p.replaceWith(np); old.focus(); try { old.setSelectionRange(pos, pos); } catch (er) { }
});
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (!a) return;
  if (el.tagName === 'TR' && e.target.closest('td.act')) return;
  switch (a) {
    case 'nav': ST.view = el.dataset.v; closeModal(); render(); window.scrollTo(0, 0); break;
    case 'tf': ST.tbl[el.dataset.k].f = el.dataset.f; render(); break;
    case 'seg': ST.tbl.team.seg = el.dataset.v; render(); break;
    case 'new': openForm(el.dataset.col); break;
    case 'edit': if (el.dataset.col === 'req') openReqView(id); else openForm(el.dataset.col, id); break;
    case 'm-close': closeModal(); break;
    case 'photos': e.stopPropagation(); openPhotos(id); break;
    case 'ph-clear': { const k = el.dataset.k; const inp = document.getElementById('f-' + k); if (modalState && modalState.uploads && modalState.uploads.includes(inp.value)) { dropPhoto(inp.value); modalState.uploads = modalState.uploads.filter(x => x !== inp.value); } inp.value = ''; refreshPhotoField(k); break; }
    case 'm-save': saveForm(); break;
    case 'm-del': deleteRecord(el); break;
    case 'mv-out': case 'mv-in': openForm('moves', null, { type: a === 'mv-out' ? 'out' : 'in', itemId: id, date: today() }, { titleNew: a === 'mv-out' ? 'משיכה מהמלאי' : 'החזרה למלאי' }); break;
    case 'ordered': { const i = derive().items.get(id); openForm('orders', null, { itemId: id, qty: i.suggest, price: i.price ?? '', date: today(), eta: addDays(today(), 7) }, { titleNew: 'הזמנה חדשה מרשימת הקניות', saveLabel: 'רישום ההזמנה' }); break; }
    case 'recv': { const o = S.orders.get(id); openForm('orders', id, { recvDate: today(), recvQty: o.qty }); toast('תאריך הקבלה מולא. בדוק את הכמות ושמור.'); break; }
    case 'loan-back': { const l = S.loans.get(id); try { await Store.put('loans', Object.assign({}, l, { returned: today() })); toast(`${l.no} סומנה כמוחזרת`); } catch (er) { toast(er.message, true); } break; }
    case 'rep-done': openForm('repairs', id, { status: 'done', closed: today() }); break;
    case 'bat-do': { const s = S.batsched.get(id); openForm('batlog', null, { schedId: id, qty: s.qty, date: today() }, { titleNew: 'רישום החלפת סוללות', saveLabel: 'רישום ההחלפה' }); break; }
    case 'req-view': openReqView(id); break;
    case 'req-ok': approveReq(id); break;
    case 'req-mail': { const r = S.req.get(id); if (r) decisionDialog(r, r.status === 'approved' ? 'הבקשה אושרה.' : 'הבקשה נדחתה.'); break; }
    case 'req-no': rejectReq(id); break;
    case 'req-del': armDanger(el, 'לחץ שוב כדי למחוק', async () => { try { await Store.del('req', id); closeModal(); toast('הבקשה נמחקה'); } catch (er) { toast(er.message, true); } }); break;
    case 'req-cancel': armDanger(el, 'לחץ שוב לביטול', async () => { const r = S.req.get(id); if (!r || r.status !== 'pending') { toast('הבקשה כבר טופלה', true); return; } try { await Store.put('req', Object.assign({}, r, { status: 'cancelled', decidedAt: new Date().toISOString() })); toast('הבקשה בוטלה'); } catch (er) { toast(er.message, true); } }); break;
    case 'ask-item': openAsk('item', id); break;
    case 'ask-equip': openAsk('equip', id); break;
    case 'fault': openFault(id); break;
    case 'go-mine': closeModal(); ST.view = 'mine'; render(); break;
    case 'copy': { const src = document.getElementById(el.dataset.src); const txt = src ? src.textContent : ''; try { await navigator.clipboard.writeText(txt); toast('הועתק'); } catch (er) { const r = document.createRange(); r.selectNodeContents(src); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('הטקסט מסומן. העתק אותו ידנית (Ctrl+C).'); } break; }
    case 'xl': EXPORT.xl(el.dataset.k); break;
    case 'pdf': EXPORT.pdf(el.dataset.k); break;
    case 'xl-all': EXPORT.xlAll(); break;
    case 'pdf-all': EXPORT.pdfAll(); break;
    case 'pdf-shop': EXPORT.pdfShop(); break;
    case 'xl-wh': EXPORT.xlWh(); break;
    case 'pdf-wh': EXPORT.pdfWh(); break;
    case 'store-go': case 'store-go-items': ST.storeSel = id; try { localStorage.setItem('lab-store-sel', id); } catch (er) { } ST.view = a === 'store-go' ? 'equip' : 'items'; render(); window.scrollTo(0, 0); break;
    case 'eq-loan': openForm('loans', null, { equipId: id }); break;
    case 'sample': el.disabled = true; await loadSample(); break;
    case 'start-empty': try { await Store.put('meta', { id: 'settings', soonDays: 30, mailTo: '', labName: '', mode: 'real' }); ST.view = 'dash'; } catch (er) { toast(er.message, true); } break;
    case 'wipe': armDanger(el, 'לחץ שוב: למחוק הכול?', wipeAll); break;
    case 'set-save': {
      const k = el.dataset.k; const inp = $('#set-' + k); let v = inp.value.trim();
      if (k === 'soonDays') { v = Math.round(num(v)); if (!(v >= 1 && v <= 365)) { toast('יש להזין מספר ימים בין 1 ל-365.', true); return; } }
      if (k === 'mailTo' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { toast('כתובת המייל לא נראית תקינה.', true); return; }
      try { await Store.put('meta', Object.assign({ id: 'settings' }, settings(), { [k]: v })); toast('נשמר'); } catch (er) { toast(er.message, true); } break;
    }
    case 'ds': {
      const v = el.dataset.v; if (v === ST.mode) break;
      try { await Store.put('meta', Object.assign({ id: 'settings' }, settings(), { mode: v })); syncMode(); render(); toast(v === 'real' ? 'עברת לנתוני אמת' : 'עברת לנתוני דמה'); } catch (er) { toast(er.message, true); }
      break;
    }
    case 'preview-on': ST.preview = true; ST.view = 'team'; render(); window.scrollTo(0, 0); break;
    case 'preview-off': ST.preview = false; ST.view = 'settings'; render(); break;
  }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('#mform input')) { e.preventDefault(); saveForm(); } if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-act], li[data-act]')) { e.preventDefault(); e.target.click(); } });

render();
Store.init().catch(e => { console.error(e); ST.local = true; Store.loadLocal(); ST.phase = 'ready'; render(); });
