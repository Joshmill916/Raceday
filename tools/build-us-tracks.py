#!/usr/bin/env python3
"""Builds map/tracks.json: every oval and road course in the US, from OpenStreetMap.

Usage:  python3 tools/build-us-tracks.py OSM.json GAZETTEER.txt map/tracks.json [tools/tracks-extra.json] [NAMES.json]

NAMES.json (optional) is a second Overpass result (`out tags center`): elements named like a track (Speedway,
Raceway, Kart…) that aren't tagged as raceways, e.g. a dirt oval mapped only as a park. They are added by name only
when the name says oval or road course and no track is already within 800 m.

OSM.json is an Overpass result (`out tags geom`) of US highway=raceway ways/relations, leisure=track
(sport motor/karting/speedway) and leisure=sports_centre (same sports). GAZETTEER.txt is the US Census
place gazetteer (2023_Gaz_place_national.txt, public domain), used for each track's town and state.

How a track is sorted (Josh, 2026-12-23: ovals and road courses, no matter what races there; no drag
strips yet; a facility with several tracks is listed once in each category):
  - raceway ways that touch end to end are joined into circuits;
  - a circuit whose length is close to the length around its outline (convex hull) is an OVAL; a
    twisty one is a ROAD COURSE; a straight one (drag strip) or a short stub is dropped;
  - circuits are grouped into a facility by name, or by the named sports centre / track they sit in or
    next to (within 1.5 km); unnamed circuits with no named facility nearby are dropped;
  - drag strips, motocross, rc, test/proving grounds, skid pads, indoor and rental fun-park karting
    are left out by tag and name.
Map data (c) OpenStreetMap contributors, ODbL. The output keeps that notice (it is a derived database).
"""
import json, math, re, sys, collections

OSM, GAZ, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
EXTRA = sys.argv[4] if len(sys.argv) > 4 else None
NAMES = sys.argv[5:]   # one or more name-search Overpass results
els = json.load(open(OSM))['elements']

SKIP_NAME = re.compile(r"\b(drag|dragways?|dragstrips?|drag strip|drag racing|pad|motocross|mx|supercross|r/?c|rc car|radio control|proving|test track|"
                       r"test course|skid ?pad|autocross|parking|paddock|pit|pits|pit lane|pitlane|service road|"
                       r"putt|golf|bumper|slot car|turn \d+|corner|"
                       r"esses|hairpin|straight(away)?|chicane|bridge|tunnel|bend|carousel|kink)\b", re.I)
# Rental tracks (Josh 2026-12-23: "rental tracks should be their own category"): pay-to-drive karts, indoor or at a
# fun park. Listed with cats ['rental'] only, never as an oval or road course.
RENTAL = re.compile(r"\b(k1 ?speed|andretti|pole position|fun ?parks?|family fun|fun ?cent(er|re)s?|fun ?plex|funplex|fun ?zone|fun ?land|"
                    r"fun ?world|adventures?|entertainment|amusements?|speed ?zone|go[- ]?karts?|indoor kart(ing)?|indoor speedway|"
                    r"boomers|malibu grand prix|mountasia|celebration station|xtreme|extreme|game ?room|arcade|bowl(ing)?|"
                    r"trampoline|play ?park|playland|family ?park)\b", re.I)
GENERIC = set("""go kart karts karting race racing races track tracks racetrack raceway racecourse speedway motorsports motorsport motor
    sports road course oval dirt the a of at practice park circuit atv test mx small big little mini old new north south east west
    area facility local club fun family rental grand prix gran lemans le mans pro super mini indy county fairgrounds fairground fair complex cc indoor outdoor asphalt paved clay short long main inner outer 1 2 3 4 5 i ii""".split())
def generic(name):  # nothing but generic words: "Go Kart Road Course", "Motorsports Track"
    return not [w for w in re.findall(r"[a-z0-9]+", name.lower().replace("'", "")) if w not in GENERIC]
