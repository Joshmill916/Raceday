// Guards follow-driver alerts + the driver-only follower count (lib/driverFollow.js) with an in-memory database.
const assert = require('assert');
const df = require('./driverFollow');
function fakeDb(data) {
  const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => { const ks = p.split('/'); let o = data; ks.slice(0, -1).forEach(k => { if (o[k] == null) o[k] = {}; o = o[k]; }); if (v == null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = JSON.parse(JSON.stringify(v)); };
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) });
  return { data, ref: p => ({
    once: async () => snap(get(p)), set: async v => put(p, v), remove: async () => put(p, null),
    update: async u => { Object.keys(u).forEach(k => put(p + '/' + k, u[k])); },
    orderByChild: f => ({ equalTo: x => ({ once: async () => { const all = get(p) || {}, out = {}; Object.keys(all).forEach(k => { if (all[k] && all[k][f] === x) out[k] = all[k]; }); return snap(out); } }) })
  }) };
}
let pass = 0;
const ok = (n, c, x) => { assert.ok(c, n + (x ? ' — ' + JSON.stringify(x) : '')); pass++; console.log('  ✅ ' + n); };
// 7 PM Eastern on 2026-12-19 (a Saturday race night), and 9 AM the next morning.
const EVE = Date.parse('2026-12-20T00:00:00Z'), LATE = Date.parse('2026-12-20T04:30:00Z'), MORN = Date.parse('2026-12-20T14:00:00Z');
const sub = e => ({ at: 1, e: 'https://push.example/' + e, k: 'k', a: 'a' });

