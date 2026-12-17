"""
Phase 1 style test: builds assets/lowpoly/test-block.json (tools/export-block.ts) as a low-poly
scene and renders it from the game camera at a few tilts, by day and by night.

    blender -b --factory-startup -P tools/blender/block.py -- <out dir> [views] [--glb file]

views: comma list of names from VIEWS below (default: all).
"""
import bpy
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lp  # noqa: E402
from lp import Mesh, hsh, pick, m2b, offset_poly, area2  # noqa: E402
import kit  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.abspath(argv[0]) if argv else os.path.join(lp.ROOT, 'docs', 'review', 'lowpoly', 'phase1')
WANT = argv[1].split(',') if len(argv) > 1 and not argv[1].startswith('--') else None
GLB = argv[argv.index('--glb') + 1] if '--glb' in argv else None
os.makedirs(OUT, exist_ok=True)
B = json.load(open(os.path.join(lp.LP, 'test-block.json')))
lp.clear_scene()

# --- ground ---------------------------------------------------------------------------------------

GROUND = {
    'water': 'water', 'brick': 'brick_paving', 'cobble': 'cobble', 'concrete': 'slab', 'grass': 'grass',
    'groundcover': 'groundcover', 'paver_drive': 'pavers', 'pavers': 'pavers', 'plaza': 'plaza', 'pool': 'pool',
    'terracotta': 'terracotta_tile', 'travertine': 'travertine', 'sidewalk': 'sidewalk', 'curb': 'curb',
    'asphalt': 'asphalt', 'mark_white': 'mark_white', 'mark_yellow': 'mark_yellow', 'e_coping': 'trim_white',
    'e_bed': 'mulch', 'e_edging': 'concrete', 'lawn': 'grass', 'sand': 'sand', 'dirt': 'dirt', 'gravel': 'gravel',
    'parking': 'asphalt_light', 'alley': 'asphalt_light', 'slab': 'slab',
}
KERB = 0.04  # (lot and sidewalk level, where props stand)
KERB_TOP = 0.2
ROAD_Z = 0.08
LZ = {0: 0.0, 1: 0.02, 2: 0.04, 3: 0.06, 4: ROAD_Z, 5: 0.1, 6: 0.11, 7: 0.12}
idx_z = [0.0]


def point_in(p, poly):
    x, y = p
    ins = False
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1] + 1e-12) + a[0]:
            ins = not ins
    return ins


def centroid(poly):
    return (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))


roads = [s['pts'] for s in B['shapes'] if s['layer'] in (4,) and s['mat'] == 'asphalt']
ground = Mesh()
base = Mesh()
miss = set()
for s in B['shapes']:
    mat, layer = s['mat'], s['layer']
    if layer == 8 or mat.startswith('s_') or mat == 'e_lights':
        continue
    col = GROUND.get(mat)
    if col is None:
        miss.add(f'{layer}:{mat}')
        col = 'magenta_missing' if False else 'concrete'
    poly = []
    for p in s['pts']:
        q = (p[0], -p[1])
        if not poly or abs(q[0] - poly[-1][0]) + abs(q[1] - poly[-1][1]) > 0.02:
            poly.append(q)
    while len(poly) > 3 and abs(poly[0][0] - poly[-1][0]) + abs(poly[0][1] - poly[-1][1]) <= 0.02:
        poly.pop()
    if len(poly) < 3 or abs(area2(poly)) < 1e-4:
        continue
    # The 2D map paints its layers over each other (a sidewalk polygon runs under the road), so the
    # ground stays almost flat: each layer a little above the one before, in draw order; only kerbs
    # and traffic islands stand up.
    z = LZ.get(layer, 0.0) + idx_z[0]
    idx_z[0] += 1e-5
    if layer == 5 and mat in ('grass', 'groundcover', 'lawn', 'e_bed'):
        ground.prism(poly, 0.0, KERB_TOP, 'curb', col)
    else:
        ground.flat(poly, z, col)
if miss:
    print('LP unmapped ground', sorted(miss))
# a plinth under everything (the square's edge)
h = B['size'] / 2
base.prism([(-h, -h), (h, -h), (h, h), (-h, h)], -3, -0.01, 'concrete_dark', 'dirt')

