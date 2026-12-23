// Follow drivers, phases 2 + 3 (2026-12-23; Josh: alerts on by default when someone follows, only the
// driver ever sees a follower COUNT).
//
// Where things live:
//   driverFollow/<pid>/<fid> = {at, e?, k?, a?}  one entry per phone that follows the driver (Driven writes
//                                                it; fid = a random id kept on that phone). e/k/a = the
//                                                phone's Web Push subscription, only while its alerts for
//                                                that driver are on. Nobody reads it but this server.
//   followKey/<pid> = <key>                      a random key the driver's own phone made (create-only,
//                                                nobody reads it)
//   followerCount/<key> = {n, at}                the count, written ONLY here; readable only by whoever
//                                                knows the key (the driver's phone). Never on the card,
//                                                never on the public page (many drivers are kids).
//   driverAlertState/<pid> = {race, sent, pend, p}  what was already sent (server only)
//
// Alerts (only to phones whose alerts for that driver are on):
//   racing tonight  liveDriven/<pid>/<room> written by the track for today, and the track's own lineup
//                   (tracks/<room>/roster) links that card to a driver. Once per driver per night; none
//                   10 PM-8 AM Eastern (a late write never wakes anyone, and it isn't held).
//   results         a new results/<trackId>/<date>/<class>/<row> for the driver, for a night in the last 3
//                   days. Held a few minutes (SETTLE_MS) so every class of the night goes in ONE alert, held
//                   through 10 PM-8 AM, and sent once per track night (re-sharing never repeats it).
// Alerts name the driver (first + last as on their public card), the class, the finish and the track,
// all things the public page already shows. Never who follows.

const cheerPush = require('./cheerPush');

const MAX_SUBS = 5000;
const SETTLE_MS = 3 * 60 * 1000;
const RESULT_MAX_DAYS = 3;
const PID = /^prof_[a-z0-9]{4,40}$/;
const KEY = /^[a-z0-9]{24,40}$/;

function etDate(now) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}
function daysAgo(date, now) {
  const t = Date.parse(String(date) + 'T12:00:00Z');
  if (isNaN(t)) return Infinity;
  return (Date.parse(etDate(now) + 'T12:00:00Z') - t) / 86400000;
}
function ord(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
function clean(s, max) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max); }
function parse(v) {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { return null; }
}

// ---- the count (phase 3)
async function recount({ db, pid, now }) {
  if (!PID.test(pid)) return 'skip';
  const key = (await db.ref('followKey/' + pid).once('value')).val();
  if (typeof key !== 'string' || !KEY.test(key)) return 'no-key';
  const all = (await db.ref('driverFollow/' + pid).once('value')).val() || {};
  const n = Object.keys(all).filter(k => all[k] && typeof all[k] === 'object').length;
  const ref = db.ref('followerCount/' + key);
  const cur = (await ref.once('value')).val();
  if (!cur || cur.n !== n) await ref.set({ n, at: now });
  return n;
}

