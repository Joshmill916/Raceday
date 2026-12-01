// Driven cheers (2026-12-01).
// 1. Rules: cheers/<pid>/<uid> is create-only, only for your own anonymous uid, only while the card
//    exists, stamped with server time; the whole list can be removed only after the card is gone.
// 2. Public page (/d/): a visitor sees "Cheer for <first name>" + the count; one tap signs in
//    anonymously (REST), writes cheers/<pid>/<uid> = {".sv":"timestamp"}, and the count goes up;
//    the phone can't cheer that driver twice; the driver's own page shows the count, no button;
//    a refused write puts the count back.
// 3. Driven Home: the total, and "N NEW" since this phone last looked (the first look marks
//    everything seen, no "38 new" flood); Share carries "Tap Cheer to cheer me on"; deleting a card
//    removes its cheers AFTER the card (the rules only allow it then).
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8861;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};
const PID = 'prof_casey047abc', CODE = 'CASEY047';
(async () => {
  console.log('\n=== 1. Rules ===');
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
  const c = rules.cheers && rules.cheers.$pid;
  check('cheers are public to read', c && c['.read'] === true);
  const w = c && c.$uid && c.$uid['.write'] || '';
  check('a cheer needs a signed-in account writing its own uid', /auth != null/.test(w) && /auth\.uid === \$uid/.test(w), w);
  check('a cheer can only be added, never changed or removed by the cheerer', /!data\.exists\(\)/.test(w) && /newData\.exists\(\)/.test(w), w);
  check('only a driver whose card exists can be cheered', /root\.child\('profiles'\)\.child\(\$pid\)\.child\('card'\)\.exists\(\)/.test(w), w);
  check('a cheer is stamped with server time', /newData\.val\(\) === now/.test(c && c.$uid['.validate'] || ''));
  const pw = c && c['.write'] || '';
  check('the list can be removed only once the card is gone', /^!newData\.exists\(\) && !root\.child\('profiles'\)\.child\(\$pid\)\.child\('card'\)\.exists\(\)$/.test(pw), pw);

  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errors = [];
  const base = `http://localhost:${PORT}/`;

  console.log('\n=== 2. Public page ===');
  // A stand-in database + auth that act like the rules above.
  let cheers = { anonOld1: 1, anonOld2: 2 }, signUps = 0, refreshes = 0, puts = [], refuseWrites = false;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pub = await ctx.newPage();
  pub.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  await pub.route(/gstatic\.com|cloudflareinsights/, r => r.abort());
  await pub.route(/identitytoolkit\.googleapis\.com/, r => { signUps++; r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ localId: 'anonNew', idToken: 'tok-anonNew', refreshToken: 'rt-anonNew' }) }); });
  await pub.route(/securetoken\.googleapis\.com/, r => { refreshes++; const rt = new URLSearchParams(r.request().postData() || '').get('refresh_token') || ''; const uid = rt.replace(/^rt-/, ''); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user_id: uid, id_token: 'tok-' + uid }) }); });
  await pub.route(/firebaseio\.com/, r => {
    const url = new URL(r.request().url()), p = url.pathname, json = v => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (p === '/profiles_short/' + CODE + '.json') return json(PID);
    if (p === '/profiles/' + PID + '/card.json') return json({ name: 'Casey Rivera', num: '47', hometown: 'Delta, OH', updatedAt: 1 });
    if (p === '/cheers/' + PID + '.json') { const v = {}; Object.keys(cheers).forEach(k => { v[k] = url.searchParams.get('shallow') ? true : cheers[k]; }); return json(Object.keys(v).length ? v : null); }
    const m = /^\/cheers\/([^/]+)\/([^/]+)\.json$/.exec(p);
    if (m && r.request().method() === 'PUT') {
      const body = r.request().postData(), auth = url.searchParams.get('auth');
      puts.push({ pid: m[1], uid: m[2], body, auth });
      if (refuseWrites || auth !== 'tok-' + m[2] || m[2] in cheers) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Permission denied"}' });
      cheers[m[2]] = Date.now(); return json(Date.now());
    }
    return json(null);
  });
  await pub.goto(base + 'd/?' + CODE, { waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#cheerBtn'); await pub.waitForFunction(() => /cheer/i.test(document.getElementById('cheerCount').textContent));
  check('a visitor sees "Cheer for Casey"', (await pub.innerText('#cheerBtn')).trim().toLowerCase() === 'cheer for casey', await pub.innerText('#cheerBtn'));
  check('…and the count (2 cheers)', /^2 cheers$/i.test((await pub.innerText('#cheerCount')).trim()), await pub.innerText('#cheerCount'));
  check('Share is still there', /share this driver/i.test(await pub.innerText('#shareBtn')));
  await pub.click('#cheerBtn');
  await pub.waitForFunction(() => /you cheered/i.test(document.getElementById('cheerBtn').textContent));
  await pub.waitForTimeout(150);
  check('one tap signs in anonymously once', signUps === 1, 'signUps=' + signUps);
  const put = puts[0] || {};
  check('…and writes cheers/<driver>/<own uid> with server time', put.pid === PID && put.uid === 'anonNew' && put.body === '{".sv":"timestamp"}' && put.auth === 'tok-anonNew', JSON.stringify(put));
  check('the count goes up to 3', /^3 cheers$/i.test((await pub.innerText('#cheerCount')).trim()), await pub.innerText('#cheerCount'));
  check('the button says "You cheered" and can\'t be tapped again', await pub.evaluate(() => { const b = document.getElementById('cheerBtn'); return b.disabled && /you cheered/i.test(b.textContent); }));
  await pub.evaluate(() => cheer()); await pub.waitForTimeout(150);
  check('a second cheer() does nothing', puts.length === 1, 'puts=' + puts.length);
  check('this phone remembers the cheer', await pub.evaluate(() => JSON.parse(localStorage.getItem('dv_cheered')).indexOf('prof_casey047abc') >= 0));
  // The same browser with its local list cleared: the server list still shows its uid.
  await pub.evaluate(() => localStorage.removeItem('dv_cheered'));
  await pub.reload({ waitUntil: 'domcontentloaded' }); await pub.waitForSelector('#cheerBtn');
  await pub.waitForFunction(() => /you cheered/i.test(document.getElementById('cheerBtn').textContent));
  check('after a reload it still says "You cheered" (its uid is in the list)', true);
  check('the page never shows who cheered', !/anon/i.test(await pub.innerText('body')));

  // The driver's own page: count, no button.
  await pub.evaluate(() => localStorage.setItem('profiles_v1', JSON.stringify({ profileId: 'prof_casey047abc', shortCode: 'CASEY047', driver: { name: 'Casey Rivera' } })));
  await pub.reload({ waitUntil: 'domcontentloaded' }); await pub.waitForSelector('#shareBtn');
  await pub.waitForFunction(() => /cheer/i.test(document.getElementById('cheerCount').textContent));
  check('the driver sees no cheer button on their own page', !(await pub.$('#cheerBtn')));
  check('…but sees the count', /^3 cheers$/i.test((await pub.innerText('#cheerCount')).trim()));
  check('…and "Share my page" is the main button', /share my page/i.test(await pub.innerText('#shareBtn')) && await pub.evaluate(() => document.getElementById('shareBtn').classList.contains('primary')));
  await ctx.close();

  // A new visitor whose write is refused (offline / rules): the count goes back.
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  await p2.route(/gstatic\.com|cloudflareinsights/, r => r.abort());
  await p2.route(/identitytoolkit\.googleapis\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ localId: 'anonB', idToken: 'tok-anonB', refreshToken: 'rt-anonB' }) }));
  await p2.route(/firebaseio\.com/, r => {
    const url = new URL(r.request().url()), p = url.pathname, json = v => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (p === '/profiles_short/' + CODE + '.json') return json(PID);
    if (p === '/profiles/' + PID + '/card.json') return json({ name: 'Casey Rivera', num: '47', updatedAt: 1 });
    if (p === '/cheers/' + PID + '.json') return json({ a: true, b: true, c: true });
    if (r.request().method() === 'PUT') return r.fulfill({ status: 401, body: '{}' });
    return json(null);
  });
  await p2.goto(base + 'd/?' + CODE, { waitUntil: 'domcontentloaded' });
  await p2.waitForSelector('#cheerBtn'); await p2.waitForFunction(() => /3 cheers/i.test(document.getElementById('cheerCount').textContent));
  await p2.click('#cheerBtn'); await p2.waitForTimeout(400);
  check('a refused cheer says so and puts the button back', await p2.evaluate(() => !document.getElementById('cheerBtn').disabled && /cheer for casey/i.test(document.getElementById('cheerBtn').textContent) && /couldn't send/i.test(document.getElementById('cheerCount').textContent)));
  check('…and the phone does not remember it as cheered', await p2.evaluate(() => (JSON.parse(localStorage.getItem('dv_cheered') || '[]')).length === 0));
  await ctx2.close();

  console.log('\n=== 3. Driven Home ===');
  const dctx = await browser.newContext({ viewport: { width: 400, height: 900 } });
  const page = await dctx.newPage();
  page.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  page.on('dialog', d => d.accept());
  await page.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await page.addInitScript(() => { navigator.share = d => { window.__shared = d; return Promise.resolve(); }; });
  await page.goto(base + 'driven/index.html', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(300);
  await page.evaluate(() => {
    localStorage.clear(); $id('obName').value = 'Casey Rivera'; completeOnboarding();
    window.__db = { 'cheers/prof_casey047abc': { u1: 1000, u2: 2000, u3: 3000 } }; window.__removes = [];
    window.firebase = { apps: [{}], database: function () { return { ref: function (p) { return {
      once: () => Promise.resolve({ val: () => (p in window.__db ? window.__db[p] : null) }),
      set: () => Promise.resolve(),
      remove: () => { window.__removes.push(p); delete window.__db[p]; return Promise.resolve(); } }; } }; } };
    window.firebase.database.ServerValue = { TIMESTAMP: 1 };
    P.profileId = 'prof_casey047abc'; P.shortCode = 'CASEY047'; P.publishedAt = Date.now(); localStorage.setItem('profiles_v1', JSON.stringify(P));
    nav('home');
  });
  await page.evaluate(() => pullCheers());
  const home1 = await page.evaluate(() => $id('cheersHome').innerText);
  check('Home shows the total (3)', /3/.test(home1) && /cheers/i.test(home1), home1);
  check('the first look counts nothing as new', !/new/i.test(home1), home1);
  await page.evaluate(() => { window.__db['cheers/prof_casey047abc'].u4 = 4000; window.__db['cheers/prof_casey047abc'].u5 = 5000; return pullCheers(); });
  const home2 = await page.evaluate(() => $id('cheersHome').innerText);
  check('two more cheers show "2 NEW"', /5/.test(home2) && /2 NEW/.test(home2) && /2 people cheered you on since you last looked/i.test(home2), home2);
  await page.evaluate(() => { nav('card'); nav('home'); });
  check('"NEW" stays while Driven is open', /2 NEW/.test(await page.evaluate(() => $id('cheersHome').innerText)));
  check('this phone remembers the newest cheer it has seen', await page.evaluate(() => JSON.parse(localStorage.getItem('dv_cheers_seen')).prof_casey047abc === 5000));
  // Next open: nothing new since.
  await page.evaluate(() => { CHEERS = { pid: '', n: 0, fresh: 0, loaded: false }; return pullCheers(); });
  check('the next open shows no "NEW"', !/NEW/.test(await page.evaluate(() => $id('cheersHome').innerText)));
  await page.evaluate(() => { window.__db['cheers/prof_casey047abc'] = null; CHEERS = { pid: '', n: 0, fresh: 0, loaded: false }; return pullCheers(); });
  check('no cheers yet: Home says how to get some', /share your page/i.test(await page.evaluate(() => $id('cheersHome').innerText)));
  await page.evaluate(() => { P.publishedAt = null; nav('home'); });
  check('a card that is not live shows no cheers box', (await page.evaluate(() => $id('cheersHome').innerText)).trim() === '');
  await page.evaluate(() => { P.publishedAt = Date.now(); sharePublicPage(); });
  const sh = await page.evaluate(() => window.__shared);
  check('Share carries "Tap Cheer to cheer me on"', sh && /Tap Cheer to cheer me on/.test(sh.text) && /\/d\/CASEY047$/.test(sh.url), JSON.stringify(sh));
  const rm = await page.evaluate(() => removePublished(firebase.database(), { profileId: 'prof_casey047abc', shortCode: 'CASEY047' }).then(() => window.__removes));
  check('deleting a card removes its cheers after the card', rm[0] === 'profiles/prof_casey047abc/card' && rm.indexOf('cheers/prof_casey047abc') > 0, JSON.stringify(rm));
  await dctx.close();

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close(); server.close();
  console.log(`\n${fail ? '❌' : '✅'} driven-cheers: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
