# RaceDay — Claude Code context

## What this is
Single-file PWA for race-night management (sign-up, lineups, results, points).
The app lives in `raceday/index.html` (~4,840 lines, ~308 KB). No build step, no
package.json, no framework. Hosted on GitHub Pages at https://victoryraceday.com/ —
the bare domain now serves a marketing homepage (root `index.html`), with the app
itself at `/raceday/` and the Driven companion app at `/driven/`.

## LEGACY: `raceday/` (v1) is frozen (Josh, 2026-11-11)
RaceDay 2 (`raceday2/`) is the app. `raceday/` stays online for devices still using it, but gets **no new
features or polish**; it's OK for it to fall behind (e.g. it lacks the 2026-11-11 hostile-input limits and the
file-name/Westhold import improvements). Fix it only for something that breaks a live night or loses data.

## CRITICAL CONSTRAINTS — never break these
- `raceday-codegen.html` is gitignored and **MUST NEVER be committed** — it holds
  the secret license salt. If it appears in `git status`, do not stage it.
- **Never push to `main` without explicit user approval.** Dev work goes on
  `claude/track-admin-improvements-d46hxg` (or a feature branch). Ask before merging.
- The owner's license code is `VICTORY-0-4K548V` (unlimited/forever). Never regenerate.

## Architecture
- All HTML, CSS, and JS live in one `<script>` block inside `raceday/index.html`
- State: global `S` object → `localStorage` key `raceday_v1`
- Save pattern: `S.field = value; save();`
  - `save()` writes localStorage then calls `syncPush()` if sync is on
  - Direct `localStorage.setItem()` calls that bypass `save()` have inline comments explaining why
- Firebase Realtime Database for optional multi-device sync (`SYNC_FIELDS` const controls what syncs)
- Service worker: `raceday/sw.js`, cache version in `CACHE` const — bump it when deploying
  cache-breaking changes. Root `sw.js` is a separate, minimal "retiring" worker for the
  marketing page — see "Site structure" below.

## Global namespace objects (added 2026-06-30 cleanup)
These replaced 15 scattered `let` vars — use these, not bare variable names:
- `TV`   — `{ on, idx, locked, timer, ctlTimer }` — TV display state
- `Sync` — `{ db, timer, applying, activating, connected }` — Firebase connection state
- `UI`   — `{ viewClsId, viewStage, ptsTab, ptsNames, histOpen, admOpen, pillChoiceCb, wizStep }`

## Key patterns
- **Render**: query container by ID → build HTML string → set `.innerHTML`
- **Modal helpers**: `showModal(id, display?)` / `hideModal(id)` — always use these, never raw `style.display`
- **Admin guard**: `if (!adminOk()) return;` at top of every admin-only function
- **Migration**: `migrate(s)` in `load()`; guarded by `s.schemaVersion`; new migrations check
  `s.schemaVersion < N`, apply the change, then set `s.schemaVersion = N` before `return s`
- **Naming**: `del*` for deletions, `toggle*` for boolean flips, `render*` for DOM builders, `show*`/`hide*` for visibility

## Syntax check (run after every edit to raceday/index.html)
```bash
python3 -c "
import re; html=open('raceday/index.html').read()
blocks=re.findall(r'<script[^>]*>(.*?)</script>',html,re.DOTALL)
open('/tmp/check.js','w').write(max(blocks,key=len))
" && node --check /tmp/check.js && echo 'SYNTAX OK'
```
Or just use `/syntax`. Editing the root marketing `index.html` or `driven/index.html`?
Point the same script at that file instead.

## Site structure
`victoryraceday.com` serves three things from one repo:
- **`/`** — root `index.html`: a marketing homepage (RaceDay + Driven overview). Its
  `<head>` runs an inline redirect check *before* any content renders: a returning
  device (has `raceday_v1` in localStorage) or an incoming station/sync link
  (`?sync=`/`?role=` in the query string) gets `location.replace()`'d straight to
  `/raceday/`, preserving the query string. New visitors see the marketing page. Root's
  `sw.js` is a **retired, minimal worker** (no manifest, no caching) that exists only to
  take over from the old root-scoped service worker on returning devices and clear its
  cache — do not add caching logic back to it.
- **`/raceday/`** — the actual app (this is what "the app" means everywhere else in this
  doc). Own `manifest.webmanifest` + `sw.js` (scoped to `/raceday/` via relative paths).
- **`/driven/`** — the Driven companion app, see below.
- **`/drivers/`** — the Driven *website* (marketing for drivers): `index.html`, `pricing.html`, `faq.html`,
  `guides/` (hub + 7 step-by-step guides). Static pages sharing `drivers/site.css` (the RaceDay site's
  system in Driven blue); guides reuse `/guides/guides.css` + `drivers/guides/driven.css`. Screenshots in
  `drivers/img/`. All "Driven" links on the RaceDay site point here, not at the app; no auto-redirect.

## Files
| File | Purpose |
|---|---|
| `index.html` | Root marketing homepage — **not** the app, see "Site structure" |
| `sw.js` | Root's retired/minimal service worker — see "Site structure" |
| `raceday/` | **The RaceDay app** — `index.html` is where all app features go, plus its own `manifest.webmanifest`/`sw.js`/icon |
| `drivers/` | **Driven website** — home, pricing, FAQ, guides for drivers (see "Site structure") |
| `driven/` | **Driven companion app** (separate PWA) — driver-owned cross-track racing identity. `driven/index.html` is fully standalone (own manifest/sw/state, `localStorage` key `profiles_v1`). Results move via manual JSON import (`ingestExport()`) or, for a linked profile, a live pull from RaceDay's published results (`shareResultsWithDriven()` → `pullRaceDayResults()`). See "Driven app" below. |
| Timing folder (v2) | `S.settings.timingSource` (`folder`/`file`/`hand`, asked once when a class first goes to a qualifying format, changeable in Admin → Race format); the folder is a per-computer `FileSystemDirectoryHandle` in IndexedDB `rd_timing` (never in `S`). Import sheet: Start watching → new exports load, clean ones auto-import (`impScanFolder`/`impAutoApply`, ported from v1). Guard: `tests/test-timing-folder.js` |
| `BACKLOG.md` | Parked items (operator hardening, deferred audit findings) |
| `ARCHITECTURE.md` | Full technical reference (data model, sync, roles, points system) |
| `timing-import.html` | Companion CSV timing import tool — separate file, don't modify during main app work |
| `raceday-codegen.html` | **GITIGNORED SECRET — never commit, never stage** |
| `test-data/` | CSV + JSON fixtures for manual testing |
| `tests/` | Playwright suites — see `tests/README.md` |

