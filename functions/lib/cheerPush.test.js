// Guards Cheer alerts (lib/cheerPush.js) with an in-memory database and a fake push sender.
const assert = require('assert');
const cp = require('./cheerPush');

function fakeDb(data) {
  const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => {
    const ks = p.split('/'); let o = data;
    ks.slice(0, -1).forEach(k => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
    if (v == null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v;
  };
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) });
  return {
    data,
    ref: p => ({
      once: async () => snap(get(p)),
      set: async v => put(p, v),
      update: async v => Object.keys(v).forEach(k => put(p + '/' + k, v[k])),
      remove: async () => put(p, null),
      orderByChild: c => ({ equalTo: x => ({ once: async () => {
        const all = get(p) || {}, out = {};
        Object.keys(all).forEach(k => { if (all[k] && all[k][c] === x) out[k] = all[k]; });
        return snap(out);
      } }) })
    })
  };
}
function sender(fail) {
  const sent = [];
  const fn = async (sub, payload) => { if (fail && fail[sub.endpoint]) { const e = new Error('gone'); e.statusCode = fail[sub.endpoint]; throw e; } sent.push({ to: sub.endpoint, ...JSON.parse(payload) }); };
  fn.sent = sent; return fn;
}
// Noon and 11 PM Eastern on 2026-12-18 (EST = UTC-5).
const NOON = Date.UTC(2026, 11, 18, 17, 0), LATE = Date.UTC(2026, 11, 19, 4, 0), MORNING = Date.UTC(2026, 11, 19, 13, 30);
const sub = (e, at) => ({ e, k: 'p256', a: 'auth', at });
let pass = 0;
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + JSON.stringify(extra) : '')); pass++; console.log('  ✅ ' + name); };