JUNK = re.compile(r"\b(gaming|treasure|antique|cyclone|kiddie|riptide|evoc|sheriffs?|police|academy|training|atv|quad|bmx|drift|baja|off[- ]?road|skid|pulling|tractor|truck pull|mud|bog|demolition|derby arena|bumper boats|driving school|driving range)\b", re.I)
HORSE = re.compile(r"\b(downs|race course|racecourse|casino|harness|greyhound|kennel|equine|fairgrounds race track)\b", re.I)
SKIP_SPORT = re.compile(r"drag|motocross|rc_car|model|bmx|cycling|horse|running|athletics|equestrian", re.I)
DIRT = {'dirt', 'clay', 'unpaved', 'ground', 'earth', 'gravel', 'compacted', 'fine_gravel', 'mud', 'sand'}
PAVED = {'asphalt', 'paved', 'concrete', 'concrete:plates', 'paving_stones'}

ORDER = {'oval': 0, 'road': 1, 'rental': 2}
def tags(e): return e.get('tags') or {}
def nm(e): return (tags(e).get('name') or '').strip()
def m(a, b):  # metres between two (lat, lon)
    r = math.pi / 180
    x = (b[1] - a[1]) * r * math.cos((a[0] + b[0]) / 2 * r); y = (b[0] - a[0]) * r
    return 6371000 * math.hypot(x, y)
def geom(e):
    g = e.get('geometry')
    if g: return [(p['lat'], p['lon']) for p in g if p]
    out = []
    for mem in e.get('members') or []:
        out += [(p['lat'], p['lon']) for p in (mem.get('geometry') or []) if p]
    return out
def length(pts): return sum(m(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
def hull(pts):
    p = sorted(set(pts))
    if len(p) < 3: return p
    def cross(o, a, b): return (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1])
    lo, up = [], []
    for q in p:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], q) <= 0: lo.pop()
        lo.append(q)
    for q in reversed(p):
        while len(up) >= 2 and cross(up[-2], up[-1], q) <= 0: up.pop()
        up.append(q)
    return lo[:-1] + up[:-1]
def centroid(pts): return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
def skipped(e):
    t = tags(e)
    if SKIP_SPORT.search(t.get('sport', '')) and not re.search(r'motor|karting|speedway', t.get('sport', '')): return True
    if 'drag' in t.get('sport', '') or t.get('raceway') in ('drag_strip', 'pit', 'pitlane', 'pit_lane'): return True
    if t.get('attraction') or t.get('tourism') == 'theme_park': return True     # rides inside a theme park
    rental = bool(nm(e) and RENTAL.search(nm(e))) or 'karting' in t.get('sport', '')
    if (t.get('indoor') == 'yes' or t.get('building')) and not rental: return True
    if t.get('access') == 'private' and 'test' in nm(e).lower(): return True
    if nm(e) and SKIP_NAME.search(nm(e)): return True
    if nm(e) and (JUNK.search(nm(e)) or generic(nm(e))): return True
    if nm(e) and HORSE.search(nm(e)) and not re.search(r'speedway|raceway|motor|kart', nm(e), re.I): return True   # horse tracks
    return False
def surf(values):
    c = collections.Counter('dirt' if v in DIRT else 'paved' if v in PAVED else '' for v in values)
    c.pop('', None)
    return c.most_common(1)[0][0] if c else ''

# ---- named facilities (sports centres / tracks / named raceways) to hang circuits on
seeds = []
for e in els:
    t = tags(e)
    if not nm(e) or skipped(e): continue
    if t.get('leisure') in ('sports_centre', 'track', 'stadium') or t.get('highway') == 'raceway':
        g = geom(e) or ([(e['lat'], e['lon'])] if 'lat' in e else [])
        if not g and e['type'] == 'relation' and 'center' in e: g = [(e['center']['lat'], e['center']['lon'])]
        if not g and 'bounds' in e: b = e['bounds']; g = [((b['minlat'] + b['maxlat']) / 2, (b['minlon'] + b['maxlon']) / 2)]
        if not g: continue
        seeds.append({'name': nm(e), 'c': centroid(hull(g) if len(g) > 2 else g), 'tags': t, 'poly': g if len(g) > 3 else None,
                      'area': t.get('leisure') in ('sports_centre', 'track', 'stadium'), 'type': e['type'], 'used': False})