## Driven app (`driven/index.html`)
A separate, self-contained PWA — not part of `raceday/index.html`, has its own manifest/
service worker/localStorage key (`profiles_v1` — unchanged by the `profiles/`→`driven/`
directory rename; it's app-local storage, not a URL path). Lets a driver create one
profile that follows them across every RaceDay track they race at.
- State var is `P` (not `S`), object shape: `{ profileId, driver, linkedTracks, raceResults,
  sponsors, tier, premiumCode, shortCode, publishedAt }`
- **Card pipeline (wired 2026-07-08)**: the driver "publishes" their card to the shared
  Firebase RTDB (`profiles/<profileId>/card` + `profiles_short/<SHORTCODE>` lookup index;
  short code = `profileId.slice(5,13)` uppercased, collision-extended). At the track the
  driver gives their link code at sign-up (optional `#dProfCode` input) or the admin links
  from the driver card (`linkProfilePrompt`). RaceDay pulls + sanitizes (`linkProfile` /
  `sanitizeProfileCard` — type/length caps, anchored photo regex, premium hash recompute),
  stores it on the roster record with `source:'profiles'` (locally read-only, Refresh /
  Unlink). Offline links pend (`profile.pendingFetch`) and retry on reconnect. The
  `RDPROFILE:<id>` QR payload exists for future camera scanning.
- **Premium**: unlocked in Driven with an offline-checked code `PREM-<SHORT>-<HASH8>`
  (`PREM_SALT` + `pHash` — constants are duplicated in BOTH apps and must stay identical;
  RaceDay recomputes the hash before honoring premium, never trusts a boolean)
- Results enter via `ingestExport(data)` — accepts `{trackId, trackName, date, results:[...]}`
  (or an array of those), dedupes by `trackId+date+class`, auto-populates `linkedTracks`
- Manual JSON import (`ingestExport()`) is no longer the only path: `shareResultsWithDriven()`
  (RaceDay-side, `raceday/index.html`) publishes an archived night to Firebase
  (`profileTracks/`+`results/`), and Driven pulls it live via `pullRaceDayResults()`/
  `checkRaceDayResults()` (a "Check for new results" Settings button), source-tagged
  `'raceday'` as verified — corrected here after an audit found this doc stale
- **Results lock** (added 2026-10-18): `results/<trackId>` and `profileTracks/<pid>/<trackId>` accept
  writes only from devices registered at `resultsWriter/<trackId>/<uid>` with the track's results key
  (`resultsKey/<trackId>`, unreadable). `resultsJoin(claim)` in both apps: the admin device that first
  shares results makes the key (kept in `S.resultsKey` — never synced, but in backups). Other devices need
  the key (restore a backup). Guard: `tests/test-results-lock.js`
- Career stats computed live from `raceResults` via `computeStats()` — no stored cache
- **Other results** (`P.otherResults`, added 2026-10-15): races a driver adds from other apps
  (Speedhive, MyRacePass…), each labeled with its app (`cleanOther()` normalizes). A separate list
  on purpose — never in `raceResults`, never counted in stats/milestones/points. On the card
  (`other`, JSON `{r,more}`, ≤8000 chars, trimmed oldest-first) ONLY for Pro with
  `showOtherOnPage` on; `/d/` re-checks Pro and sanitizes. Guard: `tests/test-driven-other-results.js`
- **Rides** (added 2026-10-15): one account, a card per kind of racing (Pro: up to 3). Every ride is a
  full profile with its OWN profileId/card/link code/results — RaceDay, the results pipeline and `/d/`
  need no ride logic. `profiles_v1` = the ACTIVE ride (unchanged shape); the others live in
  `profiles_rides_v1` = `{primaryId, order, stash}` (stash never holds the active ride; absent for a
  one-ride account). Pro is account-level: `currentTier()` also reads `primaryProfile()`; checkout,
  billing portal, entitlement and redeem codes use the primary ride's id. Name/email/hometown/age are
  shared (`saveProfileFields` copies them + `republishSiblings()`). Cards carry `rides`
  (`CODE:Name|…`, primary first) + `rideLabel` only when multi-ride; `adoptRidesFromCard()` restores
  siblings (reciprocal listing required); `/d/` shows tabs only for reciprocal rides.
  Guard: `tests/test-driven-rides.js`
- **Share link** (2026-11-08): Driven's Share button sends `shareCardUrl()` = `https://raceday-d32dd.web.app/d/<CODE>`
  (Firebase Function `driverCard` draws that driver's card as the Facebook/text preview, then forwards to
  `/d/?CODE`). "View" keeps the direct `publicPageUrl()`. Guard: `tests/test-driven-publish.js` section 5b
- **Pro look + Preview Pro** (2026-11-10): Pro gets its own hero (`dpProHero` in Driven, `proHero` in `/d/`, class `.ph`):
  header photo or three-color banner with name, number plate (`inkOn()` picks text color) and a gold PRO DRIVER badge, sponsor
  plates under it, and "The ride" (`kart`, `since`, `kartPhoto`, `helmetPhoto` — card keys sent only for Pro with a value,
  `rideGearField()`; rules caps 60 / year / 70000 / 70000). Free look is unchanged. A free driver's Card page has a
  My card / Preview Pro switch (`dvPreviewPro`, local only, resets on leaving the page) with a gold "Keep this look" →
  `proBuy`. Guard: `tests/test-driven-pro-look.js`
- **Sponsor links** (2026-12-10, Pro): Settings shows one website box per saved sponsor (`sponsorLinksSettingsHtml`); `sponsorUrl()`
  (same code in Driven and `/d/`) adds https://, refuses anything but http/https with a real host name, quotes/spaces, logins, >200 chars.
  Stored as `P.sponsors[i].url`; the card gets `sponsorLinks` = JSON array of URLs in sponsor order (cap 1500, only for Pro with a link).
  Pro hero sponsor plates become links (new tab, `rel=noopener nofollow ugc sponsored`); `/d/` re-checks Pro and every URL.
  **Kid safety** (same block in both apps, keep identical): `SPONSOR_WORDS`/`SPONSOR_TLDS` refuse adult words/endings; `sponsorSafe()` asks
  Cloudflare's family DNS (`family.cloudflare-dns.com/dns-query`, JSON, CORS ok; filtered = 0.0.0.0 / "Filtered") before a new website is
  saved AND whenever a page shows it (`sponsorArm`, MutationObserver) — plates stay plain text unless 'ok' (fails closed). Tapping one shows
  "You're leaving Driven" with the site (`sponsorLeave`) before `window.open`. The Driven Cards Backup sheet has a Sponsor websites column.
  **Needs `firebase deploy --only database` BEFORE the app ships** (the card rules refuse unknown keys). Guard: `tests/test-driven-sponsor-links.js`
- **Drivers on this phone** (added 2026-11-07, free): a parent can keep several kids on one phone. Each is a
  whole separate account; the ACTIVE one stays in `profiles_v1` (+ its rides key), the others in
  `profiles_family_v1` = `{order, stash:{memberId:{p, acct}}}` (memberId = primary ride id). Add / switch /
  add-by-link-code / delete-one. Guard: `tests/test-driven-family.js`
- **Gifted Pro** (2026-11-09): the owner writes `profiles/<id>/entitlement` = `{tier:'pro',status:'active',gift:true,
  currentPeriodEnd:<ms>,note}` with the Firebase CLI (`firebase database:set`, rules block client writes). `gift:true` makes
  Driven (`entitlementTierKey`) and `/d/` drop it after `currentPeriodEnd`; paid subs ignore the date. Card page says
  "A gift from RaceDay, through <date>", no Manage subscription. Smo Tater (0S8SWGQL) has one through 2027-12-31.
  Guard: `tests/test-driven-entitlement.js` section 7 + `tests/test-driven-share-privacy.js`
- **Public page share + privacy** (2026-11-09): `/d/` button says "Share this driver" (visitors) or "Share my page"
  (`viewerOwns()` — code found in profiles_v1/rides/family keys) and shares the picture link `raceday-d32dd.web.app/d/CODE`.
  Settings "Show my hometown"/"Show my age" (`d.showHome`/`d.showAge`, default on) blank those in BOTH `cardPayload()` and
  `cardStrings()`. Guard: `tests/test-driven-share-privacy.js`
- **Finish your card** (2026-11-11): Home shows a checklist of the FREE fields (`cardChecklist()`: photo, kart number,
  hometown, bio, sponsors; never age; a hometown the driver hid counts as done), each "Add" → `finishField()` jumps to its
  Settings field (photo opens the picker in the same tap). "Not now" hides it on Home 7 days (`dv_finish_hide`); the Card
  page keeps a one-line `finishMiniHtml()` reminder (not on Preview Pro). Guard: `tests/test-driven-finish-card.js`
- **Public page fell behind** (2026-11-17): a failed publish (refused / offline / too long) is kept as `P.publishFail` and shown on
  Home + Card ("Your public page isn't up to date", Try again), cleared on the next success. On open (after `syncFromPublished`)
  and on return to the app with a failure pending, `checkPublishedFresh()` republishes when the online card differs from
  `cardPayload()` (`cardSame`) and this phone published last; never over a newer card from another device, never an unpublished
  card. Why: Nov 10-17 every republish with "The ride" was refused (rules not deployed) and swallowed. Guard: `tests/test-driven-publish-retry.js`
- **Cards go live on create** (2026-11-22): every profile made Nov 15-22 stayed unpublished (no link code). "Create my card"
  says the card goes live and publishes in the same tap (`P.goLive`, `goLiveNow()`); offline, Home says so and it retries on open /
  back to the screen. A profile from before (no `goLive`) is never published on its own: Home shows `notLiveHtml()` and the top
  button reads "Make my card live". Guard: `tests/test-driven-go-live.js`
- **Cheers** (2026-12-01): the public page (`/d/`) has "Cheer for <first name>" (yellow) beside Share, **once a day per
  phone per driver** (so fans cheer again after every race), count only (never who; many drivers are kids). A tap signs in
  anonymously over REST (`cheerAuth`, `dv_cheer_auth` = {uid, rt}) and PUTs `cheers/<profileId>/<uid>` = {n, at: server time};
  rules: own uid, card must exist, n up by exactly 1, 6+ hours since the last (`CHEER_GAP`, the page itself waits for the next
  calendar day, `dv_cheered2`); the list is removable only after the card is gone (`removePublished` does it). The driver's own
  page shows the total, no button. Driven Home shows the total + "N NEW" since this phone last looked (`pullCheers`/`cheersHtml`,
  `dv_cheer_total_seen`; first look counts none as new); Share sends "Tap Cheer to cheer me on". A plain-number entry (first
  version, Dec 1 only) counts as one cheer. Why: 53 cards but ~16 owners ever came back. Guard: `tests/test-driven-cheers.js`
  **Share asks + counting** (2026-12-02): the cheers box asks in words ("N new cheers… Share again to get
  more"); its own Share button was removed 12/3 (Josh: one Share on Home). Every Share tap sends usage `driven-share` with features `share:<home|cheers|card>:<shared|cancelled|copied|shown>`
  (`sharePublicPage(where)`), so the sheet shows whether drivers share their page. No name/code/link in the row.
  **Facebook button** (2026-12-03): the phone's share sheet often has no Facebook (iPhone), so every Share (Home, Card,
  `/d/`) has a blue Facebook button → `facebook.com/sharer/sharer.php?u=<picture link>` (`shareFacebook(where)`, counted `share:<where>:facebook`).
- **Cheer alerts** (2026-12-04): "Turn on cheer alerts" (Home under the cheers box + Settings) asks permission and saves a Web
  Push subscription at `pushSubs/<pid>/<sid>` for every published driver/ride/family member on the phone (`pushIds`, sid = hash
  of the endpoint, `dv_push`, `pushSync` on open adds new cards). Our own VAPID keys, no FCM: public key `VAPID_PUBLIC` in Driven
  AND functions/index.js (must match), private key = the `VAPID_PRIVATE` function secret (copy kept at `~/.raceday-vapid.json`,
  never commit). `cheerPush` (RTDB trigger on cheers) + `cheerPushSweep` (every 30 min) send: one alert an hour per driver,
  none 10 PM-8 AM Eastern, first name + count only (`functions/lib/cheerPush.js`, state at `pushState/<pid>`, server-only).
  iPhone needs Driven on the home screen first. sw.js shows the push. **Needs `firebase deploy --only database,functions`.**
  Guards: `tests/test-driven-cheer-alerts.js` + `functions/lib/cheerPush.test.js`
- **Follow a track** (2026-12-23): drivers follow RaceDay tracks in Driven (Link page "Tracks you follow" / "RaceDay tracks",
  Home card `tracksHomeHtml`); a race note the track posts (RaceDay 2 Admin → Schedule & notes) is pushed to followers, even locked.
  The server keeps the list: `functions/lib/trackPush.js` (`trackNotePush`/`trackNamePush`, triggers on `tracks/{room}/settings` and
  `/track`) writes `trackDir/<dirId>` = {name, at} (rules: write false) and sends the newest note under 30 min old, once
  (`trackAlertState`). dirId = first 16 hex of SHA-256("rd-track:" + track.id, or the room for an old room without one; some tracks make a
  new room each night), same sum in Driven (`trackDirId`, reads tracks/<room>/track), so the list never shows room codes. Listed = named, synced, not a demo room, not the owner's test rooms (exact names Victory / Victory Test / Victory Promotions), and `S.settings.drivenList !== false` (RaceDay 2 switch `drivenListHtml`, default
  on). Admin home shows "Get your track on Driven" (`drivenInviteHtml`) until sync is on and the track is named (Not now = 14 days, `rd_dv_invite_hide`; never demo/demo room/listing off). Driven saves the push subscription (same as cheer alerts) at `trackFollow/<dirId>/<sid>`; `dv_follow` = {dirs, off, sid, saved};
  a track raced at tonight (verified liveDriven room) is followed on its own (`autoFollowLive`) unless unfollowed before.
  **Needs `firebase deploy --only database,functions`.** Guards: `functions/lib/trackPush.test.js` + `tests/test-driven-follow.js`
