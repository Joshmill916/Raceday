// Guards Find a driver by name (lib/driverDir.js) with an in-memory database.
const assert = require('assert');
const dd = require('./driverDir');
function fakeDb(data) {
  const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => { const ks = p.split('/'); let o = data; ks.slice(0, -1).forEach(k => { if (o[k] == null) o[k] = {}; o = o[k]; }); if (v == null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v; };
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) });
  return { data, ref: p => ({ once: async () => snap(get(p)), set: async v => put(p, v), remove: async () => put(p, null) }) };
}
let pass = 0;
const ok = (n, c, x) => { assert.ok(c, n + (x ? ' — ' + JSON.stringify(x) : '')); pass++; console.log('  ✅ ' + n); };
(async () => {
  console.log('=== Find a driver by name ===');
  ok('names are matched without capitals or accents', dd.norm('  José  O\'Brien ') === 'jose o brien');
  const db = fakeDb({
    profiles: { prof_dusty00001: { card: { name: 'Dusty Davis', num: '12', hometown: 'Spencerville, IN', age: '34', photo: 'x', find: 'DUSTY000' } },
                prof_kid0000001: { card: { name: 'Kid Racer', num: '3', find: '' } },
                prof_fake000001: { card: { name: 'Faker', num: '1', find: 'DUSTY000' } } },
    profiles_short: { DUSTY000: 'prof_dusty00001' },
    profileTracks: { prof_dusty00001: { t1: { trackName: 'Wide Open Acres' }, t2: { trackName: 'Wide Open Acres' } } },
    driverDir: { prof_kid0000001: { n: 'Kid Racer' } }
  });
  ok('a findable card is listed', await dd.onCardWrite({ db, pid: 'prof_dusty00001', now: 5 }) === 'listed');
  const e = db.data.driverDir.prof_dusty00001;
  ok('the listing has name, number, code, tracks and search keys only', JSON.stringify(e) === JSON.stringify({ n: 'Dusty Davis', num: '12', code: 'DUSTY000', tr: 'Wide Open Acres', k: 'dusty davis', l: 'davis', at: 5 }), e);
  ok('never hometown, age or photo', !('hometown' in e) && !('age' in e) && !('photo' in e));
  ok('a driver who can\'t be found is removed (kids by default)', await dd.onCardWrite({ db, pid: 'prof_kid0000001', now: 5 }) === 'removed' && !db.data.driverDir.prof_kid0000001);
  ok('a card can\'t list itself under someone else\'s code', await dd.onCardWrite({ db, pid: 'prof_fake000001', now: 5 }) === 'removed' && !db.data.driverDir.prof_fake000001);
  delete db.data.profiles.prof_dusty00001.card;
  ok('a deleted card leaves the list', await dd.onCardWrite({ db, pid: 'prof_dusty00001', now: 6 }) === 'removed' && !db.data.driverDir.prof_dusty00001);
  ok('a bad id is skipped', await dd.onCardWrite({ db, pid: '../x', now: 6 }) === 'skip');
  console.log(`\n==== ${pass} passed ====`);
})().catch(e => { console.error(e); process.exit(1); });
