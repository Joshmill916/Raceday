// Follow a track (2026-12-23). Drivers follow RaceDay tracks in Driven; when a track posts a race
// note (rainout, schedule change, "heats in 10 minutes") every phone that follows it gets a push,
// even locked.
//
// Official listing (2026-12-23, Josh: "if they purchase RaceDay then their website would work"): a track
// with a paid RaceDay license picks its spot on the track map (Admin → Track identity → "Your track on
// the map") and gives its website. RaceDay saves {id, site} at settings.mapLink and the license code at
// trackLic/<room> (staff write, nobody reads). Here the code is checked with the secret LIC_SALT and the
// plan must not be over (season year / month; forever and race packets count as paid); then trackDir
// carries map (the map listing's id) and site (http/https only). The map and Driven show a website only
// from trackDir, so an unpaid or lapsed track keeps its badge and Follow but loses the link.
//
// Where things live:
//   tracks/<room>/settings, tracks/<room>/track  JSON strings RaceDay syncs (the room is public read)
//   trackDir/<dirId> = {name, at, map?, site?}   the list Driven shows; written ONLY here (rules: write false)
//   trackLic/<room> = {code, at}                  the track's license code (staff write, read false)
//   trackFollow/<dirId>/<sid> = {e,k,a,at}        a phone's Web Push subscription (Driven writes it)
//   trackAlertState/<dirId> = {lastAt, sentAt}    the newest note already sent (server only)
// dirId = the first 16 hex of SHA-256("rd-track:" + key), key = the track's own id (track.id, the same
// in every sync room the track ever makes; some tracks start a new room each night), or the room code
// for an old room without one. The list never shows room codes. Driven works out the same id from a
// room it raced at (reads tracks/<room>/track, auto-follow).
//
// A track is listed when it has a name, isn't a demo room (code starting DEMO or settings.demoRoom),
// and its admin hasn't turned off "List this track on Driven" (settings.drivenList === false).
// Only a note newer than the last one sent and under NOTE_MAX_AGE old is sent, so a resync, an old
// note or the same note twice never alerts again. The alert is the track's name and the note text.

const crypto = require('crypto');

const NOTE_MAX_AGE = 30 * 60 * 1000;
const DIR_REFRESH = 24 * 60 * 60 * 1000;
const MAX_FOLLOWERS = 5000;

function dirId(room) {
  return crypto.createHash('sha256').update('rd-track:' + String(room)).digest('hex').slice(0, 16);
}
function trackKey(room, track) {
  const id = track && typeof track.id === 'string' ? track.id : '';
  return /^track_[a-z0-9]{4,30}$/.test(id) ? id : String(room);
}
function parse(v) {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return null; }
}
function trackName(track) {
  return String((track && track.name) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
}
// The owner's own test rooms (Josh, 2026-12-23): never listed. Exact names only, so a real track
// such as "Victory Lane Speedway" is unaffected. Wide Open Acres runs under its own name.
const OWNER_TEST_NAMES = /^victory( promotions| test)?$/i;
function listed(room, settings, track) {
  if (/^DEMO/i.test(String(room))) return false;
  if (OWNER_TEST_NAMES.test(trackName(track))) return false;
  if (!settings || settings.demoRoom) return false;
  if (settings.drivenList === false) return false;
  return !!trackName(track);
}
// The newest note RaceDay posted tonight: raceNotes is newest first; raceNote is the current one.
function newestNote(settings) {
  const list = (settings && Array.isArray(settings.raceNotes) ? settings.raceNotes : []).slice();
  if (settings && settings.raceNote) list.push(settings.raceNote);
  let best = null;
  list.forEach(n => {
    if (n && typeof n.text === 'string' && n.text.trim() && Number(n.at) > 0 && (!best || Number(n.at) > Number(best.at))) best = n;
  });
  return best ? { text: String(best.text).trim().slice(0, 140), at: Number(best.at) } : null;
}
// ---- official listing: paid license + chosen map spot + website
function licHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36).toUpperCase();
}
// True when code is a real RaceDay license whose plan isn't over. salt = LIC_SALT (secret).
function licPaid(code, salt, now) {
  if (!salt) return false;
  const parts = String(code || '').trim().toUpperCase().split('-');
  if (parts.length !== 3 || !/^[A-Z0-9]+$/.test(parts[0]) || !/^(0|\d{6}|S\d{4}|R\d{1,4})$/.test(parts[1])) return false;
  if (licHash(parts[0] + '|' + parts[1] + '|' + salt).slice(0, 6) !== parts[2]) return false;
  const d = new Date(now), y = d.getUTCFullYear(), ym = String(y) + String(d.getUTCMonth() + 1).padStart(2, '0');
  const k = parts[1];
  if (k === '0' || k[0] === 'R') return true;           // forever; race packets are counted on the track's own devices
  if (k[0] === 'S') return parseInt(k.slice(1), 10) >= y;
  return k >= ym;                                        // month plan: YYYYMM
}
// The website a track gave: http(s) only, a real host name, no logins, no quotes or spaces, <= 200.
function cleanSite(v) {
  let s = String(v || '').trim();
  if (!s || s.length > 200 || /[\s"'<>\\]/.test(s)) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { return ''; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return '';
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname)) return '';
  return u.href.slice(0, 200);
}
function officialListing(settings, lic, salt, now) {
  const ml = settings && settings.mapLink;
  if (!ml || typeof ml !== 'object') return null;
  const map = typeof ml.id === 'string' && /^[a-f0-9]{10}$/.test(ml.id) ? ml.id : '';
  if (!map || !licPaid(lic && lic.code, salt, now)) return null;
  const out = { map };
  const site = cleanSite(ml.site);
  if (site) out.site = site;
  return out;
}