- **US track map + Find a track** (2026-12-23): `/map/tracks.json` = every oval and road course in the US (~920; Josh: "no matter
  what they race", no drag strips yet; a place with both is listed once in each category, `cats: ['oval','road']`), built from
  OpenStreetMap by `tools/build-us-tracks.py` (shape decides oval vs road; town from the Census gazetteer; hand-added tracks in
  `tools/tracks-extra.json`; ODbL credit on the map, keep it). `/map/`: Ovals / Road courses / RaceDay chips, state picker, search,
  colored pins. **Rental karts** (K1, Andretti, fun-park go-karts; `RENTAL` in the builder) are their own category `cats:['rental']`,
  never also oval/road; `karts:true` marks kart tracks (filter "Kart tracks" = karts and not rental). Marked **In development** on the
  map, in Driven and in RaceDay 2 (Josh 12/23). **Add a track** form (`/map/#add`) PUTs `trackSubmit/<id>` over REST (create-only,
  nobody reads, fields capped in rules; optional site / how to reach / note); review with `python3 tools/track-submissions.py`, add
  approved ones to `tools/tracks-extra.json` and rebuild (its `drop` / `rename` lists, "ST|Name", fix junk the filters miss). Driven + RaceDay 2 link "Add your track" there.
  Driven's Link page "Find a track": same list joined with trackDir (search; type chips that combine — `FOLLOW.cats`, a track shows if it is ANY picked kind; state picker `FOLLOW.st`; after Near me a distance `FOLLOW.within`; Clear filters; tapping a name opens `/map/?t=<id>` on that track with a Directions link; "Near me" by miles,
  `dv_near` this phone only); RaceDay tracks get a badge + Follow. **Websites show ONLY for a track's official listing** (Josh: a
  track that buys RaceDay gets its website): RaceDay 2 Admin → Track identity → "Your track on the map" (`renderMapLink`, licensed
  only, `mapPaid()`) saves `S.settings.mapLink = {id, site}` and the license code at `trackLic/<room>` (staff write, read false);
  `trackPush.js` checks the code with the secret `LIC_SALT` + plan not over (`licPaid`) and only then puts `map` + `site` on
  `trackDir`. `trackDirSweep` (every 6 h) runs the same check for every room in `trackOwner`, so a track is listed without a settings
  change (Wide Open Acres sat unlisted after the first deploy). Both sw's fetch tracks.json network-first. Posts still never name tracks. Guards: `tests/test-driven-follow.js`,
  `tests/v2/test-v2-map-listing.js`, `functions/lib/trackPush.test.js`. **Needs `firebase deploy --only database,functions`.**
