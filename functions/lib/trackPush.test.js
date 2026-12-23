// Guards Follow a track (lib/trackPush.js) with an in-memory database and a fake push sender.
const assert = require('assert');
const tp = require('./trackPush');

function fakeDb(data) {
  const get = p => p.split('/').reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => {
    const ks = p.split('/'); let o = data;
    ks.slice(0, -1).forEach(k => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
    if (v == null) delete o[ks[ks.length - 1]]; else o[ks[ks.length - 1]] = v;
  };
  const snap = v => ({ val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))) });
  return { data, ref: p => ({ once: async () => snap(get(p)), set: async v => put(p, v), remove: async () => put(p, null) }) };
}
function sender(fail) {
  const sent = [];
  const fn = async (sub, payload) => { if (fail && fail[sub.endpoint]) { const e = new Error('gone'); e.statusCode = fail[sub.endpoint]; throw e; } sent.push({ to: sub.endpoint, ...JSON.parse(payload) }); };
  fn.sent = sent; return fn;
}
let pass = 0;
const ok = (name, cond, extra) => { assert.ok(cond, name + (extra ? ' — ' + JSON.stringify(extra) : '')); pass++; console.log('  ✅ ' + name); };
const NOW = Date.UTC(2026, 11, 23, 23, 0);
const room = 'SPEEDWAYX7Q', id = tp.dirId(room);
const track = (name) => JSON.stringify({ id: 't1', name });
const settings = (o) => JSON.stringify(Object.assign({}, o));
const sub = e => ({ e, k: 'p256', a: 'auth', at: NOW - 1000 });

