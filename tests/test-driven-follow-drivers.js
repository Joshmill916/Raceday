// Driven: follow drivers + Following feed + fan mode (2026-12-23; Josh: fan mode yes, follower list
// private, alerts later). Guards:
//  - Find a driver by link code (or page link) adds them; a bad code / unknown code / own card is refused
//  - the list lives on this phone only (dv_follow_drivers) and nothing is written to the database
//  - the feed shows racing today (only when the track's lineup confirms the link), results tracks shared,
//    and card changes made after following; Unfollow removes the driver and their items
//  - fan mode: "I don't race" on the welcome screen opens Following with no card; ?followd=CODE from the
//    public page makes a fan and follows; "Make my driver card" keeps the follows
//  - the public page has a Follow button for visitors (not on your own page)
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8875;
let pass = 0, fail = 0;
const check = (name, ok, extra) => { if (ok) { pass++; console.log('  ✅ ' + name); } else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); } };

const today = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const recent = (() => { const d = new Date(Date.now() - 3 * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const DB = {
  profiles_short: { SMOTATER: 'prof_smotater01', DUSTYDAV: 'prof_dustydav01', MINECODE: 'prof_mine000001' },
  profiles: {
    prof_smotater01: { card: { name: 'Smo Tater', num: '7', photo: 'p1', sponsors: 'Acme', updatedAt: 1 } },
    prof_dustydav01: { card: { name: 'Dusty Davis', num: '12', photo: 'd1', sponsors: '', updatedAt: 1 } }
  },
  liveDriven: { prof_smotater01: { SPEEDWAYX7Q: { trackName: 'Victory Speedway', date: today, me: 5, at: Date.now(), next: 'Heat 2', classes: '[]' } } },
  tracks: { SPEEDWAYX7Q: { roster: JSON.stringify([{ id: 5, profileId: 'prof_smotater01' }]) } },
  profileTracks: { prof_dustydav01: { track_vic12345: { trackName: 'Victory Speedway' } } },
  results: { track_vic12345: { [recent]: { 'Junior 2': { k1: { profileId: 'prof_dustydav01', name: 'Dusty Davis', num: '12', position: 2 }, k2: { profileId: 'prof_other', name: 'X', num: '1', position: 1 } } } } }
};

async function stub(page) {
  await page.evaluate(db => {
    window.__db = db; window.__writes = [];
    const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), window.__db);
    window.firebase = { database: Object.assign(() => ({ ref: p => ({
      once: async () => ({ val: () => { const v = get(p); return v === undefined ? null : JSON.parse(JSON.stringify(v)); } }),
      set: async () => { window.__writes.push(['set', p]); }, remove: async () => { window.__writes.push(['remove', p]); },
      on: () => {}, off: () => {}
    }) }), { ServerValue: { TIMESTAMP: 0 } }) };
    window.ensureFirebase = () => Promise.resolve();
    window.goLiveNow = () => {}; window.publishNow = () => {};
  }, DB);
}

(async () => {
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': /\.js$/.test(u) ? 'text/javascript' : 'text/html' }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  page.on('dialog', d => d.accept());
  await page.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());

  console.log('\n=== A driver follows other drivers ===');
  await page.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  await stub(page);
  await page.evaluate(() => { localStorage.clear(); $id('obName').value = 'Kaden Harper'; completeOnboarding();
    P.goLive = false; P.publishedAt = Date.now(); P.profileId = 'prof_mine000001'; save(); nav('home'); });
  await page.waitForTimeout(300); await page.evaluate(() => { window.__writes = []; }); // the card's own publish above is not part of following
  check('Home has a Following card that invites a link code', await page.evaluate(() => /Following/.test($id('followFeed').textContent) && !!$id('dfolCode')));
  await page.evaluate(() => followDriverCode('not a code!'));
  check('a bad code is explained', /doesn't look like a link code/.test(await page.evaluate(() => $id('followFeed').textContent)));
  await page.evaluate(() => followDriverCode('NOPE1234'));
  check('an unknown code is refused', /No driver has that link code/.test(await page.evaluate(() => $id('followFeed').textContent)));
  await page.evaluate(() => followDriverCode('MINECODE'));
  check('your own card is not followed', await page.evaluate(() => dfolState().list.length === 0 && /card on this phone/.test($id('followFeed').textContent)));
  await page.evaluate(() => followDriverCode('https://victoryraceday.com/d/?SMOTATER'));
  await page.evaluate(() => followDriverCode('dustydav'));
  await page.waitForTimeout(300);
  const st = await page.evaluate(() => dfolState().list.map(d => d.code + ':' + d.name).join(','));
  check('codes and page links both follow (newest first)', st === 'DUSTYDAV:Dusty Davis,SMOTATER:Smo Tater', st);
  check('following writes nothing to the database', await page.evaluate(() => !window.__writes.some(w => /follow|profiles\//i.test(w[1]))));
  await page.evaluate(() => loadDriverFeed(true)); await page.waitForTimeout(300);
  const feed = await page.evaluate(() => $id('followFeed').innerText);
  check('the feed shows who is racing today', /Racing today/i.test(feed) && /Smo Tater is racing at Victory Speedway/.test(feed), feed);
  check('racing today links to the lineup', await page.evaluate(() => !!document.querySelector('#followFeed a[href*="sync=SPEEDWAYX7Q"][href*="me=5"]')));
  check('the feed shows a shared result', /Dusty Davis finished 2nd in Junior 2/.test(feed), feed);
  check('other drivers\' rows never show', !/\bX finished/.test(feed));
  check('names link to the driver page', await page.evaluate(() => !!document.querySelector('#followFeed a[href="/d/?DUSTYDAV"]')));
  check('no card news right after following', !/Card update/i.test(feed));
  await page.evaluate(() => { window.__db.profiles.prof_dustydav01.card.photo = 'd2'; window.__db.profiles.prof_dustydav01.card.num = '21'; window.__db.profiles.prof_dustydav01.card.updatedAt = Date.now(); return loadDriverFeed(true); });
  await page.waitForTimeout(300);
  check('a new photo and number show as card news', /Dusty Davis added a new photo · number 21/.test(await page.evaluate(() => $id('followFeed').innerText)));
  await page.evaluate(() => { window.__db.tracks.SPEEDWAYX7Q.roster = JSON.stringify([{ id: 5, profileId: 'prof_someoneelse' }]); LIVE.ok = {}; return loadDriverFeed(true); });
  await page.waitForTimeout(300);
  check('racing today needs the track\'s lineup to confirm it', !/Racing today/i.test(await page.evaluate(() => $id('followFeed').innerText)));
  await page.evaluate(() => { DFEED.manage = true; dfolRerender(); unfollowDriver('prof_dustydav01'); });
  check('Unfollow removes the driver and their items', await page.evaluate(() => dfolState().list.length === 1 && !DFEED.items.some(i => i.pid === 'prof_dustydav01')));

  console.log('\n=== Fan mode ===');
  const fan = await ctx.newPage();
  fan.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  fan.on('dialog', d => d.accept());
  await fan.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await fan.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await fan.evaluate(() => localStorage.clear());
  await fan.reload({ waitUntil: 'domcontentloaded' }); await fan.waitForTimeout(300);
  await stub(fan);
  check('the welcome screen offers following without a card', await fan.evaluate(() => /just want to follow drivers/.test($id('obFan').textContent) && $id('onboardModal').style.display === 'flex'));
  await fan.evaluate(() => startFan());
  check('fan mode: no card, Following + tracks, no driver tabs', await fan.evaluate(() => !P && fanMode() && $id('onboardModal').style.display === 'none' && $id('mainNav').style.display === 'none' && !!$id('followFeed') && !!$id('tracksSec')));
  await fan.evaluate(() => followDriverCode('SMOTATER')); await fan.waitForTimeout(300);
  check('a fan follows a driver', await fan.evaluate(() => dfolState().list.length === 1 && /Smo Tater/.test($id('followFeed').innerText)));
  await fan.reload({ waitUntil: 'domcontentloaded' }); await fan.waitForTimeout(300);
  check('fan mode stays on reopen', await fan.evaluate(() => fanMode() && $id('onboardModal').style.display !== 'flex' && !!$id('followFeed')));
  await stub(fan);
  await fan.evaluate(() => { leaveFan(); $id('obName').value = 'New Racer'; completeOnboarding(); P.goLive = false; save(); });
  check('making a card keeps the follows and brings back the driver tabs', await fan.evaluate(() => !!P && !fanMode() && dfolState().list.length === 1 && $id('mainNav').style.display === ''));

  console.log('\n=== From a driver\'s page ===');
  const v = await ctx.newPage();
  v.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  await v.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await v.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await v.evaluate(() => localStorage.clear());
  await v.addInitScript(db => { window.__fdb = db; }, DB);
  await v.goto(`http://localhost:${PORT}/driven/index.html?followd=DUSTYDAV`, { waitUntil: 'domcontentloaded' });
  await v.waitForTimeout(300);
  check('?followd from the public page makes a fan', await v.evaluate(() => fanMode() && !/followd/.test(location.search)));
  const dsrc = fs.readFileSync(path.join(ROOT, 'd/index.html'), 'utf8');
  check('the public page has a Follow button for visitors that opens Driven', /id="followBtn" href="\/driven\/\?followd=/.test(dsrc) && /\(own \? '' : '<a class="btn follow"/.test(dsrc));

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