- **Follow drivers + fan mode** (2026-12-23, phase 1 of 3): anyone follows a driver by link code (Home "Following" card,
  `followDriverCode`) or the public page's Follow button (`/driven/?followd=CODE`, `handleFollowDriverParam`). The list is
  `dv_follow_drivers` on the phone only (never written anywhere; Josh: only the driver ever sees a follower COUNT, phase 3).
  Feed (`loadDriverFeed`/`followFeedHtml`, `DFEED`): racing today (liveDriven + `liveVerify` roster check), results from
  profileTracks + results (last 120 days), card changes since following (`dfolCardSig`). Fan mode (`dv_fan`, `startFan`/
  `renderFan`): "I don't race" on the welcome screen, no card, Following + Find a track; making a card keeps follows.
  No comments/messages on purpose (kids). Phase 2 = locked-phone alerts (server), on by default. Guard: `tests/test-driven-follow-drivers.js`
  **Find by name** (same day; Josh: on for 18+, off under 18): the card's `find` = its link code when `driverFindable(d)`
  (`d.findMe` if the driver chose, else age < 18 = off; no age = on), '' when not; Settings "Let people find me by name".
  Server `driverDirSync` (functions/lib/driverDir.js) keeps `driverDir/<pid>` = {n, num, code, tr, k, l, at} only when
  profiles_short/<find> is that driver (never hometown/age/photo). Rules: write false; read only as an orderByChild k|l query
  with limitToFirst <= 10. Driven's box takes a name or code (`dfolSearch`). **Deploy database+functions BEFORE the app**
  (card rules refuse an unknown `find` key).