# --- buildings --------------------------------------------------------------------------------------

SHOPS = {'store', 'restaurant', 'fastfood', 'bar', 'pharmacy', 'laundromat', 'barber', 'nightclub', 'office', 'hotel'}
WALLS = {
    'house': ['stucco_white', 'stucco_cream', 'stucco_sand', 'stucco_peach', 'stucco_salmon', 'stucco_pink', 'stucco_mint', 'stucco_sky', 'stucco_butter', 'stucco_lilac'],
    'apartment': ['stucco_white', 'stucco_cream', 'stucco_coral', 'stucco_seafoam', 'stucco_teal', 'stucco_sky', 'stucco_peach', 'stucco_sand'],
    'shop': ['stucco_white', 'stucco_coral', 'stucco_teal', 'stucco_butter', 'stucco_mint', 'stucco_pink', 'stucco_cream', 'stucco_sky'],
    'work': ['cladding_blue', 'cladding_green', 'cladding_cream', 'cladding_red', 'concrete'],
}
FLOOR = 3.2
bld = Mesh()
glow_spots = []


def wall_set(b):
    if b['type'] == 'house':
        return WALLS['house']
    if b['type'] == 'apartment':
        return WALLS['apartment']
    if b['type'] in SHOPS:
        return WALLS['shop']
    return WALLS['work']


