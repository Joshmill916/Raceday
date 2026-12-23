#!/usr/bin/env python3
"""Lists the tracks people sent in from the map's "Add a track" form (trackSubmit/<id> in the RTDB).

Usage:  python3 tools/track-submissions.py            list them, newest first
        python3 tools/track-submissions.py --done ID  remove one you've handled (added to tools/tracks-extra.json
                                                     and the map rebuilt, or decided against)

Nobody can read trackSubmit from a browser (database.rules.json); this uses the Firebase CLI, which signs in as
the owner. To add a track: put it in tools/tracks-extra.json (name, town, state, lat, lng, cats, karts/indoor),
then rebuild map/tracks.json with tools/build-us-tracks.py.
"""
import json, os, subprocess, sys, datetime

FB = os.path.expanduser('~/.npm-global/bin/firebase')
PROJECT = 'raceday-d32dd'

def run(*args):
    return subprocess.run([FB, *args, '--project', PROJECT], capture_output=True, text=True, cwd='/tmp')

if len(sys.argv) == 3 and sys.argv[1] == '--done':
    sid = sys.argv[2]
    if not sid.startswith('t') or not sid.isalnum():
        sys.exit('That is not a submission id.')
    r = run('database:remove', '/trackSubmit/' + sid, '--force')
    print('Removed' if r.returncode == 0 else r.stderr.strip())
    sys.exit(r.returncode)

r = run('database:get', '/trackSubmit')
if r.returncode != 0:
    sys.exit(r.stderr.strip())
data = json.loads(r.stdout or 'null') or {}
if not data:
    print('No tracks sent in.')
    sys.exit(0)
rows = sorted(data.items(), key=lambda kv: -(kv[1].get('at') or 0))
for sid, v in rows:
    when = datetime.datetime.fromtimestamp((v.get('at') or 0) / 1000).strftime('%b %d %I:%M %p')
    print(f"{sid}  {when}")
    print(f"   {v.get('name')} - {v.get('town')}, {v.get('state')}   [{v.get('kinds') or 'kind not given'}]")
    for k, label in (('site', 'site'), ('who', 'reach'), ('note', 'note')):
        if v.get(k):
            print(f"   {label}: {v[k]}")
print(f"\n{len(rows)} waiting")