- **Follow alerts + follower count** (2026-12-23, phases 2 + 3; Josh: alerts on by default, count only for the driver): following
  also writes `driverFollow/<pid>/<fid>` = {at, e?, k?, a?} (fid = `dfolFid()`, random, `dv_fid`; e/k/a = push subscription only while
  alerts are on and the driver isn't muted in Manage; `dfolRegister`/`dfolSync`/`dfolToggleMute`; following asks for notifications once).
  Server (`functions/lib/driverFollow.js`): `driverRacePush` (liveDriven write for today, roster-verified, once a night, none 10 PM-8 AM ET),
  `driverResultPush` + `driverResultSweep` (new results row for a night in the last 3 days → pending, settles 3 min so all classes go in one
  alert, held overnight, once per track night; state `driverAlertState/<pid>`, server only), `driverFollowCount` writes
  `followerCount/<key>` = {n} where key = `followKey/<pid>` (create-only, made by the phone that publishes, `followKeyMake`; stored as
  `P.followKey`, never on the card). Driven Home shows it (`followersHtml`, "Only you can see this number"). A restored/other phone
  can't read the count (`P.followKeyTaken`). **Deploy database+functions BEFORE the app.** Guards: `functions/lib/driverFollow.test.js` +
  `tests/test-driven-follow-drivers.js`
- **Driver pages easier to reach** (2026-12-23): short address `victoryraceday.com/d/CODE` (root `404.html` forwards a link code
  to `/d/?CODE`, anything else is a not-found page with a code box); Driven Home shows "Your page" with Copy (`pageAddrHtml`) and
  links to the guides and Find a driver; `/drivers/#find` has a Find a driver box. Guard: `tests/test-driven-follow.js`
- **Driven pass + scan first** (2026-12-23): a live card's Home has "My Driven pass" (`raceBtnHtml`/`openRacePass`): full screen, white,
  name/number/link code + QR of `shareCardUrl()`, screen kept awake (Wake Lock), counted `driven-race-pass`. RaceDay 2's sign-up shows
  "Have a Driven card? Scan Driven QR" at the top of the form (typing a code is the folded option); `parseDrivenCode()` also reads
  `https://raceday-d32dd.web.app/d/CODE` and `victoryraceday.com/d/?CODE`, no other host. Why: a track announced its own app with
  driver profiles; the scan was hidden. Guard: `tests/test-driven-race-pass.js`
- **Add to home screen** (2026-11-09): Home + Settings card (`installCardHtml`). Android/Chrome fires the saved
  `beforeinstallprompt`; iPhone shows Share → Add to Home Screen steps. Hidden when standalone; "Not now" hides it on
  Home only (`dv_install_hide`). Guard: `tests/test-driven-install.js`
- Same design language as `raceday/index.html` (CSS vars, `.card`/`.btn`/`.hr` patterns) and
  the same embedded QR generator, copied verbatim — kept intentionally separate rather than
  shared, to preserve the single-file-per-app model

## Dev workflow
- Active dev branch: `claude/track-admin-improvements-d46hxg`
- Syntax check: `/syntax`
- After ANY `raceday/index.html` change: run all Playwright suites — `for t in tests/test-*.js; do node "$t" | tail -1; done`
- Touching roles, permissions, the setup wizard, sync, or the boot sequence? `tests/test-roles-security.js` is the guard for those invariants — add/update a check there for the new behavior, and confirm it would catch a regression (see that file's header + `tests/README.md`). Three live security bugs came from this area with no test coverage; this suite is how it stays fixed.
- **CI** (`.github/workflows/tests.yml`): every PR runs the syntax check + all suites (`tests/` and
  `tests/v2/`) on GitHub; installs Playwright into the `/opt/...` paths the suites hard-code. Red X = don't merge.
  `.github/workflows/uptime.yml` loads the four live sites every 15 min; a failed run emails Josh.
- Commit + push current branch: `/push <message>`
- Weekly marketing: `/growth` (`.claude/skills/growth/`) — site audit (fixes go in a PR, never merged
  without asking), next week's posts, new outreach tracks; output is the Growth Playbook artifact
- See branch state: `/check`
- Merge to main: only with explicit user approval — always ask first
- After merging to main: VERIFY the GitHub Pages build succeeds (a deploy can fail transiently) before telling the user it's live; bump `raceday/sw.js` CACHE on cache-breaking changes
- **Bumping an app's sw.js CACHE? Bump its `APP_VERSION` too** (`YYYY-MM-DD.vN`, N = the CACHE
  number) — `tests/test-analytics.js` fails if they drift. It's what usage/crash rows report.
- **Pre-registrations** (2026-11-08, `raceday2/`): Admin → Pre-registrations imports a Google Form responses CSV
  (columns matched by wording, email/address never kept, unclear kart numbers flagged). Stored at
  `S.settings.preReg` (v2 adds no top-level fields — test-v2-compat), so it syncs with settings. Sign-up shows a
  Pre-registered list (Driven / Driven code / No Driven tags, `preDriven`); Check in fills the form. Import adds any class the file names that isn't set up (`preAddClassNames`, file's spelling, capitals ignored; shown at the top of the preview); drivers already imported with "not set up" classes get a one-tap fix in the list (`preAddListClasses`); the admin list points to Sign-up for check-in. Guard: `tests/v2/test-v2-prereg-import.js`
