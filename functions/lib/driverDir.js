// Find a driver by name (2026-12-23). Josh: searchable by name, ON for drivers 18 and over, OFF for
// under 18 (a driver or parent can change it in Driven's Settings). Driven decides that on the phone,
// where the real age is kept even when hidden, and publishes it as the card's `find` field: the link
// code when the driver can be found, '' when not. This keeps driverDir/<profileId> in step with it:
//   { n: name, num, code, tr: up to 3 RaceDay track names, k: name lowercased, l: last name lowercased, at }
// Nothing else from the card (no hometown, age or photo). Written only here (rules: write false);
// read only as a query on k or l with limitToFirst <= 10, so the list can't be downloaded whole.
function norm(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function entry(card, code, tracks, now) {
  const name = String(card.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const k = norm(name).slice(0, 40), parts = k.split(' ');
  if (!k) return null;
  const tr = Object.keys(tracks || {}).map(t => tracks[t] && typeof tracks[t].trackName === 'string' ? tracks[t].trackName.slice(0, 60) : '')
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).join(' · ');
  return { n: name, num: typeof card.num === 'string' ? card.num.slice(0, 8) : '', code, tr, k, l: parts[parts.length - 1], at: now };
}
async function onCardWrite({ db, pid, now }) {
  if (!/^prof_[a-z0-9]{4,40}$/i.test(pid)) return 'skip';
  const card = (await db.ref('profiles/' + pid + '/card').once('value')).val();
  const code = card && typeof card.find === 'string' && /^[A-Z0-9]{6,16}$/.test(card.find) ? card.find : '';
  // The code must really be this driver's (profiles_short), so a card can't list itself under another code.
  const owner = code ? (await db.ref('profiles_short/' + code).once('value')).val() : null;
  if (!card || !code || owner !== pid) { await db.ref('driverDir/' + pid).remove(); return 'removed'; }
  const tracks = (await db.ref('profileTracks/' + pid).once('value')).val();
  const e = entry(card, code, tracks, now);
  if (!e) { await db.ref('driverDir/' + pid).remove(); return 'removed'; }
  await db.ref('driverDir/' + pid).set(e);
  return 'listed';
}
module.exports = { norm, entry, onCardWrite };