def inside(pt, poly):
    x, y = pt[1], pt[0]; ins = False
    for i in range(len(poly)):
        a, b = poly[i], poly[i - 1]
        if (a[0] > y) != (b[0] > y) and x < (b[1] - a[1]) * (y - a[0]) / ((b[0] - a[0]) or 1e-12) + a[1]: ins = not ins
    return ins
def facility_name(cir):
    # 1. the named sports centre / track outline the circuit sits in (smallest one wins)
    box = [s for s in seeds if s['area'] and s['poly'] and m(cir['c'], s['c']) < 5000 and inside(cir['c'], s['poly'])]
    if box:
        s = min(box, key=lambda s: len(s['poly'])); return s['name'], s
    if cir['name']: return cir['name'], None
    best, bd = None, 1e18
    for s in seeds:
        d = m(cir['c'], s['c'])
        if d < bd: best, bd = s, d
    if best and bd <= 1500: return best['name'], best
    return None, None

# ---- shape: an oval turns one way all the way round; a road course turns both ways
def resample(pts, step=25.0):
    out = [pts[0]]; acc = 0.0
    for i in range(1, len(pts)):
        d = m(pts[i - 1], pts[i])
        if d <= 0: continue
        acc += d
        if acc >= step: out.append(pts[i]); acc = 0.0
    if out[-1] != pts[-1]: out.append(pts[-1])
    return out
def turns(pts, closed):
    p = resample(pts)
    if closed and len(p) > 2 and p[0] != p[-1]: p = p + [p[0]]
    if closed: p = p + p[1:2]
    left = right = 0.0
    cosl = math.cos(math.radians(p[0][0])) if p else 1
    for i in range(1, len(p) - 1):
        a = math.atan2(p[i][0] - p[i - 1][0], (p[i][1] - p[i - 1][1]) * cosl)
        b = math.atan2(p[i + 1][0] - p[i][0], (p[i + 1][1] - p[i][1]) * cosl)
        t = math.degrees((b - a + math.pi) % (2 * math.pi) - math.pi)
        if abs(t) < 2: continue                     # GPS wiggle
        if t > 0: left += t
        else: right -= t
    return left, right
def loop_kind(pts):
    l, r = turns(pts, True)
    small, big = min(l, r), max(l, r)
    if big < 250: return None                       # not really a loop
    return 'oval' if small <= 70 else 'road'

ways = [e for e in els if e['type'] == 'way' and tags(e).get('highway') == 'raceway' and not skipped(e) and len(geom(e)) >= 2]
key = lambda p: (round(p[0], 6), round(p[1], 6))
circuits = []
def add(kind, pts, ws):
    if not kind: return
    names = collections.Counter(nm(w) for w in ws if nm(w))
    h = hull(pts)
    circuits.append({'kind': kind, 'pts': pts, 'c': centroid(h if len(h) > 2 else pts), 'len': sum(length(geom(w)) for w in ws),
                     'name': names.most_common(1)[0][0] if names else '',
                     'surface': surf(tags(w).get('surface', '') for w in ws),
                     'karts': any('karting' in tags(w).get('sport', '') or 'kart' in nm(w).lower() for w in ws)})
# 1. closed ways are whole circuits
open_ways = []
for w in ways:
    g = geom(w)
    if key(g[0]) == key(g[-1]) and len(g) > 3:
        if length(g) >= 250: add(loop_kind(g), g, [w])
    else: open_ways.append(w)