- **Pre-registration from home** (2026-11-08, `raceday2/` + `enter/`): public page `/enter/?<ROOMCODE>` (REST, no
  SDK, never asks email/phone/address). Admin → Pre-registrations opens/closes it (`S.settings.preOnline` →
  `preRegOpen/<code>`, staff write). Entries go to `preRegIn/<code>/<id>` (create-only while open and before
  `closes`; staff-read only — database.rules.json, **needs `firebase deploy --only database`**). Staff devices pull
  them into `S.settings.preReg` (`preOnlinePull`/`preMergeOnline`; `replaces` = newest wins; transponder →
  `d.trans`; removed drivers go in `preOnline.skip` + are deleted online). **Withdraw** (2026-11-10): each entry carries a random `tok`
  kept on the driver's phone; "Withdraw my entry" (two steps) writes `preRegOut/<code>/<id>` = {tok, at}, accepted only when tok
  matches; staff pulls move them to `S.settings.preGone` (why: withdrew online, Undo) via `preApplyWithdrawals`. Guard: `tests/v2/test-v2-prereg-online.js`
- **Build a race** (2026-11-10, `raceday2/`): Admin → Race night → Build a race (`renderRaceBuilder`). Name/day = the
  pre-registration fields (`preOnline.title/date`), gates open = a `S.settings.schedule` row. Each class gets a FORMAT = a
  named bundle of EXISTING class settings (`FMT_KEYS`: heats, invert*, max*, laps; no new race logic). Built-ins
  `FORMAT_PRESETS` (leave sizes/laps alone); the track's own at `S.settings.formats`; `.json` files go through `fmtCheck()`,
  which refuses the whole file on any rule RaceDay can't run. Cancel an entry = two-step sheet → `S.raceDay.cancelled`
  (synced) with Undo + audit log; pre-registrations cancel to `S.settings.preGone` with Undo. Guard: `tests/v2/test-v2-race-builder.js`
- **Timing import, MotoSponder** (2026-11-11, both apps, same engine): drivers are matched transponder → number → name
  **within the row's class first** (`impMatchDriver(row, clsId)`; kart numbers are reused across classes) and a number two
  drivers still share is a Conflict, not a guess. `impClassFromFilename()` prefers an existing class named in the file
  ("JR1 +60", "SMALL BLOCK OPEN DIV 1") and treats DIV/group/B MAIN as session words. Heat files' "Last- First" names are
  flipped. A **B-main** step (`target:'bmain'`, shown when a class outgrows its feature) scores each file into the main most
  of its drivers are in (`bmKey`); a feature file flags drivers not in the lineup yet. Fixture: `test-data/motosponder-night/`
  (a real night, names replaced). **RFID read checks** (`impReadChecks()`, every file): a last lap over 3x the field's typical
  lap (likely missed tag read, `hard` = blocks folder auto-import), 2+ laps down without a DNF, times marked `*`; shown in
  the preview, results unchanged. **Practice** step (first; a file named "…Practice…" switches to it, from the watched folder
  too, and the next race file switches back): never saves; `impPracReport()` lists signed-up drivers never read on track.
  Guard: `tests/test-motosponder-night.js`. **Other systems** (2026-11-11, v2 only): `impClassFromFilename()` drops dates and
  (notes), takes the class from either side of "Results", treats practice/LCQ/semi/dash/consolation/official as session
  words, and matches an existing class before dropping numbers ("Junior 2"); the missed-read check falls back to the middle
  last lap when a file has no best-lap column (Westhold race files); laps-down is not flagged in qualifying. Guard:
  `tests/v2/test-v2-timing-night.js` (a whole night per layout: Orbits, Westhold, spreadsheet export + 21 file names).
- **MYLAPS Orbits** (2026-11-25, v2): checked against the Orbits 5 manual (no real track file yet). Orbits only writes a
  results file when the operator runs Publish tasks → Export results to file (txt = tab, csv = comma, columns they pick).
  A `Status` column's DNF/DQ/DNS wins over the position number (`impRowFinish`); comma files with `No.` + `Name` + Best Tm/
  Total Tm/Diff are labeled Orbits; HTML, non-Race-Manager XML and lap-times exports are refused with what to export
  instead (`impWrongFileText`/`impWrongFileRows`, also in Fix or backfill). Guard: `tests/v2/test-v2-timing-formats.js`
- **Westhold Race Manager XML + lineups** (2026-11-13, v2 only; format from Julian at Westhold): `impXmlToCsv()` turns Race
  Manager's `<RACEDATA>` XML (XMLExport file at Stop: CLASS/HEAT/MODE + FIRSTNAME/LASTNAME; live `racedata.xml`: INFO/FLAG + NAME)
  into Westhold CSV rows, class via a stand-in file name; a live file whose FLAG isn't Stop is never imported, nor a start-of-session
  file (no car has a lap). Folders (Julian, 11/13): results at Stop → `C:\RaceManager\UploadXML`; racedata.xml → Setup → Web Data → Set
  Data Path; lineups → `C:\RaceManager\Assign` (Auto Refresh). Folder watch and the
  file picker read `.xml` (`impFileText` honors ISO-8859-1). Admin → Race format → Lineups for Westhold Race Manager
  (`openRmLineups`/`rmLineupRows`) downloads one headerless assignment CSV per class: `Transponder,Number,Last,First,Misc(class),,`
  (CRLF, commas stripped, no-transponder drivers left out and named). Fixtures: `test-data/westhold-xml/` (Westhold's Demo files).
  Guard: `tests/v2/test-v2-westhold-xml.js` + the "Westhold XML" night in `tests/v2/test-v2-timing-night.js`
- **Same computer as Race Manager** (2026-11-14, v2): qualifying import keeps signed-up drivers the file doesn't list, at the back in
  their old order (`keptBack`); a file the timing software holds for a moment is skipped and retried (only the folder going away
  stops the watch); sessions already imported tonight are fingerprinted (`rd_imp_done` = {date, keys: step|session → hash}, this
  device) so a re-save with the same results is skipped and with changes waits for Import ✓ (protects hand fixes like a DQ);
  `visibilitychange`/`focus` scan at once (hidden pages' timers are slowed). Lineups save straight into Race Manager's Assign folder
  (`RmSync`, handle in IndexedDB `rd_timing` 'assign', `rmSyncNow` on `save()` + `syncApplySnapshot`, lines sorted by number so pill
  draws never rewrite them; Resume after reopen). Guard: `tests/v2/test-v2-westhold-same-pc.js`
- **Driver identity guards** (2026-11-14, v2): a transponder saved on 2+ drivers entered tonight (`dupTransTonight()`) is a
  Conflict on import (`transShared`, never auto-imported), is left out of Race Manager lineup files with a warning, and warns at
  sign-up. Import learns a transponder only when the file's number AND name both agree and nobody else has it (`notLearned`,
  reported). Assign files remember what RaceDay last wrote (`rd_rm_last`); one changed in Race Manager since is held
  (`RmSync.held`) until "Use RaceDay's lineup". `linkProfile(id, code, quiet)` asks before linking a Driven card whose published
  name differs (`sameDriverName`: exact, or same last name + same first initial) or that's on another driver (moving unlinks
  them); refreshes/retries pass `quiet`. Guard: `tests/v2/test-v2-driver-id.js`
