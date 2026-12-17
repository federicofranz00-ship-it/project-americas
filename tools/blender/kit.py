"""
Phase 1 test kit: low-poly props built by code. Each function returns an lp.Mesh in local
Blender space: base centre at the origin, front facing +X (a prop's map `rot` turns it).
"""
import math
from lp import Mesh, hsh, pick

CAR_PAINT = ['car_red', 'car_blue', 'car_white', 'car_black', 'car_silver', 'car_grey', 'car_white', 'car_silver',
             'car_yellow', 'car_green', 'car_teal', 'car_maroon', 'car_beige', 'car_orange']


def palm(seed=0):
    m = Mesh()
    h = 7.5 + 3 * hsh(seed, 'h')
    lean = (hsh(seed, 'lx') - 0.5) * 0.9, (hsh(seed, 'ly') - 0.5) * 0.9
    segs = 6
    prev = None
    for i in range(segs + 1):
        t = i / segs
        cx, cy = lean[0] * t * t * h * 0.25, lean[1] * t * t * h * 0.25
        r = 0.24 - 0.08 * t
        ring = [(cx + r * math.cos(2 * math.pi * k / 6), cy + r * math.sin(2 * math.pi * k / 6), t * h) for k in range(6)]
        if prev:
            for k in range(6):
                j = (k + 1) % 6
                m.face([prev[k], prev[j], ring[j], ring[k]], 'trunk_palm' if i % 2 else 'trunk')
        prev = ring
    top = (lean[0] * h * 0.25, lean[1] * h * 0.25, h)
    n = 8
    for k in range(n):
        a = 2 * math.pi * (k + hsh(seed, k) * 0.4) / n
        L = 3.2 + 1.0 * hsh(seed, 'L', k)
        d = (math.cos(a), math.sin(a))
        s = (-d[1], d[0])
        col = 'palm_frond' if k % 2 else 'palm_dark'
        # a frond: rises a little, then droops; two quads wide at the middle
        p0 = top
        p1 = (top[0] + d[0] * L * 0.45, top[1] + d[1] * L * 0.45, top[2] + 0.45)
        p2 = (top[0] + d[0] * L, top[1] + d[1] * L, top[2] - 1.1 - 0.5 * hsh(seed, 'd', k))
        w = 0.75
        a1 = (p1[0] + s[0] * w, p1[1] + s[1] * w, p1[2] - 0.15)
        b1 = (p1[0] - s[0] * w, p1[1] - s[1] * w, p1[2] - 0.15)
        m.face([p0, a1, p1], col)
        m.face([p0, p1, b1], col)
        m.face([p1, a1, p2], col)
        m.face([p1, p2, b1], col)
    m.blob(top[0], top[1], top[2] - 0.35, 0.45, 0.45, 0.35, 'coconut', seed, n=5, rings=2)
    return m


def tree(seed=0):
    m = Mesh()
    h = 2.2 + 0.8 * hsh(seed, 'h')
    m.cyl(0, 0, 0, h + 0.8, 0.22, 'trunk', n=6, r1=0.14)
    R = 2.2 + 1.2 * hsh(seed, 'r')
    cols = ['leaf', 'leaf_dark', 'leaf_light']
    m.blob(0, 0, h + R * 0.75, R, R, R * 0.8, pick(cols, seed, 'a'), seed, n=7, rings=4)
    for k in range(3):
        a = 2 * math.pi * (k / 3 + hsh(seed, 'b', k) * 0.2)
        rr = R * 0.6
        m.blob(math.cos(a) * R * 0.55, math.sin(a) * R * 0.55, h + R * 0.55, rr, rr, rr * 0.8, pick(cols, seed, 'c', k), seed + k + 1, n=6, rings=3)
    return m