// ---- sending
async function sendTo({ db, send, pid, msg }) {
  const subs = (await db.ref('driverFollow/' + pid).once('value')).val() || {};
  const ids = Object.keys(subs).filter(k => subs[k] && typeof subs[k].e === 'string' && /^https:\/\//.test(subs[k].e))
    .sort((a, b) => (Number(subs[b].at) || 0) - (Number(subs[a].at) || 0)).slice(0, MAX_SUBS);
  if (!ids.length) return 0;
  const payload = JSON.stringify(msg);
  let ok = 0;
  await Promise.all(ids.map(async fid => {
    const s = subs[fid];
    try {
      await send({ endpoint: s.e, keys: { p256dh: s.k, auth: s.a } }, payload);
      ok++;
    } catch (err) {
      const code = err && err.statusCode;
      // The phone's subscription is gone: stop alerting it, but it still follows (and counts).
      if (code === 404 || code === 410) await db.ref('driverFollow/' + pid + '/' + fid).update({ e: null, k: null, a: null });
    }
  }));
  return ok;
}
async function cardName(db, pid) {
  const n = (await db.ref('profiles/' + pid + '/card/name').once('value')).val();
  return clean(n, 40);
}

// ---- racing tonight
function rosterLinks(roster, me, pid) {
  const list = parse(roster);
  return Array.isArray(list) && list.some(d => d && String(d.id) === String(me) && d.profileId === pid);
}
function raceMessage(pid, name, track) {
  return { title: name + ' is racing tonight', body: track ? 'At ' + track + '. Open Driven to follow along.' : 'Open Driven to follow along.',
    url: '/driven/?from=follow', tag: 'race-' + pid };
}
async function onLive({ db, send, pid, room, after, now }) {
  if (!PID.test(pid) || !after || typeof after !== 'object') return 'skip';
  if (after.date !== etDate(now)) return 'not-today';
  if (cheerPush.quietHours(now)) return 'quiet';
  const roster = (await db.ref('tracks/' + room + '/roster').once('value')).val();
  if (!rosterLinks(roster, after.me, pid)) return 'unverified';
  const stRef = db.ref('driverAlertState/' + pid);
  const st = (await stRef.once('value')).val() || {};
  if (st.race === after.date) return 'already';
  await stRef.update({ race: after.date });   // mark first, so two writes together can't both send
  const name = await cardName(db, pid);
  if (!name) return 'no-card';
  const ok = await sendTo({ db, send, pid, msg: raceMessage(pid, name, clean(after.trackName, 60)) });
  return ok ? 'sent' : 'no-followers';
}

// ---- results
function nightKey(trackId, date) { return String(trackId) + '|' + String(date); }
async function onResult({ db, pid, trackId, date, before, after, now }) {
  if (before != null || !after || typeof after !== 'object' || after.profileId !== pid || !PID.test(pid)) return 'skip';
  const age = daysAgo(date, now);
  if (!(age >= 0 && age <= RESULT_MAX_DAYS)) return 'old';
  const key = nightKey(trackId, date);
  const stRef = db.ref('driverAlertState/' + pid);
  const st = (await stRef.once('value')).val() || {};
  if (st.sent && st.sent[key]) return 'already';
  if (st.pend && st.pend[key]) return 'pending';
  await stRef.update({ ['pend/' + key]: now, p: true });
  return 'pending';
}
function resultMessage(pid, name, rows, track) {
  rows = rows.slice().sort((a, b) => a.position - b.position);
  const parts = rows.slice(0, 4).map(r => ord(r.position) + ' in ' + r.cls);
  if (rows.length === 1) {
    return { title: name + ' finished ' + parts[0], body: (track ? 'At ' + track + '. ' : '') + 'See the results in Driven.', url: '/driven/?from=follow', tag: 'res-' + pid };
  }
  return { title: name + '\'s results are in', body: parts.join(' · ') + (rows.length > 4 ? ' and more' : '') + (track ? ' at ' + track : ''), url: '/driven/?from=follow', tag: 'res-' + pid };
}
// Sends every pending track night for one driver that has settled. Returns per-night outcomes.
async function flushDriver({ db, send, pid, now }) {
  const stRef = db.ref('driverAlertState/' + pid);
  const st = (await stRef.once('value')).val() || {};
  const pend = st.pend || {};
  const keys = Object.keys(pend);
  if (!keys.length) { if (st.p) await stRef.update({ p: null }); return {}; }
  if (cheerPush.quietHours(now)) return { wait: 'quiet' };
  const out = {}, upd = {};
  let left = 0;
  for (const key of keys) {
    if (now - (Number(pend[key]) || 0) < SETTLE_MS) { left++; continue; }
    const i = key.indexOf('|'), trackId = key.slice(0, i), date = key.slice(i + 1);
    upd['pend/' + key] = null;
    if (st.sent && st.sent[key]) { out[key] = 'already'; continue; }
    upd['sent/' + key] = now;
    if (!(daysAgo(date, now) <= RESULT_MAX_DAYS)) { out[key] = 'old'; continue; }
    const night = (await db.ref('results/' + trackId + '/' + date).once('value')).val() || {};
    const rows = [];
    let track = '';
    Object.keys(night).forEach(cls => {
      const list = night[cls] || {};
      Object.keys(list).forEach(k => {
        const r = list[k];
        if (r && r.profileId === pid && typeof r.position === 'number' && r.position > 0) {
          rows.push({ cls: clean(cls.replace(/_/g, ' '), 40), position: r.position });
          if (!track && r.trackName) track = clean(r.trackName, 60);
        }
      });
    });
    if (!track) track = clean((await db.ref('profileTracks/' + pid + '/' + trackId + '/trackName').once('value')).val(), 60);
    if (!rows.length) { out[key] = 'none'; continue; }
    const name = await cardName(db, pid);
    if (!name) { out[key] = 'no-card'; continue; }
    out[key] = (await sendTo({ db, send, pid, msg: resultMessage(pid, name, rows, track) })) ? 'sent' : 'no-followers';
  }
  // Keep only the last 30 nights sent.
  const sent = Object.assign({}, st.sent || {});
  Object.keys(upd).forEach(k => { if (k.indexOf('sent/') === 0) sent[k.slice(5)] = upd[k]; });
  Object.keys(sent).sort((a, b) => sent[b] - sent[a]).slice(30).forEach(k => { upd['sent/' + k] = null; });
  upd.p = left ? true : null;
  await stRef.update(upd);
  return out;
}
async function sweep({ db, send, now }) {
  const snap = await db.ref('driverAlertState').orderByChild('p').equalTo(true).once('value');
  const out = {};
  for (const pid of Object.keys(snap.val() || {})) {
    if (!PID.test(pid)) continue;
    try { out[pid] = await flushDriver({ db, send, pid, now }); } catch (e) { out[pid] = 'error'; }
  }
  return out;
}

module.exports = { MAX_SUBS, SETTLE_MS, RESULT_MAX_DAYS, etDate, daysAgo, ord, rosterLinks, raceMessage, resultMessage, recount, sendTo, onLive, onResult, flushDriver, sweep };
