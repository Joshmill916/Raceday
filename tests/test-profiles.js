// Profiles app: onboarding, profileId + QR, import/dedupe, stats, edit, unlink, delete, persistence
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const ROOT = require('path').resolve(__dirname, '..'); const PORT = 8797;
let pass = 0, fail = 0;
const check = (n, ok, x) => { if (ok) { pass++; console.log('  ✅ ' + n); } else { fail++; console.log('  ❌ ' + n + (x ? ' — ' + x : '')); } };

// A minimal valid 1x1 PNG, embedded so the photo-upload test is self-contained (no
// dependency on a fixture file that might not exist in a future run/environment).
const TEST_PNG_PATH = path.join(os.tmpdir(), 'driven-test-photo.png');
fs.writeFileSync(TEST_PNG_PATH, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
));

(async () => {
  const server = http.createServer((req, res) => {
    fs.readFile(path.join(ROOT, req.url === '/' ? 'index.html' : req.url.split('?')[0]), (e, d) => {
      if (e) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(d);
    });
  }).listen(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  // Never reach the real database. Since cards go live on create (2026-11-22), this
  // suite's "Alex Smith" was published to live Firebase on every run (17 fake cards
  // deleted 2026-12-01). Later sections stub window.firebase where they need it.
  const liveHits = [];
  await page.route(/gstatic\.com\/firebasejs|firebaseio\.com|googleapis\.com/, r => { liveHits.push(r.request().url()); r.abort(); });
  page.on('pageerror', e => { fail++; console.log('  ❌ PAGE ERROR: ' + e.message); });
  const dlgSeen = [];   // still auto-accepts everything (unchanged behavior); later
                        // sections read this to assert on alert/confirm TEXT too.
  page.on('dialog', d => { dlgSeen.push(d.message()); d.accept(); });
  const resetDlg = () => { dlgSeen.length = 0; };
  await page.goto(`http://localhost:${PORT}/driven/index.html`); await page.waitForTimeout(300);

  console.log('— Onboarding —');
  check('onboarding modal auto-opens on fresh install', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'flex'));
  await page.click('button.btn-go[onclick="completeOnboarding()"]'); await page.waitForTimeout(150);
  check('blocked with no name entered', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'flex'));
  await page.fill('#obName', 'Alex Smith');
  await page.fill('#obEmail', 'alex@example.com');
  await page.fill('#obHometown', 'Columbus, OH');
  await page.fill('#obAge', '16');
  await page.click('button.btn-go[onclick="completeOnboarding()"]'); await page.waitForTimeout(200);
  check('onboarding closes after valid submit', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'none'));
  check('profile created with driver fields', await page.evaluate(() => P.driver.name === 'Alex Smith' && P.driver.hometown === 'Columbus, OH' && P.driver.age === 16));
  check('profileId generated (prof_ prefix)', await page.evaluate(() => typeof P.profileId === 'string' && P.profileId.indexOf('prof_') === 0));
  check('home page active after onboarding', await page.evaluate(() => document.getElementById('page-home').classList.contains('active')));

  console.log('— Link page / QR —');
  await page.evaluate(() => nav('link')); await page.waitForTimeout(150);
  check('profileId shown on link page', (await page.textContent('#page-link')).includes(await page.evaluate(() => P.profileId)));
  check('QR canvas rendered (has size)', await page.evaluate(() => { const c = document.getElementById('linkQR'); return c && c.width > 0 && c.height > 0; }));
  check('no linked tracks yet', await page.evaluate(() => P.linkedTracks.length === 0));

  console.log('— Demo data / stats —');
  await page.evaluate(() => nav('settings')); await page.waitForTimeout(150);
  await page.click('button[onclick="loadDemoResults()"]'); await page.waitForTimeout(200);
  check('5 demo results imported', await page.evaluate(() => P.raceResults.length === 5));
  check('2 tracks auto-linked from demo import', await page.evaluate(() => P.linkedTracks.length === 2));
  const stats = await page.evaluate(() => computeStats());
  check('total races = 5', stats.total.races === 5, 'got ' + stats.total.races);
  check('total wins = 2', stats.total.wins === 2, 'got ' + stats.total.wins);
  check('total podiums = 4', stats.total.podiums === 4, 'got ' + stats.total.podiums);
  check('Junior 80cc class stats correct', stats.byClass['Junior 80cc'].races === 3 && stats.byClass['Junior 80cc'].wins === 1 && stats.byClass['Junior 80cc'].podiums === 3);
  check('Senior 100cc class stats correct', stats.byClass['Senior 100cc'].races === 2 && stats.byClass['Senior 100cc'].wins === 1 && stats.byClass['Senior 100cc'].podiums === 1);

  await page.evaluate(() => nav('home')); await page.waitForTimeout(150);
  const homeTxt = await page.textContent('#page-home');
  check('home feed shows recent races', homeTxt.includes('Riverside Speedway') && homeTxt.includes('Lonestar Speedway'));

  await page.evaluate(() => nav('stats')); await page.waitForTimeout(150);
  const statsTxt = await page.textContent('#page-stats');
  check('stats page renders class table', statsTxt.includes('Junior 80cc') && statsTxt.includes('Senior 100cc') && statsTxt.includes('Total'));

  console.log('— Import dedupe —');
  await page.evaluate(() => nav('settings')); await page.waitForTimeout(150);
  const dupAdded = await page.evaluate(() => ingestExport({ trackId: 'raceday_riverside', trackName: 'Riverside Speedway', date: '2026-06-14', results: [{ class: 'Junior 80cc', position: 1, points: 25 }] }));
  check('duplicate result (same track+date+class) not re-added', dupAdded === 0 && await page.evaluate(() => P.raceResults.length === 5));
  const newAdded = await page.evaluate(() => ingestExport({ trackId: 'raceday_riverside', trackName: 'Riverside Speedway', date: '2026-07-05', results: [{ class: 'Junior 80cc', position: 4, points: 15 }] }));
  check('new date/class result is added', newAdded === 1 && await page.evaluate(() => P.raceResults.length === 6));

  console.log('— Edit profile —');
  await page.fill('#stBio', 'Racing since I could reach the pedals.');
  await page.fill('#stSponsors', 'Smith Auto, Apex Racing');
  await page.click('button[onclick="saveProfileFields()"]'); await page.waitForTimeout(150);
  check('bio saved', await page.evaluate(() => P.driver.bio === 'Racing since I could reach the pedals.'));
  check('sponsors parsed into array', await page.evaluate(() => P.sponsors.length === 2 && P.sponsors[0].name === 'Smith Auto'));
  await page.evaluate(() => nav('card')); await page.waitForTimeout(150);
  const cardTxt = await page.textContent('#page-card');
  check('card page shows bio and sponsors', cardTxt.includes('Racing since I could reach the pedals.') && cardTxt.includes('Smith Auto') && cardTxt.includes('Apex Racing'));

  console.log('— Unlink track —');
  await page.evaluate(() => nav('link')); await page.waitForTimeout(150);
  await page.evaluate(() => unlinkTrack('raceday_lonestar')); await page.waitForTimeout(150);
  check('unlinked track removed from linkedTracks', await page.evaluate(() => P.linkedTracks.length === 1 && !P.linkedTracks.some(t => t.trackId === 'raceday_lonestar')));
  check('unlinking a track keeps its historical results', await page.evaluate(() => P.raceResults.some(r => r.trackId === 'raceday_lonestar')));

  console.log('— Persistence across reload —');
  const savedId = await page.evaluate(() => P.profileId);
  await page.reload(); await page.waitForTimeout(300);
  check('profile survives reload', await page.evaluate((id) => P && P.profileId === id, savedId));
  check('onboarding does NOT reopen', await page.evaluate(() => document.getElementById('onboardModal').style.display !== 'flex'));
  check('results survive reload', await page.evaluate(() => P.raceResults.length === 6));

  console.log('— Back up profile (full-fidelity export) —');
  await page.evaluate(() => nav('settings')); await page.waitForTimeout(150);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button[onclick="backupProfile()"]'),
  ]);
  const backupPath = await download.path();
  const backupJson = fs.readFileSync(backupPath, 'utf8');
  const backupParsed = JSON.parse(backupJson);
  check('backup file is valid JSON with the full profile shape', !!(backupParsed && backupParsed.profileId && backupParsed.driver));
  check('backup includes all 6 race results (the part a link code can never recover)', backupParsed.raceResults.length === 6);
  check('backup includes bio and sponsors', backupParsed.driver.bio === 'Racing since I could reach the pedals.' && backupParsed.sponsors.length === 2);
  const savedProfileId = backupParsed.profileId;

  console.log('— Delete profile —');
  await Promise.all([page.waitForNavigation(), page.click('button[onclick="deleteProfile()"]')]);
  await page.waitForSelector('#onboardModal');
  check('profile cleared from storage after delete', await page.evaluate(() => localStorage.getItem('profiles_v1') === null));
  check('onboarding shown again post-delete', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'flex'));

  console.log('— Restore from a full backup file (the bug that prompted this: no way to get an existing profile onto a fresh device) —');
  check('restore box starts hidden', await page.evaluate(() => document.getElementById('restoreBox').style.display === 'none'));
  await page.click('a[onclick="toggleRestore(event)"]'); await page.waitForTimeout(100);
  check('restore box reveals on tap', await page.evaluate(() => document.getElementById('restoreBox').style.display !== 'none'));
  await page.fill('#restoreInput', backupJson);
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(200);
  check('onboarding closes after a valid backup restore', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'none'));
  check('restored profile keeps the SAME profileId', await page.evaluate((id) => P.profileId === id, savedProfileId));
  check('restored profile has full race history (6 results) — the whole point of a file backup', await page.evaluate(() => P.raceResults.length === 6));
  check('restored profile keeps bio/sponsors', await page.evaluate(() => P.driver.bio === 'Racing since I could reach the pedals.' && P.sponsors.length === 2));

  console.log('— Restore from a published link code (partial — no history, but works with zero prior backup) —');
  await page.evaluate(() => nav('settings')); await page.waitForTimeout(150);
  await Promise.all([page.waitForNavigation(), page.click('button[onclick="deleteProfile()"]')]);
  await page.waitForSelector('#onboardModal');
  // Stub firebase entirely — this suite has no emulator dependency, and this proves the
  // REAL restoreFromLinkCode() logic (field mapping, cap enforcement, sponsor split,
  // premium recompute) rather than a live network round-trip.
  const mockProfileId = 'prof_mockrestore01';
  const premiumCode = await page.evaluate((pid) => {
    var short = pid.slice(5, 13).toUpperCase();
    return 'PREM-' + short + '-' + pHash(pid + '|PREM|' + PREM_SALT).slice(0, 8);
  }, mockProfileId);
  await page.evaluate(({ pid, code }) => {
    window.firebase = {
      apps: [{}],
      database: function () {
        return {
          ref: function (path) {
            return {
              once: function () {
                if (path === 'profiles_short/RESTORE1') return Promise.resolve({ val: function () { return pid; } });
                if (path === 'profiles/' + pid + '/card') return Promise.resolve({ val: function () {
                  return {
                    name: 'Robin Park', num: '9', hometown: 'Dayton, OH', age: '15',
                    teamColor: '#1f6fd6', photo: '', sponsors: 'Apex Racing · Speedy Tires',
                    premiumCode: code, updatedAt: 1752600000000,
                  };
                } });
                return Promise.resolve({ val: function () { return null; } });
              },
            };
          },
        };
      },
    };
  }, { pid: mockProfileId, code: premiumCode });
  await page.click('a[onclick="toggleRestore(event)"]'); await page.waitForTimeout(100);
  await page.fill('#restoreInput', 'RESTORE1');
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(300);
  check('onboarding closes after a valid link-code restore', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'none'));
  check('identity restored from the published card', await page.evaluate(() => P.driver.name === 'Robin Park' && P.driver.number === '9' && P.driver.hometown === 'Dayton, OH'));
  check('sponsors reconstructed from the flattened card string', await page.evaluate(() => P.sponsors.length === 2 && P.sponsors[0].name === 'Apex Racing' && P.sponsors[1].name === 'Speedy Tires'));
  check('pro status recomputed and honored (valid code)', await page.evaluate(() => P.tier === 'pro'));
  check('race history is explicitly EMPTY — never recoverable from a card alone', await page.evaluate(() => P.raceResults.length === 0));
  check('shortCode recorded so the profile can re-publish under the same link', await page.evaluate(() => P.shortCode === 'RESTORE1'));

  console.log('— Bug: restore must succeed for a real card with no car number yet (onboarding never asks for one) —');
  await page.evaluate(() => nav('settings')); await page.waitForTimeout(150);
  await Promise.all([page.waitForNavigation(), page.click('button[onclick="deleteProfile()"]')]);
  await page.waitForSelector('#onboardModal');
  const noNumProfileId = 'prof_mocknonum01';
  await page.evaluate((pid) => {
    window.firebase = {
      apps: [{}],
      database: function () {
        return {
          ref: function (path) {
            return {
              once: function () {
                if (path === 'profiles_short/NONUM001') return Promise.resolve({ val: function () { return pid; } });
                if (path === 'profiles/' + pid + '/card') return Promise.resolve({ val: function () {
                  // A driver who published right after onboarding, before ever setting
                  // a car number in Settings — num is a real, valid, empty string.
                  return { name: 'Casey Nguyen', num: '', hometown: '', age: '', teamColor: '', photo: '', sponsors: '', premiumCode: '', updatedAt: 1752600000000 };
                } });
                return Promise.resolve({ val: function () { return null; } });
              },
            };
          },
        };
      },
    };
  }, noNumProfileId);
  await page.click('a[onclick="toggleRestore(event)"]'); await page.waitForTimeout(100);
  await page.fill('#restoreInput', 'NONUM001');
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(300);
  check('a published card with an empty car number is NOT wrongly rejected', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'none'));
  check('restored profile keeps the name, with an empty car number (not a lost card)', await page.evaluate(() => P.driver.name === 'Casey Nguyen' && P.driver.number === ''));

  // ============================================================================
  console.log('\n— activatePremium(): the direct UI path (not just via restore) —');
  await page.evaluate(() => { P.tier = 'free'; P.premiumCode = ''; save(); nav('card'); });
  await page.waitForTimeout(150);
  resetDlg();
  await page.fill('#premCode', '');
  await page.click('button[onclick="activatePremium()"]');
  await page.waitForTimeout(150);
  check('an empty code is a silent no-op — no alert, no state change', dlgSeen.length === 0 && await page.evaluate(() => P.tier === 'free'), JSON.stringify(dlgSeen));

  resetDlg();
  await page.fill('#premCode', 'PREM-GARBAGE1-BADHASH1');
  await page.click('button[onclick="activatePremium()"]');
  await page.waitForTimeout(150);
  check('an invalid code is rejected with a clear message, tier unchanged',
    dlgSeen.some(m => /isn't valid for this profile/i.test(m)) && await page.evaluate(() => P.tier === 'free'), JSON.stringify(dlgSeen));

  resetDlg();
  const validCode = await page.evaluate(() => {
    var short = premShort(P.profileId);
    return 'PREM-' + short + '-' + pHash(P.profileId + '|PREM|' + PREM_SALT).slice(0, 8);
  });
  await page.fill('#premCode', validCode);
  await page.click('button[onclick="activatePremium()"]');
  await page.waitForTimeout(200);
  check('a valid code unlocks pro, uppercased, with a success alert',
    dlgSeen.some(m => /Pro unlocked/i.test(m)) && await page.evaluate((c) => P.tier === 'pro' && P.premiumCode === c.toUpperCase(), validCode), JSON.stringify(dlgSeen));
  check('the upsell panel is gone from the card page after unlocking', !(await page.textContent('#page-card')).includes('id="premCode"'));

  // ============================================================================
  console.log('\n— migrate(): the three legacy-tier collapse rules —');
  const tierMigrations = await page.evaluate(() => ({
    premium: migrate({ tier: 'premium' }).tier,
    basic: migrate({ tier: 'basic' }).tier,
    upgrade: migrate({ tier: 'upgrade' }).tier,
    unknownJunk: migrate({ tier: 'literally-anything-else' }).tier,
    alreadyFree: migrate({ tier: 'free' }).tier,
    alreadyPro: migrate({ tier: 'pro' }).tier,
  }));
  check('"premium" (the old paid tier) migrates to "pro"', tierMigrations.premium === 'pro', tierMigrations.premium);
  check('"basic" (a free tier) migrates to "free"', tierMigrations.basic === 'free', tierMigrations.basic);
  check('"upgrade" (an unpaid local toggle) migrates to "free"', tierMigrations.upgrade === 'free', tierMigrations.upgrade);
  check('any unrecognized tier string falls back to "free"', tierMigrations.unknownJunk === 'free', tierMigrations.unknownJunk);
  check('an already-valid "free" tier passes through unchanged', tierMigrations.alreadyFree === 'free', tierMigrations.alreadyFree);
  check('an already-valid "pro" tier passes through unchanged', tierMigrations.alreadyPro === 'pro', tierMigrations.alreadyPro);

  // ============================================================================
  console.log('\n— Restore error paths —');
  // publishedAt=0 keeps deleteProfile() on its synchronous local-only wipe path — the
  // Firebase-cleanup branch (P.publishedAt truthy) is already covered in
  // tests/test-driven-publish.js and needs its own mock to avoid hanging on a real
  // network call here.
  await page.evaluate(() => { P.tier = 'free'; P.premiumCode = ''; P.publishedAt = 0; save(); nav('settings'); });
  await page.waitForTimeout(150);
  // waitUntil: 'domcontentloaded', not the default 'load' — the page's external Google
  // Fonts fetch fails in this sandboxed environment (a pre-existing, harmless, unrelated
  // issue an earlier audit already flagged) and can leave the 'load' event never firing,
  // hanging waitForNavigation() indefinitely. domcontentloaded is all that's needed here
  // since it's the app's own inline script that matters, not the web font.
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('button[onclick="deleteProfile()"]')]);
  await page.waitForSelector('#onboardModal');

  resetDlg();
  await page.click('a[onclick="toggleRestore(event)"]'); await page.waitForTimeout(100);
  await page.fill('#restoreInput', '{not valid json at all');
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(200);
  check('garbage JSON gives a clear "couldn\'t read it" message, not a crash', dlgSeen.some(m => /couldn't read it/i.test(m)), JSON.stringify(dlgSeen));
  check('onboarding stays open after a failed restore', await page.evaluate(() => document.getElementById('onboardModal').style.display === 'flex'));

  resetDlg();
  await page.fill('#restoreInput', JSON.stringify({ hello: 'world' }));
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(200);
  check('valid JSON that is not a Driven backup is rejected by name/shape, not silently accepted',
    dlgSeen.some(m => /doesn't look like a Driven backup file/i.test(m)), JSON.stringify(dlgSeen));

  resetDlg();
  await page.evaluate(() => {
    window.firebase = {
      apps: [{}],
      database: function () { return { ref: function () { return { once: function () { return Promise.resolve({ val: function () { return null; } }); } }; } }; },
    };
  });
  await page.fill('#restoreInput', 'NOSUCHCODE');
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(200);
  check('an unknown link code gets a clear "doesn\'t match" message', dlgSeen.some(m => /doesn't match a published profile/i.test(m)), JSON.stringify(dlgSeen));

  resetDlg();
  await page.evaluate(() => {
    window.firebase = {
      apps: [{}],
      database: function () { return { ref: function () { return { once: function () { return Promise.reject(new Error('offline')); } }; } }; },
    };
  });
  await page.fill('#restoreInput', 'ANYCODE1');
  await page.click('button[onclick="restoreProfile()"]'); await page.waitForTimeout(200);
  check('a network failure during restore is caught with a clear message, not an unhandled rejection',
    dlgSeen.some(m => /Couldn't reach the profile service/i.test(m)), JSON.stringify(dlgSeen));

  // ============================================================================
  console.log('\n— Photo pipeline —');
  resetDlg();
  await page.evaluate(() => {
    P = newProfile('Photo Test', '', '', null);
    P.profileId = 'prof_phototest00001';
    save();
    nav('settings');
  });
  await page.waitForTimeout(150);

  const photoOKChecks = await page.evaluate(() => ({
    validPng: photoOK('data:image/png;base64,aGVsbG8='),
    validJpeg: photoOK('data:image/jpeg;base64,aGVsbG8='),
    validJpgShort: photoOK('data:image/jpg;base64,aGVsbG8='),
    wrongMime: photoOK('data:image/gif;base64,aGVsbG8='),
    notDataUrl: photoOK('https://example.com/photo.png'),
    notAString: photoOK(12345),
    nullish: photoOK(null),
  }));
  check('photoOK() accepts png/jpeg/jpg data URLs', photoOKChecks.validPng && photoOKChecks.validJpeg && photoOKChecks.validJpgShort, JSON.stringify(photoOKChecks));
  check('photoOK() rejects a disallowed mime type (gif)', !photoOKChecks.wrongMime);
  check('photoOK() rejects a plain URL (not a data: URL)', !photoOKChecks.notDataUrl);
  check('photoOK() rejects non-string input without throwing', !photoOKChecks.notAString && !photoOKChecks.nullish);

  await page.setInputFiles('#stPhotoFile', TEST_PNG_PATH);
  await page.waitForTimeout(250);
  check('picking a photo opens the position/zoom step first', await page.evaluate(() => !!document.getElementById('cropHost')));
  check('nothing is saved until the driver taps Use photo', await page.evaluate(() => P.driver.photo == null));
  await page.click('#cropUse'); await page.waitForTimeout(150);
  const uploaded = await page.evaluate(() => P.driver.photo);
  check('a valid small image uploads and passes photoOK() after crop/resize/encode',
    typeof uploaded === 'string' && uploaded.startsWith('data:image/jpeg;base64,'), typeof uploaded);

  await page.evaluate(() => { removePhoto(); });
  check('removePhoto() clears it', await page.evaluate(() => P.driver.photo === null));

  // Cancel keeps the old photo; dragging changes which part of the picture is kept.
  await page.setInputFiles('#stPhotoFile', TEST_PNG_PATH); await page.waitForTimeout(250);
  await page.click('#cropCancel'); await page.waitForTimeout(100);
  check('Cancel closes the step and saves nothing', await page.evaluate(() => !document.getElementById('cropHost') && P.driver.photo === null));
  const dragDiff = await page.evaluate(async () => {
    // a 400x200 image: left half red, right half blue — the centered square crop straddles both
    const c = document.createElement('canvas'); c.width = 400; c.height = 200; const g = c.getContext('2d');
    g.fillStyle = '#ff0000'; g.fillRect(0, 0, 200, 200); g.fillStyle = '#0000ff'; g.fillRect(200, 0, 200, 200);
    const img = new Image(); img.src = c.toDataURL('image/png'); await img.decode();
    const sample = (url) => new Promise(r => { const i = new Image(); i.onload = () => { const k = document.createElement('canvas'); k.width = k.height = 256; const x = k.getContext('2d'); x.drawImage(i, 0, 0); r(Array.from(x.getImageData(128, 128, 1, 1).data.slice(0, 3))); }; i.src = url; });
    const run = (dx) => new Promise(res => {
      const ov = openPhotoCropper(img, { title: 't', aspect: 1, outW: 256, outH: 256, round: true, maxLen: 999999 }, res);
      const fr = ov.querySelector('#cropFrame'); const b = fr.getBoundingClientRect();
      const ev = (type, x) => fr.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: b.top + 10, pointerId: 1, bubbles: true }));
      if (dx) { ev('pointerdown', b.left + 10); ev('pointermove', b.left + 10 + dx); ev('pointerup', b.left + 10 + dx); }
      ov.querySelector('#cropUse').click();
    });
    const right = await sample(await run(-2000));   // dragged all the way left → shows the blue side
    const left = await sample(await run(2000));     // dragged all the way right → shows the red side
    return { right, left };
  });
  // The header photo (Pro) goes through the same position/zoom step, in the 3:1 banner shape.
  await page.evaluate(() => { P.tier = 'pro'; P.premiumCode = localPremiumCode(P.profileId); save(); renderSettings(); });
  await page.setInputFiles('#stHeaderFile', TEST_PNG_PATH); await page.waitForTimeout(250);
  const hdrStep = await page.evaluate(() => { const f = document.querySelector('#cropHost #cropFrame'); return f ? Math.round(f.clientWidth / f.clientHeight) : 0; });
  check('the header photo opens the same step, in the wide banner shape', hdrStep === 3, hdrStep);
  await page.click('#cropUse'); await page.waitForTimeout(150);
  const hdr = await page.evaluate(() => new Promise(r => { const v = P.driver.header; if (!v) return r(null); const i = new Image(); i.onload = () => r(i.width + 'x' + i.height); i.src = v; }));
  check('the positioned header saves as a 900x300 banner', hdr === '900x300', hdr);
  await page.evaluate(() => { removeHeader(); P.tier = 'free'; P.premiumCode = ''; save(); renderSettings(); });
  check('dragging moves the kept area (one side red, the other blue)', dragDiff.left[0] > 200 && dragDiff.left[2] < 60 && dragDiff.right[2] > 200 && dragDiff.right[0] < 60, JSON.stringify(dragDiff));

  console.log('\n— Photo pipeline: the 60KB size gate —');
  // Monkeypatch canvas.toDataURL to return a deterministic oversized string — a real
  // photo's actual encoded size depends on image content/compression, which isn't
  // reliably controllable from a test; this exercises the exact >60000 branch directly.
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toDataURL = function () { return 'data:image/jpeg;base64,' + 'A'.repeat(61000); };
  });
  resetDlg();
  await page.setInputFiles('#stPhotoFile', TEST_PNG_PATH);
  await page.waitForTimeout(250);
  await page.click('#cropUse'); await page.waitForTimeout(150);
  check('an oversized encoded photo is rejected with a clear message', dlgSeen.some(m => /too heavy/i.test(m)), JSON.stringify(dlgSeen));
  check('P.driver.photo is untouched by the rejected upload', await page.evaluate(() => P.driver.photo === null));

  // ============================================================================
  console.log('\n— QR payload content (not just canvas size) —');
  const qrPayload = await page.evaluate(() => {
    const calls = [];
    const realDrawQR = drawQR;
    window.drawQR = function (cv, text) { calls.push(text); return realDrawQR(cv, text); };
    nav('link');
    return calls;
  });
  check('the QR payload is exactly "RDPROFILE:" + profileId, not just a canvas of the right size',
    qrPayload.length === 1 && qrPayload[0] === 'RDPROFILE:' + await page.evaluate(() => P.profileId), JSON.stringify(qrPayload));

  console.log('— Stays off the live database —');
  // "Create my card" tries to go live, so the page DOES ask for the real SDK; it must hit the block above.
  check('going live asked for the real Firebase SDK and the block stopped it (no fake card published)', liveHits.length > 0, 'no blocked requests: is the route above still in place?');

  await browser.close(); server.close();
  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  process.exit(fail ? 1 : 0);
})();