(async () => {
  console.log('=== helpers ===');
  ok('dirId is 16 hex and never the room code', /^[a-f0-9]{16}$/.test(id) && id !== room);
  ok('dirId is stable', tp.dirId(room) === id);
  ok('newest note wins (raceNotes or raceNote)', tp.newestNote({ raceNotes: [{ text: 'b', at: 5 }, { text: 'a', at: 2 }], raceNote: { text: 'c', at: 9 } }).text === 'c');
  ok('blank notes are skipped', tp.newestNote({ raceNotes: [{ text: '  ', at: 9 }] }) === null);
  ok('demo rooms are never listed', !tp.listed('DEMOABC', {}, { name: 'X' }));
  ok('a demo-room setting is never listed', !tp.listed(room, { demoRoom: { for: 'x' } }, { name: 'X' }));
  ok('a track that turned listing off is not listed', !tp.listed(room, { drivenList: false }, { name: 'X' }));
  ok('a track with no name is not listed', !tp.listed(room, {}, { name: '  ' }));
  ok('a named track is listed by default', tp.listed(room, {}, { name: 'X' }));
  ok('the owner\'s test rooms are never listed', ['Victory', 'Victory Promotions', 'victory test'].every(n => !tp.listed(room, {}, { name: n })));
  ok('Wide Open Acres and other real names are listed', tp.listed('TRACK', {}, { name: 'Wide Open Acres' }) && tp.listed(room, {}, { name: 'Victory Lane Speedway' }));

  ok('the track id is the key, the room only when there is none', tp.trackKey('ROOMA', { id: 'track_sm76hpffb4p4' }) === 'track_sm76hpffb4p4' && tp.trackKey('ROOMA', {}) === 'ROOMA' && tp.trackKey('ROOMA', { id: 'bad id' }) === 'ROOMA');
  {
    const tj = JSON.stringify({ id: 'track_abc12345', name: 'Night Track' });
    const note = { text: 'Gates open at 5', at: NOW - 1000 };
    const db = fakeDb({ tracks: { NIGHT1: { settings: settings({}), track: tj }, NIGHT2: { settings: settings({ raceNotes: [note] }), track: tj } },
      trackFollow: { [tp.dirId('track_abc12345')]: { a1: sub('https://push/a') } } });
    await tp.onTrackWrite({ db, send: sender(), room: 'NIGHT1', now: NOW });
    const send = sender();
    await tp.onTrackWrite({ db, send, room: 'NIGHT2', now: NOW });
    ok('a track with a new room each night is listed once', Object.keys(db.data.trackDir).length === 1 && !!db.data.trackDir[tp.dirId('track_abc12345')]);
    ok('followers get notes from the new room', send.sent.length === 1 && send.sent[0].body === 'Gates open at 5');
  }

  console.log('=== directory ===');
  {
    const db = fakeDb({ tracks: { [room]: { settings: settings({}), track: track('Victory  Speedway ') } } });
    const r = await tp.onTrackWrite({ db, send: sender(), room, now: NOW });
    ok('a named track is listed', r === 'listed' && db.data.trackDir[id].name === 'Victory Speedway', db.data.trackDir);
    ok('the list never holds the room code', !JSON.stringify(db.data.trackDir).includes(room));
    db.data.tracks[room].settings = settings({ drivenList: false });
    ok('turning listing off removes it', (await tp.onTrackWrite({ db, send: sender(), room, now: NOW })) === 'unlisted' && !(db.data.trackDir || {})[id]);
  }

  console.log('=== alerts ===');
  {
    const note = { text: 'Rained out tonight. See you Saturday.', at: NOW - 60000 };
    const db = fakeDb({
      tracks: { [room]: { settings: settings({ raceNote: note, raceNotes: [note] }), track: track('Victory Speedway') } },
      trackFollow: { [id]: { a1: sub('https://push/a'), b2: sub('https://push/gone') } }
    });
    const send = sender({ 'https://push/gone': 410 });
    const r = await tp.onTrackWrite({ db, send, room, now: NOW });
    ok('a new note is sent to followers', r === 'sent' && send.sent.length === 1, send.sent);
    ok('the alert is the track name and the note', send.sent[0].title === 'Victory Speedway' && send.sent[0].body === note.text);
    ok('it opens Driven', send.sent[0].url === '/driven/?from=track');
    ok('a phone the push service says is gone is removed', !db.data.trackFollow[id].b2 && !!db.data.trackFollow[id].a1);
    const send2 = sender();
    await tp.onTrackWrite({ db, send: send2, room, now: NOW + 5000 });
    ok('the same note never sends twice', send2.sent.length === 0);
    const old = { text: 'Old news', at: NOW - tp.NOTE_MAX_AGE - 1000 };
    const db2 = fakeDb({ tracks: { [room]: { settings: settings({ raceNotes: [old] }), track: track('V') } }, trackFollow: { [id]: { a1: sub('https://push/a') } } });
    const send3 = sender();
    await tp.onTrackWrite({ db: db2, send: send3, room, now: NOW });
    ok('a note over 30 minutes old is not sent', send3.sent.length === 0);
    const db3 = fakeDb({ tracks: { DEMOROOM1: { settings: settings({ raceNotes: [note] }), track: track('V') } }, trackFollow: { [tp.dirId('DEMOROOM1')]: { a1: sub('https://push/a') } } });
    const send4 = sender();
    await tp.onTrackWrite({ db: db3, send: send4, room: 'DEMOROOM1', now: NOW });
    ok('a demo room never sends', send4.sent.length === 0);
    const db4 = fakeDb({ tracks: { [room]: { settings: settings({ drivenList: false, raceNotes: [note] }), track: track('V') } }, trackFollow: { [id]: { a1: sub('https://push/a') } } });
    const send5 = sender();
    await tp.onTrackWrite({ db: db4, send: send5, room, now: NOW });
    ok('an unlisted track never sends', send5.sent.length === 0);
    const newer = { text: 'Heats start in 10 minutes', at: NOW + 1000 };
    db.data.tracks[room].settings = settings({ raceNote: newer, raceNotes: [newer, note] });
    const send6 = sender();
    await tp.onTrackWrite({ db, send: send6, room, now: NOW + 2000 });
    ok('the next new note is sent', send6.sent.length === 1 && send6.sent[0].body === newer.text);
  }
  console.log('=== official listing (paid license) ===');
  {
    const SALT = 'test-salt';
    const lic = (name, exp) => name + '-' + exp + '-' + (function h(str) { let x = 2166136261; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36).toUpperCase(); })(name + '|' + exp + '|' + SALT).slice(0, 6);
    ok('a forever code is paid', tp.licPaid(lic('SPEEDWAY', '0'), SALT, NOW));
    ok('this season\'s pass is paid, last season\'s is not', tp.licPaid(lic('SPEEDWAY', 'S2026'), SALT, NOW) && !tp.licPaid(lic('SPEEDWAY', 'S2025'), SALT, NOW));
    ok('a month plan runs through its month', tp.licPaid(lic('SPEEDWAY', '202612'), SALT, NOW) && !tp.licPaid(lic('SPEEDWAY', '202611'), SALT, NOW));
    ok('a race packet counts as paid', tp.licPaid(lic('SPEEDWAY', 'R10'), SALT, NOW));
    ok('a made-up code is not paid', !tp.licPaid('SPEEDWAY-0-ABC123', SALT, NOW) && !tp.licPaid('', SALT, NOW));
    ok('no salt, nothing is paid', !tp.licPaid(lic('SPEEDWAY', '0'), '', NOW));
    ok('websites: https added, other schemes and junk refused',
      tp.cleanSite('speedway.com') === 'https://speedway.com/' && tp.cleanSite('http://a.b.com/x') === 'http://a.b.com/x'
      && !tp.cleanSite('javascript:alert(1)') && !tp.cleanSite('https://user:pw@a.com') && !tp.cleanSite('https://localhost') && !tp.cleanSite('a "b".com'));
    const MAP = 'a1b2c3d4e5';
    const st = settings({ mapLink: { id: MAP, site: 'riversidespeedway.com' } });
    const db = fakeDb({ tracks: { [room]: { settings: st, track: track('Riverside Speedway') } }, trackLic: { [room]: { code: lic('RIVERSIDE', 'S2026'), at: NOW } } });
    await tp.onTrackWrite({ db, send: sender(), room, now: NOW, salt: SALT });
    const e = db.data.trackDir[id];
    ok('a paid track\'s listing carries its map spot and website', e.map === MAP && e.site === 'https://riversidespeedway.com/', e);
    db.data.trackLic[room] = { code: lic('RIVERSIDE', 'S2025'), at: NOW };
    await tp.onTrackWrite({ db, send: sender(), room, now: NOW + 1000, salt: SALT });
    ok('when the pass runs out the website goes, the listing stays', db.data.trackDir[id].name === 'Riverside Speedway' && !db.data.trackDir[id].site && !db.data.trackDir[id].map);
    const db2 = fakeDb({ tracks: { [room]: { settings: st, track: track('Riverside Speedway') } } });
    await tp.onTrackWrite({ db: db2, send: sender(), room, now: NOW, salt: SALT });
    ok('a track with no license gets no website', !db2.data.trackDir[id].site && !db2.data.trackDir[id].map);
    const db3 = fakeDb({ tracks: { [room]: { settings: settings({ mapLink: { id: '../x', site: 'a.com' } }), track: track('R') } }, trackLic: { [room]: { code: lic('R', '0'), at: NOW } } });
    await tp.onTrackWrite({ db: db3, send: sender(), room, now: NOW, salt: SALT });
    ok('a bad map id is ignored', !db3.data.trackDir[id].map && !db3.data.trackDir[id].site);
  }
  console.log('=== the sweep lists tracks that never changed ===');
  {
    const db = fakeDb({ trackOwner: { TRACK: 'uid1', DEMO1: 'uid2' }, tracks: { TRACK: { settings: settings({}), track: JSON.stringify({ id: 'track_sm76hpffb4p4', name: 'Wide Open Acres' }) }, DEMO1: { settings: settings({}), track: track('Demo') } } });
    const out = await tp.sweepAll({ db, send: sender(), now: NOW, salt: '' });
    const wid = tp.dirId('track_sm76hpffb4p4');
    ok('an owned room is listed by the sweep', out.TRACK === 'listed' && db.data.trackDir[wid].name === 'Wide Open Acres');
    ok('demo rooms stay off', out.DEMO1 === 'unlisted' && Object.keys(db.data.trackDir).length === 1);
  }
  console.log(`\n==== ${pass} passed ====`);
})().catch(e => { console.error('❌', e.message); process.exit(1); });