# 2. open pieces: grouped by the facility they belong to (outline they sit in, their name, or the
#    nearest named facility within 1.5 km) and judged together. A clean end-to-end loop is classified
#    whole; otherwise pieces that together turn hard both ways are a road course, and pieces that
#    together turn a full lap one way are an oval.
def walk_loop(ws):
    deg = collections.Counter()
    for w in ws: g = geom(w); deg[key(g[0])] += 1; deg[key(g[-1])] += 1
    if not deg or not all(v == 2 for v in deg.values()): return None
    left = list(ws); path = list(geom(left.pop(0)))
    while left:
        tail = key(path[-1]); nxt = None
        for k2, w in enumerate(left):
            g = geom(w)
            if key(g[0]) == tail: nxt = (k2, g); break
            if key(g[-1]) == tail: nxt = (k2, list(reversed(g))); break
        if not nxt: return None
        left.pop(nxt[0]); path += nxt[1][1:]
    return path if key(path[0]) == key(path[-1]) else None
# 2a. pieces that join end to end into a clean loop are a whole circuit
parent = list(range(len(open_ways)))
def find(i):
    while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
    return i
ends = collections.defaultdict(list)
for i, w in enumerate(open_ways):
    g = geom(w); ends[key(g[0])].append(i); ends[key(g[-1])].append(i)
for idxs in ends.values():
    for j2 in idxs[1:]:
        x, y = find(idxs[0]), find(j2)
        if x != y: parent[x] = y
comps = collections.defaultdict(list)
for i in range(len(open_ways)): comps[find(i)].append(open_ways[i])
looped = set()
for ws in comps.values():
    path = walk_loop(ws)
    if path and length(path) >= 250:
        kind = loop_kind(path)
        if kind: add(kind, path, ws); looped.update(id(w) for w in ws)
# 2b. the rest, by facility
groups = collections.defaultdict(list)
for w in [w for w in open_ways if id(w) not in looped]:
    g = geom(w); c = centroid(g)
    nmw, sd = facility_name({'c': c, 'name': nm(w)})
    groups[(nmw or '') + '|' + nm(w).lower() + '@' + (str(round(sd['c'][0], 3)) + ',' + str(round(sd['c'][1], 3)) if sd else str(round(c[0], 2)) + ',' + str(round(c[1], 2)))].append(w)
for gk, ws in groups.items():
    if sum(length(geom(w)) for w in ws) < 250: continue
    path = walk_loop(ws)
    if path: add(loop_kind(path), path, ws); continue
    L = R = 0.0; road = False
    for w in ws:
        if length(geom(w)) < 120: continue          # connectors, pit entries
        l, r = turns(geom(w), False)
        if min(l, r) >= 100: road = True
        L += l; R += r
    pts = [p for w in ws for p in geom(w)]
    if road or min(L, R) >= 200: add('road', pts, ws)
    elif max(L, R) >= 300 and min(L, R) <= 0.25 * max(L, R): add('oval', pts, ws)

# ---- town/state from the Census gazetteer (nearest place)
places = []
for line in open(GAZ, encoding='latin-1').read().splitlines()[1:]:
    f = line.split('\t')
    try: places.append((float(f[10]), float(f[11].strip()), f[0], re.sub(r'\s+(city|town|village|CDP|borough|municipality|city and borough|urban county|consolidated government.*|metropolitan government.*|unified government.*)$', '', f[3]).strip(), f[3].endswith(' CDP')))
    except (ValueError, IndexError): pass
grid = collections.defaultdict(list)
for p in places: grid[(int(p[0]), int(p[1]))].append(p)
def town(c):
    best, bd = None, 1e18
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for p in grid.get((int(c[0]) + dx, int(c[1]) + dy), []):
                d = m(c, (p[0], p[1])) * (1.6 if p[4] else 1.0)   # a named town beats a census-only place
                if d < bd: best, bd = p, d
    return (best[3], best[2]) if best and bd < 60000 else ('', '')

fac = collections.OrderedDict()
for cir in circuits:
    name, seed = facility_name(cir)
    if not name or SKIP_NAME.search(name): continue
    fk = re.sub(r'[^a-z0-9]', '', name.lower()) + '@' + str(round(cir['c'][0], 1)) + ',' + str(round(cir['c'][1], 1))
    f = fac.setdefault(fk, {'name': name, 'cs': [], 'seed': seed})
    f['cs'].append(cir)

