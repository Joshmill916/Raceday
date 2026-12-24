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
  profiles_short: { SMOTATER: 'prof_smotater01', DUSTYDAV: 'prof_dustydav01', DANA0001: 'prof_dana000001', MINECODE: 'prof_mine000001' },
  profiles: {
    prof_smotater01: { card: { name: 'Smo Tater', num: '7', photo: 'p1', sponsors: 'Acme', updatedAt: 1 } },
    prof_dustydav01: { card: { name: 'Dusty Davis', num: '12', photo: 'd1', sponsors: '', updatedAt: 1 } },
    prof_dana000001: { card: { name: 'Dana Dustin', num: '9', photo: '', sponsors: '', updatedAt: 1 } }
  },
  liveDriven: { prof_smotater01: { SPEEDWAYX7Q: { trackName: 'Victory Speedway', date: today, me: 5, at: Date.now(), next: 'Heat 2', classes: '[]' } } },
  tracks: { SPEEDWAYX7Q: { roster: JSON.stringify([{ id: 5, profileId: 'prof_smotater01' }]) } },
  profileTracks: { prof_dustydav01: { track_vic12345: { trackName: 'Victory Speedway' } } },
  driverDir: {
    prof_dustydav01: { n: 'Dusty Davis', num: '12', code: 'DUSTYDAV', tr: 'Victory Speedway', k: 'dusty davis', l: 'davis', at: 1 },
    prof_smotater01: { n: 'Smo Tater', num: '7', code: 'SMOTATER', tr: '', k: 'smo tater', l: 'tater', at: 1 },
    prof_dana000001: { n: 'Dana Dustin', num: '9', code: 'DANA0001', tr: '', k: 'dana dustin', l: 'dustin', at: 1 }
  },
  results: { track_vic12345: { [recent]: { 'Junior 2': { k1: { profileId: 'prof_dustydav01', name: 'Dusty Davis', num: '12', position: 2 }, k2: { profileId: 'prof_other', name: 'X', num: '1', position: 1 } } } } }
};

