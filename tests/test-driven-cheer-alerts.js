// Driven cheer alerts (2026-12-04).
// 1. Rules: pushSubs/<pid>/<sid> = {e, k, a, at} only while the card exists (removable any time),
//    https endpoint, capped sizes, server time, nothing else; never readable by phones. pushState is
//    server-only. The VAPID public key is the same in Driven and the Cloud Function.
// 2. Driven: Home's cheers box offers "Turn on cheer alerts"; one tap asks permission, subscribes and
//    saves this phone for EVERY published driver/ride on it (family + rides too); once on, Home hides
//    the offer and Settings has "Turn off" (removes the entries). Blocked permission says how to fix
//    it. A card that goes live later joins in on the next open (pushSync). iPhone outside the home
//    screen is told to add Driven first (Apple's rule).
// 3. The service worker shows a pushed alert (title, body, tag) for real, delivered by the browser.
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8871;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};
const PID = 'prof_casey047abc', KID = 'prof_kidride0001', RIDE = 'prof_ride2nd0001';

(async () => {
  console.log('\n=== 1. Rules and keys ===');
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
  const ps = rules.pushSubs && rules.pushSubs.$pid, sd = ps && ps.$sid || {};
  check('phones can never read anyone\'s alert entries', ps && ps['.read'] === false);
  check('an entry needs the card to exist, a removal is always allowed', /!newData\.exists\(\) \|\| root\.child\('profiles'\)\.child\(\$pid\)\.child\('card'\)\.exists\(\)/.test(sd['.write'] || ''), sd['.write']);
  check('the entry id is a short hash', /\$sid\.matches\(\/\^\[a-z0-9\]\{12,40\}\$\/\)/.test(sd['.write'] || ''));
  check('server time, an https endpoint, capped sizes, nothing else', /=== now/.test(sd['.validate'] || '') && /\^https/.test(sd.e['.validate']) && /800/.test(sd.e['.validate']) && sd.$other['.validate'] === false);
  check('pushState is server-only', rules.pushState && rules.pushState['.read'] === false && rules.pushState['.write'] === false);
  const dsrc = fs.readFileSync(path.join(ROOT, 'driven/index.html'), 'utf8'), fsrc = fs.readFileSync(path.join(ROOT, 'functions/index.js'), 'utf8');
  const key = (/var VAPID_PUBLIC = '([^']+)'/.exec(dsrc) || [])[1], fkey = (/const VAPID_PUBLIC = '([^']+)'/.exec(fsrc) || [])[1];
  check('Driven and the Cloud Function use the same public key', key && key === fkey);
  check('the private key is a secret, never in the code', /defineSecret\('VAPID_PRIVATE'\)/.test(fsrc) && !/privateKey/i.test(dsrc + fsrc));
  const swsrc = fs.readFileSync(path.join(ROOT, 'driven/sw.js'), 'utf8');
  check('the service worker shows pushes and opens Driven on a tap', /addEventListener\('push'/.test(swsrc) && /addEventListener\('notificationclick'/.test(swsrc));

  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      const t = u.endsWith('.js') ? 'application/javascript' : u.endsWith('.png') ? 'image/png' : u.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/html';
      res.writeHead(200, { 'Content-Type': t }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errors = [];
  const base = `http://localhost:${PORT}/`;

  // A phone: a stand-in database, push service and permission prompt.
  async function phone(opts) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 400, height: 900 } }, opts && opts.ctx));
    const page = await ctx.newPage();
    page.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
    page.on('dialog', d => d.accept());
    await page.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
    await page.addInitScript(perm => {
      window.__perm = perm; window.__asked = 0;
      if (perm !== 'native') {
        let state = 'default';
        window.Notification = function () {};
        Object.defineProperty(window.Notification, 'permission', { get: () => state });
        window.Notification.requestPermission = () => { window.__asked++; state = window.__perm; return Promise.resolve(state); };
        window.PushManager = window.PushManager || function () {};
        const sub = { endpoint: 'https://push.example/abc123', toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BPkey', auth: 'AUkey' } }; }, unsubscribe() { window.__unsub = true; return Promise.resolve(true); } };
        const pm = { _s: null, getSubscription() { return Promise.resolve(this._s); }, subscribe(o) { window.__subOpts = o; this._s = sub; return Promise.resolve(sub); } };
        Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => Promise.resolve({}), ready: Promise.resolve({ pushManager: pm }) } });
      }
    }, (opts && opts.perm) || 'granted');
    await page.goto(base + 'driven/index.html', { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(300);
    await page.evaluate(([PID]) => {
      localStorage.clear(); $id('obName').value = 'Casey Rivera'; completeOnboarding();
      window.__db = { ['cheers/' + PID]: { u1: { n: 2, at: 1 } } }; window.__writes = []; window.__removes = [];
      window.firebase = { apps: [{}], database: function () { return { ref: function (p) { return {
        once: () => Promise.resolve({ val: () => (p in window.__db ? window.__db[p] : null) }),
        set: v => { window.__writes.push({ p, v }); window.__db[p] = v; return Promise.resolve(); },
        remove: () => { window.__removes.push(p); delete window.__db[p]; return Promise.resolve(); } }; } }; } };
      window.firebase.database.ServerValue = { TIMESTAMP: { '.sv': 'timestamp' } };
      P.profileId = PID; P.shortCode = 'CASEY047'; P.publishedAt = Date.now(); localStorage.setItem('profiles_v1', JSON.stringify(P));
      nav('home');
    }, [PID]);
    await page.evaluate(() => pullCheers());
    return { ctx, page };
  }
  const homeText = p => p.evaluate(() => $id('cheersHome').innerText);

  console.log('\n=== 2. Turning alerts on and off ===');
  let { ctx, page } = await phone();
  check('Home offers "Turn on cheer alerts" under the cheers', /turn on cheer alerts/i.test(await homeText(page)) && /at most one an hour, never overnight/i.test(await homeText(page)), await homeText(page));
  // A second ride and a kid on this phone, both live; one unpublished ride that must be left out.
  await page.evaluate(([RIDE, KID]) => {
    localStorage.setItem(RIDES_KEY, JSON.stringify({ primaryId: P.profileId, order: [P.profileId, RIDE, 'prof_notlive0001'], stash: { [RIDE]: { profileId: RIDE, publishedAt: 5 }, prof_notlive0001: { profileId: 'prof_notlive0001' } } }));
    localStorage.setItem(FAMILY_KEY, JSON.stringify({ order: [P.profileId, KID], stash: { [KID]: { p: { profileId: KID, publishedAt: 6 }, acct: null } } }));
  }, [RIDE, KID]);
  await page.evaluate(() => [...$id('cheersHome').querySelectorAll('button')].find(b => /turn on/i.test(b.textContent)).click());
  await page.waitForFunction(() => !!localStorage.getItem('dv_push'), null, { timeout: 5000 }).catch(() => {});
  const w = await page.evaluate(() => window.__writes);
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem('dv_push') || 'null'));
  check('one tap asks permission once', await page.evaluate(() => window.__asked) === 1);
  check('it subscribes with the app\'s own key (user-visible only)', await page.evaluate(() => window.__subOpts && window.__subOpts.userVisibleOnly === true && window.__subOpts.applicationServerKey.length === 65));
  check('this phone is saved for the driver, the other ride and the kid (not the unpublished ride)', st && w.length === 3 && [PID, RIDE, KID].every(id => w.some(x => x.p === 'pushSubs/' + id + '/' + st.sid)) && !w.some(x => /notlive/.test(x.p)), JSON.stringify(w.map(x => x.p)));
  const row = (w[0] || {}).v || {};
  check('each entry holds only the endpoint, keys and server time', row.e === 'https://push.example/abc123' && row.k === 'BPkey' && row.a === 'AUkey' && row.at['.sv'] === 'timestamp' && Object.keys(row).length === 4, JSON.stringify(row));
  check('the entry id is a 24-character hash of the endpoint', /^[a-f0-9]{24}$/.test(st && st.sid || ''));
  check('once on, Home stops offering it', !/turn on cheer alerts/i.test(await homeText(page)), await homeText(page));
  await page.evaluate(() => nav('settings'));
  const set = await page.evaluate(() => $id('page-settings').innerText);
  check('Settings says alerts are on, with a way to turn them off', /cheer alerts are on for this phone/i.test(set) && /turn off cheer alerts/i.test(set));

  console.log('\n=== later opens ===');
  await page.evaluate(() => { window.__writes = []; pushSync(); });
  await page.waitForTimeout(200);
  check('opening again with nothing new writes nothing', (await page.evaluate(() => window.__writes)).length === 0);
  await page.evaluate(() => { const f = JSON.parse(localStorage.getItem(FAMILY_KEY)); f.order.push('prof_newkid00001'); f.stash.prof_newkid00001 = { p: { profileId: 'prof_newkid00001', publishedAt: 9 }, acct: null }; localStorage.setItem(FAMILY_KEY, JSON.stringify(f)); pushSync(); });
  await page.waitForTimeout(300);
  check('a card that went live since joins in on the next open', (await page.evaluate(() => window.__writes)).some(x => /pushSubs\/prof_newkid00001\//.test(x.p)));

  await page.evaluate(() => [...document.querySelectorAll('#page-settings button')].find(b => /turn off cheer alerts/i.test(b.textContent)).click());
  await page.waitForTimeout(300);
  const rem = await page.evaluate(() => window.__removes);
  check('Turn off removes this phone\'s entry for every driver and stops the subscription', [PID, RIDE, KID, 'prof_newkid00001'].every(id => rem.some(p => p.indexOf('pushSubs/' + id + '/') === 0)) && await page.evaluate(() => window.__unsub === true && !localStorage.getItem('dv_push')), JSON.stringify(rem));
  await page.evaluate(() => nav('home'));
  check('…and Home offers it again', /turn on cheer alerts/i.test(await homeText(page)));
  await ctx.close();

  ({ ctx, page } = await phone({ perm: 'denied' }));
  await page.evaluate(() => [...$id('cheersHome').querySelectorAll('button')].find(b => /turn on/i.test(b.textContent)).click());
  await page.waitForTimeout(300);
  check('blocked permission says how to fix it, nothing saved', /blocked for driven/i.test(await homeText(page)) && await page.evaluate(() => !window.__writes.length && !localStorage.getItem('dv_push')), await homeText(page));
  await ctx.close();

  ({ ctx, page } = await phone({ ctx: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' } }));
  const ios = await homeText(page);
  check('iPhone in Safari: add Driven to the home screen first, no button', /put driven on your home screen first/i.test(ios) && await page.evaluate(() => ![...$id('cheersHome').querySelectorAll('button')].some(b => /turn on/i.test(b.textContent))), ios);
  await ctx.close();

  ({ ctx, page } = await phone());
  await page.evaluate(() => { P.publishedAt = null; nav('home'); nav('settings'); });
  check('a card that is not live has no alerts anywhere', !/cheer alerts/i.test(await page.evaluate(() => document.body.innerText)));
  await ctx.close();

  console.log('\n=== 3. A real push, delivered by the browser ===');
  // Notifications need full Chromium (the headless shell refuses them); fall back to skipping.
  const nbrowser = await chromium.launch({ channel: 'chromium' }).catch(() => chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--headless=new'] })).catch(() => browser);
  const rctx = await nbrowser.newContext();
  await rctx.grantPermissions(['notifications'], { origin: base.slice(0, -1) });
  const rp = await rctx.newPage();
  rp.on('pageerror', e => errors.push(e.message));
  await rp.route(/firebaseio\.com|gstatic\.com|cloudflareinsights|script\.google\.com/, r => r.abort());
  await rp.goto(base + 'driven/index.html', { waitUntil: 'load' });
  await rp.evaluate(() => navigator.serviceWorker.ready);
  const canNotify = await rp.evaluate(() => Notification.permission === 'granted');
  const cdp = await rctx.newCDPSession(rp);
  await cdp.send('ServiceWorker.enable');
  let regId = null;
  cdp.on('ServiceWorker.workerRegistrationUpdated', e => { (e.registrations || []).forEach(r => { if (!r.isDeleted) regId = r.registrationId; }); });
  await cdp.send('ServiceWorker.enable'); await rp.waitForTimeout(500);
  if (!regId) { const r = await rp.evaluate(() => navigator.serviceWorker.getRegistration().then(x => !!x)); check('the service worker is registered', r); }
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: base.slice(0, -1), registrationId: String(regId), data: JSON.stringify({ title: '3 new cheers for Casey!', body: '15 cheers so far. Share your page after every race to get more.', url: '/driven/?from=push', tag: 'cheer-' + PID }) }).catch(e => console.log('  (deliverPushMessage:', e.message + ')'));
  await rp.waitForTimeout(800);
  const shown = await rp.evaluate(() => navigator.serviceWorker.ready.then(r => r.getNotifications()).then(ns => ns.map(n => ({ t: n.title, b: n.body, tag: n.tag, url: n.data && n.data.url }))));
  if (!canNotify) console.log('  ⏭  this browser build has no notifications (headless shell); push display not checked here');
  else check('the phone shows the alert: title, count, one per driver (tag)', shown.length === 1 && shown[0].t === '3 new cheers for Casey!' && /15 cheers so far/.test(shown[0].b) && shown[0].tag === 'cheer-' + PID && shown[0].url === '/driven/?from=push', JSON.stringify(shown));
  await rctx.close(); if (nbrowser !== browser) await nbrowser.close();

  check('no page errors', !errors.length, errors.join(' | '));
  console.log(`\n✅ driven-cheer-alerts: ${pass} passed, ${fail} failed`);
  await browser.close(); server.close(); process.exit(fail ? 1 : 0);
})();
