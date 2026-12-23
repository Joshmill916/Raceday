// Follow a track (2026-12-23). Drivers follow RaceDay tracks in Driven; when a track posts a race
// note (rainout, schedule change, "heats in 10 minutes") every phone that follows it gets a push,
// even locked.
//
// Where things live:
//   tracks/<room>/settings, tracks/<room>/track  JSON strings RaceDay syncs (the room is public read)
//   trackDir/<dirId> = {name, at}                 the list Driven shows; written ONLY here (rules: write false)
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
function message(id, name, note) {
  return { title: name, body: note.text, url: '/driven/?from=track', tag: 'track-' + id };
}

// Called whenever a track's settings or name change. Returns what happened, for logs and tests:
// 'unlisted' | 'listed' (directory only) | 'sent' | 'no-followers'.
async function onTrackWrite({ db, send, room, now }) {
  const [sSnap, tSnap] = await Promise.all([
    db.ref('tracks/' + room + '/settings').once('value'),
    db.ref('tracks/' + room + '/track').once('value')
  ]);
  const settings = parse(sSnap.val()), track = parse(tSnap.val());
  const id = dirId(trackKey(room, track));
  const dirRef = db.ref('trackDir/' + id);
  if (!listed(room, settings, track)) {
    const had = (await dirRef.once('value')).val();
    if (had) await dirRef.remove();
    return 'unlisted';
  }
  const name = trackName(track);
  const cur = (await dirRef.once('value')).val();
  if (!cur || cur.name !== name || !(now - (Number(cur.at) || 0) < DIR_REFRESH)) await dirRef.set({ name, at: now });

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

module.exports = { OWNER_TEST_NAMES, NOTE_MAX_AGE, DIR_REFRESH, dirId, trackKey, parse, trackName, listed, newestNote, message, onTrackWrite };