function message(id, name, note) {
  return { title: name, body: note.text, url: '/driven/?from=track', tag: 'track-' + id };
}

// Called whenever a track's settings or name change. Returns what happened, for logs and tests:
// 'unlisted' | 'listed' (directory only) | 'sent' | 'no-followers'.
async function onTrackWrite({ db, send, room, now, salt }) {
  const [sSnap, tSnap, lSnap] = await Promise.all([
    db.ref('tracks/' + room + '/settings').once('value'),
    db.ref('tracks/' + room + '/track').once('value'),
    db.ref('trackLic/' + room).once('value')
  ]);
  const settings = parse(sSnap.val()), track = parse(tSnap.val()), lic = lSnap.val();
  const id = dirId(trackKey(room, track));
  const dirRef = db.ref('trackDir/' + id);
  if (!listed(room, settings, track)) {
    const had = (await dirRef.once('value')).val();
    if (had) await dirRef.remove();
    return 'unlisted';
  }
  const name = trackName(track);
  const cur = (await dirRef.once('value')).val();
  const off = officialListing(settings, lic, salt, now);
  const entry = Object.assign({ name, at: now }, off || {});
  if (!cur || cur.name !== name || (cur.map || '') !== (entry.map || '') || (cur.site || '') !== (entry.site || '')
      || !(now - (Number(cur.at) || 0) < DIR_REFRESH)) await dirRef.set(entry);

  const note = newestNote(settings);
  if (!note || now - note.at > NOTE_MAX_AGE || note.at > now + 60000) return 'listed';
  const stateRef = db.ref('trackAlertState/' + id);
  const state = (await stateRef.once('value')).val() || {};
  if (Number(state.lastAt) >= note.at) return 'listed';
  // Mark it sent first, so two writes landing together can't both send it.
  await stateRef.set({ lastAt: note.at, sentAt: now });

  const subs = (await db.ref('trackFollow/' + id).once('value')).val() || {};
  const ids = Object.keys(subs).filter(k => subs[k] && typeof subs[k].e === 'string').slice(0, MAX_FOLLOWERS);
  if (!ids.length) return 'no-followers';
  const payload = JSON.stringify(message(id, name, note));
  let ok = 0;
  await Promise.all(ids.map(async sid => {
    const s = subs[sid];
    try {
      await send({ endpoint: s.e, keys: { p256dh: s.k, auth: s.a } }, payload);
      ok++;
    } catch (err) {
      const code = err && err.statusCode;
      if (code === 404 || code === 410) await db.ref('trackFollow/' + id + '/' + sid).remove();
    }
  }));
  return ok ? 'sent' : 'no-followers';
}

// Every few hours (trackDirSweep): run the same check for every room that has an owner, so a track is
// listed (and a lapsed license loses its website) without waiting for its settings to change. A note is
// only ever sent when under 30 minutes old and newer than the last one sent, so the sweep never resends.
async function sweepAll({ db, send, now, salt }) {
  const owners = (await db.ref('trackOwner').once('value')).val() || {};
  const out = {};
  for (const room of Object.keys(owners)) {
    if (!/^[A-Z0-9]{1,40}$/i.test(room)) continue;
    try { out[room] = await onTrackWrite({ db, send, room, now, salt }); } catch (e) { out[room] = 'error'; }
  }
  return out;
}

module.exports = { sweepAll, licPaid, cleanSite, officialListing, OWNER_TEST_NAMES, NOTE_MAX_AGE, DIR_REFRESH, dirId, trackKey, parse, trackName, listed, newestNote, message, onTrackWrite };