(async () => {
  console.log('=== Follower count (driver only) ===');
  const db = fakeDb({
    profiles: { prof_dusty00001: { card: { name: 'Dusty Davis', num: '12' } } },
    driverFollow: { prof_dusty00001: { phoneaaaaaaaaaaaaaaa: sub('a'), phonebbbbbbbbbbbbbbb: { at: 2 }, phoneccccccccccccccc: sub('c') } }
  });
  ok('no count is written before the driver\'s phone made a key', await df.recount({ db, pid: 'prof_dusty00001', now: 1 }) === 'no-key' && !db.data.followerCount);
  db.data.followKey = { prof_dusty00001: 'k'.repeat(24) };
  ok('every following phone counts, alerts on or off', await df.recount({ db, pid: 'prof_dusty00001', now: 1 }) === 3 && db.data.followerCount['k'.repeat(24)].n === 3);
  delete db.data.driverFollow.prof_dusty00001.phonebbbbbbbbbbbbbbb;
  ok('an unfollow lowers it', await df.recount({ db, pid: 'prof_dusty00001', now: 2 }) === 2 && db.data.followerCount['k'.repeat(24)].n === 2);
  ok('the count is kept under the key only (no driver id beside it)', JSON.stringify(db.data.followerCount).indexOf('prof_') < 0);
  ok('a bad id is skipped', await df.recount({ db, pid: '../x', now: 2 }) === 'skip');

  console.log('\n=== Racing tonight ===');
  const sent = [];
  const send = async (s, payload) => { if (/dead/.test(s.endpoint)) { const e = new Error('gone'); e.statusCode = 410; throw e; } sent.push([s.endpoint, JSON.parse(payload)]); };
  db.data.tracks = { ROOM1: { roster: JSON.stringify([{ id: 5, profileId: 'prof_dusty00001' }]) } };
  const live = { trackName: 'Victory Speedway', date: '2026-12-19', me: 5, at: 1 };
  ok('a night that isn\'t today never alerts', await df.onLive({ db, send, pid: 'prof_dusty00001', room: 'ROOM1', after: Object.assign({}, live, { date: '2026-12-12' }), now: EVE }) === 'not-today');
  ok('the track\'s lineup must link the card', await df.onLive({ db, send, pid: 'prof_dusty00001', room: 'ROOM1', after: Object.assign({}, live, { me: 9 }), now: EVE }) === 'unverified' && !sent.length);
  ok('followers with alerts on get "racing tonight"', await df.onLive({ db, send, pid: 'prof_dusty00001', room: 'ROOM1', after: live, now: EVE }) === 'sent' && sent.length === 2);
  ok('the alert names the driver and track', sent[0][1].title === 'Dusty Davis is racing tonight' && /Victory Speedway/.test(sent[0][1].body), sent[0][1]);
  ok('once a night, however often the track saves', await df.onLive({ db, send, pid: 'prof_dusty00001', room: 'ROOM1', after: Object.assign({}, live, { at: 2 }), now: EVE + 60000 }) === 'already' && sent.length === 2);
  ok('never after 10 PM Eastern', await df.onLive({ db, send, pid: 'prof_dusty00001', room: 'ROOM1', after: Object.assign({}, live, { date: '2026-12-19' }), now: LATE }) === 'quiet');

  console.log('\n=== Results are in ===');
  sent.length = 0;
  db.data.driverFollow.prof_dusty00001.phonedddddddddddddddd = sub('dead');
  db.data.results = { track_vic: { '2026-12-19': {
    'Junior 2': { k1: { profileId: 'prof_dusty00001', name: 'Dusty Davis', num: '12', position: 2, trackName: 'Victory Speedway' }, k2: { profileId: 'prof_x', name: 'X', num: '1', position: 1 } },
    'Box Stock': { k3: { profileId: 'prof_dusty00001', name: 'Dusty Davis', num: '12', position: 1 } } } } };
  const row = db.data.results.track_vic['2026-12-19']['Junior 2'].k1;
  ok('an old night (backfill) never alerts', await df.onResult({ db, pid: 'prof_dusty00001', trackId: 'track_vic', date: '2026-11-01', before: null, after: row, now: LATE }) === 'old');
  ok('an edit to a shared row never alerts', await df.onResult({ db, pid: 'prof_dusty00001', trackId: 'track_vic', date: '2026-12-19', before: row, after: row, now: LATE }) === 'skip');
  ok('a new row waits (so every class goes in one alert)', await df.onResult({ db, pid: 'prof_dusty00001', trackId: 'track_vic', date: '2026-12-19', before: null, after: row, now: LATE }) === 'pending'
    && await df.onResult({ db, pid: 'prof_dusty00001', trackId: 'track_vic', date: '2026-12-19', before: null, after: db.data.results.track_vic['2026-12-19']['Box Stock'].k3, now: LATE }) === 'pending');
  let r = await df.sweep({ db, send, now: LATE + 10 * 60000 });
  ok('held overnight (10 PM-8 AM Eastern)', !sent.length && db.data.driverAlertState.prof_dusty00001.p === true, r);
  r = await df.sweep({ db, send, now: MORN });
  ok('sent in the morning, one alert with both classes', sent.length === 2 && sent[0][1].title === 'Dusty Davis\'s results are in' && sent[0][1].body === '1st in Box Stock · 2nd in Junior 2 at Victory Speedway', sent[0] && sent[0][1]);
  ok('other drivers\' rows never show', !/X/.test(JSON.stringify(sent.map(s => s[1].body))));
  ok('a dead phone stops getting alerts but still counts', !db.data.driverFollow.prof_dusty00001.phonedddddddddddddddd.e && 'phonedddddddddddddddd' in db.data.driverFollow.prof_dusty00001);
  ok('the sweep forgets the driver once sent', !db.data.driverAlertState.prof_dusty00001.p && !Object.keys(db.data.driverAlertState.prof_dusty00001.pend || {}).length);
  sent.length = 0;
  ok('sharing the night again never repeats it', await df.onResult({ db, pid: 'prof_dusty00001', trackId: 'track_vic', date: '2026-12-19', before: null, after: row, now: MORN + 1 }) === 'already');
  const one = df.resultMessage('p', 'Smo Tater', [{ cls: 'Box Stock', position: 3 }], 'Victory Speedway');
  ok('one class reads as a sentence', one.title === 'Smo Tater finished 3rd in Box Stock' && /Victory Speedway/.test(one.body), one);
  ok('a driver with no followers sends nothing', await df.sendTo({ db, send, pid: 'prof_none000001', msg: one }) === 0);
  console.log(`\n==== ${pass} passed ====`);
})().catch(e => { console.error(e); process.exit(1); });