- **Borrowed transponders + taking results back** (2026-11-14, v2 + Driven): driver card → "Transponder tonight" sets `entry.tx`
  on the driver's entries (`setTxTonight`; staff only; synced with entries, gone with the race day). `effTrans(d)` = tonight's
  override, else the saved one unless someone borrowed it tonight (owner = lent out); import matching, `dupTransTonight`, Race
  Manager lineup files and the sign-up warning all use it, and nothing is learned from a borrowed tag. Sharing a night again
  removes rows for drivers no longer linked; Race day history → **Take back from Driven** (`unshareResultsWithDriven`) removes
  every driver row (rules allow one row at a time); moving/unlinking a card shows `hintReshare`. Driven's `pullRaceDayResults()`
  now reconciles 'raceday' results per track: updates changed position/points, removes ones the track took back, never removes
  on a failed read (12/4: a read that comes back empty, or a track gone from profileTracks with no rows left, removes that track's results), never touches other sources. Guards: `tests/v2/test-v2-borrowed-tx-undo.js` +
  `tests/test-driven-results-reconcile.js`
- **Racing today on Driven** (2026-11-17, `raceday2/` + Driven): a driver whose Driven card is linked and who is entered tonight
  sees their own night on Driven's Home: each class, every race's starting spot, on track / up next / finished (the fan view's
  `myNight()`), and "Open my lineup" (the `&me=` spectator link, no QR). RaceDay: `drivenLivePush()` (queued from `save()`,
  `syncApplySnapshot`, staff sign-in) writes `liveDriven/<profileId>/<room>` from registered staff devices only (rules: trackStaff of
  that room, capped fields, `classes` a JSON string <= 4000), only changed rows, removes drivers who leave tonight; never demo / demo
  room / guest / spectator. `rd_driven_live` = what this device last wrote. Driven: `pullLive()` (open, back to screen, every 30 s
  while showing) for every published driver/ride on the phone, shown only for today and only when `tracks/<room>/roster` links that
  card to that driver (`liveVerify`). Tonight's race notes ride along (`notes` = JSON `{c, e}` <= 1500): shown on the card (NEW for
  10 min, earlier ones folded) with a pop-up + buzz once per note while Driven is open (`dv_note_seen`; not for notes over 30 min
  old). **Needs `firebase deploy --only database`.** Guards: `tests/v2/test-v2-driven-live.js` +
  `tests/test-driven-live.js`
- **Past nights on Driven** (2026-11-18, `raceday2/`): a track that starts mid-season backfills earlier nights in Admin → Fix or
  backfill with FINISHES (`fin` per row): typed, "Finish = list order", or "Load a results file" (`impPastLoad`/`impPastRows`: the
  timing import's parsing + `impMatchDriver`, class from the file name, a number alone never matches a different name, unknown drivers
  added to the book), then "Points from finish" (`classPointsCfg`). Saved as `imported` with `featureFinish`, counted in driver stats;
  `nightFinishOrder()` returns only the finishes for an imported night; Race day history offers Share with Driven / Take back only when
  it has finishes (`histHasFinish`). Points-only backfills are unchanged. Guard: `tests/v2/test-v2-past-nights.js`
- **Hostile-input limits** (2026-11-11, `raceday2/`): driver names 40 chars with spaces collapsed (`signupVals()`, timing-import
  new drivers), class names 60 with blank/duplicate refused (`addClass`/`addClassNamed`), lineup grids use `minmax(0,1fr)` and
  name rows wrap/trim so nothing widens a phone; `register()` ignores a tap after the form is gone; the DEMO watermark sits
  above the phone tab bar. Guard: `tests/v2/test-v2-breakit.js`
