// Driven: "My Driven pass". A live card gets a button on Home that shows the driver's QR full screen
// on white with the link code, for the sign-up table to scan. The QR holds the picture link
// (raceday-d32dd.web.app/d/CODE), which RaceDay 2's parseDrivenCode() reads; a card that isn't
// live has no button. Done closes it. RaceDay 2's sign-up puts "Scan Driven QR" at the top.
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8871;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};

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
  await page.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  await page.evaluate(() => { localStorage.clear(); $id('obName').value = 'Kaden Harper'; completeOnboarding(); nav('home'); });
  await page.waitForTimeout(200);

  console.log('\n=== Card not live yet ===');
  check('no Driven pass button before the card is live', await page.evaluate(() => !document.querySelector('#page-home .rp-open')));

  console.log('\n=== Live card ===');
  await page.evaluate(() => { P.driver.number = '47'; P.publishedAt = Date.now(); P.shortCode = 'K7Q2M4XN'; renderHome(); });
  check('Home shows "My Driven pass"', await page.evaluate(() => /My Driven pass/.test((document.querySelector('#page-home .rp-open') || {}).textContent || '')));
  await page.click('#page-home .rp-open');
  await page.waitForTimeout(150);
  const pass1 = await page.evaluate(() => { const o = $id('racePass'); return o ? o.innerText : ''; });
  check('the pass opens full screen', await page.evaluate(() => { const o = $id('racePass'); if (!o) return false; const r = o.getBoundingClientRect(); return r.width >= innerWidth - 1 && r.height >= innerHeight - 1; }));
  check('the pass shows the name, number and link code', /KADEN HARPER|Kaden Harper/i.test(pass1) && /#47/.test(pass1) && /K7Q2M4XN/.test(pass1), pass1);
  check('the QR is drawn', await page.evaluate(() => { const c = $id('rpQR'); return !!c && c.width > 100; }));
  check('the QR holds the picture link', await page.evaluate(() => shareCardUrl() === 'https://raceday-d32dd.web.app/d/K7Q2M4XN'));
  await page.click('#racePass .rp-close');
  check('Done closes the pass', await page.evaluate(() => !$id('racePass')));

  console.log('\n=== RaceDay 2 reads the pass and shows Scan first ===');
  const html = fs.readFileSync(path.join(ROOT, 'raceday2/index.html'), 'utf8');
  const src = html.match(/function parseDrivenCode\(text\) \{[\s\S]*?\n\}/)[0];
  const parse = new Function(src + '; return parseDrivenCode;')();
  check('the picture link gives the link code', parse('https://raceday-d32dd.web.app/d/K7Q2M4XN') === 'K7Q2M4XN');
  check('the public page link gives the link code', parse('https://victoryraceday.com/d/?k7q2m4xn') === 'K7Q2M4XN');
  check('another site\'s link is refused', parse('https://example.com/d/K7Q2M4XN') === null);
  check('the old RDPROFILE code still works', parse('RDPROFILE:prof_oz0yws5pjmal') === 'prof_oz0yws5pjmal');
  const v2 = await ctx.newPage();
  v2.on('pageerror', e => { errors.push(e.message); console.log('  ⚠️ v2 page error:', e.message); });
  await v2.route(/firebaseio\.com|gstatic\.com|cloudfunctions\.net|cloudflareinsights|script\.google\.com/, r => r.abort());
  await v2.goto(`http://localhost:${PORT}/raceday2/index.html`, { waitUntil: 'domcontentloaded' });
  await v2.waitForTimeout(800);
  await v2.evaluate(() => { if (!S.classes.length) { addClassNamed('Junior 80cc', 200); save(); } nav('signup'); });
  await v2.waitForTimeout(200);
  check('sign-up shows the Scan Driven QR button without opening anything', await v2.evaluate(() => {
    const b = [...document.querySelectorAll('#signup button, button')].find(x => /Scan Driven QR/.test(x.textContent));
    return !!b && !b.closest('details') && b.offsetParent !== null;
  }));
  check('the scan button sits above the driver name', await v2.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /Scan Driven QR/.test(x.textContent));
    return !!b && !!(b.compareDocumentPosition(document.getElementById('dName')) & Node.DOCUMENT_POSITION_FOLLOWING);
  }));

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
