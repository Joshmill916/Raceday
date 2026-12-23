// Guards Find a driver by name (lib/driverDir.js) with an in-memory database.
const assert = require('assert');
const dd = require('./driverDir');
function fakeDb(data) {
  const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => { const ks = p.split('/'); let o = data; ks.slice(0, -1).forEach(k => { if (o[k] == null) o[k] = {}; o = o[k]; }); if (v == null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v; };
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) });
  return { data, ref: p => ({ once: async () => snap(get(p)), set: async v => put(p, v), remove: async () => put(p, null),
    orderByValue: () => ({ equalTo: x => ({ limitToFirst: () => ({ once: async () => { const all = get(p) || {}, out = {}; Object.keys(all).forEach(k => { if (all[k] === x) out[k] = all[k]; }); return snap(out); } }) }) }) }) };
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
  console.log('\n=== Cards published before name search ===');
  const db2 = fakeDb({
    profiles: { prof_adult00001: { card: { name: 'Old Adult', num: '4', age: '41' } },
                prof_teen000001: { card: { name: 'Old Teen', num: '5', age: '15' } },
                prof_noage00001: { card: { name: 'Old Hidden', num: '6', age: '' } },
                prof_optout0001: { card: { name: 'Chose No', num: '7', age: '40', find: '' } } },
    profiles_short: { ADULT001: 'prof_adult00001', TEEN0001: 'prof_teen000001', NOAGE001: 'prof_noage00001', OPTOUT01: 'prof_optout0001' },
    driverDir: { prof_adult00001: { n: 'x' } }
  });
  ok('an old card showing 18+ is listed with its own link code', await dd.onCardWrite({ db: db2, pid: 'prof_adult00001', now: 9 }) === 'listed' && db2.data.driverDir.prof_adult00001.code === 'ADULT001');
  ok('an old card under 18 is not', await dd.onCardWrite({ db: db2, pid: 'prof_teen000001', now: 9 }) === 'removed');
  ok('an old card with no age shown is not (it may be hidden)', await dd.onCardWrite({ db: db2, pid: 'prof_noage00001', now: 9 }) === 'removed');
  ok('a driver who turned it off stays off, whatever the age', await dd.onCardWrite({ db: db2, pid: 'prof_optout0001', now: 9 }) === 'removed');
  console.log(`\n==== ${pass} passed ====`);
})().catch(e => { console.error(e); process.exit(1); });