def building(b):
    poly = [(p[0], -p[1]) for p in b['poly']]
    if area2(poly) < 0:
        poly = poly[::-1]
        # entrances index edges of the original order: map them
        n = len(poly)
        ents = [dict(e, edge=(n - 2 - e['edge']) % n, t=1 - e['t']) for e in b.get('entrances', [])]
    else:
        ents = b.get('entrances', [])
    house = b['type'] == 'house'
    shop = b['type'] in SHOPS
    fl = max(1, b['floors'])
    H = fl * FLOOR + (0.6 if shop else 0.3)
    wall = pick(wall_set(b), b['id'])
    trim = 'trim_white' if wall not in ('stucco_white', 'trim_white') else 'stucco_grey'
    # plinth band + walls
    bld.prism(poly, 0, 0.5, 'concrete_dark' if not house else trim)
    bld.prism(poly, 0.5, H, wall)
    n = len(poly)
    front = {e['edge'] for e in ents if e['kind'] == 'front'}
    lit_rate = 0.45 if not house else 0.6
    for k in range(n):
        a, c = poly[k], poly[(k + 1) % n]
        dx, dy = c[0] - a[0], c[1] - a[1]
        L = math.hypot(dx, dy)
        if L < 1.5:
            continue
        ux, uy = dx / L, dy / L
        nx, ny = uy, -ux  # outward (counter-clockwise polygon)
        o = 0.04

        def q(s0, s1, z0, z1, col, off=o):
            p0 = (a[0] + ux * s0 + nx * off, a[1] + uy * s0 + ny * off)
            p1 = (a[0] + ux * s1 + nx * off, a[1] + uy * s1 + ny * off)
            bld.face([(p0[0], p0[1], z0), (p1[0], p1[1], z0), (p1[0], p1[1], z1), (p0[0], p0[1], z1)], col)

        bays = max(1, int(L / 3.0))
        bw = L / bays
        shopfront = shop and k in front
        for f in range(fl):
            z = f * FLOOR + (0.6 if shop else 0.3)
            for i in range(bays):
                s = i * bw
                if f == 0 and shopfront:
                    continue
                if house and f == 0 and L < 4:
                    continue
                lit = hsh(b['id'], k, f, i) < lit_rate
                col = 'glass' if not lit else pick(['window_warm', 'window_warm', 'window_cool', 'window_tv'], b['id'], k, f, i)
                w = min(1.4, bw * 0.55)
                q(s + bw / 2 - w / 2 - 0.12, s + bw / 2 + w / 2 + 0.12, z + 0.75, z + 2.45, trim, 0.03)
                q(s + bw / 2 - w / 2, s + bw / 2 + w / 2, z + 0.85, z + 2.35, col, 0.05)
                if lit:
                    glow_spots.append(((a[0] + ux * (s + bw / 2) + nx * 1.2, a[1] + uy * (s + bw / 2) + ny * 1.2), z + 1.6))
        if shopfront:
            q(0.4, L - 0.4, 0.5, 3.0, 'shop_lit', 0.05)
            q(0.3, L - 0.3, 3.0, 3.25, trim, 0.06)
            # sign band
            q(L * 0.2, L * 0.8, 3.35, 4.05, pick(['canvas_white', 'navy', 'prop_red', 'canvas_blue', 'prop_green'], b['id'], 'sg'), 0.08)
            glow_spots.append(((a[0] + ux * L / 2 + nx * 2, a[1] + uy * L / 2 + ny * 2), 2.2))
        for e in ents:
            if e['edge'] != k:
                continue
            s = e['t'] * L
            dw = 1.1 if e['kind'] != 'service' else 1.0
            if shopfront and e['kind'] == 'front':
                q(s - dw, s + dw, 0.5, 2.7, 'glass_dark', 0.07)
            else:
                q(s - dw / 2, s + dw / 2, 0.5, 2.6, pick(['door_wood', 'door_teal', 'door_red'], b['id'], 'door'), 0.06)
    # roof
    if house:
        eave = offset_poly(poly, 0.45)
        bld.prism(eave, H, H + 0.18, trim, None, bottom='stucco_grey')
        roof = pick(['terracotta', 'terracotta', 'shingle', 'terracotta_dark'], b['id'], 'roof')
        hip(eave, H + 0.18, roof)
    else:
        top = 'roof_light' if hsh(b['id'], 'r') < 0.5 else pick(['roof_mid', 'membrane', 'roof_gravel'], b['id'], 'rt')
        bld.flat(poly, H, top)
        inner = offset_poly(poly, -0.3)
        # parapet: the band between the outline and the inner outline, raised
        for k in range(n):
            a, c = poly[k], poly[(k + 1) % n]
            ai, ci = inner[k], inner[(k + 1) % n]
            bld.face([(a[0], a[1], H + 0.7), (c[0], c[1], H + 0.7), (ci[0], ci[1], H + 0.7), (ai[0], ai[1], H + 0.7)], 'parapet')
            bld.face([(ci[0], ci[1], H), (ai[0], ai[1], H), (ai[0], ai[1], H + 0.7), (ci[0], ci[1], H + 0.7)], 'parapet')
            bld.face([(a[0], a[1], H), (c[0], c[1], H), (c[0], c[1], H + 0.7), (a[0], a[1], H + 0.7)], wall)
        # roof clutter: AC units, a stair housing, a water tank
        xs = [p[0] for p in inner]
        ys = [p[1] for p in inner]
        cnt = 0
        for i in range(12):
            px = min(xs) + (max(xs) - min(xs)) * hsh(b['id'], 'ax', i)
            py = min(ys) + (max(ys) - min(ys)) * hsh(b['id'], 'ay', i)
            if not point_in((px, py), inner):
                continue
            if all(point_in((px + dx, py + dy), inner) for dx, dy in [(-1.3, -1.3), (1.3, 1.3), (-1.3, 1.3), (1.3, -1.3)]):
                kind = 'ac' if cnt % 4 != 3 else ('stair' if fl > 2 else 'tank')
                if kind == 'ac':
                    bld.box(px, py, H, 1.0, 1.0, 0.8, 'tank')
                    bld.cyl(px, py, H + 0.8, H + 0.83, 0.36, 'prop_dark', n=8, top='prop_dark')
                elif kind == 'stair':
                    bld.box(px, py, H, 2.4, 2.4, 2.4, wall, top='roof_mid')
                else:
                    bld.cyl(px, py, H, H + 1.6, 0.9, 'tank', n=8, top='duct')
                cnt += 1
            if cnt >= 2 + fl // 2:
                break