# Facilities mapped only as an outline (no racing line drawn): the name decides, only when it's clear.
OVAL_NAME = re.compile(r"\b(speedway|speedbowl|speed bowl|speedrome|oval|dirt track|short track|raceway park|race ?track)\b", re.I)
ROAD_NAME = re.compile(r"\b(road course|circuit|grand prix|lime rock park|sebring international raceway|motorsports? country club|motorplex|kart(ing)? (center|complex|track|club|association)|karting|kartway|sprint track)\b", re.I)
for sd in seeds:
    if not sd['area'] or SKIP_NAME.search(sd['name']): continue
    if any(m(sd['c'], f['cs'][0]['c']) < 1500 and re.sub(r'[^a-z]', '', sd['name'].lower())[:8] == re.sub(r'[^a-z]', '', f['name'].lower())[:8] for f in fac.values()): continue
    kinds = (['oval'] if OVAL_NAME.search(sd['name']) else []) + (['road'] if ROAD_NAME.search(sd['name']) else [])
    if not kinds: continue
    t = sd['tags']
    fk = re.sub(r'[^a-z0-9]', '', sd['name'].lower()) + '@' + str(round(sd['c'][0], 1)) + ',' + str(round(sd['c'][1], 1))
    if fk in fac: continue
    fac[fk] = {'name': sd['name'], 'seed': sd, 'cs': [{'kind': k, 'c': sd['c'], 'len': 0, 'surface': surf([t.get('surface', '')]),
               'karts': 'karting' in t.get('sport', '') or 'kart' in sd['name'].lower()} for k in kinds]}

# Named like a track but not tagged as one (a dirt oval mapped as a park): added by name, carefully.
NAME_BAD = re.compile(r"\b(historic|historical|site|lake|hill|tank|district|lot|office|inn|hotel|lodge|motel|suites|repair|barn|gatehouse|"
                      r"heliport|visitor|visitors|medical|clinic|school|church|apartments|estates|village|plaza|mobile|homes|storage|"
                      r"sales|auto|parts|supply|express|gas|fuel|llc|inc|rc|r/c|slot|downs|casino|kiddie|tomorrowland|six flags|"
                      r"museum|memorial|cemetery|mall|shopping|restaurant|grill|bar|saloon|toys?)\b", re.I)
NAME_OK_TAGS = lambda t: (t.get('leisure') in ('sports_centre', 'track', 'stadium', 'racetrack', 'pitch', 'park')
                          or t.get('landuse') == 'recreation_ground' or t.get('tourism') == 'attraction'
                          or re.search(r'motor|karting|speedway', t.get('sport', '')))
