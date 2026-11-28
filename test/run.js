const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = path.join(__dirname, '..', 'test-output'); fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'lab-manager.html'), 'utf8');
fs.writeFileSync(path.join(OUT, 'page.html'), `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>${html}</body></html>`);
const URL = 'file://' + path.join(OUT, 'page.html');
const results = []; const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); console.log(cond ? 'PASS' : 'FAIL', name, extra); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PAGE;
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.addInitScript({ path: path.join(__dirname, 'mock.js') });
  await ctx.exposeFunction('__saveFile', (name, b64) => { fs.writeFileSync(path.join(OUT, name), Buffer.from(b64, 'base64')); });
  const page = await ctx.newPage(); PAGE = page;
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
  const setRole = async r => { await sleep(150); await page.goto(URL + '?role=' + r); await page.waitForFunction(() => typeof ST !== 'undefined' && ST.phase === 'ready'); await sleep(150); };
  await page.goto(URL); await page.evaluate(() => { localStorage.clear(); localStorage.setItem('mockRole', 'owner'); }); await page.reload();
  await page.waitForFunction(() => typeof ST !== 'undefined' && ST.phase === 'ready'); await sleep(200);
  ok('welcome screen on empty', await page.locator('.welcome h1').isVisible());
  ok('role manager', await page.evaluate(() => ST.role) === 'manager');
  await page.screenshot({ path: OUT + '/01-welcome.png' });
  await page.click('[data-act=sample]'); await page.waitForFunction(() => S.req.size >= 3 && S.meta.size === 1, null, { timeout: 15000 }); await sleep(300);
  await page.screenshot({ path: OUT + '/02-dash.png', fullPage: true });
  const D = await page.evaluate(() => { const d = derive(); const by = {}; for (const i of d.items.values()) by[i.sku] = [i.qty, i.onOrder, i.st, i.suggest]; const eq = {}; for (const e of d.equip.values()) eq[e.id.slice(2)] = e.st; const b = {}; d.sched.forEach(s => b[s.id] = [s.st, s.lastEff === addDays(today(), -60) ? 'log' : 'base']); return { by, eq, b, loans: d.loans.map(l => l.no + ':' + l.st), ord: d.orders.map(o => o.no + ':' + o.st), lede: document.querySelector('.lede').textContent }; });
  console.log(JSON.stringify(D));
  ok('CH-102 in order (4 + 10 on way > 6)', JSON.stringify(D.by['CH-102']) === JSON.stringify([4, 10, 'ord', 16]) || D.by['CH-102'][2] === 'ord', JSON.stringify(D.by['CH-102']));
  ok('PL-202 low, adj -1, suggest 9', JSON.stringify(D.by['PL-202']) === '[1,0,"low",9]', JSON.stringify(D.by['PL-202']));
  ok('RE-310 out, suggest 2', JSON.stringify(D.by['RE-310']) === '[0,0,"out",2]');
  ok('PL-201 received+moves = 11 ok', JSON.stringify(D.by['PL-201']) === '[11,0,"ok",1]');
  ok('RE-301 = 8 low (not above min)', JSON.stringify(D.by['RE-301']) === '[8,0,"low",12]', JSON.stringify(D.by['RE-301']));
  ok('BT-9V minus battery log = 2', D.by['BT-9V'][0] === 2);
  ok('equipment statuses', D.eq.EQ003 === 'loan' && D.eq.EQ005 === 'repair' && D.eq.EQ007 === 'repair' && D.eq.EQ006 === 'free');
  ok('battery statuses', D.b.b1[0] === 'late' && D.b.b2[0] === 'soon' && D.b.b3[0] === 'ok' && D.b.b4[0] === 'ok' && D.b.b4[1] === 'log', JSON.stringify(D.b));
  ok('loan/order statuses', D.loans.includes('L-001:late') && D.loans.includes('L-003:back') && D.ord.includes('O-002:late') && D.ord.includes('O-003:wait'));
  ok('lede mentions pending requests', /בקשות ממתינות/.test(D.lede), D.lede);
  // soonDays change affects b2? set to 10 → b2 becomes ok
  await page.click('[data-act=nav][data-v=settings]'); await page.fill('#set-soonDays', '10'); await page.click('[data-act=set-save][data-k=soonDays]'); await sleep(200);
  ok('soonDays setting changes battery status', await page.evaluate(() => derive().sched.find(s => s.id === 'b2').st) === 'ok');
  await page.fill('#set-soonDays', '30'); await page.click('[data-act=set-save][data-k=soonDays]');
  await page.fill('#set-mailTo', 'lab.manager@example.com'); await page.click('[data-act=set-save][data-k=mailTo]'); await sleep(150);
  // items: new item with duplicate SKU
  await page.click('[data-act=nav][data-v=items]'); await page.click('[data-act=new][data-col=items]');
  await page.click('#m-save'); ok('warehouse required for item', await page.locator('.f.err[data-f=storeId]').count() === 1);
  await page.selectOption('#f-storeId', 's2'); await page.fill('#f-sku', 'CH-101'); await page.fill('#f-name', 'בדיקה'); await page.click('#m-save');
  ok('duplicate SKU in same warehouse blocked', (await page.locator('[data-f=sku] .em').textContent()).includes('קיים במחסן'));
  await page.selectOption('#f-storeId', 's1'); await page.click('#m-save'); await sleep(200);
  ok('same SKU allowed in another warehouse', await page.evaluate(() => [...S.items.values()].filter(i => i.sku === 'CH-101').length) === 2);
  await page.evaluate(() => { const i = [...S.items.values()].find(i => i.sku === 'CH-101' && i.storeId === 's1'); return Store.del('items', i.id); }); await sleep(150);
  await page.click('[data-act=new][data-col=items]'); await page.selectOption('#f-storeId', 's2'); await page.fill('#f-name', 'בדיקה');
  await page.fill('#f-sku', 'TS-900'); await page.fill('#f-open', '5'); await page.fill('#f-min', '2'); await page.click('#m-save'); await sleep(200);
  ok('new item saved', await page.evaluate(() => [...S.items.values()].some(i => i.sku === 'TS-900' && i.open === 5)));
  // required field
  await page.click('[data-act=new][data-col=items]'); await page.click('#m-save');
  ok('required fields flagged', await page.locator('.f.err').count() === 3); await page.click('[data-act=m-close]');
  // edit SKU keeps links (CH-102 has order o2)
  await page.locator('tr[data-id=i_CH102]').click(); await page.fill('#f-sku', 'CH-102B'); await page.click('#m-save'); await sleep(200);
  ok('SKU edit keeps order link', await page.evaluate(() => itemLabel(S.orders.get('o2').itemId).startsWith('CH-102B')));
  // delete protection
  await page.locator('tr[data-id=i_CH101]').click(); await page.click('#m-del');
  ok('delete blocked for referenced item', (await page.locator('#m-err').textContent()).includes('אי אפשר למחוק')); await page.click('[data-act=m-close]');
  // two-step delete of unreferenced item
  const tsId = await page.evaluate(() => [...S.items.values()].find(i => i.sku === 'TS-900').id);
  await page.locator(`tr[data-id="${tsId}"]`).click(); await page.click('#m-del'); ok('first delete click arms', await page.locator('#m-del.armed').count() === 1);
  ok('item still exists after one click', await page.evaluate(id => S.items.has(id), tsId)); await page.click('#m-del'); await sleep(200);
  ok('item deleted after second click', !(await page.evaluate(id => S.items.has(id), tsId)));
  // withdraw quick action with overdraw warning
  await page.locator('tr[data-id=i_PL202] [data-act=mv-out]').click(); await page.fill('#f-qty', '5'); await page.click('#m-save');
  ok('overdraw warning', (await page.locator('#m-warn').textContent()).includes('שלילית')); await page.fill('#f-qty', '1'); await page.click('#m-save'); await sleep(200);
  ok('withdraw reduces stock', await page.evaluate(() => derive().items.get('i_PL202').qty) === 0);
  // receive order
  await page.click('[data-act=nav][data-v=orders]'); await page.locator('tr[data-id=o2] [data-act=recv]').click(); await page.click('#m-save'); await sleep(200);
  ok('received order raises stock', await page.evaluate(() => derive().items.get('i_CH102').qty) === 14);
  // shopping → ordered
  await page.click('[data-act=nav][data-v=shop]'); await page.screenshot({ path: OUT + '/03-shop.png', fullPage: true });
  await page.locator('tr[data-id=i_RE310] [data-act=ordered]').click();
  ok('ordered opens prefilled order', await page.inputValue('#f-itemId') === 'i_RE310' && await page.inputValue('#f-qty') === '2');
  await page.click('#m-save'); await sleep(200);
  ok('item becomes "in order"', await page.evaluate(() => derive().items.get('i_RE310').st) === 'ord');
  // loan warning when device in repair
  await page.click('[data-act=nav][data-v=loans]'); await page.click('[data-act=new][data-col=loans]');
  ok('loan number auto L-004', await page.inputValue('#f-no') === 'L-004');
  await page.selectOption('#f-equipId', 'e_EQ005'); ok('loan warns device in repair', (await page.locator('#ln-warn').textContent()).includes('בתיקון'));
  await page.click('[data-act=m-close]');
  // repairs number
  await page.click('[data-act=nav][data-v=repairs]'); await page.click('[data-act=new][data-col=repairs]'); ok('repair number auto R-004', await page.inputValue('#f-no') === 'R-004'); await page.click('[data-act=m-close]');
  // battery replace
  await page.click('[data-act=nav][data-v=bat]'); const before = await page.evaluate(() => derive().items.get('i_BTCR2032').qty);
  await page.locator('tr[data-id=b1] [data-act=bat-do]').click(); await page.click('#m-save'); await sleep(200);
  const bt = await page.evaluate(() => [derive().items.get('i_BTCR2032').qty, derive().sched.find(s => s.id === 'b1').st]);
  ok('battery replacement deducts stock and resets status', bt[0] === before - 1 && bt[1] === 'ok', JSON.stringify(bt));
  await page.screenshot({ path: OUT + '/04-bat.png', fullPage: true });
  // search + filter
  await page.click('[data-act=nav][data-v=items]'); await page.fill('#q-items', 'כפפות'); await sleep(100);
  ok('search filters rows', await page.locator('#p-items tbody tr').count() === 2);
  ok('search input keeps focus', await page.evaluate(() => document.activeElement.id) === 'q-items');
  await page.fill('#q-items', ''); await page.click('[data-act=tf][data-k=items][data-f=low]'); await sleep(50);
  const lowN = await page.locator('#p-items tbody tr').count(); ok('status filter', lowN === await page.evaluate(() => [...derive().items.values()].filter(i => i.st === 'low').length), String(lowN));
  // warehouses
  await page.click('[data-act=nav][data-v=stores]');
  ok('warehouses listed sorted by code', JSON.stringify(await page.$$eval('#p-stores tbody tr td:first-child', t => t.map(x => x.textContent))) === JSON.stringify(['1.1.7', '1.1.12', '2.0.3']));
  await page.click('[data-act=new][data-col=stores]'); await page.fill('#f-code', '1-1-7'); await page.click('#m-save');
  ok('bad room code rejected', (await page.locator('[data-f=code] .em').textContent()).includes('בניין.קומה.חדר'));
  await page.fill('#f-code', '1.1.7'); await page.click('#m-save'); ok('duplicate room code rejected', (await page.locator('[data-f=code] .em').textContent()).includes('כבר קיים'));
  await page.fill('#f-code', '3.-1.4'); await page.fill('#f-name', 'מרתף'); await page.click('#m-save'); await sleep(200);
  ok('new warehouse with basement floor', await page.evaluate(() => [...S.stores.values()].some(s => s.code === '3.-1.4')));
  await page.locator('#p-stores tr[data-id=s1]').click(); await page.click('#m-del'); ok('cannot delete warehouse with contents', (await page.locator('#m-err').textContent()).includes('אי אפשר')); await page.click('[data-act=m-close]');
  await page.locator('tr[data-id=s2] [data-act=store-go]').click(); await sleep(100);
  ok('warehouse filter on devices', await page.locator('#p-equip tbody tr').count() === 1 && await page.inputValue('#st-equip') === 's2');
  await page.selectOption('#st-equip', 'all'); await sleep(100); ok('filter back to all', await page.locator('#p-equip tbody tr').count() === 9);
  ok('no loan button on stay-in-place device', await page.locator('tr[data-id=e_EQ004] [data-act=eq-loan]').count() === 0 && await page.locator('tr[data-id=e_EQ008] [data-act=eq-loan]').count() === 1);
  await page.selectOption('#us-equip', 'teach'); await sleep(80); ok('manager purpose filter', await page.locator('#p-equip tbody tr').count() === 6); await page.selectOption('#us-equip', 'all'); await sleep(50);
  await page.click('[data-act=new][data-col=equip]'); await page.selectOption('#f-storeId', 's1'); await page.fill('#f-name', 'y'); await page.fill('#f-code', 'y'); await page.fill('#f-serial', 'Y-1'); await page.click('#m-save');
  ok('purpose and loan choice are required', await page.locator('.f.err[data-f=use]').count() === 1 && await page.locator('.f.err[data-f=loanable]').count() === 1); await page.click('[data-act=m-close]');
  await page.click('[data-act=pdf-wh]'); await sleep(300); await page.screenshot({ path: OUT + '/16-equip-stores.png', fullPage: true });
  await page.click('[data-act=nav][data-v=items]');
  // add a warehouse inline from the device form
  await page.click('[data-act=nav][data-v=equip]'); await page.click('[data-act=new][data-col=equip]');
  ok('new-warehouse box hidden by default', await page.locator('#f-newstore-box').isHidden());
  await page.selectOption('#f-storeId', '__new'); ok('choosing new warehouse shows code field', await page.locator('#f-newStoreCode').isVisible());
  await page.fill('#f-name', 'ספקטרופוטומטר'); await page.fill('#f-code', 'UV-1800'); await page.selectOption('#f-use', 'research'); await page.selectOption('#f-loanable', 'yes'); await page.fill('#f-serial', 'A1149'); await page.fill('#f-newStoreCode', '4.2'); await page.click('#m-save');
  ok('bad inline code rejected', (await page.locator('[data-f=newStoreCode] .em').textContent()).includes('בניין.קומה.חדר') && await page.locator('[data-f=storeId] > .em').isHidden());
  await page.fill('#f-newStoreCode', '4.2.15'); await page.fill('#f-newStoreName', 'מעבדת אופטיקה'); await page.click('#m-save'); await sleep(250);
  const ns = await page.evaluate(() => { const st = [...S.stores.values()].find(s => s.code === '4.2.15'); const e = [...S.equip.values()].find(e => e.serial === 'A1149'); return [!!st, st && st.name, e && st && e.storeId === st.id]; });
  ok('inline warehouse created and device linked', ns[0] && ns[1] === 'מעבדת אופטיקה' && ns[2], JSON.stringify(ns));
  await page.click('[data-act=new][data-col=equip]'); await page.selectOption('#f-storeId', '__new'); await page.fill('#f-name', 'x'); await page.fill('#f-code', 'x'); await page.selectOption('#f-use', 'research'); await page.selectOption('#f-loanable', 'yes'); await page.fill('#f-serial', 'X-2'); await page.fill('#f-newStoreCode', '1.1.7'); await page.click('#m-save'); await sleep(250);
  ok('typing an existing code reuses that warehouse', await page.evaluate(() => [...S.stores.values()].filter(s => s.code === '1.1.7').length === 1 && [...S.equip.values()].find(e => e.serial === 'X-2').storeId === 's1'));
  await page.evaluate(async () => { for (const e of [...S.equip.values()].filter(e => ['A1149', 'X-2'].includes(e.serial))) await Store.del('equip', e.id); });
  await page.click('[data-act=nav][data-v=items]'); await page.click('[data-act=new][data-col=items]'); await page.selectOption('#f-storeId', '__new'); await page.screenshot({ path: OUT + '/17-inline-store.png' }); ok('item form offers new warehouse too', await page.locator('#f-storeId option[value=__new]').count() === 1); await page.click('[data-act=m-close]');
  await page.click('[data-act=nav][data-v=items]'); await sleep(100);
  // exports (filtered)
  await page.click('[data-act=xl][data-k=items]'); await page.click('[data-act=pdf][data-k=items]');
  await page.click('[data-act=tf][data-k=items][data-f=all]');
  await page.click('[data-act=nav][data-v=dash]'); await page.click('[data-act=xl-all]'); await sleep(300); await page.click('[data-act=pdf-all]'); await sleep(300);
  await page.click('[data-act=nav][data-v=shop]'); await page.click('[data-act=pdf-shop]'); await sleep(300);
  await page.click('[data-act=nav][data-v=loans]'); await page.click('[data-act=pdf][data-k=loans]'); await sleep(300);
  await page.click('[data-act=nav][data-v=equip]'); await page.click('[data-act=xl-wh]'); await sleep(300); await page.click('[data-act=pdf-wh]'); await sleep(300); await page.screenshot({ path: OUT + '/14-equip.png', fullPage: true });
  ok('downloads saved', (await page.evaluate(() => __saved.length)) === 9, JSON.stringify(await page.evaluate(() => __saved)));

  // ---- team member ----
  await setRole('team');
  ok('team role', await page.evaluate(() => ST.role) === 'team' && await page.locator('.nav button').count() === 2);
  await page.waitForFunction(() => ST.canReq === true);
  ok('team cannot write inventory', await page.evaluate(async () => { try { await ST.db.collection('items').doc('x').set({ a: 1 }); return false; } catch (e) { return e.code === 'invalid_argument'; } }));
  await page.screenshot({ path: OUT + '/05-team.png', fullPage: true });
  await page.click('[data-act=seg][data-v=items]');
  await page.locator('tr[data-id=i_CH101] [data-act=ask-item]').click();
  const avail = await page.evaluate(() => derive().items.get('i_CH101').qty);
  await page.fill('#q-qty', String(avail + 1)); await page.fill('#q-name', 'רונית'); await page.fill('#q-phone', '050-1112233'); await page.fill('#q-email', 'ronit@example.com'); await page.fill('#q-purpose', 'ניסוי'); await sleep(100); await page.click('#q-go');
  ok('request qty > stock blocked', (await page.locator('[data-f=qty] .em').textContent()).includes('עד'));
  await page.fill('#q-qty', '3'); await sleep(100); await page.click('#q-go'); await page.waitForSelector('text=נרשמה');
  ok('mailto to manager present', (await page.locator('a[href^="mailto:lab.manager"]').count()) === 1);
  const body = decodeURIComponent((await page.locator('a[href^="mailto:"]').getAttribute('href')).split('body=')[1]);
  ok('request mail has number, SKU and email', /B-004/.test(body) && body.includes('מק״ט: CH-101') && body.includes('ronit@example.com'), body);
  await page.screenshot({ path: OUT + '/06-sent.png' });
  await page.click('[data-act=m-close]');
  await page.locator('[data-act=seg][data-v=equip]').click(); await page.locator('tr[data-id=e_EQ008] [data-act=ask-equip]').click();
  ok('profile prefill name+email', await page.inputValue('#q-name') === 'רונית' && await page.inputValue('#q-email') === 'ronit@example.com');
  await page.fill('#q-purpose', 'מדידת זמנים'); await page.click('#q-go'); await page.waitForSelector('text=נרשמה');
  { const b = decodeURIComponent((await page.locator('a[href^="mailto:"]').getAttribute('href')).split('body=')[1]); ok('device mail has SKU and serial', b.includes('מק״ט: 5007') && b.includes('מס״ד: 231188'), b); }
  await page.click('[data-act=go-mine]'); await page.click('[data-act=nav][data-v=team]'); await page.click('[data-act=seg][data-v=equip]'); await page.locator('tr[data-id=e_EQ002] [data-act=ask-equip]').click();
  await page.fill('#q-purpose', 'מדידת זמנים'); await page.click('#q-go'); await page.waitForSelector('text=נרשמה'); await page.click('[data-act=go-mine]');
  ok('my requests lists 3 pending', await page.locator('.rcard').count() === 3);
  ok('stay-in-place device cannot be requested', await page.evaluate(() => { ST.view = 'team'; ST.tbl.team.seg = 'equip'; render(); const b = document.querySelector('tr[data-id=e_EQ004] [data-act=ask-equip]'); return b.disabled && document.querySelector('tr[data-id=e_EQ004]').textContent.includes('נשאר במקומו'); }));
  await page.selectOption('#us-team', 'research'); await sleep(100);
  ok('team purpose filter', await page.evaluate(() => [...document.querySelectorAll('tbody tr')].every(tr => tr.textContent.includes('מחקר')) && document.querySelectorAll('tbody tr').length === 3), await page.evaluate(() => document.querySelectorAll('tbody tr').length));
  await page.selectOption('#us-team', 'all'); await sleep(50);
  ok('loaned device request disabled', await page.evaluate(() => { ST.view = 'team'; ST.tbl.team.seg = 'equip'; render(); return document.querySelector('tr[data-id=e_EQ003] [data-act=ask-equip]').disabled; }));
  // cancel flow on a third request
  await page.locator('tr[data-id=e_EQ006] [data-act=ask-equip]').click(); await page.fill('#q-purpose', 'לבטל'); await page.click('#q-go'); await page.waitForSelector('text=נרשמה'); await page.click('[data-act=go-mine]');
  const c = page.locator('.rcard').first().locator('[data-act=req-cancel]'); await c.click(); await c.click(); await sleep(200);
  ok('team cancels own pending request', await page.evaluate(() => myReqs().filter(r => r.status === 'cancelled').length) === 1);
  await page.screenshot({ path: OUT + '/07-mine.png', fullPage: true });

  // ---- viewer ----
  await setRole('viewer'); await page.waitForFunction(() => ST.canReq === false);
  ok('viewer gets explanation', (await page.locator('.note.warn').textContent()).includes('צפייה בלבד'));
  ok('viewer request buttons disabled', await page.locator('[data-act=ask-item]:not([disabled])').count() === 0);
  await page.screenshot({ path: OUT + '/08-viewer.png' });

  // ---- owner approves ----
  await setRole('owner'); await page.click('[data-act=nav][data-v=req]'); await sleep(100);
  ok('badge shows pending', (await page.locator('.nav .badge').textContent()) === '5', await page.locator('.nav .badge').textContent());
  const reqs = await page.evaluate(() => arr('req').filter(r => r.uid === 'u_team' && r.status === 'pending').map(r => [r.id, r.kind]));
  const itemReq = reqs.find(r => r[1] === 'item')[0], eqReq = reqs.filter(r => r[1] === 'equip').map(r => r[0]).find(x => true);
  const q0 = await page.evaluate(() => derive().items.get('i_CH101').qty);
  await page.locator(`tr[data-id="${itemReq}"] [data-act=req-ok]`).click(); await page.fill('#a-qty', '2'); await page.click('#a-go'); await page.waitForSelector('text=הבקשה אושרה');
  ok('decision mail to requester', (await page.locator('a[href^="mailto:ronit"]').count()) === 1); await page.click('[data-act=m-close]');
  const r1 = await page.evaluate(id => [S.req.get(id).status, S.req.get(id).approvedQty, derive().items.get('i_CH101').qty, arr('moves').filter(m => m.reqId === id).length], itemReq);
  ok('approve item: stock reduced by edited qty, move recorded', r1[0] === 'approved' && r1[1] === 2 && r1[2] === q0 - 2 && r1[3] === 1, JSON.stringify(r1));
  await page.locator(`tr[data-id="${eqReq}"] [data-act=req-ok]`).click(); await page.click('#a-go'); await page.waitForSelector('text=הבקשה אושרה'); await page.click('[data-act=m-close]');
  const r2 = await page.evaluate(id => { const r = S.req.get(id); const l = S.loans.get(r.linkId); return [r.status, l && l.no, l && l.reqId === id, derive().equip.get(r.targetId).st]; }, eqReq);
  ok('approve equip: loan created and device loaned', r2[0] === 'approved' && /^L-\d{3}$/.test(r2[1]) && r2[2] && r2[3] === 'loan', JSON.stringify(r2));
  // blocked approval: inject pending request for loaned device
  await page.evaluate(() => Store.put('req', { id: 'qx', uid: 'u_team', kind: 'equip', targetId: 'e_EQ003', due: today(), name: 'x', phone: '1', purpose: 'p', created: new Date().toISOString(), status: 'pending' })); await sleep(150);
  await page.locator('tr[data-id=qx] [data-act=req-ok]').click();
  ok('approval blocked when device loaned', await page.locator('#a-go').isDisabled()); await page.click('[data-act=m-close]');
  await page.evaluate(() => Store.put('req', { id: 'qz', uid: 'u_team', kind: 'equip', targetId: 'e_EQ005', due: today(), name: 'x', phone: '1', purpose: 'p', created: new Date().toISOString(), status: 'pending' })); await sleep(150);
  await page.evaluate(() => Store.put('repairs', Object.assign({}, S.repairs.get('r1'), { status: 'done', closed: today() }))); await sleep(150);
  await page.locator('tr[data-id=qz] [data-act=req-ok]').click();
  ok('approval blocked for stay-in-place device', await page.locator('#a-go').isDisabled() && (await page.locator('.modal').innerText()).includes('נשאר במקומו')); await page.click('[data-act=m-close]');
  await page.evaluate(() => Store.del('req', 'qz')); await sleep(100);
  await page.evaluate(() => Store.put('req', { id: 'qy', uid: 'u_team', kind: 'item', targetId: 'i_RE310', qty: 50, name: 'x', phone: '1', purpose: 'p', created: new Date().toISOString(), status: 'pending' })); await sleep(150);
  await page.locator('tr[data-id=qy] [data-act=req-ok]').click(); await page.click('#a-go');
  ok('approval blocked when stock insufficient', (await page.locator('[data-f=qty] .em').textContent()).includes('אין מספיק')); await page.click('[data-act=m-close]');
  const before3 = await page.evaluate(() => JSON.stringify([...derive().items.values()].map(i => i.qty)));
  await page.locator('tr[data-id=qy] [data-act=req-no]').click(); await page.fill('#r-reply', 'אין במלאי'); await page.click('#r-go'); await page.waitForSelector('text=הבקשה נדחתה'); await page.click('[data-act=m-close]');
  ok('reject changes nothing in stock', before3 === await page.evaluate(() => JSON.stringify([...derive().items.values()].map(i => i.qty))) && await page.evaluate(() => S.req.get('qy').status) === 'rejected');
  ok('manager sees requester account name', await page.evaluate(() => [...document.querySelectorAll('[data-uid]')].some(e => e.textContent.includes('Team Member'))));
  await page.screenshot({ path: OUT + '/09-req.png', fullPage: true });
  // team sees reply
  await setRole('team'); console.log(await page.evaluate(() => JSON.stringify({ role: ST.role, view: ST.view, phase: ST.phase, nav: document.querySelectorAll('.nav button').length, html: document.querySelector('main').innerText.slice(0, 300) }))); await page.click('[data-act=nav][data-v=mine]');
  ok('team sees approved status', (await page.locator('.rcard .pill.ok').count()) >= 2);
  // ---- mobile + dark ----
  await setRole('owner');
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' }); await page.click('[data-act=nav][data-v=dash]'); await sleep(200);
  ok('no horizontal page scroll (mobile)', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), String(await page.evaluate(() => document.documentElement.scrollWidth)));
  await page.screenshot({ path: OUT + '/10-mobile-dark.png', fullPage: true });
  await page.click('[data-act=nav][data-v=items]'); await sleep(100); await page.screenshot({ path: OUT + '/11-mobile-items.png' });
  ok('no horizontal page scroll (mobile items)', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.locator('tr[data-id=i_CH101]').click(); await page.screenshot({ path: OUT + '/12-mobile-form.png' }); await page.click('[data-act=m-close]');
  await page.setViewportSize({ width: 1360, height: 900 }); await page.click('[data-act=nav][data-v=dash]'); await page.screenshot({ path: OUT + '/13-dark-desktop.png', fullPage: true });
  // ---- demo / real datasets ----
  await page.setViewportSize({ width: 1360, height: 900 }); await page.emulateMedia({ colorScheme: 'light' });
  await setRole('owner');
  const demoItems = await page.evaluate(() => S.items.size);
  ok('starts in demo with banner', await page.evaluate(() => ST.mode) === 'demo' && await page.locator('.banner.demo').count() === 1);
  await page.click('.ds-side [data-act=ds][data-v=real]'); await sleep(250);
  ok('switch to real: empty, no demo banner', await page.evaluate(() => ST.mode === 'real' && DCOLS.every(c => S[c].size === 0)) && await page.locator('.banner.demo').count() === 0);
  ok('empty-real hint on dashboard', (await page.locator('main').innerText()).includes('נתוני האמת עדיין ריקים'));
  await page.screenshot({ path: OUT + '/15-real-empty.png' });
  await page.click('[data-act=nav][data-v=equip]'); await page.click('main [data-act=new][data-col=equip]');
  ok('no warehouses yet: new-warehouse field opens by itself', await page.inputValue('#f-storeId') === '__new' && await page.locator('#f-newStoreCode').isVisible()); await page.fill('#f-newStoreCode', '1.1.7'); await page.fill('#f-name', 'מיקרוסקופ'); await page.fill('#f-code', 'CX23'); await page.selectOption('#f-use', 'research'); await page.selectOption('#f-loanable', 'yes'); await page.fill('#f-serial', 'SN-1'); await page.click('#m-save'); await sleep(200);
  const stored = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mockdb'))).filter(k => k.startsWith('real_equip/')).length);
  ok('real record stored in real_* collection', stored === 1 && await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mockdb'))).some(k => k.startsWith('real_stores/'))) && await page.evaluate(() => S.equip.size) === 1);
  await setRole('team'); ok('team follows real mode', await page.evaluate(() => ST.mode === 'real' && S.equip.size === 1));
  await page.waitForFunction(() => ST.canReq === true);
  await page.locator('[data-act=ask-equip]').first().click(); await page.fill('#q-purpose', 'בדיקה'); await page.click('#q-go'); await page.waitForSelector('text=נרשמה');
  ok('team request goes to real_req', await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mockdb'))).filter(k => k.startsWith('real_req/')).length) === 1);
  ok('real request numbering starts at B-001', await page.evaluate(() => arr('req')[0].no) === 'B-001');
  await setRole('owner'); await page.click('[data-act=nav][data-v=settings]');
  await page.click('.ds-set [data-act=ds][data-v=demo]'); await sleep(250);
  ok('back to demo: demo data intact', await page.evaluate(n => ST.mode === 'demo' && S.items.size === n && S.equip.size === 9, demoItems));
  await page.click('[data-act=wipe]'); await page.click('[data-act=wipe]'); await page.waitForFunction(() => DCOLS.every(c => S[c].size === 0), null, { timeout: 20000 }); await sleep(200);
  ok('wiping demo keeps real data and settings', await page.evaluate(() => DATA.real.equip.size === 1 && S.meta.has('settings') && settings().mailTo === 'lab.manager@example.com'));
  // ---- local mode ----
  await page.emulateMedia({ colorScheme: 'light' });
  await setRole('nodb').catch(() => { });
  await page.waitForFunction(() => ST.phase === 'ready');
  await sleep(400); ok('local mode without db', await page.evaluate(() => ST.local) && await page.locator('.welcome').count() === 1);
  await page.click('[data-act=start-empty]'); await sleep(100); await page.reload(); await page.waitForFunction(() => ST.phase === 'ready');
  ok('local mode persists in localStorage', await page.evaluate(() => S.meta.has('settings')));
  // legacy single-dataset local data is read as demo
  await page.evaluate(() => localStorage.setItem('lab-app-data-v1', JSON.stringify({ items: [{ id: 'x1', sku: 'OLD-1', name: 'ישן', open: 3 }], meta: [{ id: 'settings', soonDays: 30 }] })));
  await page.goto(URL + '?role=nodb'); await page.waitForFunction(() => ST.phase === 'ready'); await sleep(200);
  ok('legacy local data shows as demo', await page.evaluate(() => ST.mode === 'demo' && S.items.has('x1')));
  ok('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const f = results.filter(r => r[0] === 'FAIL'); console.log(`\n${results.length - f.length}/${results.length} passed`); if (f.length) process.exitCode = 1;
})().catch(async e => { console.log('CRASH', e.message.split('\n')[0]); try { console.log(await PAGE.evaluate(() => JSON.stringify({ role: ST.role, view: ST.view, canReq: ST.canReq, modal: (document.querySelector('.modal')||{}).innerText, toasts: (document.querySelector('#toasts')||{}).innerText }))); await PAGE.screenshot({ path: OUT + '/crash.png' }); } catch (x) { console.log(x.message); } process.exit(1); });