(async () => {
  console.log('=== helpers ===');
  ok('a plain number counts as one cheer', cp.cheerCount(5) === 1 && cp.cheerCount({ n: 3 }) === 3 && cp.cheerCount(null) === 0);
  ok('quiet hours are 10 PM to 8 AM Eastern', !cp.quietHours(NOON) && cp.quietHours(LATE) && !cp.quietHours(MORNING));
  const m = cp.message('prof_a', 'Casey Rivers', 1, 12);
  ok('one cheer: first name only, never who cheered', m.title === 'Someone cheered for Casey!' && /12 cheers so far/.test(m.body) && !/Rivers/.test(JSON.stringify(m)), m);
  ok('several cheers are counted in one alert', cp.message('p', 'Casey', 3, 15).title === '3 new cheers for Casey!');

  console.log('=== a new cheer ===');
  let db = fakeDb({ pushSubs: { prof_a: { s1: sub('https://push/1', 1) } }, cheers: { prof_a: { u1: { n: 2 }, u2: 7, u3: { n: 1 } } }, profiles: { prof_a: { card: { name: 'Casey Rivers' } } } });
  let send = sender();
  let r = await cp.onCheer({ db, send, pid: 'prof_a', before: null, after: { n: 1 }, now: NOON });
  ok('the first cheer after turning alerts on sends one alert, as one new cheer', r === 'sent' && send.sent.length === 1 && send.sent[0].title === 'Someone cheered for Casey!' && /4 cheers so far/.test(send.sent[0].body), send.sent);
  ok('it opens Driven', send.sent[0].url === '/driven/?from=push');

  db.data.cheers.prof_a.u4 = { n: 1 };
  r = await cp.onCheer({ db, send, pid: 'prof_a', before: null, after: { n: 1 }, now: NOON + 10 * 60000 });
  ok('another cheer inside the hour waits', r === 'waiting' && send.sent.length === 1 && db.data.pushState.prof_a.pending === true);
  db.data.cheers.prof_a.u5 = { n: 1 };
  await cp.onCheer({ db, send, pid: 'prof_a', before: null, after: { n: 1 }, now: NOON + 20 * 60000 });
  let out = await cp.sweep({ db, send, now: NOON + 40 * 60000 });
  ok('the sweep still waits until the hour is up', out.prof_a === 'waiting' && send.sent.length === 1);
  out = await cp.sweep({ db, send, now: NOON + 61 * 60000 });
  ok('after the hour, one alert counts every waiting cheer', out.prof_a === 'sent' && send.sent.length === 2 && send.sent[1].title === '2 new cheers for Casey!', send.sent[1]);
  ok('…and nothing is left waiting', db.data.pushState.prof_a.pending === false);

  console.log('=== what never alerts ===');
  r = await cp.onCheer({ db, send, pid: 'prof_a', before: { n: 2 }, after: null, now: NOON + 3 * 3600000 });
  ok('a removed cheer list never alerts', r === 'removed' && send.sent.length === 2);
  r = await cp.onCheer({ db, send, pid: 'prof_a', before: { n: 2 }, after: { n: 2 }, now: NOON + 3 * 3600000 });
  ok('a rewrite with the same count never alerts', r === 'unchanged');
  db = fakeDb({ cheers: { prof_b: { u1: { n: 1 } } } });
  r = await cp.onCheer({ db, send: sender(), pid: 'prof_b', before: null, after: { n: 1 }, now: NOON });
  ok('a driver without alerts turned on gets nothing', r === 'none');

  console.log('=== overnight ===');
  db = fakeDb({ pushSubs: { prof_c: { s1: sub('https://push/c', 1) } }, cheers: { prof_c: { u1: { n: 1 } } }, profiles: { prof_c: { card: { name: 'Sam' } } } });
  send = sender();
  r = await cp.onCheer({ db, send, pid: 'prof_c', before: null, after: { n: 1 }, now: LATE });
  ok('a cheer at 11 PM waits', r === 'waiting' && !send.sent.length);
  db.data.cheers.prof_c.u2 = { n: 1 };
  await cp.onCheer({ db, send, pid: 'prof_c', before: null, after: { n: 1 }, now: LATE + 3600000 });
  out = await cp.sweep({ db, send, now: LATE + 2 * 3600000 });
  ok('the overnight sweep still waits', out.prof_c === 'waiting' && !send.sent.length);
  out = await cp.sweep({ db, send, now: MORNING });
  ok('the morning sweep sends one alert for both', out.prof_c === 'sent' && send.sent.length === 1 && send.sent[0].title === '2 new cheers for Sam!', send.sent);

  console.log('=== phones ===');
  const subs = {}; for (let i = 0; i < 14; i++) subs['s' + i] = sub('https://push/' + i, i);
  db = fakeDb({ pushSubs: { prof_d: subs }, cheers: { prof_d: { u1: { n: 1 } } }, profiles: { prof_d: { card: { name: 'Kai' } } } });
  send = sender({ 'https://push/13': 410 });
  r = await cp.onCheer({ db, send, pid: 'prof_d', before: null, after: { n: 1 }, now: NOON });
  ok('at most 10 phones, newest first', send.sent.length === 9 && !send.sent.some(x => x.to === 'https://push/0'), send.sent.map(x => x.to));
  ok('a phone the push service says is gone is removed', !db.data.pushSubs.prof_d.s13 && db.data.pushSubs.prof_d.s12);
  db = fakeDb({ pushSubs: { prof_e: { s1: sub('https://push/e', 1) } }, cheers: { prof_e: { u1: { n: 1 } } }, profiles: { prof_e: { card: { name: 'Lee' } } } });
  send = sender({ 'https://push/e': 500 });
  r = await cp.onCheer({ db, send, pid: 'prof_e', before: null, after: { n: 1 }, now: NOON });
  ok('a push service hiccup keeps the phone', r === 'none' && db.data.pushSubs.prof_e.s1);

  console.log(`\n✅ cheerPush: ${pass} passed, 0 failed`);
})().catch(e => { console.error('❌', e.message); process.exit(1); });