def bush(seed=0):
    m = Mesh()
    r = 0.6 + 0.5 * hsh(seed, 'r')
    col = pick(['hedge', 'leaf', 'leaf_dark', 'groundcover'], seed)
    m.blob(0, 0, r * 0.6, r, r * (0.8 + 0.3 * hsh(seed, 'y')), r * 0.65, col, seed, n=6, rings=3)
    if hsh(seed, 'f') < 0.35:
        fc = pick(['flower_pink', 'flower_yellow', 'flower_red', 'flower_white', 'flower_purple'], seed, 'fc')
        for k in range(4):
            a = 2 * math.pi * k / 4 + hsh(seed, k)
            m.blob(math.cos(a) * r * 0.55, math.sin(a) * r * 0.55, r * 1.05, 0.14, 0.14, 0.1, fc, k, n=4, rings=2)
    return m


def streetlight(seed=0):
    """Pole at the origin; the arm reaches 6 m along +X (the prop's rot)."""
    m = Mesh()
    m.cyl(0, 0, 0, 0.6, 0.22, 'prop_dark', n=6)
    m.cyl(0, 0, 0.6, 8.0, 0.12, 'prop_grey', n=6, r1=0.09)
    m.box(3.0, 0, 7.8, 6.0, 0.12, 0.12, 'prop_grey')
    m.box(5.9, 0, 7.55, 0.9, 0.35, 0.25, 'prop_dark')
    m.box(5.9, 0, 7.52, 0.7, 0.25, 0.04, 'lamp_warm', top='prop_dark')
    return m


def traffic_light(seed=0):
    """Mast at the origin, arm and signal head over the road along +X."""
    m = Mesh()
    m.cyl(0, 0, 0, 6.2, 0.14, 'prop_dark', n=6)
    m.box(2.4, 0, 5.9, 4.8, 0.14, 0.14, 'prop_dark')
    for x in (2.6, 4.6):
        m.box(x, 0, 4.9, 0.35, 0.35, 1.0, 'prop_dark')
        for i, c in enumerate(['signal_green', 'signal_amber', 'signal_red']):
            m.box(x - 0.19, 0, 5.0 + i * 0.3, 0.04, 0.2, 0.2, c)
    return m


def bench(seed=0):
    m = Mesh()
    m.box(0, 0, 0.42, 0.5, 1.8, 0.07, 'wood', rot=0)
    m.box(-0.22, 0, 0.5, 0.06, 1.8, 0.45, 'wood')
    for y in (-0.75, 0.75):
        m.box(0, y, 0, 0.45, 0.07, 0.42, 'prop_dark')
    return m


def bin_(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.95, 0.3, 'prop_green', n=8, top='prop_dark')
    return m


def wheelie_bins(seed=0):
    m = Mesh()
    for i, c in enumerate(['prop_green', 'prop_grey', 'prop_blue']):
        y = (i - 1) * 0.72
        m.box(0, y, 0, 0.7, 0.6, 1.0, c)
        m.box(0.03, y, 1.0, 0.74, 0.64, 0.06, 'plastic_black')
    return m


def hydrant(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.6, 0.14, 'prop_red', n=6, top='prop_red')
    m.cyl(0, 0, 0.6, 0.78, 0.1, 'prop_red', n=6, r1=0.03)
    m.box(0, 0, 0.35, 0.4, 0.1, 0.1, 'prop_red')
    return m


def bus_stop(seed=0):
    """Shelter facing +X (the road)."""
    m = Mesh()
    L = 4.0
    m.box(-0.7, 0, 2.5, 1.8, L + 0.3, 0.12, 'canvas_blue', top='trim_white')
    m.box(-1.45, 0, 0.1, 0.06, L, 2.3, 'glass_light')
    for y in (-L / 2, L / 2):
        m.box(-1.45, y, 0, 0.1, 0.1, 2.5, 'metal')
        m.box(0.05, y, 0, 0.1, 0.1, 2.5, 'metal')
    m.box(-1.15, 0, 0.45, 0.45, L * 0.7, 0.06, 'metal')
    m.box(-1.0, L / 2 - 0.15, 0.2, 0.1, 0.8, 1.6, 'screen')
    return m