if NAMES:
    have = [(f['cs'][0]['c']) for f in fac.values()]
    seen_ids = set()
    for e in [x for fn in NAMES for x in json.load(open(fn))['elements']]:
        if (e['type'], e['id']) in seen_ids: continue
        seen_ids.add((e['type'], e['id']))
        t = tags(e); name = nm(e)
        c = e.get('center') or ({'lat': e['lat'], 'lon': e['lon']} if 'lat' in e else None)
        rental = bool(RENTAL.search(name or '')) or ('karting' in t.get('sport', '') and (t.get('indoor') == 'yes' or t.get('building')))
        if not name or not c or t.get('shop') or t.get('amenity') in ('fuel', 'car_wash', 'casino', 'school', 'place_of_worship', 'restaurant', 'fast_food', 'bar', 'pub'): continue
        if t.get('attraction') or t.get('tourism') == 'theme_park': continue
        if not NAME_OK_TAGS(t) and not (rental and (t.get('leisure') or t.get('amenity') or t.get('tourism') or t.get('sport') or t.get('building'))): continue
        if SKIP_NAME.search(name) or JUNK.search(name) or NAME_BAD.search(name) or generic(name) or HORSE.search(name): continue
        if SKIP_SPORT.search(t.get('sport', '')) and not re.search(r'motor|karting|speedway', t.get('sport', '')): continue
        if rental and not re.search(r"\b(kart|karts|karting|speedway|raceway|race|racing|grand prix|go[- ]?karts?|k1)\b", name, re.I) \
                and 'karting' not in t.get('sport', ''): continue   # a fun park with no karts
        kinds = ['rental'] if rental else (['oval'] if OVAL_NAME.search(name) else []) + (['road'] if ROAD_NAME.search(name) else [])
        if not kinds and re.search(r"\braceway\b", name, re.I): kinds = ['oval']   # "Xyz Raceway": mostly dirt/short-track ovals
        if not kinds: continue
        pt = (c['lat'], c['lon'])
        if any(m(pt, h) < (300 if rental else 800) for h in have): continue
        have.append(pt)
        fk = re.sub(r'[^a-z0-9]', '', name.lower()) + '@' + str(round(pt[0], 1)) + ',' + str(round(pt[1], 1))
        if fk in fac: continue
        fac[fk] = {'name': name, 'seed': {'tags': t, 'rental': rental}, 'cs': [{'kind': k, 'c': pt, 'len': 0, 'surface': surf([t.get('surface', '')]),
                   'karts': 'karting' in t.get('sport', '') or 'kart' in name.lower()} for k in kinds]}

tracks = []
for fk, f in fac.items():
    if JUNK.search(f['name']) or generic(f['name']): continue
    cs = f['cs']
    c = max(cs, key=lambda x: x['len'])['c']
    t, st = town(c)
    if not st: continue                          # outside the 50 states + DC (or offshore)
    cats = sorted({x['kind'] for x in cs}, key=lambda k: ORDER[k])
    if RENTAL.search(f['name']) or (f['seed'] or {}).get('rental'): cats = ['rental']
    # A "Speedway" whose lines only read as twisty, with no road-course word in its name: trust the name (a
    # kart road course in the infield, or a sketchy mapping) and list the oval.
    if cats == ['road'] and re.search(r"\b(speedway|speedbowl|speedrome)\b", f['name'], re.I) and not ROAD_NAME.search(f['name']) \
            and not re.search(r"\b(road|kart|karting)\b", f['name'], re.I):
        cats = ['oval']
    sv = [x['surface'] for x in cs if x['surface']]
    seedtags = (f['seed'] or {}).get('tags') or {}
    karts = any(x['karts'] for x in cs) or 'karting' in seedtags.get('sport', '') or 'kart' in f['name'].lower() or cats == ['rental']
    rec = {'name': re.sub(r'\s+', ' ', f['name'])[:70], 'town': t[:40], 'state': st,
           'lat': round(c[0], 4), 'lng': round(c[1], 4), 'cats': cats}
    s = surf(sv) if sv else ''
    if s: rec['surface'] = s
    if karts: rec['karts'] = True
    if cats == ['rental'] and (seedtags.get('indoor') == 'yes' or seedtags.get('building') or re.search(r"\b(k1 ?speed|indoor)\b", f['name'], re.I)): rec['indoor'] = True
    tracks.append(rec)

# one listing per name+town: two OSM mappings of the same place merge their categories
merged = collections.OrderedDict()
for r in tracks:
    r['name'] = re.sub(r'\s*\((inner|outer|big|small|main|old|new)[^)]*\)\s*$', '', r['name'], flags=re.I).strip()
    k = re.sub(r'[^a-z0-9]', '', r['name'].lower()) + '|' + r['state'] + '|' + r['town'].lower()
    if k in merged:
        merged[k]['cats'] = sorted(set(merged[k]['cats']) | set(r['cats']), key=lambda x: ORDER[x])
        if r.get('karts'): merged[k]['karts'] = True
        if r.get('surface') and not merged[k].get('surface'): merged[k]['surface'] = r['surface']
    else: merged[k] = r