def hip(poly, z, col):
    """A hip roof over a polygon: the outline inset towards its middle and lifted (a short ridge for long shapes)."""
    A = abs(area2(poly)) / 2
    P = sum(math.hypot(poly[k][0] - poly[k - 1][0], poly[k][1] - poly[k - 1][1]) for k in range(len(poly)))
    d = 0.97 * 2 * A / P
    inner = offset_poly(poly, -d)
    rise = d * 0.6
    n = len(poly)
    for k in range(n):
        a, c = poly[k], poly[(k + 1) % n]
        ai, ci = inner[k], inner[(k + 1) % n]
        bld.face([(a[0], a[1], z), (c[0], c[1], z), (ci[0], ci[1], z + rise), (ai[0], ai[1], z + rise)], col)
    bld.flat(inner, z + rise, col)


for b in B['buildings']:
    building(b)

# --- walls, fences, hedges ---------------------------------------------------------------------------

walls = Mesh()
for w in B['walls']:
    pts = [(p[0], -p[1]) for p in w['pts']]
    kind, style = w['kind'], w.get('style', '')
    for k in range(len(pts) - 1):
        a, c = pts[k], pts[k + 1]
        L = math.hypot(c[0] - a[0], c[1] - a[1])
        if L < 0.05:
            continue
        ang = math.atan2(c[1] - a[1], c[0] - a[0])
        mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
        if kind == 'hedge':
            walls.box(mx, my, KERB, L + 0.4, 0.8, 1.1, 'hedge' if hsh(w['id'], k) < 0.6 else 'hedge_dark', rot=ang)
            if style == 'flower' and hsh(w['id'], k, 'f') < 0.7:
                walls.box(mx, my, KERB + 1.1, L * 0.7, 0.5, 0.12, pick(['flower_pink', 'flower_red', 'flower_yellow'], w['id']), rot=ang)
        elif kind == 'wall':
            col = {'coral': 'stucco_coral', 'mint': 'stucco_mint'}.get(style, 'stucco_white')
            walls.box(mx, my, KERB, L + 0.25, 0.25, 1.5, col, top='parapet', rot=ang)
        elif kind == 'fence':
            walls.box(mx, my, KERB, L, 0.06, 1.6, 'wood', rot=ang)
            walls.box(a[0], a[1], KERB, 0.12, 0.12, 1.7, 'wood_dark')
        elif kind == 'chainlink':
            walls.box(mx, my, KERB + 1.75, L, 0.05, 0.05, 'metal', rot=ang)
            walls.box(mx, my, KERB, L, 0.02, 1.8, 'metal_dark', rot=ang)
            walls.box(a[0], a[1], KERB, 0.08, 0.08, 1.85, 'metal')

# --- props ---------------------------------------------------------------------------------------------

props = Mesh()
lamps = []
unk = {}
for p in B['props']:
    key = p['type'] if p['type'] not in ('extra', 'decal') else f"{p['type']}:{p.get('sp')}"
    if p['type'] == 'decal':
        sp = p.get('sp')
        if sp in ('manhole', 'drain'):
            c = m2b((p['x'], p['y']))
            on_road = any(point_in((p['x'], p['y']), r) for r in roads)
            z = ROAD_Z + 0.04 if on_road else KERB + 0.015
            if sp == 'manhole':
                props.cyl(c.x, c.y, z - 0.01, z, 0.4, 'metal_dark', n=8, top='metal_dark')
            else:
                props.box(c.x, c.y, z - 0.01, 0.7, 0.3, 0.01, 'metal_dark', rot=-(p.get('rot') or 0))
        continue
    fn = kit.KIT.get(key)
    if fn is None:
        unk[key] = unk.get(key, 0) + 1
        continue
    if key.startswith('extra:awning'):
        m = kit.awning(hsh(p['id']), {'extra:awning_coral': 'canvas_coral', 'extra:awning_blue': 'canvas_blue', 'extra:awning_green': 'canvas_green', 'extra:awning_red': 'canvas_red'}[key], p.get('w', 4))
    else:
        m = fn(int(hsh(p['id']) * 1e6))
    rot = -(p.get('rot') or 0)
    from mathutils import Matrix
    c = m2b((p['x'], p['y']))
    on_road = any(point_in((p['x'], p['y']), r) for r in roads)
    z = ROAD_Z if on_road else KERB
    M = Matrix.Translation((c.x, c.y, z)) @ Matrix.Rotation(rot, 4, 'Z')
    props.merge(m, M)
    if key == 'streetlight':
        head = M @ lp.Vector((5.9, 0, 7.4))
        lamps.append(head)