def ac_unit(seed=0, n=1):
    m = Mesh()
    for i in range(n):
        y = (i - (n - 1) / 2) * 1.2
        m.box(0, y, 0, 1.0, 1.0, 0.8, 'tank')
        m.cyl(0, y, 0.8, 0.83, 0.36, 'prop_dark', n=8, top='prop_dark')
    return m


def dumpster(seed=0):
    m = Mesh()
    m.box(0, 0, 0.15, 1.6, 2.0, 1.15, pick(['prop_blue', 'prop_green', 'prop_dark'], seed))
    m.box(0, 0, 1.3, 1.7, 2.05, 0.08, 'plastic_black')
    for x, y in [(-0.6, -0.8), (0.6, -0.8), (-0.6, 0.8), (0.6, 0.8)]:
        m.cyl(x, y, 0, 0.15, 0.08, 'tyre', n=5)
    return m


def dumpster_enclosure(seed=0):
    m = Mesh()
    for (x, y, sx, sy) in [(-1.3, 0, 0.2, 3.0), (0, -1.5, 2.8, 0.2), (0, 1.5, 2.8, 0.2)]:
        m.box(x, y, 0, sx, sy, 1.7, 'stucco_grey', top='parapet')
    m.merge(dumpster(seed))
    return m


def patio_set(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0.7, 0.75, 0.55, 'prop_white', n=8, top='prop_white')
    m.cyl(0, 0, 0, 0.7, 0.05, 'prop_dark', n=4)
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        x, y = math.cos(a) * 0.9, math.sin(a) * 0.9
        m.box(x, y, 0.42, 0.45, 0.45, 0.05, 'cushion', rot=a)
        m.box(x + math.cos(a) * 0.22, y + math.sin(a) * 0.22, 0.42, 0.06, 0.45, 0.45, 'prop_white', rot=a)
        for dx, dy in [(-0.18, -0.18), (0.18, 0.18), (-0.18, 0.18), (0.18, -0.18)]:
            m.box(x + dx, y + dy, 0, 0.04, 0.04, 0.42, 'prop_dark')
    if hsh(seed, 'u') < 0.6:
        m.cyl(0, 0, 0.75, 2.3, 0.03, 'prop_grey', n=4)
        m.cyl(0, 0, 2.0, 2.45, 1.4, pick(['umbrella_teal', 'canvas_coral', 'canvas_white', 'canvas_blue'], seed), n=8, r1=0.02)
    return m


def awning(seed=0, col='canvas_coral', w=4.0):
    """A striped shopfront awning sloping down along +X from the wall at x=0."""
    m = Mesh()
    d, z0, z1 = 1.6, 3.3, 2.7
    x0 = -d / 2  # (the prop's position is the awning's middle)
    n = 8
    for i in range(n):
        y0, y1 = -w / 2 + w * i / n, -w / 2 + w * (i + 1) / n
        c = col if i % 2 == 0 else 'canvas_white'
        m.face([(x0, y0, z0), (x0 + d, y0, z1), (x0 + d, y1, z1), (x0, y1, z0)], c)
        m.face([(x0 + d, y0, z1), (x0 + d, y0, z1 - 0.3), (x0 + d, y1, z1 - 0.3), (x0 + d, y1, z1)], c)
    m.face([(x0, -w / 2, z0), (x0 + d, -w / 2, z1 - 0.3), (x0 + d, -w / 2, z1)], col)
    m.face([(x0, w / 2, z0), (x0 + d, w / 2, z1), (x0 + d, w / 2, z1 - 0.3)], col)
    return m


def fountain(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.55, 3.2, 'travertine', n=12, top='travertine')
    m.cyl(0, 0, 0.55, 0.57, 2.9, 'pool', n=12, top='pool')
    m.cyl(0, 0, 0.55, 1.6, 0.35, 'travertine', n=8, top='travertine')
    m.cyl(0, 0, 1.6, 1.75, 1.0, 'travertine', n=8, top='pool')
    m.cyl(0, 0, 1.75, 2.4, 0.12, 'foam', n=6, r1=0.0)
    return m


