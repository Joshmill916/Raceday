// Driven: Follow a track (2026-12-23) + easier driver pages.
//  - Home invites "Follow your tracks"; the Link page lists trackDir with Follow buttons
//  - Follow keeps the track even when alerts can't be turned on (and says why); Unfollow removes it
//    and it is never auto-followed again
//  - a track raced at tonight (liveDriven room) is followed on its own: Driven's dirId = the server's
//  - Home shows "Your page victoryraceday.com/d/CODE" with Copy; the site 404 page forwards /d/CODE
//  - the Driven website has a Find a driver box
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8873;
const tp = require(path.join(ROOT, 'functions/lib/trackPush.js'));
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};

(async () => {
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (err, data) => {
      if (err) { // like GitHub Pages: unknown paths get the site's 404 page
        res.writeHead(404, { 'Content-Type': 'text/html' }); res.end(fs.readFileSync(path.join(ROOT, '404.html'))); return;
      }
      res.writeHead(200, { 'Content-Type': /\.js$/.test(u) ? 'text/javascript' : (/\.css$/.test(u) ? 'text/css' : 'text/html') }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ page error:', e.message); });
  page.on('dialog', d => d.accept());
  await page.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await page.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  const ROOM = 'SPEEDWAYX7Q', TID = 'track_vic12345', DIR = tp.dirId(TID), OTHER = tp.dirId('OTHERTRACK1');
  // A fake database: trackDir has two tracks; writes are recorded.
  await page.evaluate(({ DIR, OTHER }) => {
    window.__db = { trackDir: { [DIR]: { name: 'Victory Speedway', at: Date.now() }, [OTHER]: { name: 'Acme Kart Club', at: Date.now() } },
      tracks: { SPEEDWAYX7Q: { track: JSON.stringify({ id: 'track_vic12345', name: 'Victory Speedway' }) } } };
    window.__writes = [];
    const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), window.__db);
    window.firebase = { database: Object.assign(() => ({ ref: p => ({
      once: async () => ({ val: () => { const v = get(p); return v === undefined ? null : JSON.parse(JSON.stringify(v)); } }),
      set: async v => { window.__writes.push(['set', p]); }, remove: async () => { window.__writes.push(['remove', p]); }
    }) }), { ServerValue: { TIMESTAMP: 0 } }) };
    window.ensureFirebase = () => Promise.resolve();
    window.goLiveNow = () => {}; window.publishNow = () => {};
    localStorage.clear(); $id('obName').value = 'Kaden Harper'; completeOnboarding();
    P.goLive = false; P.driver.number = '47'; P.publishedAt = Date.now(); P.shortCode = 'K7Q2M4XN';
    nav('home'); renderHome();
  }, { DIR, OTHER });
  await page.waitForTimeout(150);

  console.log('\n=== Home ===');
  check('Home invites "Follow your tracks"', await page.evaluate(() => /Follow your tracks/.test(($id('tracksHome') || {}).textContent || '')));
  check('Home shows the short page address', await page.evaluate(() => /victoryraceday\.com\/d\/K7Q2M4XN/.test(document.querySelector('#page-home .dv-addr').textContent)));
  check('the address is short and links to the page', await page.evaluate(() => shortPageUrl() === 'https://victoryraceday.com/d/K7Q2M4XN' && !!document.querySelector('#page-home .dv-addr a[href*="/d/?K7Q2M4XN"]')));
  check('Home links to how Driven works and Find a driver', await page.evaluate(() => !!document.querySelector('#page-home a[href="/drivers/guides/"]') && !!document.querySelector('#page-home a[href="/drivers/#find"]')));

  console.log('\n=== Find and follow ===');
  await page.evaluate(() => openTracks());
  await page.waitForTimeout(300);
  const list = await page.evaluate(() => $id('tracksSec').innerText);
  check('the Link page lists the RaceDay tracks', /Victory Speedway/.test(list) && /Acme Kart Club/.test(list), list);
  check('the list never shows a room code', !/SPEEDWAYX7Q|OTHERTRACK1/.test(list));
  await page.evaluate(() => { window.Notification.requestPermission = () => Promise.resolve('denied'); });
  await page.evaluate(id => followTrack(id), OTHER);
  await page.waitForTimeout(300);
  check('Follow keeps the track', await page.evaluate(id => !!followState().dirs[id], OTHER));
  check('blocked alerts are explained', /blocked for Driven/i.test(await page.evaluate(() => $id('tracksSec').innerText)));
  check('Home now shows the track and alerts off', await page.evaluate(() => { nav('home'); renderHome(); return /Acme Kart Club · alerts off/.test($id('tracksHome').textContent); }));
  await page.evaluate(() => nav('link'));
  await page.evaluate(id => unfollowTrack(id), OTHER);
  check('Unfollow removes it', await page.evaluate(id => !followState().dirs[id] && followState().off.indexOf(id) >= 0, OTHER));

  console.log('\n=== Find a track: the map list + RaceDay badges ===');
  const mapList = JSON.parse(fs.readFileSync(path.join(ROOT, 'map/tracks.json'), 'utf8')).tracks;
  check('the map lists hundreds of US tracks, each an oval and/or road course, or rental', mapList.length > 500 && mapList.every(t => /^[a-f0-9]{10}$/.test(t.id) && t.cats.length && t.cats.every(c => c === 'oval' || c === 'road' || c === 'rental')));
  check('rental tracks are their own category', mapList.some(t => /K1 Speed/.test(t.name) && t.cats.join() === 'rental') && mapList.every(t => t.cats.indexOf('rental') < 0 || t.cats.length === 1));
  check('kart tracks are marked', mapList.filter(t => t.karts && t.cats.indexOf('rental') < 0).length > 50 && mapList.find(t => t.name === 'Wide Open Acres').karts === true);
  check('a track with several courses is listed once in each category', mapList.some(t => /Daytona International/.test(t.name) && t.cats.join() === 'oval,road'));
  check('no drag strips on the map yet', !mapList.some(t => /\bdrag(ways?|strips?| strip| racing)?\b/i.test(t.name)));
  const WOA = mapList.find(t => t.name === 'Wide Open Acres');
  await page.evaluate(woa => {
    window.__db.trackDir.f00dfeed00000001 = { name: 'Farminghill Kart Club', at: Date.now() };
    window.__db.trackDir.f00dfeed00000002 = { name: 'WOA Karting', at: Date.now(), map: woa, site: 'https://wideopenacres.example.com/' };
    FOLLOW.list = null; FOLLOW.map = null; FOLLOW.limit = 2000; return loadTrackDir(true);
  }, WOA.id);
  await page.waitForTimeout(800);
  const fl = await page.evaluate(() => $id('tracksSec').innerText);
  check('the map\'s tracks show even when they don\'t run RaceDay', /Farminghill Kart Club/.test(fl) && /Daytona International Speedway/.test(fl), fl.slice(0, 300));
  check('a RaceDay track on the map is badged and has Follow', await page.evaluate(() => [...document.querySelectorAll('#tracksSec .track-row')].some(r => /Farminghill Kart Club/.test(r.textContent) && /RaceDay/.test(r.textContent) && /Follow/.test(r.textContent))));
  check('a track that isn\'t on RaceDay has no badge and no link', await page.evaluate(() => { const rows = [...document.querySelectorAll('#tracksSec .track-row')].filter(r => !/RaceDay/.test(r.textContent)); return rows.length > 100 && rows.every(r => !r.querySelector('a:not(.tmap)')); }));
  check('a paid track\'s official listing shows its website (matched by listing, not name)', await page.evaluate(() => [...document.querySelectorAll('#tracksSec .track-row')].some(r => /Wide Open Acres/.test(r.textContent) && /RaceDay/.test(r.textContent) && r.querySelector('a.tsite[href="https://wideopenacres.example.com/"]'))));
  check('a RaceDay track without a paid listing has no website', await page.evaluate(() => [...document.querySelectorAll('#tracksSec .track-row')].some(r => /Farminghill/.test(r.textContent) && !r.querySelector('a:not(.tmap)'))));
  await page.evaluate(() => { const i = document.querySelector('#tracksSec .find-q'); i.focus(); i.value = 'farminghill'; i.dispatchEvent(new Event('input')); });
  check('search narrows the list and keeps the keyboard', await page.evaluate(() => { const rows = [...document.querySelectorAll('#findRows .track-row')]; return rows.length === 1 && /Farminghill/.test(rows[0].textContent) && document.activeElement && document.activeElement.classList.contains('find-q'); }));
  await page.evaluate(() => { findSearch(''); findCat('road'); });
  check('Road courses shows only road courses', await page.evaluate(() => { const rows = [...document.querySelectorAll('#findRows .track-row')]; return rows.length >= 10 && rows.every(r => /road course/i.test(r.textContent)); }));
  await page.evaluate(() => findCat('kart'));
  check('Kart tracks shows kart tracks, not rentals', await page.evaluate(() => { const rows = [...document.querySelectorAll('#findRows .track-row')]; return rows.length > 10 && rows.every(r => /karts/i.test(r.textContent) && !/rental/i.test(r.textContent)); }));
  await page.evaluate(() => findCat('rental'));
  check('Rental karts shows only rental tracks', await page.evaluate(() => { const rows = [...document.querySelectorAll('#findRows .track-row')]; return rows.length > 10 && rows.every(r => /rental karts/i.test(r.textContent)); }));
  await page.evaluate(() => { findCat('all'); findToggle('road'); findToggle('kart'); });
  check('Kinds combine: Road courses + Kart tracks shows both', await page.evaluate(() => { const rows = findTrackRows(); return rows.some(r => findKindOk(r, 'road') && !r.karts) && rows.some(r => r.karts && !findKindOk(r, 'road')) && rows.every(r => findKindOk(r, 'road') || findKindOk(r, 'kart')) && document.querySelectorAll('.find-chip[aria-pressed="true"]').length === 2; }));
  await page.evaluate(() => { findCat('kart'); findState('IN'); });
  check('State filter: kart tracks in Indiana only, Wide Open Acres among them', await page.evaluate(() => { const rows = findTrackRows(); return rows.length > 0 && rows.every(r => r.state === 'IN' && r.karts) && rows.some(r => /Wide Open Acres/.test(r.name)); }));
  check('Clear filters shows when filtered and resets', await page.evaluate(() => { const b = document.querySelector('#tracksSec .find-clear'); if (!b) return false; b.click(); return !FOLLOW.cats.length && !FOLLOW.st && !document.querySelector('#tracksSec .find-clear'); }));
  check('home state read from the hometown', await page.evaluate(() => { const keep = P.driver.hometown, out = [];
    for (const h of ['Ashley, IN', 'Fort Wayne, Indiana', 'Lima OH', 'Columbus', '']) { P.driver.hometown = h; out.push(homeState()); }
    P.driver.hometown = keep; return out.join(',') === 'IN,IN,OH,,'; }));
  check('without Near me, tracks in the home state come right after RaceDay tracks', await page.evaluate(() => { const keep = P.driver.hometown; P.driver.hometown = 'Lima, OH';
    const rows = findTrackRows(); P.driver.hometown = keep; const firstOther = rows.findIndex(r => !r.id); return firstOther >= 0 && rows[firstOther].state === 'OH' && rows.slice(firstOther).findIndex(r => r.state !== 'OH') > 5; }));
  check('junk entries are gone (pieces of tracks, proving grounds)', !mapList.some(t => ['H', 'Mechanics Row', '110 cc Track', 'Tortuous Roads', 'Thunderbolt'].includes(t.name)) && mapList.some(t => t.name === 'New Jersey Motorsports Park'));
  check('tapping a track name opens it on the track map', await page.evaluate((id) => [...document.querySelectorAll('#tracksSec .track-row')].some(r => /Wide Open Acres/.test(r.textContent) && r.querySelector('a.tmap[href="/map/?t=' + id + '"]')), WOA.id));
  check('Find a track is marked in development and links to Add a track', await page.evaluate(() => /In development/.test($id('tracksSec').textContent) && !!document.querySelector('#tracksSec a[href="/map/#add"]')));
  await page.evaluate(() => findCat('all'));
  await page.evaluate(() => { localStorage.setItem('dv_near', JSON.stringify({ lat: 39.8, lng: -84.9 })); FOLLOW.limit = 12; rerenderTracks(); });
  const near = await page.evaluate(() => [...document.querySelectorAll('#findRows .track-row')].map(r => r.textContent));
  check('Near me sorts closest first with miles', near.length > 2 && / mi/.test(near[0]) && (() => { const mi = near.map(t => +((t.match(/(\d+) mi/) || [])[1])).filter(n => !isNaN(n)); return mi.every((m, i) => !i || m >= mi[i - 1]); })(), near.slice(0, 3).join(' | '));
  await page.evaluate(() => findWithin(50));
  check('Distance filter keeps only tracks within 50 miles', await page.evaluate(() => { const rows = findTrackRows(); return rows.length > 0 && rows.every(r => r.mi != null && r.mi <= 50) && !!document.querySelector('#tracksSec .find-sel[aria-label="Distance"]'); }));
  await page.evaluate(() => findWithin(0));
  await page.evaluate(() => { localStorage.removeItem('dv_near'); delete window.__db.trackDir.f00dfeed00000001; delete window.__db.trackDir.f00dfeed00000002; FOLLOW.list = null; return loadTrackDir(true); });

  console.log('\n=== Followed for you ===');
  check('Driven works out the same track id as the server', await page.evaluate(t => trackDirId(t), TID) === DIR);
  await page.evaluate(room => autoFollowLive([{ room }]), ROOM);
  await page.waitForTimeout(300);
  check('racing at a listed track follows it', await page.evaluate(id => { const d = followState().dirs[id]; return !!d && d.auto === true && d.name === 'Victory Speedway'; }, DIR));
  await page.evaluate(room => autoFollowLive([{ room }]), 'OTHERTRACK1');
  await page.waitForTimeout(300);
  check('a track unfollowed by hand is never followed again on its own', await page.evaluate(id => !followState().dirs[id], OTHER));
  await page.evaluate(room => autoFollowLive([{ room }]), 'NOTLISTED99');
  await page.waitForTimeout(300);
  check('an unlisted track is not followed', await page.evaluate(() => Object.keys(followState().dirs).length === 1));

  console.log('\n=== Short page address + Find a driver ===');
  const p2 = await ctx.newPage();
  await p2.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await p2.goto(`http://localhost:${PORT}/d/k7q2m4xn`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await p2.waitForURL(/\/d\/\?K7Q2M4XN/, { timeout: 5000 }).catch(() => {});
  check('victoryraceday.com/d/CODE opens the driver page', /\/d\/\?K7Q2M4XN$/.test(p2.url()), p2.url());
  await p2.goto(`http://localhost:${PORT}/nope/page`, { waitUntil: 'domcontentloaded' });
  check('other missing pages show not-found, not a driver', /That page isn't here/.test(await p2.textContent('body')) && /\/nope\/page$/.test(p2.url()));
  await p2.goto(`http://localhost:${PORT}/drivers/`, { waitUntil: 'domcontentloaded' });
  check('the Driven website has a Find a driver box', await p2.evaluate(() => !!document.querySelector('#find form input')));
  await p2.fill('#find input', 'ul5ifvoh');
  await p2.click('#find button');
  await p2.waitForURL(/\/d\/\?UL5IFVOH/, { timeout: 5000 }).catch(() => {});
  check('Find driver opens that page', /\/d\/\?UL5IFVOH$/.test(p2.url()), p2.url());

  console.log('\n=== The map marks RaceDay tracks ===');
  const p3 = await ctx.newPage();
  await p3.route(/cloudflareinsights|tile\.openstreetmap|unpkg\.com/, r => r.abort());
  await p3.route(/firebaseio\.com\/trackDir\.json/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ f00dfeed00000001: { name: 'Farminghill Kart Club', at: Date.now() }, f00dfeed00000002: { name: 'WOA Karting', at: Date.now(), map: WOA.id, site: 'https://wideopenacres.example.com/' } }) }));
  await p3.goto(`http://localhost:${PORT}/map/`, { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(800);
  check('the map badges a RaceDay track with Follow in Driven', await p3.evaluate(() => [...document.querySelectorAll('.trk')].some(t => /Farminghill/.test(t.textContent) && t.querySelector('.rd') && t.querySelector('a[href="/driven/?follow=f00dfeed00000001"]'))));
  check('other map tracks have no badge', await p3.evaluate(() => [...document.querySelectorAll('.trk')].filter(t => t.querySelector('.rd')).length === 2));
  check('only the paid listing shows a website', await p3.evaluate(() => { const s = [...document.querySelectorAll('.trk a.site')]; return s.length === 1 && s[0].getAttribute('href') === 'https://wideopenacres.example.com/' && /Wide Open Acres/.test(s[0].closest('.trk').textContent); }));
  await p3.click('.chip[data-cat="road"]');
  check('the Road courses filter shows road courses only', await p3.evaluate(() => { const k = [...document.querySelectorAll('.trk')]; return k.length > 20 && k.every(t => t.querySelector('.kind.road')); }));
  await p3.selectOption('#stSel', 'IN');
  check('the state picker narrows to one state', await p3.evaluate(() => /in Indiana/.test(document.getElementById('count').textContent) && [...document.querySelectorAll('.trk .where')].every(w => /Indiana/.test(w.textContent))));
  check('the map credits OpenStreetMap for the track list', /OpenStreetMap/.test(await p3.textContent('.map-band')));
  await p3.click('.chip[data-cat="rental"]');
  check('the Rental karts filter shows rentals only', await p3.evaluate(() => { const k = [...document.querySelectorAll('.trk')]; return k.length > 0 && k.every(t => t.querySelector('.kind.rental')); }));
  await p3.selectOption('#stSel', 'ALL');
  await p3.click('.chip[data-cat="kart"]');
  check('the Kart tracks filter shows kart tracks, no rentals', await p3.evaluate(() => { const k = [...document.querySelectorAll('.trk')]; return k.length > 20 && k.every(t => !t.querySelector('.kind.rental')); }));
  const mapSrc = fs.readFileSync(path.join(ROOT, 'map/index.html'), 'utf8');
  check('the map opens on a track from ?t= and its popup has Directions', /\[\?&\]t=\(\[a-f0-9\]\{10\}\)/.test(mapSrc) && /openPopup/.test(mapSrc) && /google\.com\/maps\/dir\/\?api=1&destination=/.test(mapSrc));
  check('the map says it is in development', /In development/.test(await p3.textContent('header.hero')));
  const sent = [];
  await p3.route(/firebaseio\.com\/trackSubmit\//, r => { sent.push({ url: r.request().url(), body: JSON.parse(r.request().postData()) }); r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await p3.click('#addBtn');
  check('Add a track asks for name, town and state first', sent.length === 0 && /name, town and state/.test(await p3.textContent('#addMsg')));
  await p3.fill('#aName', 'Test <b>Kartway</b>'); await p3.fill('#aTown', 'Ashley'); await p3.selectOption('#aState', 'IN');
  await p3.check('.kinds input[value="oval"]'); await p3.check('.kinds input[value="kart"]');
  await p3.click('#addBtn'); await p3.waitForTimeout(300);
  check('a track is sent to trackSubmit with what was picked', sent.length === 1 && /trackSubmit\/t[a-z0-9]{10,24}\.json$/.test(sent[0].url) && sent[0].body.state === 'IN' && sent[0].body.kinds === 'oval,kart' && sent[0].body.at['.sv'] === 'timestamp' && !/[<>]/.test(sent[0].body.name), JSON.stringify(sent[0]));
  check('the sender is thanked', /Thanks!/.test(await p3.textContent('#addMsg')));
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
  check('nobody can read submissions back; only new ones can be added', rules.trackSubmit.$id['.read'] === false && /!data\.exists\(\)/.test(rules.trackSubmit.$id['.write']));

  console.log('\n=== RaceDay 2 switch ===');
  const html = fs.readFileSync(path.join(ROOT, 'raceday2/index.html'), 'utf8');
  check('RaceDay 2 has the "Send race notes … on Driven" switch', /function drivenListHtml\(\)/.test(html) && /S\.settings\.drivenList = false/.test(html));
  check('RaceDay 2 has "Your track on the map" for licensed tracks', /function renderMapLink\(\)/.test(html) && /trackLic\//.test(html) && /function mapPaid\(\)/.test(html));

  const dv = fs.readFileSync(path.join(ROOT, 'driven/index.html'), 'utf8');
  check('Driven reloads itself after an update when the phone comes back to it', /controllerchange/.test(dv) && /r\.update\(\)/.test(dv) && /location\.reload\(\)/.test(dv));
  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
