// Driven sponsor links (Pro, 2026-12-10). A Pro driver can give each sponsor a website; on the
// Pro card (Driven) and the public page (/d/) the sponsor plate opens it in a new tab.
// 1. Settings: Pro gets one website box per sponsor; a bad website is refused; free gets a note only.
// 2. The card carries sponsorLinks only for Pro with at least one link; caps match the rules.
// 3. Restore brings the links back; a bad link on the card is dropped.
// 4. /d/ shows links only for Pro, and only links that pass the check (no javascript:, no quotes).
// 5. Kid safety: adult words/endings refused; Cloudflare's family DNS (faked here) must say 'ok'
//    before a website is saved AND before a plate becomes tappable; tapping shows "You're leaving
//    Driven" with the site before anything opens.
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'); const PORT = 8879;
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? ' — ' + extra : '')); }
};
// Fake Cloudflare family DNS: badsite.com is filtered, nosuch.com doesn't exist, the rest are fine.
const DNS = { 'badsite.com': { Status: 0, Answer: [{ data: '0.0.0.0' }], Comment: ['EDE(17): Filtered'] }, 'nosuch.com': { Status: 3 } };
let dnsCalls = 0;
const fakeDns = r => { dnsCalls++; const name = new URL(r.request().url()).searchParams.get('name');
  return r.fulfill({ status: 200, contentType: 'application/dns-json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(DNS[name] || { Status: 0, Answer: [{ data: '13.248.169.48' }] }) }); };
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
  await page.route(/^(?!http:\/\/localhost)/, r => /family\.cloudflare-dns\.com/.test(r.request().url()) ? fakeDns(r) : r.abort());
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
    nodot: sponsorUrl('localhost'), porn: sponsorUrl('bestporn.com'), tld: sponsorUrl('fun.xxx'), path: sponsorUrl('ok.com/onlyfans/me'),
    essex: sponsorUrl('essexkarts.co.uk'), adultEd: sponsorUrl('sussexcounty.gov'), creds: sponsorUrl('https://a:b@evil.com'), long: sponsorUrl('a.com/' + 'x'.repeat(250)), empty: sponsorUrl('  ')
  }));
  check('a bare name gets https:// and a full link is kept', urls.bare === 'https://smithauto.com/' && urls.full === 'https://apex.racing/shop?x=1' && urls.http === 'http://old.example.com/', JSON.stringify(urls));
  check('adult words and endings are refused (porn, .xxx, onlyfans in the path)', !urls.porn && !urls.tld && !urls.path, JSON.stringify(urls));
  check('…but ordinary places like Essex and Sussex are fine', urls.essex === 'https://essexkarts.co.uk/' && urls.adultEd === 'https://sussexcounty.gov/');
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
  alerts.length = 0;
  check('an adult-word website is refused right away (no lookup needed)', await page.evaluate(() => {
    nav('settings'); $id('stSpUrl0').value = 'hotporn.com'; saveProfileFields(); return !P.sponsors[0].url;
  }) && alerts.some(a => /aren't safe for kids/.test(a)), alerts.join(' | '));
  alerts.length = 0;
  await page.evaluate(() => { nav('settings'); $id('stSpUrl0').value = 'badsite.com'; saveProfileFields(); });
  await page.waitForTimeout(300);
  check('a site on the family filter is refused and nothing is saved', await page.evaluate(() => !P.sponsors[0].url) && alerts.some(a => /aren't safe for kids/.test(a)), alerts.join(' | '));
  alerts.length = 0;
  await page.evaluate(() => { nav('settings'); $id('stSpUrl0').value = 'nosuch.com'; saveProfileFields(); });
  await page.waitForTimeout(300);
  check('a website that doesn\'t exist is refused with "check the spelling"', await page.evaluate(() => !P.sponsors[0].url) && alerts.some(a => /Couldn't find nosuch\.com/.test(a)), alerts.join(' | '));
  await page.evaluate(() => {
    nav('settings'); $id('stSpUrl0').value = 'smithauto.com'; $id('stSpUrl1').value = '';
    $id('stSponsors').value = 'Smith Auto, Apex Racing, Kart Barn'; saveProfileFields();
  });
  await page.waitForTimeout(300);
  const saved = await page.evaluate(() => {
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
  await page.evaluate(() => { window.__opened = []; window.open = (u, t, f) => { __opened.push([u, t, f]); return null; }; nav('card'); });
  await page.waitForTimeout(300);
  const card = await page.evaluate(() => { const el = $id('page-card').querySelectorAll('.ph-spons .s.lnk'); const a = el[0];
    return { n: el.length, sp: a && a.getAttribute('data-sp'), text: a && a.textContent, role: a && a.getAttribute('role'), plain: $id('page-card').querySelectorAll('.ph-spons .s:not(.lnk)').length }; });
  check('Pro card: only the sponsor with a checked website becomes tappable', card.n === 1 && card.sp === 'https://smithauto.com/' && card.text === 'Smith Auto' && card.role === 'link' && card.plain === 1, JSON.stringify(card));
  const leave = await page.evaluate(() => { $id('page-card').querySelector('.ph-spons .s.lnk').click(); const o = document.querySelector('.sp-leave');
    return { shown: !!o, host: o && o.querySelector('.sp-host').textContent, opened: __opened.length, text: o && o.innerText }; });
  check('tapping it shows "You\'re leaving Driven" with the site, and opens nothing yet', leave.shown && leave.host === 'smithauto.com' && leave.opened === 0 && /leaving Driven/.test(leave.text), JSON.stringify(leave));
  check('Cancel closes it without opening the site', await page.evaluate(() => { document.querySelector('.sp-no').click(); return !document.querySelector('.sp-leave') && __opened.length === 0; }));
  check('Continue opens the site in a new tab with noopener', await page.evaluate(() => { $id('page-card').querySelector('.ph-spons .s.lnk').click(); document.querySelector('.sp-go').click();
    return !document.querySelector('.sp-leave') && __opened.length === 1 && __opened[0][0] === 'https://smithauto.com/' && __opened[0][1] === '_blank' && /noopener/.test(__opened[0][2]); }));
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
  let CARD = { name: 'Casey Rivera', num: '47', teamColor: '#d62828', sponsors: 'Smith Auto · Apex Racing · Kart Barn · Bad Co · Porn Co',
    sponsorLinks: JSON.stringify(['https://smithauto.com/', 'javascript:alert(1)', 'kartbarn.com" onclick="x', 'https://badsite.com/', 'https://porn.com/']), updatedAt: 1 };
  let ENT = { tier: 'pro', status: 'active' };
  const pub = await browser.newPage({ viewport: { width: 390, height: 844 } });
  pub.on('pageerror', e => errors.push(e.message));
  await pub.route(/^(?!http:\/\/localhost)/, r => {
    const url = r.request().url(); if (/family\.cloudflare-dns\.com/.test(url)) return fakeDns(r); if (!/firebaseio/.test(url)) return r.abort();
    const u = new URL(url).pathname; const j = v => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
    if (u === '/profiles_short/CASEY047.json') return j('prof_casey047abc');
    if (u.endsWith('/card.json')) return j(CARD);
    if (u.endsWith('/entitlement.json')) return j(ENT);
    return j(null);
  });
  const load = async () => { await pub.goto(`http://localhost:${PORT}/d/?CASEY047`, { waitUntil: 'domcontentloaded' }); await pub.waitForSelector('.actions button'); };
  await load();
  await pub.waitForTimeout(400);
  const dp = await pub.evaluate(() => ({ links: [...document.querySelectorAll('.ph-spons .s.lnk')].map(a => ({ sp: a.getAttribute('data-sp'), text: a.textContent })),
    plain: document.querySelectorAll('.ph-spons .s:not(.lnk)').length, onclick: !!document.querySelector('[onclick="x"]'), href: !!document.querySelector('.ph-spons a'), scroll: document.documentElement.scrollWidth > innerWidth }));
  check('Pro public page: only Smith Auto becomes tappable', dp.links.length === 1 && dp.links[0].sp === 'https://smithauto.com/' && dp.links[0].text === 'Smith Auto' && !dp.href, JSON.stringify(dp));
  check('…javascript:, quote-breaking, filtered and adult-word links all stay plain text', dp.plain === 4 && !dp.onclick, JSON.stringify(dp));
  check('…tapping shows the leaving step with the site', await pub.evaluate(() => { window.open = () => null; document.querySelector('.ph-spons .s.lnk').click();
    const o = document.querySelector('.sp-leave'); return !!o && o.querySelector('.sp-host').textContent === 'smithauto.com'; }));
  DNS['smithauto.com'] = { Status: 0, Answer: [{ data: '0.0.0.0' }], Comment: ['EDE(17): Filtered'] };
  await load(); await pub.waitForTimeout(400);
  check('a site that turns bad later loses its link on the next visit', await pub.evaluate(() => !document.querySelector('.ph-spons .s.lnk')));
  delete DNS['smithauto.com'];
  await pub.route(/family\.cloudflare-dns\.com/, r => r.abort());
  await load(); await pub.waitForTimeout(400);
  check('if the filter can\'t be reached, nothing is tappable (fails closed)', await pub.evaluate(() => !document.querySelector('.ph-spons .s.lnk') && document.querySelectorAll('.ph-spons .s').length === 5));
  await pub.unroute(/family\.cloudflare-dns\.com/);
  check('…no sideways scroll on a phone', !dp.scroll);
  ENT = null;
  await load();
  check('free public page: no sponsor links even if the card has them', await pub.evaluate(() => !document.querySelector('a[href*="smithauto"]') && !!document.querySelector('.sponsors')));

  check('no page errors', errors.length === 0, errors.join(' | '));
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); server.close();
  process.exit(fail ? 1 : 0);
})();