- **NASCAR Youth Series rules** (2026-12-19, `raceday2/`): format "NASCAR Youth Series (2026 rulebook)" sets `cls.rules = 'nys'` (`isNys`). As written in the 2026 NYS National Rule Book: §203 one round of pill-draw heats, max 8, dealt across heats; passing points `NYS_HEAT` 55-52…28 + 1 per car passed; ties → earlier heat, then pill. Mains (Appendix Tables 1/3, `nysFeatureData`/`nysLowerMains`): ≤12 cars all start the A-main (= RaceDay's feature); else top 6 lock, next 6 per lower main, bottom main takes the rest, top 4 move up to 7th-10th, 5th = X car (`m.xCar`). Night points §306 (`nysDayPoints`): A `NYS_A` 60-57…33-31-29, B 5th-10th 25…15, 10 for anyone not past the C-main; DNF/DNS/DQ by drop-out order (`nysPlaces`), no result = last place; entry "No pts" = unsportsmanlike/illegal DQ. Rain-outs §307 per class (`S.raceDay.rainOut`, `setNysRain`). National-event points (§307 M, 120…80) and season drops/tie-breaks are national-series only, not built. Guard: `tests/v2/test-v2-nys.js`
- **No starter classes** (2026-11-12, `raceday2/`): `defaults()` has empty `classes`/`classLib` — a new track adds its own. The demos (`seedDemo`, `seedFullDemoNight`) add the three sample classes when there are none. Suites that need classes add them after load. Guard: `tests/v2/test-v2-admin.js`
- **Live demo room** (2026-11-12, `raceday2/`): Admin → The Garage → Start live demo (only with the unlimited/forever
  license — never the public `rd_dont_count` mark; a room is free for `DEMO_ROOM_HOURS` = 12h). Opens a `DEMO…` sync room in its OWN Garage slot (real track untouched), seeds last week's scored
  night + tonight's board (`demoRoomBoot`), and shows a 19-step presenter script; each step the host shows is synced as `S.settings.demoRoom.step` and joined phones jump to the same page/Admin section/TV once (`demoRoomFollow`, "Stop following" on their banner, `rd_demo_follow_off`) (Timing import loads a sample Westhold Race Manager XML; "Lineups to the timing computer" opens the Race Manager lineup download, giving tonight's sample drivers sample transponders via `demoTx`) in the banner (`DEMO_STEPS`, Back / Show it /
  Next). The prospect scans the join QR (`staffLinkParams('admin')`) and becomes a second admin screen. `S.settings.demoRoom`
  (synced) makes every device in it skip license/trial (`canEnter`, `consumeTrialDay`), never publish to Driven / cloud backup,
  send no `night` row, and label usage `DEMO ROOM · <for>`. End demo writes `demoRoom.ended`; joined phones wipe the sample data,
  drop sync and reload fresh (`demoRoomCheckEnded`); the host goes back to its own track. Guard: `tests/v2/test-v2-demo-room.js`
- **Race note alerts** (2026-11-13, `raceday2/`): posting a note (Admin → Schedule & notes, `postRaceNote`) also keeps
  tonight's list at `S.settings.raceNotes` (newest first, max 5, cleared by `newRaceDay`). A following phone (viewer) shows
  `raceNoteBanner()` (time, NEW for 10 min, "Earlier tonight") on Lineups + Results and, when synced data brings a note it
  hasn't seen (`rd_note_seen` = note `at`, per phone), pops `#noteAlert` + `navigator.vibrate` (`checkRaceNoteAlert`, called
  from `syncApplySnapshot`). Only works while the page is open — no push to locked phones. Guard: `tests/v2/test-v2-race-note-alerts.js`
- **Owner backups + dashboard** (local only, NOT in the repo): `~/RaceDay Backups/` (`tools/backup.py`) saves the
  whole RTDB to `database/*.json.gz` (60 + first-of-month), mirrors the repo to `code/Raceday.git`, and rebuilds
  `RaceDay Dashboard.html` (offline Driven lookup, live pull by link code). Restore steps: `RESTORE.txt` there.
- **Staff-only sync rooms** (2026-10-16): the spectator QR carries only the room code (tracks/<code>,
  public read). Writing needs the room's staff key (`S.sync.staffKey`, never synced) carried by staff
  links as `&st=` (`staffLinkParams()`); each staff device signs in to Firebase **anonymously**
  (`staffJoin()`) and registers `trackStaff/<code>/<uid>`; database.rules.json only lets registered
  devices write. The first admin device claims `trackOwner/<code>` = its uid. The PIN hash is shared at
  `trackPin/<code>` (staff-read) so every staff device enforces it. A link asking for a staff job without
  a valid key only watches; a spectator device never changes job without one. Guards:
  `tests/test-staff-lock.js` + both roles-security suites. Needs Anonymous sign-in ON in Firebase Auth.
- Analytics: every page loads the Cloudflare beacon through an inline loader that skips devices
  with `localStorage.rd_dont_count === '1'` (set at `/me/`); both apps' `sendUsage()` still sends
  every row from such a device but prefixes its track column `OWNER · ` (so the owner's testing
  sorts away from possible customers). Local copies (localhost, *.test — `devHost()`) send nothing
  unless `rd_count_local='1'` (the analytics test). Driven's rows (added 2026-10-28) go to the same sheet with track
  `DRIVEN`: `driven-open` (daily, own `dv_open_ping` key), `driven-profile`, `driven-publish` (first publish), `crash`. **Demo visits** (added 2026-11-04, both `/raceday/` + `/raceday2/`): rows from a demo device say `DEMO` in the track column (`demoLabel()`), or `DEMO · <label>` from a personal link `?demo=1&for=<label>` (`rd_demo_for`, localStorage only); seeding sends `demo-start` and no `night`; each visit sends `demo-use` (`features` = tabs opened, `secs`) when the page is hidden. Guard: `tests/test-demo-tracking.js`. Never add a direct `<script src=…cloudflareinsights…>` tag. **Where visitors came from** (2026-11-10): every page's loader also records, once per device, `localStorage.rd_from` = `"<source> <first page>"` (`from=`/`utm_source=` param, `fbclid`, or the referrer's site; `direct`/`site` otherwise); short links forward with `?from=fb|li|qr`. The apps' `visitFrom()` (same code, for a device whose first page was the app) adds it to the daily open row's Features as `from:<source> <page>`. Never send click ids or full URLs. Usage rows also fall back to `S.track.name` when there's no license (was "unknown"). Guard: `tests/test-analytics.js` 5/5a2/6. Short links
  `/fb/`, `/li/`, `/qr/` (+ `/drivers/` versions) record a visit, then forward — use them in posts.

## Logos
Official logos (Josh, 2026-10-31): `img/logo-raceday.svg` (dark backgrounds), `img/logo-raceday-light.svg` (light), `img/logo-driven.svg` (dark). Use these files; never rebuild a logo from text or CSS. App icons: `raceday/icon-rd.png`, `raceday2/icon-rd.png`, `driven/icon-driven.png`.
