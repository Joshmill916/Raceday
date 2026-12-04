// Driven cheers (2026-12-01).
// 1. Rules: cheers/<pid>/<uid> = {n, at} only for your own anonymous uid, only while the card exists,
//    n up by exactly 1, at = server time, 6+ hours after the last; removable only after the card is gone.
// 2. Public page (/d/): a visitor sees "Cheer for <first name>" + the total; one tap signs in
//    anonymously (REST) and writes {n, at}; once a day ("You cheered today", back the next day on the
//    same account, n: 2); old plain-number entries count as one; the driver's own page shows the
//    total, no button; a refused write puts the count back.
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
  const w = c && c.$uid && c.$uid['.write'] || '', v = c && c.$uid && c.$uid['.validate'] || '';
  check('a cheer needs a signed-in account writing its own uid', /auth != null/.test(w) && /auth\.uid === \$uid/.test(w), w);
  check('a cheerer can never remove their cheers', /newData\.exists\(\)/.test(w), w);
  check('only a driver whose card exists can be cheered', /root\.child\('profiles'\)\.child\(\$pid\)\.child\('card'\)\.exists\(\)/.test(w), w);
  check('again only 6 hours after the last one (21600000 ms)', /now - data\.child\('at'\)\.val\(\) >= 21600000/.test(w), w);
  check('the count goes up by exactly one, stamped with server time', /newData\.child\('at'\)\.val\(\) === now/.test(v) && /newData\.child\('n'\)\.val\(\) === 1/.test(v) && /data\.child\('n'\)\.val\(\) \+ 1/.test(v), v);
  check('nothing else can be stored on a cheer', c && c.$uid.$other && c.$uid.$other['.validate'] === false);
  const pw = c && c['.write'] || '';
  check('the list can be removed only once the card is gone', /^!newData\.exists\(\) && !root\.child\('profiles'\)\.child\(\$pid\)\.child\('card'\)\.exists\(\)$/.test(pw), pw);
  const dsrc = fs.readFileSync(path.join(ROOT, 'd/index.html'), 'utf8');
  check('the page waits the same 6 hours as the rules', /var CHEER_GAP = 6 \* 3600000;/.test(dsrc));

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
  // A stand-in database + auth that act like the rules above. One first-version entry (a plain number).
  const H6 = 6 * 3600000;
  let cheers = { anonOld1: 1000, anonOld2: { n: 3, at: 2000 } }, signUps = 0, refreshes = 0, puts = [];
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
    if (p === '/cheers/' + PID + '.json') return json(Object.keys(cheers).length ? cheers : null);
    const m = /^\/cheers\/([^/]+)\/([^/]+)\.json$/.exec(p);
    if (m && r.request().method() === 'GET') return json(cheers[m[2]] == null ? null : cheers[m[2]]);
    if (m && r.request().method() === 'PUT') {
      const body = JSON.parse(r.request().postData()), auth = url.searchParams.get('auth'), old = cheers[m[2]];
      puts.push({ pid: m[1], uid: m[2], body, auth });
      const ok = auth === 'tok-' + m[2] && (old == null || (typeof old === 'object' && Date.now() - old.at >= H6))
        && body.at && body.at['.sv'] === 'timestamp' && body.n === (old == null ? 1 : old.n + 1);
      if (!ok) return r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Permission denied"}' });
      cheers[m[2]] = { n: body.n, at: Date.now() }; return json(cheers[m[2]]);
    }
    return json(null);
  });
  const countText = () => pub.evaluate(() => document.getElementById('cheerCount').textContent.trim());
  const btn = () => pub.evaluate(() => { const b = document.getElementById('cheerBtn'); return { t: b.textContent.trim(), off: b.disabled }; });
  await pub.goto(base + 'd/?' + CODE, { waitUntil: 'domcontentloaded' });
  await pub.waitForSelector('#cheerBtn'); await pub.waitForFunction(() => /cheer/i.test(document.getElementById('cheerCount').textContent));
  check('a visitor sees "Cheer for Casey"', (await btn()).t.toLowerCase() === 'cheer for casey', (await btn()).t);
  check('the total counts every cheer, old entries too (1 + 3 = 4 cheers)', /^4 cheers$/i.test(await countText()), await countText());
  check('Share is still there', /share this driver/i.test(await pub.innerText('#shareBtn')));
  const fbUrl = await pub.evaluate(() => { let u = null; const o = window.open; window.open = x => { u = x; return null; }; document.querySelector('button.fb').click(); window.open = o; return u; });
  check('the public page has a Facebook button that opens Facebook share with the picture link', fbUrl === 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent('https://raceday-d32dd.web.app/d/CASEY047'), fbUrl);
  await pub.click('#cheerBtn');
  await pub.waitForFunction(() => /you cheered today/i.test(document.getElementById('cheerBtn').textContent)); await pub.waitForTimeout(150);
  check('one tap signs in anonymously once', signUps === 1, 'signUps=' + signUps);
  let put = puts[0] || {};
  check('…and writes cheers/<driver>/<own uid> = {n: 1, at: server time}', put.pid === PID && put.uid === 'anonNew' && put.body.n === 1 && put.body.at['.sv'] === 'timestamp' && put.auth === 'tok-anonNew', JSON.stringify(put));
  check('the total goes up to 5, with "cheer again tomorrow"', /^5 cheers · cheer again tomorrow$/i.test(await countText()), await countText());
  check('the button says "You cheered today" and is off', (await btn()).off);
  await pub.evaluate(() => cheer()); await pub.waitForTimeout(150);
  check('a second cheer the same day does nothing', puts.length === 1, 'puts=' + puts.length);
  // Local list cleared: the server entry still shows today's cheer.
  await pub.evaluate(() => localStorage.removeItem('dv_cheered2'));
  await pub.reload({ waitUntil: 'domcontentloaded' }); await pub.waitForSelector('#cheerBtn');
  await pub.waitForFunction(() => /you cheered today/i.test(document.getElementById('cheerBtn').textContent));
  check('after a reload it still says "You cheered today" (its own entry says so)', true);
  // The next day.
  cheers.anonNew.at = Date.now() - 25 * 3600000;
  await pub.evaluate(() => { const o = JSON.parse(localStorage.getItem('dv_cheered2')); o.prof_casey047abc = Date.now() - 25 * 3600000; localStorage.setItem('dv_cheered2', JSON.stringify(o)); });
  await pub.reload({ waitUntil: 'domcontentloaded' }); await pub.waitForSelector('#cheerBtn'); await pub.waitForTimeout(200);
  check('the next day the button is back', /^cheer for casey$/i.test((await btn()).t) && !(await btn()).off, JSON.stringify(await btn()));
  await pub.click('#cheerBtn');
  await pub.waitForFunction(() => /you cheered today/i.test(document.getElementById('cheerBtn').textContent)); await pub.waitForTimeout(150);
  put = puts[puts.length - 1] || {};
  check('…a second day reuses the same account (no new sign-up) and writes n: 2', signUps === 1 && refreshes >= 1 && put.uid === 'anonNew' && put.body.n === 2 && cheers.anonNew.n === 2, JSON.stringify({ signUps, refreshes, put }));
  check('…and the total is 6', /^6 cheers/i.test(await countText()), await countText());
  check('the page never shows who cheered', !/anon/i.test(await pub.innerText('body')));

  // The driver's own page: total, no button, no "tomorrow".
  await pub.evaluate(() => localStorage.setItem('profiles_v1', JSON.stringify({ profileId: 'prof_casey047abc', shortCode: 'CASEY047', driver: { name: 'Casey Rivera' } })));
  await pub.reload({ waitUntil: 'domcontentloaded' }); await pub.waitForSelector('#shareBtn');
  await pub.waitForFunction(() => /cheer/i.test(document.getElementById('cheerCount').textContent));
  check('the driver sees no cheer button on their own page', !(await pub.$('#cheerBtn')));
  check('…but sees the total', /^6 cheers$/i.test(await countText()), await countText());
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
    if (p === '/cheers/' + PID + '.json') return json({ a: { n: 1, at: 1 }, b: { n: 1, at: 1 }, c: { n: 1, at: 1 } });
    if (r.request().method() === 'PUT') return r.fulfill({ status: 401, body: '{}' });
    return json(null);
  });
  await p2.goto(base + 'd/?' + CODE, { waitUntil: 'domcontentloaded' });
  await p2.waitForSelector('#cheerBtn'); await p2.waitForFunction(() => /3 cheers/i.test(document.getElementById('cheerCount').textContent));
  await p2.click('#cheerBtn'); await p2.waitForTimeout(400);
  check('a refused cheer says so and puts the button back', await p2.evaluate(() => !document.getElementById('cheerBtn').disabled && /cheer for casey/i.test(document.getElementById('cheerBtn').textContent) && /couldn't send/i.test(document.getElementById('cheerCount').textContent)));
  check('…and the phone does not remember it', await p2.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('dv_cheered2') || '{}')).length === 0));
  await ctx2.close();

  console.log('\n=== 3. Driven Home ===');
  const dctx = await browser.newContext({ viewport: { width: 400, height: 900 } });
  const page = await dctx.newPage();
  page.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  page.on('dialog', d => d.accept());
  await page.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await page.addInitScript(() => {
    navigator.share = d => { window.__shared = d; return window.__shareCancel ? Promise.reject(new Error('AbortError')) : Promise.resolve(); };
    // Count share taps like the live app would (sendUsage is off on localhost without this).
    localStorage.setItem('rd_count_local', '1'); window.__beacons = [];
    navigator.sendBeacon = (u, b) => { window.__beacons.push(JSON.parse(b)); return true; };
  });
  await page.goto(base + 'driven/index.html', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(300);
  await page.evaluate(() => {
    localStorage.clear(); $id('obName').value = 'Casey Rivera'; completeOnboarding();
    window.__db = { 'cheers/prof_casey047abc': { u1: 1000, u2: { n: 1, at: 2000 }, u3: { n: 1, at: 3000 } } }; window.__removes = [];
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
  await page.evaluate(() => { window.__db['cheers/prof_casey047abc'].u3 = { n: 2, at: 9000 }; window.__db['cheers/prof_casey047abc'].u4 = { n: 1, at: 9500 }; return pullCheers(); });
  const home2 = await page.evaluate(() => $id('cheersHome').innerText);
  check('two more cheers (one a repeat fan) show 5 and "2 NEW"', /5/.test(home2) && /2 NEW/.test(home2) && /2 new cheers since you last looked/i.test(home2), home2);
  await page.evaluate(() => { nav('card'); nav('home'); });
  check('"NEW" stays while Driven is open', /2 NEW/.test(await page.evaluate(() => $id('cheersHome').innerText)));
  check('this phone remembers the total it has seen', await page.evaluate(() => JSON.parse(localStorage.getItem('dv_cheer_total_seen')).prof_casey047abc === 5));
  // Next open: nothing new since.
  await page.evaluate(() => { CHEERS = { pid: '', n: 0, fresh: 0, loaded: false }; return pullCheers(); });
  check('the next open shows no "NEW"', !/NEW/.test(await page.evaluate(() => $id('cheersHome').innerText)));
  await page.evaluate(() => { window.__db['cheers/prof_casey047abc'] = null; CHEERS = { pid: '', n: 0, fresh: 0, loaded: false }; return pullCheers(); });
  check('no cheers yet: Home says how to get some', /share your page/i.test(await page.evaluate(() => $id('cheersHome').innerText)));
  await page.evaluate(() => { P.publishedAt = null; nav('home'); });
  check('a card that is not live shows no cheers box', (await page.evaluate(() => $id('cheersHome').innerText)).trim() === '');
  await page.evaluate(() => { P.publishedAt = Date.now(); sharePublicPage(); });
  const sh = await page.evaluate(() => window.__shared);
  // Home has ONE Share (+ Facebook) at the top; the cheers box asks in words only. Every tap is counted.
  await page.evaluate(() => { window.__db['cheers/prof_casey047abc'] = { u1: { n: 1, at: 1 } }; CHEERS = { pid: '', n: 0, fresh: 0, loaded: false }; nav('home'); localStorage.setItem('rd_count_local', '1'); return pullCheers(); });
  check('the cheers box asks for a share but has no buttons of its own', await page.evaluate(() => !$id('cheersHome').querySelector('.cheer-card button') && !/share/i.test([...$id('cheersHome').querySelectorAll('button')].map(b => b.textContent).join(' ')) && /1 new cheer since you last looked\. Share again/i.test($id('cheersHome').innerText)), await page.evaluate(() => $id('cheersHome').innerText));
  check('Home has exactly one Share and one Facebook button', await page.evaluate(() => [...$id('page-home').querySelectorAll('button')].filter(b => /share my page/i.test(b.textContent)).length === 1 && $id('page-home').querySelectorAll('button.btn-fb').length === 1));
  await page.evaluate(() => { window.__beacons = []; [...$id('page-home').querySelectorAll('button')].find(b => /share my page/i.test(b.textContent)).click(); });
  await page.waitForTimeout(100);
  let bc = await page.evaluate(() => window.__beacons);
  check('a share from Home is counted as driven-share share:home:shared', bc.length === 1 && bc[0].event === 'driven-share' && /share:home:shared/.test(bc[0].features) && bc[0].track === 'DRIVEN', JSON.stringify(bc));
  check('the share row carries no name, code or link', !/Casey|CASEY047|prof_/.test(JSON.stringify(bc)), JSON.stringify(bc));
  await page.evaluate(() => { window.__beacons = []; window.__shareCancel = true; sharePublicPage('home'); });
  await page.waitForTimeout(100);
  bc = await page.evaluate(() => window.__beacons);
  check('a cancelled share is counted as cancelled', bc.length === 1 && /share:home:cancelled/.test(bc[0].features), JSON.stringify(bc));
  await page.evaluate(() => { window.__shareCancel = false; window.__beacons = []; });
  const fb = await page.evaluate(() => { let u = null; const o = window.open; window.open = x => { u = x; return null; }; $id('page-home').querySelector('button.btn-fb').click(); window.open = o; return { u, b: window.__beacons }; });
  await page.waitForTimeout(100);
  const fbB = await page.evaluate(() => window.__beacons);
  check('Home\'s Facebook button opens Facebook share with the picture link, counted as share:home:facebook', fb.u === 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent('https://raceday-d32dd.web.app/d/CASEY047') && fbB.length === 1 && /share:home:facebook/.test(fbB[0].features), JSON.stringify([fb.u, fbB]));
  await page.evaluate(() => { window.__beacons = []; });
  check('Share carries "Tap Cheer to cheer me on"', sh && /Tap Cheer to cheer me on/.test(sh.text) && /\/d\/CASEY047$/.test(sh.url), JSON.stringify(sh));
  const rm = await page.evaluate(() => removePublished(firebase.database(), { profileId: 'prof_casey047abc', shortCode: 'CASEY047' }).then(() => window.__removes));
  check('deleting a card removes its cheers after the card', rm[0] === 'profiles/prof_casey047abc/card' && rm.indexOf('cheers/prof_casey047abc') > 0, JSON.stringify(rm));
  await dctx.close();

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close(); server.close();
  console.log(`\n${fail ? '❌' : '✅'} driven-cheers: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