def potted_palm(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.6, 0.35, 'terracotta', n=8, r1=0.45, top='mulch')
    p = palm(seed)
    for i, v in enumerate(p.v):
        p.v[i] = v * 0.32
        p.v[i].z += 0.6
    m.merge(p)
    return m


def pot_cluster(seed=0):
    m = Mesh()
    for k in range(3):
        a = k * 2.1
        x, y = math.cos(a) * 0.45, math.sin(a) * 0.45
        r = 0.22 + 0.1 * hsh(seed, k)
        m.cyl(x, y, 0, r * 2, r, 'terracotta', n=6, top='mulch')
        m.blob(x, y, r * 2 + 0.2, r * 1.1, r * 1.1, 0.3, pick(['leaf', 'flower_pink', 'leaf_light'], seed, k), k, n=5, rings=2)
    return m


def tree_grate(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.5, 1.5, 0.03, 'metal_dark')
    return m


def stepping_stone(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.05, 0.35 + 0.1 * hsh(seed), 'concrete', n=6, top='slab')
    return m


def lounger_pair(seed=0):
    m = Mesh()
    for y in (-0.6, 0.6):
        m.box(0, y, 0.25, 1.9, 0.65, 0.1, 'prop_white')
        m.face([(-0.95, y - 0.32, 0.35), (-0.95, y + 0.32, 0.35), (-0.55, y + 0.32, 0.9), (-0.55, y - 0.32, 0.9)], 'cushion')
        m.box(0, y, 0.35, 1.2, 0.6, 0.06, 'cushion')
    return m


def outdoor_sofa(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.9, 2.2, 0.42, 'wood_dark')
    m.box(0.05, 0, 0.42, 0.8, 2.1, 0.12, 'cushion')
    m.box(-0.38, 0, 0.42, 0.16, 2.2, 0.45, 'wood_dark')
    m.box(1.0, 0, 0, 0.7, 1.0, 0.4, 'wood')
    return m


def playset(seed=0):
    m = Mesh()
    for x, y in [(-1, -1), (1, -1), (-1, 1), (1, 1)]:
        m.box(x, y, 0, 0.12, 0.12, 2.4, 'wood')
    m.box(0, 0, 1.3, 2.2, 2.2, 0.1, 'wood')
    m.face([(-1.15, -1.15, 2.4), (1.15, -1.15, 2.4), (0, 0, 3.2)], 'canvas_green')
    m.face([(1.15, -1.15, 2.4), (1.15, 1.15, 2.4), (0, 0, 3.2)], 'canvas_white')
    m.face([(1.15, 1.15, 2.4), (-1.15, 1.15, 2.4), (0, 0, 3.2)], 'canvas_green')
    m.face([(-1.15, 1.15, 2.4), (-1.15, -1.15, 2.4), (0, 0, 3.2)], 'canvas_white')
    m.face([(1.1, -0.4, 1.35), (1.1, 0.4, 1.35), (3.0, 0.4, 0.1), (3.0, -0.4, 0.1)], 'prop_yellow')
    return m


def trampoline(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0.75, 0.82, 2.0, 'prop_blue', n=12, top='plastic_black')
    for k in range(4):
        a = k * math.pi / 2 + 0.4
        m.cyl(math.cos(a) * 1.8, math.sin(a) * 1.8, 0, 0.75, 0.05, 'metal_dark', n=4)
    return m


def koi_pond(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.25, 1.8, 'cobble', n=9, top='cobble')
    m.cyl(0, 0, 0.25, 0.26, 1.5, 'water', n=9, top='water')
    return m


def birdbath(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.8, 0.1, 'travertine', n=6)
    m.cyl(0, 0, 0.8, 0.95, 0.4, 'travertine', n=8, top='pool')
    return m