if unk:
    print('LP props without a model', unk)

# traffic and people, for scale (the game adds its own; these only stand in for the review)
from mathutils import Matrix  # noqa: E402
traffic = Mesh()
for li, lane in enumerate(B.get('lanes', [])):
    pts = lane['pts']
    k = int(hsh('lane', li) * 8)
    while k < len(pts) - 2:
        x, y, a = pts[k]
        if hsh('car', li, k) < 0.55:
            M = Matrix.Translation((x, -y, ROAD_Z)) @ Matrix.Rotation(-a, 4, 'Z')
            traffic.merge(kit.car(int(hsh('cs', li, k) * 1e6)), M)
        k += 4 + int(hsh('gap', li, k) * 9)
walks = [s['pts'] for s in B['shapes'] if s['mat'] == 'sidewalk']
placed = 0
for i in range(400):
    if placed >= 40:
        break
    x, y = (hsh('px', i) - 0.5) * B['size'] * 0.95, (hsh('py', i) - 0.5) * B['size'] * 0.95
    if not any(point_in((x, y), w) for w in walks) or any(point_in((x, y), r) for r in roads):
        continue
    M = Matrix.Translation((x, -y, KERB)) @ Matrix.Rotation(hsh('pr', i) * 6.28, 4, 'Z')
    traffic.merge(kit.person(i), M)
    placed += 1
print('LP people', placed)

objs = [ground.obj('ground'), base.obj('base'), bld.obj('buildings'), walls.obj('walls'), props.obj('props'), traffic.obj('traffic')]
tris = sum(len(o.data.polygons) for o in objs)
print('LP faces', tris, 'lamps', len(lamps), 'glow', len(glow_spots))

if GLB:
    lp.export_glb(GLB, [o for o in objs if o.name != 'base'])
    # light positions for the browser test (Blender coordinates)
    json.dump({'lamps': [[round(v.x, 2), round(v.y, 2), round(v.z - 0.3, 2)] for v in lamps], 'windows': [[round(p[0], 2), round(p[1], 2), round(z, 2)] for (p, z) in glow_spots[::3]]}, open(GLB.replace('.glb', '.lights.json'), 'w'))
    print('LP glb', GLB)

# --- views ----------------------------------------------------------------------------------------------

sc = bpy.context.scene


def day():
    for o in list(sc.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o, do_unlink=True)
    lp.world((0.62, 0.74, 0.9), 0.75)
    lp.sun(52, 220, 3.6, (1.0, 0.96, 0.88), 2.5)
    lp.set_glow(0.0)


def night():
    for o in list(sc.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o, do_unlink=True)
    lp.world((0.05, 0.07, 0.14), 0.35)
    lp.sun(60, 120, 0.12, (0.55, 0.65, 1.0), 1.0, 'moon')
    lp.set_glow(4.0)
    for v in lamps:
        lp.point(v, v.z - 0.3, 2500, (1.0, 0.78, 0.5), 0.4)
    for (p, z) in glow_spots[::3]:
        lp.point(p, z, 120, (1.0, 0.85, 0.6), 0.5)


VIEWS = {
    # name: (day/night, tilt, view width m, target x, y)
    'block_t0': ('day', 0, 190, 0, 0),
    'block_t25': ('day', 25, 190, 0, 0),
    'block_t35': ('day', 35, 190, 0, 0),
    'game_t0': ('day', 0, 60, 0, 0),
    'game_t25': ('day', 25, 60, 0, 0),
    'game_t35': ('day', 35, 60, 0, 0),
    'street_t35': ('day', 35, 45, -60, 15),
    'night_t25': ('night', 25, 90, 0, 0),
    'night_game_t25': ('night', 25, 60, 0, 0),
}
mode = None
for name, (dn, tilt, w, tx, ty) in VIEWS.items():
    if WANT and name not in WANT:
        continue
    if dn != mode:
        (day if dn == 'day' else night)()
        mode = dn
    lp.game_camera((tx, -ty, 0), tilt, w)
    lp.render(os.path.join(OUT, f'{name}.jpg'))
    print('LP render', name)