async function stub(page) {
  await page.evaluate(db => {
    window.__db = db; window.__writes = [];
    const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), window.__db);
    window.firebase = { database: Object.assign(() => ({ ref: p => ({
      once: async () => ({ val: () => { const v = get(p); return v === undefined ? null : JSON.parse(JSON.stringify(v)); } }),
      set: async v => { window.__writes.push(['set', p, v]); if (/^(followKey|driverFollow)\//.test(p)) { const ks = p.split('/'); let o = window.__db; ks.slice(0, -1).forEach(k => { o[k] = o[k] || {}; o = o[k]; }); o[ks[ks.length - 1]] = v; } },
      remove: async () => { window.__writes.push(['remove', p]); },
      on: () => {}, off: () => {},
      orderByChild: f => ({ startAt: a => ({ endAt: () => ({ limitToFirst: n => ({ once: async () => {
        window.__queries = (window.__queries || []).concat([[p, f, n]]);
        const all = get(p) || {}, out = {};
        Object.keys(all).filter(k => String(all[k][f] || '').indexOf(a) === 0).slice(0, n).forEach(k => { out[k] = all[k]; });
        return { val: () => JSON.parse(JSON.stringify(out)) };
      } }) }) }) })
    }) }), { ServerValue: { TIMESTAMP: 0 } }) };
    window.ensureFirebase = () => Promise.resolve();
    // The same phone everywhere (CI's Chromium and a Mac's differ): push supported, notifications blocked.
    if (!window.PushManager) window.PushManager = function () {};
    if (window.Notification) { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'denied' }); Notification.requestPermission = () => Promise.resolve('denied'); }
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
  check('following writes only this phone\'s follow entry per driver (never the follow list itself)', await page.evaluate(() => {
    const w = window.__writes.filter(x => x[0] === 'set'), fid = dfolFid();
    return w.length === 2 && w.every(x => x[1] === 'driverFollow/prof_smotater01/' + fid || x[1] === 'driverFollow/prof_dustydav01/' + fid) && !window.__writes.some(x => /profiles\//.test(x[1]));
  }));
  check('no alerts allowed on this phone: the entry counts but carries no push address', await page.evaluate(() => window.__writes.every(x => !x[2] || !x[2].e) && dfolState().reg.prof_smotater01 === 'c'));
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

  console.log('\n=== Find a driver by name ===');
  await page.evaluate(() => { DFEED.results = null; return dfolSearch('dus'); });
  let names = await page.evaluate(() => (DFEED.results || []).map(r => r.n).join(','));
  check('a first-name search finds the driver (and last names that start the same)', names === 'Dana Dustin,Dusty Davis', names);
  check('results show name, number and tracks, with Follow', await page.evaluate(() => /Dusty Davis #12/.test($id('followFeed').innerText) && /Victory Speedway/.test($id('followFeed').innerText) && !!document.querySelector('#followFeed .fd-res button.btn-go')));
  check('every search is a capped query (never the whole list)', await page.evaluate(() => window.__queries.every(q => q[0] === 'driverDir' && (q[1] === 'k' || q[1] === 'l') && q[2] <= 10)));
  await page.evaluate(() => dfolSearch('Davis'));
  check('a last-name search finds the driver', await page.evaluate(() => (DFEED.results || []).map(r => r.n).join(',') === 'Dusty Davis'));
  await page.evaluate(() => dfolSearch('dusty davis'));
  check('a full name matches only that driver', await page.evaluate(() => (DFEED.results || []).map(r => r.n).join(',') === 'Dusty Davis'));
  await page.evaluate(() => dfolSearch('zq'));
  check('fewer than 3 letters asks for more', /at least 3 letters/.test(await page.evaluate(() => $id('followFeed').innerText)));
  await page.evaluate(() => dfolSearch('nobody here'));
  check('no match says some drivers (most under 18) are code-only', /most under 18/.test(await page.evaluate(() => $id('followFeed').innerText)));
  await page.evaluate(() => dfolSearch('dana')); await page.evaluate(() => followDriverCode('DANA0001')); await page.waitForTimeout(200);
  check('Follow from a search result', await page.evaluate(() => dfolFollowing('prof_dana000001')));

  console.log('\n=== Findable by age ===');
  check('on for adults and for cards with no age, off under 18, the driver\'s choice wins', await page.evaluate(() =>
    driverFindable({ age: 30 }) && driverFindable({}) && !driverFindable({ age: 15 }) && !driverFindable({ age: 30, findMe: false }) && driverFindable({ age: 15, findMe: true })));
  check('the card carries the link code only when findable', await page.evaluate(() => { P.shortCode = 'KADEN123'; P.driver.age = 30; delete P.driver.findMe; const a = cardPayload().find;
    P.driver.age = 15; const b = cardPayload().find; return a === 'KADEN123' && b === ''; }));
  check('Settings switch starts off for a 15-year-old', await page.evaluate(() => { nav('settings'); return !!$id('stFindMe') && !$id('stFindMe').checked; }));
  check('turning it on is remembered', await page.evaluate(() => { $id('stFindMe').checked = true; saveProfileFields(); return P.driver.findMe === true && cardPayload().find === 'KADEN123'; }));
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
  check('rules: the search list is server-only and readable only as a small query', rules.driverDir['.write'] === false && /limitToFirst <= 10/.test(rules.driverDir['.read']) && /orderByChild == 'k'/.test(rules.driverDir['.read']));
  check('rules: the card\'s find field is a link code or blank', /\^\(\[A-Z0-9\]\{6,16\}\)\?\$/.test(rules.profiles.$id.card.find['.validate']));
  await page.evaluate(() => nav('home'));

  console.log('\n=== Follow alerts ===');
  check('a phone with notifications blocked is told how to fix it', await page.evaluate(() => { DFEED.manage = false; dfolRerender(); return /Notifications are blocked/.test($id('followFeed').innerText) && /phone's settings/.test($id('followFeed').innerText); }));
  check('a phone that hasn\'t been asked gets a Turn on alerts button', await page.evaluate(() => { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' });
    const t = followFeedHtml(); Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'denied' }); return /Turn on alerts/.test(t) && /when they race/.test(t); }));
  await page.evaluate(() => {
    window.__fakeSub = { endpoint: 'https://push.example/abc', toJSON: () => ({ endpoint: 'https://push.example/abc', keys: { p256dh: 'pk', auth: 'au' } }) };
    window.followPushSub = () => Promise.resolve(window.__fakeSub);
    window.dfolAlertsOn = () => true;
    window.__writes = [];
    return dfolTurnOnAlerts();
  });
  await page.waitForTimeout(400);
  check('Turn on alerts saves the push address for every followed driver', await page.evaluate(() => {
    const w = window.__writes.filter(x => x[0] === 'set' && /^driverFollow\//.test(x[1]));
    return w.length === dfolState().list.length && w.every(x => x[2].e === 'https://push.example/abc' && x[2].k === 'pk' && x[2].a === 'au') && Object.values(dfolState().reg).every(v => v === 'a');
  }));
  check('it says alerts are on', /Alerts are on/.test(await page.evaluate(() => $id('followFeed').innerText)));
  await page.evaluate(() => { window.__writes = []; DFEED.manage = true; dfolRerender(); dfolToggleMute('prof_smotater01'); });
  await page.waitForTimeout(300);
  check('muting one driver keeps following (and counting) without alerts', await page.evaluate(() => {
    const w = window.__writes.find(x => x[1] === 'driverFollow/prof_smotater01/' + dfolFid());
    return !!w && !w[2].e && dfolState().mute.prof_smotater01 === 1 && dfolFollowing('prof_smotater01') && /Alerts off/.test($id('followFeed').innerText);
  }));
  await page.evaluate(() => { const s = dfolState(); s.reg = {}; dfolSave(s); window.__writes = []; dfolSync(); });
  await page.waitForTimeout(400);
  check('drivers followed before alerts existed are saved on the next open', await page.evaluate(() => window.__writes.filter(x => /^driverFollow\//.test(x[1])).length === dfolState().list.length));
  await page.evaluate(() => { window.__writes = []; unfollowDriver('prof_dana000001'); });
  await page.waitForTimeout(200);
  check('unfollow removes this phone\'s entry', await page.evaluate(() => window.__writes.some(x => x[0] === 'remove' && x[1] === 'driverFollow/prof_dana000001/' + dfolFid())));
  await page.evaluate(() => { DFEED.manage = false; dfolRerender(); });

  console.log('\n=== Follower count (only the driver) ===');
  check('opening Home never makes the key (only publishing does)', await page.evaluate(() => { delete P.followKey; delete P.followKeyTaken; window.__writes = []; FOLLOWERS = { pid: '', n: 0, loaded: false };
    return followersPull().then(() => !P.followKey && !window.__writes.some(x => /^followKey/.test(x[1]))); }));
  await page.evaluate(() => publishCard(true)); await page.waitForTimeout(300);
  const fkey = await page.evaluate(() => P.followKey);
  check('publishing makes a private key for the driver\'s count', /^[a-z0-9]{24,40}$/.test(fkey || '') && await page.evaluate(k => window.__db.followKey.prof_mine000001 === k, fkey));
  await page.evaluate(k => { window.__db.followerCount = { [k]: { n: 4, at: 1 } }; FOLLOWERS = { pid: '', n: 0, loaded: false }; nav('home'); return followersPull(); }, fkey);
  await page.waitForTimeout(200);
  check('Home shows the count, saying only they can see it', await page.evaluate(() => /4\s*Followers/i.test($id('followersHome').innerText) && /Only you can see this number/.test($id('followersHome').innerText)));
  check('the count is never on the public card', await page.evaluate(() => !/follow/i.test(Object.keys(cardPayload()).join(','))));
  check('a key already made on another phone is never overwritten', await page.evaluate(() => { delete P.followKey; const set0 = firebase.database; let tried = false;
    window.firebase.database = Object.assign(() => ({ ref: p => ({ set: () => { tried = true; return Promise.reject(new Error('PERMISSION_DENIED')); }, once: async () => ({ val: () => null }) }) }), set0);
    return followKeyMake().then(() => { window.firebase.database = set0; return tried && P.followKeyTaken === true && !P.followKey; }); }));
  check('rules: follow entries are server-read only, the key is create-only, the count reads only by key',
    rules.driverFollow.$pid['.read'] === false && /\$fid\.matches/.test(rules.driverFollow.$pid.$fid['.write']) && /card'\)\.exists\(\)/.test(rules.driverFollow.$pid.$fid['.write'])
    && /!data\.exists\(\)/.test(rules.followKey.$pid['.write']) && rules.followKey.$pid['.read'] === false
    && rules.followerCount.$key['.write'] === false && /\$key\.matches/.test(rules.followerCount.$key['.read']) && !rules.followerCount['.read']
    && rules.driverAlertState['.read'] === false && rules.driverAlertState['.write'] === false);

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

  console.log('\n=== Follow from a shared post (another browser, or a reload mid-follow) ===');
  const fbInit = db => {
    window.__db = db; window.__writes = [];
    const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), window.__db);
    window.firebase = { apps: [{}], initializeApp: () => {}, database: Object.assign(() => ({ ref: p => ({
      once: async () => ({ val: () => { const v = get(p); return v === undefined ? null : JSON.parse(JSON.stringify(v)); } }),
      set: async v => { window.__writes.push(['set', p, v]); }, remove: async () => { window.__writes.push(['remove', p]); }
    }) }), { ServerValue: { TIMESTAMP: 0 } }) };
  };
  const ios = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]' });
  const w = await ios.newPage();
  w.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  await w.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await w.addInitScript(fbInit, DB);
  await w.goto(`http://localhost:${PORT}/driven/index.html?followd=DUSTYDAV`, { waitUntil: 'domcontentloaded' });
  await w.waitForTimeout(500);
  check('Facebook\'s browser on iPhone: the follow is saved there', await w.evaluate(() => dfolFollowing('prof_dustydav01') && !localStorage.getItem('dv_followd_pending')));
  const ho = await w.evaluate(() => $id('followFeed').innerText);
  check('...and it shows the code to paste into Driven on the home screen', /Following Dusty in this browser/.test(ho) && /home screen/.test(ho) && await w.evaluate(() => document.querySelector('.fd-handoff input').value === 'DUSTYDAV'), ho);
  await w.evaluate(() => { window.__writes = []; localStorage.setItem('dv_followd_pending', 'SMOTATER'); });
  await w.reload({ waitUntil: 'domcontentloaded' }); await w.waitForTimeout(500);
  check('a follow cut off by a reload finishes on the next open', await w.evaluate(() => dfolFollowing('prof_smotater01') && !localStorage.getItem('dv_followd_pending')));
  await w.evaluate(() => localStorage.setItem('dv_followd_pending', 'NOPE1234'));
  await w.reload({ waitUntil: 'domcontentloaded' }); await w.waitForTimeout(500);
  check('a code nobody has is dropped, not retried forever', await w.evaluate(() => !localStorage.getItem('dv_followd_pending')));
  const home = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const hs = await home.newPage();
  await hs.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await hs.addInitScript(fbInit, DB);
  await hs.goto(`http://localhost:${PORT}/driven/index.html?followd=DUSTYDAV`, { waitUntil: 'domcontentloaded' });
  await hs.waitForTimeout(500);
  check('a regular browser on a computer just follows (no paste box)', await hs.evaluate(() => dfolFollowing('prof_dustydav01') && !document.querySelector('.fd-handoff')));

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