# a sub-course named after its facility ("X Roval", "X Road Course", "X Little Rock") within 3 km is the
# same place: its categories join the main listing.
vals = list(merged.values())
byst = collections.defaultdict(list)
for r in vals: byst[r['state']].append(r)
gone = set()
for r in vals:
    for o in byst[r['state']]:
        if o is r or id(o) in gone: continue
        if len(o['name']) >= 8 and r['name'].lower().startswith(o['name'].lower() + ' ') and m((r['lat'], r['lng']), (o['lat'], o['lng'])) < 3000:
            o['cats'] = sorted(set(o['cats']) | set(r['cats']), key=lambda x: ORDER[x])
            if r.get('karts'): o['karts'] = True
            if r.get('surface') and not o.get('surface'): o['surface'] = r['surface']
            gone.add(id(r)); break
tracks = sorted([r for r in vals if id(r) not in gone], key=lambda r: (r['state'], r['name'].lower()))
# hand-added tracks (tools/tracks-extra.json): one on top of a mapped track takes its place, the rest are added
extra_meta = {}
if EXTRA:
    ex = json.load(open(EXTRA))
    extra_meta['to_check'] = ex.get('to_check', [])
    # hand review (tracks-extra.json): "drop" = "ST|Name" pieces of a track, test/proving grounds, off-road,
    # rides and duplicates the filters miss; "rename" = "ST|Name" -> the name racers know it by.
    drop = set(ex.get('drop', [])); ren = ex.get('rename', {})
    tracks = [r for r in tracks if r['state'] + '|' + r['name'] not in drop]
    for r in tracks:
        k = r['state'] + '|' + r['name']
        if k in ren: r['name'] = ren[k]
    for e in ex['tracks']:
        words = lambda n: {w for w in re.findall(r"[a-z0-9]+", n.lower()) if w not in GENERIC}
        near = [r for r in tracks if r['state'] == e['state'] and (m((r['lat'], r['lng']), (e['lat'], e['lng'])) < 250
                or (m((r['lat'], r['lng']), (e['lat'], e['lng'])) < 1500 and words(r['name']) & words(e['name'])))]
        if near:
            r = min(near, key=lambda r: m((r['lat'], r['lng']), (e['lat'], e['lng'])))
            r['cats'] = sorted(set(r['cats']) | set(e.get('cats', [])), key=lambda x: ORDER[x])
            r.update({k: e[k] for k in ('name', 'town', 'lat', 'lng', 'surface', 'karts', 'indoor', 'kind', 'url') if k in e})
        else:
            tracks.append(dict(e))
    tracks.sort(key=lambda r: (r['state'], r['name'].lower()))
for i, r in enumerate(tracks):
    import hashlib
    r['id'] = hashlib.sha1((r['name'].lower() + '|' + r['state'] + '|' + r['town'].lower()).encode()).hexdigest()[:10]

out = {
    'updated': __import__('datetime').date.today().isoformat(),
    'note': 'Every oval and road course in the US from OpenStreetMap (drag strips, motocross, test tracks and rental fun parks left out). '
            'cats: oval and/or road, or rental (pay-to-drive karts, own category). karts: a kart track. Rebuild with tools/build-us-tracks.py. Which tracks run RaceDay is NOT set here: the map and Driven read it '
            'live from trackDir (Josh 2026-12-23). Websites show only for tracks officially linked to RaceDay.',
    'license': 'Map data (c) OpenStreetMap contributors, available under the Open Database License (ODbL) 1.0: https://www.openstreetmap.org/copyright',
    'tracks': [{k: r[k] for k in ('id', 'name', 'town', 'state', 'lat', 'lng', 'cats', 'surface', 'karts', 'indoor', 'kind') if k in r and not (k == 'surface' and r['cats'] == ['rental'])} for r in tracks]
}
if extra_meta.get('to_check'): out['to_check'] = extra_meta['to_check']
json.dump(out, open(OUT, 'w'), separators=(',', ':'))
c = collections.Counter(k for r in tracks for k in r['cats'])
print(len(tracks), 'tracks;', dict(c), '; states:', len({r['state'] for r in tracks}))
