// Driven sponsor links (Pro, 2026-12-10). A Pro driver can give each sponsor a website; on the
// Pro card (Driven) and the public page (/d/) the sponsor plate opens it in a new tab.
// 1. Settings: Pro gets one website box per sponsor; a bad website is refused; free gets a note only.
// 2. The card carries sponsorLinks only for Pro with at least one link; caps match the rules.
// 3. Restore brings the links back; a bad link on the card is dropped.
// 4. /d/ shows links only for Pro, and only links that pass the check (no javascript:, no quotes).
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8879;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};
const TYPES = { '.js': 'application/javascript', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/json' };
(async () => {
  const server = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    fs.readFile(path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u), (err, data) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(u)] || 'text/html' }); res.end(data);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const errors = [], alerts = [];
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => { alerts.push(d.message()); d.accept(); });
  await page.route(/^(?!http:\/\/localhost)/, r => r.abort());
  await page.goto(`http://localhost:${PORT}/driven/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    localStorage.clear();
    P = newProfile('Casey Rivera', '', 'Riverside, CA', null);
    P.profileId = 'prof_caseyriv47ab'; P.driver.number = '47'; P.driver.teamColor = '#d62828';
    P.sponsors = [{ name: 'Smith Auto' }, { name: 'Apex Racing' }];
    window.firebase = { database: { ServerValue: { TIMESTAMP: 1 } } };
    save();
    document.getElementById('onboardModal').style.display = 'none';
  });

  console.log('\n=== 1. The website check ===');
  const urls = await page.evaluate(() => ({
    bare: sponsorUrl('smithauto.com'), full: sponsorUrl('https://apex.racing/shop?x=1'), http: sponsorUrl('http://old.example.com'),
    js: sponsorUrl('javascript:alert(1)'), quote: sponsorUrl('evil.com/"onmouseover=x'), space: sponsorUrl('my site.com'),
    nodot: sponsorUrl('localhost'), creds: sponsorUrl('https://a:b@evil.com'), long: sponsorUrl('a.com/' + 'x'.repeat(250)), empty: sponsorUrl('  ')
  }));
  check('a bare name gets https:// and a full link is kept', urls.bare === 'https://smithauto.com/' && urls.full === 'https://apex.racing/shop?x=1' && urls.http === 'http://old.example.com/', JSON.stringify(urls));
  check('javascript:, quotes, spaces, no dot, a login in the link and over 200 characters are all refused',
    !urls.js && !urls.quote && !urls.space && !urls.nodot && !urls.creds && !urls.long && !urls.empty, JSON.stringify(urls));

  console.log('\n=== 2. Free driver ===');
  const free = await page.evaluate(() => { nav('settings'); return { boxes: !!$id('stSpUrl0'), note: /Pro links each sponsor name/.test($id('page-settings').innerText) }; });
  check('free Settings has no website boxes, just a note that Pro has it', !free.boxes && free.note, JSON.stringify(free));
  check('a free card never carries sponsorLinks, even with a saved website', await page.evaluate(() => {
    P.sponsors[0].url = 'https://smithauto.com/'; const c = cardPayload(); const s = cardStrings(); delete P.sponsors[0].url;
    return !('sponsorLinks' in c) && s.sponsorLinks === '';
  }));

  console.log('\n=== 3. Pro driver ===');
  await page.evaluate(() => { P.tier = 'pro'; P.premiumCode = localPremiumCode(P.profileId); save(); nav('settings'); });
  check('Pro Settings shows one website box per sponsor', await page.evaluate(() => !!$id('stSpUrl0') && !!$id('stSpUrl1') && !$id('stSpUrl2') && $id('stSpUrl0').getAttribute('data-name') === 'Smith Auto'));
  check('no links yet: the card carries no sponsorLinks key', await page.evaluate(() => !('sponsorLinks' in cardPayload())));
  alerts.length = 0;
  check('a bad website is refused and nothing is saved', await page.evaluate(() => {
    $id('stSpUrl0').value = 'javascript:alert(1)'; saveProfileFields(); return !P.sponsors[0].url;
  }) && alerts.some(a => /doesn't look right/.test(a)), alerts.join(' | '));
  const saved = await page.evaluate(() => {
    nav('settings'); $id('stSpUrl0').value = 'smithauto.com'; $id('stSpUrl1').value = '';
    $id('stSponsors').value = 'Smith Auto, Apex Racing, Kart Barn'; saveProfileFields();
    return { sp: JSON.parse(JSON.stringify(P.sponsors)), c: cardPayload().sponsorLinks, boxes: (nav('settings'), !!$id('stSpUrl2')) };
  });
  check('saving keeps the website on its sponsor and adds the new sponsor without one',
    saved.sp.length === 3 && saved.sp[0].url === 'https://smithauto.com/' && !saved.sp[1].url && !saved.sp[2].url, JSON.stringify(saved.sp));
  check('the card carries the links in sponsor order', saved.c === JSON.stringify(['https://smithauto.com/', '', '']), saved.c);
  check('the new sponsor gets its own website box after saving', saved.boxes);
  check('renaming the sponsor list keeps a website with its sponsor', await page.evaluate(() => {
    $id('stSponsors').value = 'Kart Barn, Smith Auto'; saveProfileFields();
    return P.sponsors[0].name === 'Kart Barn' && !P.sponsors[0].url && P.sponsors[1].url === 'https://smithauto.com/';
  }));
  const card = await page.evaluate(() => { nav('card'); const a = $id('page-card').querySelector('.ph-spons a.s'); const spans = $id('page-card').querySelectorAll('.ph-spons span.s').length;
    return a ? { href: a.getAttribute('href'), target: a.target, rel: a.rel, text: a.textContent, spans } : null; });
  check('Pro card: the sponsor with a website is a link that opens in a new tab', card && card.href === 'https://smithauto.com/' && card.target === '_blank' && /noopener/.test(card.rel) && /nofollow/.test(card.rel) && card.text === 'Smith Auto' && card.spans === 1, JSON.stringify(card));
  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules.profiles.$id.card;
  check('cap matches the database rules (1500)', await page.evaluate(() => CARD_CAPS.sponsorLinks === 1500) && /<= 1500/.test((rules.sponsorLinks || {})['.validate'] || ''));

  console.log('\n=== 4. Restore ===');
  check('restore brings the links back by position; a bad one is dropped', await page.evaluate(() => {
    const p = newProfile('X', '', '', null); p.profileId = P.profileId;
    applyCardToProfile(p, { name: 'Casey Rivera', num: '47', sponsors: 'Smith Auto · Apex Racing', sponsorLinks: JSON.stringify(['https://smithauto.com/', 'javascript:x']), updatedAt: 1 });
    return p.sponsors[0].url === 'https://smithauto.com/' && !p.sponsors[1].url;
  }));
  check('a card without sponsorLinks keeps this phone\'s websites for the same sponsors', await page.evaluate(() => {
    const p = newProfile('X', '', '', null); p.profileId = P.profileId; p.sponsors = [{ name: 'Smith Auto', url: 'https://smithauto.com/' }];
    applyCardToProfile(p, { name: 'Casey Rivera', num: '47', sponsors: 'Smith Auto · Apex Racing', updatedAt: 1 });
    return p.sponsors[0].url === 'https://smithauto.com/' && !p.sponsors[1].url;
  }));
  check('garbage in sponsorLinks does not break restore', await page.evaluate(() => {
    const p = newProfile('X', '', '', null); p.profileId = P.profileId;
    applyCardToProfile(p, { name: 'Casey Rivera', num: '47', sponsors: 'Smith Auto', sponsorLinks: '{not json', updatedAt: 1 });
    return p.sponsors.length === 1 && !p.sponsors[0].url;
  }));

  console.log('\n=== 5. Public page (/d/) ===');
  let CARD = { name: 'Casey Rivera', num: '47', teamColor: '#d62828', sponsors: 'Smith Auto · Apex Racing · Kart Barn',
    sponsorLinks: JSON.stringify(['https://smithauto.com/', 'javascript:alert(1)', 'kartbarn.com" onclick="x']), updatedAt: 1 };
  let ENT = { tier: 'pro', status: 'active' };
  const pub = await browser.newPage({ viewport: { width: 390, height: 844 } });
  pub.on('pageerror', e => errors.push(e.message));
  await pub.route(/^(?!http:\/\/localhost)/, r => {
    const url = r.request().url(); if (!/firebaseio/.test(url)) return r.abort();
    const u = new URL(url).pathname; const j = v => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (u === '/profiles_short/CASEY047.json') return j('prof_casey047abc');
    if (u.endsWith('/card.json')) return j(CARD);
    if (u.endsWith('/entitlement.json')) return j(ENT);
    return j(null);
  });
  const load = async () => { await pub.goto(`http://localhost:${PORT}/d/?CASEY047`, { waitUntil: 'domcontentloaded' }); await pub.waitForSelector('.actions button'); };
  await load();
  const dp = await pub.evaluate(() => ({ links: [...document.querySelectorAll('.ph-spons a.s')].map(a => ({ href: a.getAttribute('href'), t: a.target, rel: a.rel, text: a.textContent })),
    plain: document.querySelectorAll('.ph-spons span.s').length, onclick: !!document.querySelector('[onclick="x"]'), scroll: document.documentElement.scrollWidth > innerWidth }));
  check('Pro public page: Smith Auto links to its website in a new tab', dp.links.length === 1 && dp.links[0].href === 'https://smithauto.com/' && dp.links[0].t === '_blank' && /noopener/.test(dp.links[0].rel) && dp.links[0].text === 'Smith Auto', JSON.stringify(dp));
  check('…the javascript: and quote-breaking links stay plain text', dp.plain === 2 && !dp.onclick);
  check('…no sideways scroll on a phone', !dp.scroll);
  ENT = null;
  await load();
  check('free public page: no sponsor links even if the card has them', await pub.evaluate(() => !document.querySelector('a[href*="smithauto"]') && !!document.querySelector('.sponsors')));

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