def hammock(seed=0):
    m = Mesh()
    for y in (-1.6, 1.6):
        m.cyl(0, y, 0, 1.6, 0.08, 'wood', n=5)
    m.face([(-0.45, -1.5, 1.2), (0.45, -1.5, 1.2), (0.45, 1.5, 1.2), (-0.45, 1.5, 1.2)], 'canvas_coral')
    return m


def raised_beds(seed=0):
    m = Mesh()
    for y in (-1.0, 1.0):
        m.box(0, y, 0, 2.4, 1.2, 0.35, 'wood', top='dirt')
        for k in range(4):
            m.blob(-0.9 + k * 0.6, y, 0.45, 0.22, 0.3, 0.18, 'leaf_light', k, n=5, rings=2)
    return m


def outdoor_kitchen(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.7, 2.6, 0.9, 'brick', top='travertine')
    m.box(0.02, 0.6, 0.9, 0.55, 0.7, 0.25, 'metal')
    return m


def dining_terrace(seed=0):
    m = Mesh()
    for i in range(2):
        for j in range(2):
            p = patio_set(seed + i * 2 + j)
            for v in p.v:
                v.x += (i - 0.5) * 3.2
                v.y += (j - 0.5) * 3.2
            m.merge(p)
    return m


def planter(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.2, 2.4, 0.55, 'concrete', top='mulch')
    for k in range(3):
        m.blob(0, -0.8 + k * 0.8, 0.75, 0.45, 0.45, 0.35, pick(['leaf', 'flower_pink', 'leaf_dark'], seed, k), k, n=5, rings=2)
    return m


def grease_bin(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.9, 1.2, 1.0, 'metal_dark', top='metal')
    return m


def ac_pair(seed=0):
    return ac_unit(seed, n=2)


def car(seed=0, paint=None):
    """A sedan, 4.6 m long, nose along +X."""
    paint = paint or pick(CAR_PAINT, seed, 'paint')
    m = Mesh()
    L, W = 4.6, 1.8
    # lower body: a side profile extruded across the width
    prof = [(-2.3, 0.3), (2.3, 0.3), (2.3, 0.75), (2.15, 0.9), (1.2, 0.98), (-1.6, 0.98), (-2.25, 0.9), (-2.3, 0.75)]
    _extrude_profile(m, prof, -W / 2, W / 2, paint, paint)
    # cabin: narrower, glass sides, painted roof
    cab = [(-1.4, 0.98), (1.0, 0.98), (0.35, 1.45), (-1.0, 1.45)]
    _extrude_profile(m, cab, -W / 2 + 0.12, W / 2 - 0.12, 'car_glass', paint, roof_only=True)
    for x in (-1.45, 1.4):
        for y in (-W / 2, W / 2):
            _wheel(m, x, y * 0.98, 0.34)
    m.box(2.31, 0.6, 0.62, 0.03, 0.35, 0.14, 'headlight')
    m.box(2.31, -0.6, 0.62, 0.03, 0.35, 0.14, 'headlight')
    m.box(-2.31, 0.62, 0.68, 0.03, 0.32, 0.12, 'taillight')
    m.box(-2.31, -0.62, 0.68, 0.03, 0.32, 0.12, 'taillight')
    m.box(2.33, 0, 0.32, 0.05, W, 0.22, 'bumper')
    m.box(-2.33, 0, 0.32, 0.05, W, 0.22, 'bumper')
    return m


