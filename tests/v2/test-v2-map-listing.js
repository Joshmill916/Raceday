// Your track on the map (2026-12-23, Josh: "give tracks the opportunity to link to RaceDay officially if they
// purchase RaceDay then their website would work"). Admin → Track identity → "Your track on the map".
// Guards: a track without a paid license sees how to get the listing and can't set one; a licensed track
// searches the US track list (/map/tracks.json), picks its listing and gives its website, saved at
// S.settings.mapLink = {id, site} (synced with settings); the license code is written to trackLic/<room> (the
// server checks it before trackDir shows the website); a bad address is refused; Remove clears it.
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..'); const PORT = 8894;
let pass = 0, fail = 0;
const check = (n, ok, x) => { if (ok) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (x ? ' — ' + x : '')); } };

(async () => {
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (e, d) => {
      if (e) { res.writeHead(404); res.end(); return; }
      const ext = path.extname(u);
      res.writeHead(200, { 'Content-Type': ext === '.js' ? 'application/javascript' : ext === '.json' ? 'application/json' : 'text/html' }); res.end(d);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errs = [], alerts = [];
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
  const p = await ctx.newPage();
  await p.route(/^(?!http:\/\/localhost)/, r => r.abort());
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => { alerts.push(d.message()); d.accept(); });
  await p.goto(`http://localhost:${PORT}/raceday2/?demo=1`); await p.waitForTimeout(900);
  await p.evaluate(() => { localStorage.setItem('rd_role_v2', 'admin'); sessionStorage.setItem('rd_admin_ok', '1'); });
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'map/tracks.json'), 'utf8')).tracks;
  const WOA = list.find(t => t.name === 'Wide Open Acres');

  console.log('— no license —');
  const free = await p.evaluate(() => { S.license = null; delete S.settings.mapLink; save(); admOpen('track'); return document.getElementById('mapLinkCard').textContent; });
  check('the card explains the listing comes with a license', /Official listing comes with a RaceDay license/.test(free), free.slice(0, 200));
  check('no way to set a listing without one', await p.evaluate(() => !document.getElementById('mapQ') && !document.getElementById('mapSite')));
  await p.evaluate(id => pickMapTrack(id), WOA.id);
  check('picking is refused without a license', await p.evaluate(() => !S.settings.mapLink));

  console.log('— Get your track on Driven (Admin home) —');
  const inv = await p.evaluate(() => { window.__demo = S.demo; S.demo = false; localStorage.removeItem('rd_dv_invite_hide'); admHome();
    const c = document.getElementById('dvInvite'); return c ? c.textContent : ''; });
  check('sync off: Admin home says the track isn\'t on Driven and offers Turn on sync', /Get your track on Driven/.test(inv) && /turn on Multi-device sync/.test(inv) && /Turn on sync/.test(inv), inv.slice(0, 200));
  check('Not now hides it on this device', await p.evaluate(() => { drivenInviteLater(); return !document.getElementById('dvInvite'); }));
  const inv2 = await p.evaluate(() => { localStorage.removeItem('rd_dv_invite_hide'); window.__sync = syncOn; syncOn = () => true; S.track.name = ''; admHome();
    const c = document.getElementById('dvInvite'); return c ? c.textContent : ''; });
  check('sync on but no name: asks for the track name', /Add your track's name/.test(inv2), inv2.slice(0, 200));
  check('sync on + named: no card', await p.evaluate(() => { S.track.name = 'Wide Open Acres'; admHome(); return !document.getElementById('dvInvite'); }));
  check('never in the demo or when Driven listing is switched off', await p.evaluate(() => {
    syncOn = window.__sync; S.track.name = 'Wide Open Acres'; S.settings.drivenList = false; admHome(); const a = !document.getElementById('dvInvite');
    delete S.settings.drivenList; S.demo = true; admHome(); const b = !document.getElementById('dvInvite'); S.demo = window.__demo; return a && b; }));

  console.log('— licensed track —');
  await p.evaluate(() => {
    window.__w = [];
    window.firebase = { apps: [1], database: () => ({ ref: path => ({ set: v => { window.__w.push([path, v]); return Promise.resolve(); } }) }) };
    syncOn = () => true; S.sync = Object.assign({}, S.sync, { key: 'SPEEDWAYX7Q' }); Staff.ok = true;
    S.track.name = 'Wide Open Acres';
    S.license = { code: 'WOA-S2099-' + licCheck('WOA', 'S2099'), name: 'WOA', exp: 'S2099' };
    save(); admOpen('track');
  });
  await p.waitForTimeout(500);
  check('the track list loads and suggests matches for the track name', await p.evaluate(() => /Wide Open Acres/.test(document.getElementById('mapPickRows').textContent)));
  await p.evaluate(() => { const i = document.getElementById('mapQ'); i.value = 'daytona'; i.dispatchEvent(new Event('input')); });
  check('search finds other tracks too', await p.evaluate(() => /Daytona International Speedway/.test(document.getElementById('mapPickRows').textContent)));
  await p.evaluate(id => pickMapTrack(id), WOA.id);
  check('picking a listing saves its id', await p.evaluate(id => S.settings.mapLink && S.settings.mapLink.id === id, WOA.id));
  check('the card shows the chosen listing', /Wide Open Acres/.test(await p.textContent('#mapLinkCard')) && /Change/.test(await p.textContent('#mapLinkCard')));
  check('the license code goes to trackLic/<room> for the server to check', await p.evaluate(() => window.__w.some(([path, v]) => path === 'trackLic/SPEEDWAYX7Q' && v.code === S.license.code && v.at > 0)));
  alerts.length = 0;
  await p.evaluate(() => saveMapSite('not a website'));
  check('a bad website is refused', alerts.length === 1 && await p.evaluate(() => !S.settings.mapLink.site));
  await p.evaluate(() => saveMapSite('wideopenacres.com'));
  check('a website is saved', await p.evaluate(() => S.settings.mapLink.site === 'wideopenacres.com'));
  check('the listing link syncs with settings', await p.evaluate(() => SYNC_FIELDS.indexOf('settings') >= 0));
  await p.evaluate(() => clearMapLink());
  check('Remove clears the listing link', await p.evaluate(() => !S.settings.mapLink));

  console.log('— a lapsed pass —');
  const lapsed = await p.evaluate(() => { S.license = { code: 'WOA-S2001-' + licCheck('WOA', 'S2001'), name: 'WOA', exp: 'S2001' }; save(); admOpen('track'); return document.getElementById('mapLinkCard').textContent; });
  check('an expired license gets the license note again', /Official listing comes with a RaceDay license/.test(lapsed));

  check('no page errors', errs.length === 0, errs.join(' | '));
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
