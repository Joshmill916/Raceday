// v2: NASCAR Youth Series rules (2026 NYS National Rule Book), a class rule set (cls.rules = 'nys').
// §203 heats + passing points, Appendix Tables 1/3 mains ladder (6 lock, 4 transfer, X car),
// §306/307 race points (A 60-57…, B 25-23…, C and lower 10), rain-outs, and the built-in format.
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..'); const PORT = 8851;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};

(async () => {
  const server = http.createServer((req, res) => {
    const rel = req.url === '/' ? 'raceday2/index.html' : req.url.split('?')[0];
    fs.readFile(path.join(ROOT, rel), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForTimeout(400);

  // n cars, ids = pills 1..n, one NYS class (+ a normal class that must stay unaffected).
  const seed = (n) => page.evaluate((n) => {
    closeSheet();
    S.track.name = 'Test Track';
    S.classes = [{ id: 1, name: 'Junior Honda', maxPill: 99, rules: 'nys' }, { id: 2, name: 'Stock', maxPill: 99 }];
    S.settings.maxHeat = 6; S.settings.maxFeature = 20; S.settings.heatFill = 'block';
    S.settings.points = { mode: 'fixed', table: [10, 8, 6, 5, 4, 3, 2, 1], beyond: 0 };
    S.roster = []; S.raceDay = { date: today(), entries: [], heatResults: {}, pointsRace: {}, resultGov: {}, resultVersions: {} };
    for (let i = 1; i <= n; i++) {
      S.roster.push({ id: i, name: 'Driver ' + i, num: String(i) });
      S.raceDay.entries.push({ driverId: i, classId: 1, pill: i });
    }
    save();
  }, n);

  console.log('\n— Heats (§203 + heat setup): pill draw, max 8, dealt across heats, one round —');
  await seed(10);
  {
    const h = await page.evaluate(() => ({ heats: heatSet(classRacers(1), classById(1)).map(x => x.map(r => r.id).join()), sets: classHeats(classById(1)), passing: isPassing(classById(1)) }));
    check('10 cars → 2 heats, pills dealt 1,3,5… / 2,4,6… even with the track set to block fill', h.heats.join(' | ') === '1,3,5,7,9 | 2,4,6,8,10', h.heats.join(' | '));
    check('one round of heats, scored on passing points', h.sets === 1 && h.passing);
    const big = await page.evaluate(() => { for (let i = 11; i <= 30; i++) { S.roster.push({ id: i, name: 'D' + i, num: String(i) }); S.raceDay.entries.push({ driverId: i, classId: 1, pill: i }); }
      const hs = heatSet(classRacers(1), classById(1)); return hs.map(x => x.length).join(); });
    check('30 cars → 4 heats of at most 8 (the rulebook example)', big === '8,8,7,7', big);
  }
  await seed(10);
  {
    const st = await page.evaluate(() => {
      const res = getRes(1);
      [1, 9, 3, 5, 7].forEach((id, i) => { res['h1_' + id] = i + 1; });    // heat 1 (start 1,3,5,7,9): #9 from 5th to 2nd
      [2, 4, 6, 8, 10].forEach((id, i) => { res['h1_' + id] = i + 1; });   // heat 2 straight up
      save();
      return calcStandings(1).map(s => ({ id: s.id, pts: s.pts }));
    });
    const pts = Object.fromEntries(st.map(s => [s.id, s.pts]));
    check('finish points 55-52-49-46-43 + 1 per car passed (#9: 52 + 3 = 55)', pts[1] === 55 && pts[9] === 55 && pts[3] === 49 && pts[2] === 55 && pts[10] === 43, JSON.stringify(pts));
    check('ties go to who earned the points first (earlier heat), then the pill draw: #9 (heat 1, pill 9) ahead of #2 (heat 2)',
      st.map(s => s.id).join() === '1,9,2,4,3,6,5,8,7,10', st.map(s => s.id).join());
    const fd = await page.evaluate(() => { const fd = featureData(1); return { a: featureGridOrder(fd, 1).map(r => r.id).join(), mains: fd.mains.length }; });
    check('12 cars or fewer: everyone starts the A-main, by points', fd.a === '1,9,2,4,3,6,5,8,7,10' && fd.mains === 0, JSON.stringify(fd));
    const dp = await page.evaluate(() => {
      const res = getRes(1); [1, 9, 2, 4, 3, 6, 5, 8].forEach((id, i) => { res['ft_' + id] = i + 1; });
      res.ft_7 = 'DNF';                       // drops out → 9th-place points
      save(); return dayPoints(1);            // #10 never attempts the main → last place
    });
    check('A-main points 60-57-54…: 1st 60, 8th 39', dp[1] === 60 && dp[9] === 57 && dp[8] === 39, JSON.stringify(dp));
    check('a DNF scores where it dropped out (9th = 36)', dp[7] === 36, JSON.stringify(dp));
    check('no result in the main (did not attempt) = last-place points (10th = 33)', dp[10] === 33, JSON.stringify(dp));
    const np = await page.evaluate(() => { S.raceDay.entries.find(e => e.driverId === 1).noPoints = true; save(); const d = dayPoints(1); S.raceDay.entries.find(e => e.driverId === 1).noPoints = false; save(); return d[1]; });
    check('"No pts" on the entry (unsportsmanlike / illegal DQ) = no points for the day', np === undefined, String(np));
  }

  console.log('\n— Table 1: number of lower mains by car count —');
  {
    const t = await page.evaluate(() => [12, 13, 16, 17, 20, 21, 22, 23, 28, 29, 30, 31, 34, 35, 38, 39, 40, 41, 45].map(n => n + ':' + nysLowerMains(n)).join(' '));
    check('matches the rulebook for every band from 12 to 45 cars', t === '12:0 13:1 16:1 17:2 20:2 21:2 22:2 23:3 28:3 29:4 30:4 31:4 34:4 35:5 38:5 39:5 40:5 41:6 45:6', t);
  }

  console.log('\n— 23 cars: A + B, C, D mains (6 lock, top 4 transfer, 5th = X car) —');
  await seed(23);
  {
    const r = await page.evaluate(() => {
      const res = getRes(1);
      heatSet(classRacers(1), classById(1)).forEach(heat => heat.forEach((d, i) => { res['h1_' + d.id] = i + 1; }));   // everyone finishes where they started
      const st = calcStandings(1).map(s => s.id).join();
      let fd = featureData(1);
      const shape = fd.mains.map(m => m.label + ':' + m.drivers.map(d => d.id).join(',')).join(' | ');
      [23, 22, 21, 20, 19].forEach((id, i) => { res[bmKey(2, id)] = i + 1; });                      // D-main
      [20, 13, 14, 15, 16, 17, 18, 21, 22, 23].forEach((id, i) => { res[bmKey(1, id)] = i + 1; });  // C-main
      [7, 8, 9, 10, 11, 12, 20, 13, 14, 15].forEach((id, i) => { res[bmKey(0, id)] = i + 1; });     // B-main
      save(); fd = featureData(1);
      const by = l => fd.mains.find(m => m.label === l);
      return { st, shape, c: by('C-main').drivers.map(d => d.id).join(), b: by('B-main').drivers.map(d => d.id).join(),
        a: featureGridOrder(fd, 1).map(d => d.id).join(), x: [by('D-main').xCar, by('C-main').xCar, by('B-main').xCar].join() };
    });
    check('standings follow the heats (ties → earlier heat)', r.st === Array.from({ length: 23 }, (_, i) => i + 1).join(), r.st);
    check('7th-12th lock into the B-main, 13th-18th the C-main, the rest the D-main', r.shape === 'D-main:19,20,21,22,23 | C-main:13,14,15,16,17,18 | B-main:7,8,9,10,11,12', r.shape);
    check('D-main top 4 start 7th-10th in the C-main, in finishing order', r.c === '13,14,15,16,17,18,23,22,21,20', r.c);
    check('C-main top 4 start 7th-10th in the B-main', r.b === '7,8,9,10,11,12,20,13,14,15', r.b);
    check('A-main: top 6 + B-main top 4 in 7th-10th', r.a === '1,2,3,4,5,6,7,8,9,10', r.a);
    check('5th in each lower main is the X car (D #19, C #16, B #11)', r.x === '19,16,11', r.x);
    const dp = await page.evaluate(() => { const res = getRes(1); [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach((id, i) => { res['ft_' + id] = i + 1; }); save(); return dayPoints(1); });
    check('B-main 5th-10th score 25-23-21-19-17-15', [11, 12, 20, 13, 14, 15].map(id => dp[id]).join() === '25,23,21,19,17,15', [11, 12, 20, 13, 14, 15].map(id => dp[id]).join());
    check('B-main transfers score their A-main finish (7th = 42 … 10th = 33)', dp[7] === 42 && dp[10] === 33, JSON.stringify([dp[7], dp[10]]));
    check('everyone who doesn\'t transfer past the C-main gets 10', [16, 17, 18, 21, 22, 23, 19].every(id => dp[id] === 10), JSON.stringify([16, 17, 18, 21, 22, 23, 19].map(id => dp[id])));
    check('every driver scores', Object.keys(dp).length === 23);

    console.log('\n— §307 rain-outs —');
    const rain = await page.evaluate(() => {
      const out = {};
      ['heats', 'mains', 'amain'].forEach(k => { setNysRain(1, k); out[k] = dayPoints(1); });
      setNysRain(1, ''); out.none = dayPoints(1)[1];
      return out;
    });
    check('before every heat was run: 30 points each', Object.values(rain.heats).every(v => v === 30) && Object.keys(rain.heats).length === 23);
    check('heats run, mains rained out: A-main 45, B-main 21, C and lower 10', rain.mains[1] === 45 && rain.mains[6] === 45 && rain.mains[7] === 21 && rain.mains[12] === 21 && rain.mains[13] === 10 && rain.mains[23] === 10, JSON.stringify(rain.mains));
    check('lower mains run, A-main rained out: A-main drivers 45, lower mains scored as run', rain.amain[1] === 45 && rain.amain[10] === 45 && rain.amain[11] === 25 && rain.amain[19] === 10, JSON.stringify(rain.amain));
    check('clearing the rain-out goes back to the finishes', rain.none === 60, String(rain.none));

    const snap = await page.evaluate(() => { const s = buildSnapshot(); const c = s.classes.find(x => x.name === 'Junior Honda'); return c.points.length + ':' + (c.points.find(p => p.driverId === 11) || {}).pts; });
    check('the archived night keeps the NYS points', snap === '23:25', snap);
  }

  console.log('\n— Results page —');
  {
    const html = await page.evaluate(() => { nav('results'); resTab = 1; renderResults(); return (document.getElementById('resBody') || {}).innerHTML || ''; });
    check('shows the A-main, the X car and the rain-out picker', /A-main/.test(html) && /X car/.test(html) && /Rain-out/.test(html), html.slice(0, 200));
  }

  console.log('\n— Pill draw, formats, other classes —');
  {
    const pills = await page.evaluate(() => { let k = 0; const r = Math.random; Math.random = () => [0.9, 0.5, 0.7][k++ % 3]; S.raceDay.entries = []; const p = [drawPill(1), drawPill(1), drawPill(1)]; Math.random = r; return p.join(); });
    check('NYS pills are a real random draw (not 1, 2, 3 in sign-up order)', pills !== '1,2,3', pills);
    const f = await page.evaluate(() => {
      const c = { id: 9, name: 'X' }; const nys = fmtById('nys');
      fmtApply(c, nys.rules); const on = isNys(c) && fmtMatches(c, nys.rules) && !fmtMatches(c, fmtById('qual1').rules);
      fmtApply(c, fmtById('pill2').rules); const off = !isNys(c);
      fmtApply(c, nys.rules); fmtApply(c, { heats: 2 }); const savedOff = !isNys(c);
      const ok = fmtCheck({ rules: 'nys', heats: 1 }).problems.length === 0, bad = fmtCheck({ rules: 'usac' }).problems.length === 1;
      return { on, off, savedOff, ok, bad, exp: fmtFromClass(Object.assign({}, c, { rules: 'nys' })).rules };
    });
    check('the "NASCAR Youth Series" format turns the rules on and is recognized', f.on);
    check('picking another format (built-in or saved) turns them off', f.off && f.savedOff);
    check('format files accept rules "nys", refuse anything else, and export it', f.ok && f.bad && f.exp === 'nys', JSON.stringify(f));
    const other = await page.evaluate(() => { const c = classById(2); return !isNys(c) && classHeats(c) === 2 && !isPassing(c); });
    check('a normal class in the same night is unaffected', other);
  }

  check('no page errors', errs.length === 0, errs.join(' | '));
  console.log('\n' + pass + '/' + (pass + fail) + ' passed');
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