def _wheel(m, x, y, r):
    n = 8
    w = 0.22
    side = 1 if y > 0 else -1
    pts0 = [(x + r * math.cos(2 * math.pi * k / n), y - side * w / 2, r + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    pts1 = [(p[0], y + side * w / 2, p[2]) for p in pts0]
    for k in range(n):
        j = (k + 1) % n
        m.face([pts0[k], pts0[j], pts1[j], pts1[k]], 'tyre')
    m.face(pts1 if side > 0 else pts1[::-1], 'rim')


def _extrude_profile(m, prof, y0, y1, side, top, roof_only=False):
    """Extrudes an x-z profile (counter-clockwise seen from -Y) between y0 and y1."""
    n = len(prof)
    for k in range(n):
        a, b = prof[k], prof[(k + 1) % n]
        dz = b[1] - a[1]
        col = top if (abs(dz) < 1e-6 and a[1] > 0.5) else side
        if roof_only:
            col = top if abs(dz) < 1e-6 and a[1] > 1.2 else side
        m.face([(a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1])][::-1], col)
    m.face([(p[0], y0, p[1]) for p in prof], side)
    m.face([(p[0], y1, p[1]) for p in prof[::-1]], side)


def person(seed=0):
    """A static stand-in person, 1.75 m, facing +X."""
    m = Mesh()
    skin = pick(['skin_1', 'skin_2', 'skin_3', 'skin_4', 'skin_5', 'skin_6'], seed, 's')
    top = pick(['cloth_red', 'cloth_blue', 'cloth_white', 'cloth_yellow', 'cloth_green', 'cloth_pink', 'cloth_teal'], seed, 't')
    legs = pick(['cloth_denim', 'cloth_khaki', 'cloth_black', 'cloth_grey'], seed, 'l')
    hair = pick(['hair_black', 'hair_brown', 'hair_blonde', 'hair_grey'], seed, 'h')
    m.box(0, -0.11, 0, 0.18, 0.16, 0.85, legs)
    m.box(0, 0.11, 0, 0.18, 0.16, 0.85, legs)
    m.box(0, 0, 0.85, 0.26, 0.44, 0.55, top)
    m.box(0, -0.29, 0.9, 0.14, 0.12, 0.5, skin)
    m.box(0, 0.29, 0.9, 0.14, 0.12, 0.5, skin)
    m.box(0, 0, 1.4, 0.12, 0.12, 0.08, skin)
    m.box(0, 0, 1.48, 0.24, 0.22, 0.25, skin)
    m.box(-0.02, 0, 1.68, 0.26, 0.24, 0.08, hair)
    return m


def shed(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 2.4, 2.0, 2.1, pick(['wood', 'cladding_green', 'stucco_cream'], seed), top='shingle')
    return m


def placeholder(size=1.0, col='prop_grey'):
    m = Mesh()
    m.box(0, 0, 0, size, size, size * 0.8, col)
    return m


KIT = {
    'palm': palm, 'tree': tree, 'bush': bush, 'streetlight': streetlight, 'traffic_light': traffic_light,
    'bench': bench, 'bin': bin_, 'wheelie_bins': wheelie_bins, 'hydrant': hydrant, 'bus_stop': bus_stop,
    'ac_unit': ac_unit, 'patio_set': patio_set, 'fountain': fountain, 'trampoline': trampoline, 'shed': shed,
    'parked_car': car, 'dumpster': dumpster,
    'extra:ac_pair': ac_pair, 'extra:dumpster_enclosure': dumpster_enclosure, 'extra:potted_palm': potted_palm,
    'extra:pot_cluster': pot_cluster, 'extra:tree_grate': tree_grate, 'extra:stepping_stone': stepping_stone,
    'extra:stepping_stone_b': stepping_stone, 'extra:lounger_pair': lounger_pair, 'extra:outdoor_sofa': outdoor_sofa,
    'extra:playset': playset, 'extra:koi_pond': koi_pond, 'extra:birdbath': birdbath, 'extra:hammock': hammock,
    'extra:raised_beds': raised_beds, 'extra:outdoor_kitchen': outdoor_kitchen, 'extra:dining_terrace': dining_terrace,
    'extra:planter': planter, 'extra:grease_bin': grease_bin,
    'extra:awning_coral': lambda s: awning(s, 'canvas_coral'), 'extra:awning_blue': lambda s: awning(s, 'canvas_blue'),
    'extra:awning_green': lambda s: awning(s, 'canvas_green'), 'extra:awning_red': lambda s: awning(s, 'canvas_red'),
}
