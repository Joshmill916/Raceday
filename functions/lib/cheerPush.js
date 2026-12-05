// Cheer alerts (2026-12-04). When a fan cheers on a driver's public page (/d/ writes
// cheers/<profileId>/<uid>), the driver's phone gets a notification, if they turned on
// "Cheer alerts" in Driven (which saves a Web Push subscription at pushSubs/<profileId>/<sid>).
//
// Limits, so a busy race night never floods a phone:
//   - at most one alert an hour per driver (GAP_MS); cheers inside the hour wait, and the
//     scheduled sweep sends one alert that counts them all ("3 new cheers")
//   - none overnight (10 PM to 8 AM Eastern); those wait for the morning sweep
//   - at most MAX_SUBS phones per driver (newest first); a subscription the push service says
//     is gone (404/410) is deleted
// The alert never says who cheered (many drivers are kids): a count and the first name only.
// pushSubs and pushState are server-only to read (database.rules.json).

const GAP_MS = 60 * 60 * 1000;
const MAX_SUBS = 10;

function cheerCount(v) {
  return typeof v === 'number' ? 1 : (v && typeof v === 'object' ? Math.max(0, Number(v.n) || 0) : 0);
}
function totalCheers(list) {
  let t = 0;
  Object.keys(list || {}).forEach(k => { t += cheerCount(list[k]); });
  return t;
}
// 10 PM–8 AM in Fort Wayne / Eastern time.
function quietHours(now) {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)));
  return h >= 22 || h < 8;
}
function firstName(name) {
  const f = String(name || '').trim().split(/\s+/)[0] || '';
  return f.slice(0, 20);
}
function message(pid, name, fresh, total) {
  const who = firstName(name);
  const title = fresh > 1 ? fresh + ' new cheers' + (who ? ' for ' + who : '') + '!' : 'Someone cheered' + (who ? ' for ' + who : ' for you') + '!';
  const body = total + (total === 1 ? ' cheer' : ' cheers') + ' so far. Share your page after every race to get more.';
  return { title, body, url: '/driven/?from=push', tag: 'cheer-' + pid };
}

// state = pushState/<pid>: { last: ms of the last alert, seen: total at the last alert, pending: bool }
// Returns 'sent' | 'waiting' | 'none' (no phones) | 'nothing' (no new cheers).
async function maybeSend({ db, send, pid, now }) {
  const subsSnap = await db.ref('pushSubs/' + pid).once('value');
  const subs = subsSnap.val() || {};
  const ids = Object.keys(subs).filter(k => subs[k] && typeof subs[k].e === 'string')
    .sort((a, b) => (Number(subs[b].at) || 0) - (Number(subs[a].at) || 0)).slice(0, MAX_SUBS);
  const stateRef = db.ref('pushState/' + pid);
  if (!ids.length) { await stateRef.remove(); return 'none'; }
  const state = (await stateRef.once('value')).val() || {};
  const total = totalCheers((await db.ref('cheers/' + pid).once('value')).val());
  // First cheer since alerts were turned on: the older cheers were already seen, so the
  // baseline is everything but the one that just came in.
  if (state.seen == null) { state.seen = Math.max(0, total - 1); await stateRef.update({ seen: state.seen }); }
  const seen = Number(state.seen) || 0;
  const fresh = Math.max(0, total - seen);
  if (!fresh) { if (state.pending) await stateRef.update({ pending: false }); return 'nothing'; }
  if (quietHours(now) || (state.last && now - state.last < GAP_MS)) {
    if (!state.pending) await stateRef.update({ pending: true });
    return 'waiting';
  }
  const name = (await db.ref('profiles/' + pid + '/card/name').once('value')).val();
  const payload = JSON.stringify(message(pid, name, fresh, total));
  let ok = 0;
  await Promise.all(ids.map(async sid => {
    const s = subs[sid];
    try {
      await send({ endpoint: s.e, keys: { p256dh: s.k, auth: s.a } }, payload);
      ok++;
    } catch (err) {
      const code = err && err.statusCode;
      if (code === 404 || code === 410) await db.ref('pushSubs/' + pid + '/' + sid).remove();
    }
  }));
  await stateRef.set({ last: now, seen: total, pending: false });
  return ok ? 'sent' : 'none';
}

// The database trigger: only a new or increased cheer counts (a removal never alerts).
async function onCheer({ db, send, pid, before, after, now }) {
  if (after == null) return 'removed';
  if (cheerCount(after) <= cheerCount(before)) return 'unchanged';
  return maybeSend({ db, send, pid, now });
}

// The sweep: every driver with alerts waiting.
async function sweep({ db, send, now }) {
  const snap = await db.ref('pushState').orderByChild('pending').equalTo(true).once('value');
  const pids = Object.keys(snap.val() || {});
  const out = {};
  for (const pid of pids) out[pid] = await maybeSend({ db, send, pid, now });
  return out;
}

module.exports = { GAP_MS, MAX_SUBS, cheerCount, totalCheers, quietHours, firstName, message, maybeSend, onCheer, sweep };
