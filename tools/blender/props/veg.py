"""Trees, palms, bushes and grasses (phase 5.3). Sizes follow the 2D species table (views.ts SPECIES)."""
import math
from common import *


# --- palms --------------------------------------------------------------------------------------

def _trunk(m, h, lean, r0, r1, cols, segs=6, curve=2.0):
    prev = None
    top = None
    for i in range(segs + 1):
        t = i / segs
        k = t ** curve
        cx, cy = lean[0] * k * h, lean[1] * k * h
        r = r0 + (r1 - r0) * t
        ring_ = [(cx + r * math.cos(2 * math.pi * j / 6), cy + r * math.sin(2 * math.pi * j / 6), t * h) for j in range(6)]
        if prev:
            for j in range(6):
                q = (j + 1) % 6
                m.face([prev[j], prev[q], ring_[q], ring_[j]], cols[i % len(cols)])
        prev = ring_
        top = (cx, cy, h)
    return top


def palm(seed=0):
    """The common palm: slim, slightly curved trunk, eight drooping fronds."""
    m = Mesh()
    h = 7.0 + 2.5 * hsh(seed, 'h')
    lean = ((hsh(seed, 'lx') - 0.5) * 0.25, (hsh(seed, 'ly') - 0.5) * 0.25)
    top = _trunk(m, h, lean, 0.24, 0.16, ['trunk', 'trunk_palm'])
    for k in range(8):
        a = 2 * math.pi * (k + hsh(seed, k) * 0.4) / 8
        frond(m, top, (math.cos(a), math.sin(a)), 3.0 + 0.8 * hsh(seed, 'L', k), 0.7, 1.0 + 0.5 * hsh(seed, 'd', k), 'palm_frond' if k % 2 else 'palm_dark')
    m.blob(top[0], top[1], top[2] - 0.3, 0.4, 0.4, 0.3, 'palm_dark', seed, n=5, rings=2)
    return m


def royal_palm(seed=0):
    """Tall, smooth grey trunk, a green crownshaft, a full head of long fronds."""
    m = Mesh()
    h = 11 + 3 * hsh(seed, 'h')
    top = _trunk(m, h - 2.2, (0, 0), 0.34, 0.26, ['concrete', 'stucco_grey'], segs=5, curve=1)
    m.cyl(top[0], top[1], h - 2.2, h, 0.27, 'leaf', n=6, r1=0.2)
    t2 = (top[0], top[1], h)
    for k in range(10):
        a = 2 * math.pi * (k + hsh(seed, k) * 0.3) / 10
        frond(m, t2, (math.cos(a), math.sin(a)), 3.6 + 0.6 * hsh(seed, 'L', k), 0.75, 1.6 + 0.6 * hsh(seed, 'd', k), 'palm_frond' if k % 2 else 'palm_dark', lift=0.8)
    return m


def coconut_palm(seed=0):
    """A long trunk bending out (towards the sea), coconuts under the crown."""
    m = Mesh()
    h = 8 + 2.5 * hsh(seed, 'h')
    a = 2 * math.pi * hsh(seed, 'dir')
    lean = (math.cos(a) * 0.32, math.sin(a) * 0.32)
    top = _trunk(m, h, lean, 0.26, 0.16, ['trunk', 'trunk_palm'], segs=7, curve=1.6)
    for k in range(9):
        b = 2 * math.pi * (k + hsh(seed, k) * 0.4) / 9
        frond(m, top, (math.cos(b), math.sin(b)), 3.2 + 0.8 * hsh(seed, 'L', k), 0.65, 1.3 + 0.6 * hsh(seed, 'd', k), 'palm_frond' if k % 3 else 'palm_dark')
    for k in range(4):
        b = k * math.pi / 2 + 0.4
        m.blob(top[0] + math.cos(b) * 0.3, top[1] + math.sin(b) * 0.3, top[2] - 0.45, 0.17, 0.17, 0.17, 'coconut', k, n=4, rings=2)
    return m


def sabal_palm(seed=0):
    """Short rough trunk, a round head of fan leaves."""
    m = Mesh()
    h = 4.5 + 2 * hsh(seed, 'h')
    top = _trunk(m, h, (0, 0), 0.3, 0.27, ['trunk', 'bag_brown', 'trunk'], segs=5, curve=1)
    for k in range(12):
        a = 2 * math.pi * (k + hsh(seed, k) * 0.5) / 12
        up = 0.2 + 0.9 * hsh(seed, 'u', k)
        d = (math.cos(a), math.sin(a))
        c = (top[0] + d[0] * 1.6, top[1] + d[1] * 1.6, top[2] + up - 0.2)
        s = (-d[1], d[0])
        col = 'palm_frond' if k % 2 else 'leaf_dark'
        # a fan: a flat triangle spread across the stem's end
        m.face([top, (c[0] + s[0] * 0.8, c[1] + s[1] * 0.8, c[2]), (c[0] + d[0] * 0.5, c[1] + d[1] * 0.5, c[2] + 0.2)], col)
        m.face([top, (c[0] + d[0] * 0.5, c[1] + d[1] * 0.5, c[2] + 0.2), (c[0] - s[0] * 0.8, c[1] - s[1] * 0.8, c[2])], col)
    return m


def foxtail_palm(seed=0):
    """Straight smooth trunk, bushy plume-like fronds (more, shorter, fuller)."""
    m = Mesh()
    h = 6 + 1.5 * hsh(seed, 'h')
    top = _trunk(m, h - 1, (0, 0), 0.22, 0.17, ['concrete', 'trunk_palm'], segs=5, curve=1)
    m.cyl(top[0], top[1], h - 1, h, 0.19, 'leaf', n=6, r1=0.15)
    t2 = (top[0], top[1], h)
    for k in range(9):
        a = 2 * math.pi * (k + hsh(seed, k) * 0.4) / 9
        frond(m, t2, (math.cos(a), math.sin(a)), 2.3 + 0.4 * hsh(seed, 'L', k), 0.9, 0.9, 'leaf_light' if k % 2 else 'palm_frond', lift=0.6)
    return m


def travelers_palm(seed=0):
    """Not a true palm: a huge flat fan of paddle leaves in one plane."""
    m = Mesh()
    m.cyl(0, 0, 0, 2.2, 0.3, 'trunk_palm', n=6, r1=0.24)
    for k in range(11):
        a = math.pi * (0.08 + 0.84 * k / 10)
        L = 3.0 + 0.4 * math.sin(a)
        d = (math.cos(a), math.sin(a))
        base = (0, 0, 2.2)
        tip = (0, d[0] * L, 2.2 + d[1] * L)
        mid = (0, d[0] * L * 0.6, 2.2 + d[1] * L * 0.6)
        col = 'leaf' if k % 2 else 'leaf_light'
        m.face([base, (0.25, mid[1], mid[2]), tip], col)
        m.face([base, tip, (-0.25, mid[1], mid[2])], col)
    return m


# --- trees --------------------------------------------------------------------------------------

LEAVES = ['leaf', 'leaf_dark', 'leaf_light']


def tree(seed=0):
    """A generic shade tree, ~7 m across."""
    m = Mesh()
    h = 2.2 + 0.8 * hsh(seed, 'h')
    m.cyl(0, 0, 0, h + 0.8, 0.24, 'trunk', n=6, r1=0.15)
    R = 2.4 + 0.8 * hsh(seed, 'r')
    leafy(m, 0, 0, h + R * 0.75, R, LEAVES, seed)
    return m


def oak(seed=0):
    """A live oak: short thick trunk, branches spreading wide, a broad flattish canopy (~10 m)."""
    m = Mesh()
    h = 2.0
    m.cyl(0, 0, 0, h, 0.4, 'trunk', n=6, r1=0.32)
    for k in range(3):
        a = 2 * math.pi * (k / 3 + 0.1 * hsh(seed, 'br', k))
        tube(m, (0, 0, h - 0.2), (math.cos(a) * 2.6, math.sin(a) * 2.6, h + 1.6), 0.2, 'trunk', 5, r1=0.1)
    R = 3.4 + 0.6 * hsh(seed, 'r')
    leafy(m, 0, 0, h + 2.6, R, ['leaf_dark', 'leaf', 'leaf_dark'], seed, lumps=4, flat=0.55, spread=0.7)
    return m


def banyan(seed=0):
    """A banyan: many trunks and hanging roots under a very wide, low canopy (~13 m)."""
    m = Mesh()
    for k in range(7):
        a = 2 * math.pi * (k / 7 + 0.1 * hsh(seed, 't', k))
        r = 0.4 + 3.6 * hsh(seed, 'tr', k) if k else 0
        m.cyl(math.cos(a) * r, math.sin(a) * r, 0, 3.4, 0.5 if k == 0 else 0.16, 'trunk' if k % 2 else 'stucco_grey', n=5)
    R = 5.2 + 0.8 * hsh(seed, 'r')
    leafy(m, 0, 0, 4.6, R, ['leaf_dark', 'leaf', 'leaf_dark'], seed, lumps=5, flat=0.4, spread=0.75)
    return m


def mango(seed=0):
    """A mango: a dense, dark, rounded dome (~7 m)."""
    m = Mesh()
    m.cyl(0, 0, 0, 2.2, 0.26, 'trunk', n=6, r1=0.18)
    R = 2.8 + 0.4 * hsh(seed, 'r')
    leafy(m, 0, 0, 2.2 + R * 0.8, R, ['leaf_dark', 'leaf_dark', 'leaf'], seed, lumps=3, flat=0.95, spread=0.45)
    return m


def frangipani(seed=0):
    """A frangipani: a few bare forking branches ending in leaf tufts and white-yellow flowers (~4.5 m)."""
    m = Mesh()
    m.cyl(0, 0, 0, 1.4, 0.16, 'trunk', n=5)
    for k in range(5):
        a = 2 * math.pi * (k / 5 + 0.1 * hsh(seed, k))
        tip = (math.cos(a) * 1.6, math.sin(a) * 1.6, 2.8 + 0.6 * hsh(seed, 'z', k))
        tube(m, (0, 0, 1.3), tip, 0.1, 'trunk', 4, r1=0.06)
        m.blob(tip[0], tip[1], tip[2] + 0.2, 0.7, 0.7, 0.35, 'leaf', seed + k, n=5, rings=2)
        m.blob(tip[0], tip[1], tip[2] + 0.5, 0.3, 0.3, 0.15, pick(['flower_white', 'flower_yellow', 'flower_pink'], seed, 'f'), k, n=4, rings=2)
    return m


def citrus(seed=0):
    """A citrus tree: small, round, dense, with oranges (~3.5 m)."""
    m = Mesh()
    m.cyl(0, 0, 0, 1.0, 0.12, 'trunk', n=5)
    R = 1.6 + 0.2 * hsh(seed, 'r')
    m.blob(0, 0, 1.0 + R * 0.8, R, R, R * 0.85, 'leaf_dark', seed, n=7, rings=4)
    for k in range(7):
        a = 2 * math.pi * k / 7 + hsh(seed, k)
        z = 1.0 + R * (0.5 + 0.6 * hsh(seed, 'z', k))
        rr = R * 0.95 * math.sin(math.acos(max(-0.95, min(0.95, (z - 1.0 - R * 0.8) / (R * 0.85)))))
        m.blob(math.cos(a) * rr, math.sin(a) * rr, z, 0.12, 0.12, 0.12, 'flower_yellow' if k % 3 == 0 else 'prop_orange', k, n=4, rings=2)
    return m


def mangrove(seed=0):
    """Red mangrove: arching stilt roots, a dense dark canopy (~4 m)."""
    m = Mesh()
    for k in range(6):
        a = 2 * math.pi * (k / 6 + 0.1 * hsh(seed, k))
        r = 1.4 + 0.5 * hsh(seed, 'r', k)
        tube(m, (math.cos(a) * r, math.sin(a) * r, 0), (math.cos(a) * 0.5, math.sin(a) * 0.5, 1.2), 0.07, 'trunk', 4)
    m.cyl(0, 0, 1.1, 2.0, 0.15, 'trunk', n=5)
    leafy(m, 0, 0, 2.5, 1.9 + 0.3 * hsh(seed, 'R'), ['leaf_dark', 'hedge_dark', 'leaf_dark'], seed, lumps=3, flat=0.6, spread=0.6, n=6, rings=3)
    return m


def seagrape(seed=0):
    """Sea grape: a sprawling, round-leafed shrub-tree, olive green (~3.2 m)."""
    m = Mesh()
    for k in range(3):
        a = 2 * math.pi * k / 3
        tube(m, (0, 0, 0), (math.cos(a) * 0.8, math.sin(a) * 0.8, 1.1), 0.08, 'trunk', 4)
    leafy(m, 0, 0, 1.4, 1.5, ['leaf_light', 'leaf', 'leaf_light'], seed, lumps=3, flat=0.65, n=6, rings=3)
    return m


# --- bushes and grasses ---------------------------------------------------------------------------

def bush(seed=0):
    m = Mesh()
    r = 0.8 + 0.3 * hsh(seed, 'r')
    col = pick(['hedge', 'leaf', 'leaf_dark', 'hedge_dark'], seed)
    m.blob(0, 0, r * 0.6, r, r * (0.8 + 0.3 * hsh(seed, 'y')), r * 0.65, col, seed, n=6, rings=3)
    if hsh(seed, 'k') < 0.5:
        m.blob(r * 0.5, r * 0.3, r * 0.4, r * 0.6, r * 0.6, r * 0.45, pick(['hedge', 'leaf'], seed, 'b'), seed + 3, n=5, rings=2)
    return m


def _flowering(seed, base, flower, size=1.1, nflowers=6):
    m = Mesh()
    r = size
    m.blob(0, 0, r * 0.6, r, r * 0.9, r * 0.65, base, seed, n=6, rings=3)
    for k in range(nflowers):
        a = 2 * math.pi * k / nflowers + hsh(seed, k)
        rr = r * (0.55 + 0.3 * hsh(seed, 'r', k))
        m.blob(math.cos(a) * rr, math.sin(a) * rr, r * (0.75 + 0.35 * hsh(seed, 'z', k)), 0.22, 0.22, 0.14, flower, k, n=4, rings=2)
    return m


def bougainvillea(seed=0):
    return _flowering(seed, 'leaf', pick(['flower_pink', 'flower_purple', 'flower_pink'], seed), 1.25, 9)


def hibiscus(seed=0):
    return _flowering(seed, 'leaf_dark', pick(['flower_red', 'flower_pink', 'flower_yellow'], seed), 1.05, 6)


def croton(seed=0):
    m = Mesh()
    for k in range(9):
        a = 2 * math.pi * k / 9 + hsh(seed, k)
        tip = (math.cos(a) * 0.7, math.sin(a) * 0.7, 0.6 + 0.6 * hsh(seed, 'z', k))
        col = pick(['flower_red', 'flower_yellow', 'leaf_autumn', 'leaf_dark', 'prop_orange'], seed, k)
        s = (-math.sin(a) * 0.22, math.cos(a) * 0.22)
        m.face([(0, 0, 0.2), (tip[0] * 0.5 + s[0], tip[1] * 0.5 + s[1], tip[2] * 0.7), tip], col)
        m.face([(0, 0, 0.2), tip, (tip[0] * 0.5 - s[0], tip[1] * 0.5 - s[1], tip[2] * 0.7)], col)
    m.blob(0, 0, 0.5, 0.45, 0.45, 0.4, 'leaf_dark', seed, n=5, rings=2)
    return m


def bird_paradise(seed=0):
    """Upright paddle leaves on long stems, an orange-blue flower or two."""
    m = Mesh()
    for k in range(7):
        a = 2 * math.pi * k / 7 + hsh(seed, k) * 0.6
        d = (math.cos(a), math.sin(a))
        base = (d[0] * 0.15, d[1] * 0.15, 0)
        top = (d[0] * 0.6, d[1] * 0.6, 1.3 + 0.4 * hsh(seed, 'h', k))
        tube(m, base, (top[0] * 0.8, top[1] * 0.8, top[2] - 0.6), 0.03, 'leaf_dark', 3)
        s = (-d[1] * 0.2, d[0] * 0.2)
        mid = (top[0] * 0.85, top[1] * 0.85, top[2] - 0.35)
        m.face([(top[0] * 0.8, top[1] * 0.8, top[2] - 0.6), (mid[0] + s[0], mid[1] + s[1], mid[2]), top], 'leaf')
        m.face([(top[0] * 0.8, top[1] * 0.8, top[2] - 0.6), top, (mid[0] - s[0], mid[1] - s[1], mid[2])], 'leaf')
    m.box(0.3, 0, 1.0, 0.4, 0.06, 0.08, 'prop_orange')
    m.box(0.4, 0, 1.08, 0.2, 0.06, 0.1, 'canvas_blue')
    return m


def agave(seed=0):
    """A spiky rosette, blue-grey."""
    m = Mesh()
    for k in range(10):
        a = 2 * math.pi * k / 10 + hsh(seed, k) * 0.3
        up = 0.4 + 0.5 * (k % 2)
        d = (math.cos(a), math.sin(a))
        s = (-d[1] * 0.1, d[0] * 0.1)
        tip = (d[0] * 0.65, d[1] * 0.65, up)
        m.face([(s[0], s[1], 0.05), tip, (-s[0], -s[1], 0.05)], 'leaf_light' if k % 2 else 'stucco_seafoam')
    return m


def fern(seed=0):
    m = Mesh()
    for k in range(10):
        a = 2 * math.pi * k / 10 + hsh(seed, k) * 0.4
        frond(m, (0, 0, 0.15), (math.cos(a), math.sin(a)), 0.7, 0.18, -0.05, 'leaf_light' if k % 2 else 'leaf', lift=0.5)
    return m


def saw_palmetto(seed=0):
    """Low fan-leaf palms in a clump."""
    m = Mesh()
    for c in range(3):
        a0 = 2 * math.pi * c / 3 + hsh(seed, 'c', c)
        cx, cy = math.cos(a0) * 0.5, math.sin(a0) * 0.5
        for k in range(6):
            a = 2 * math.pi * k / 6 + hsh(seed, c, k)
            d = (math.cos(a), math.sin(a))
            s = (-d[1], d[0])
            c2 = (cx + d[0] * 0.8, cy + d[1] * 0.8, 0.7 + 0.3 * hsh(seed, 'u', c, k))
            col = 'stucco_seafoam' if (k + c) % 2 else 'palm_frond'
            m.face([(cx, cy, 0.1), (c2[0] + s[0] * 0.45, c2[1] + s[1] * 0.45, c2[2]), (c2[0] - s[0] * 0.45, c2[1] - s[1] * 0.45, c2[2])], col)
    return m


def grass_clump(seed=0, col='leaf_light', tips='hat_straw', h=0.8, r=0.55, blades=12):
    m = Mesh()
    for k in range(blades):
        a = 2 * math.pi * k / blades + hsh(seed, k) * 0.5
        d = (math.cos(a), math.sin(a))
        s = (-d[1] * 0.06, d[0] * 0.06)
        hh = h * (0.7 + 0.5 * hsh(seed, 'h', k))
        m.face([(s[0], s[1], 0), (d[0] * r, d[1] * r, hh), (-s[0], -s[1], 0)], col if k % 3 else tips)
    return m


def ornamental_grass(seed=0):
    return grass_clump(seed, 'leaf_light', 'hat_straw', 1.0, 0.5, 14)


def sea_oats(seed=0):
    m = grass_clump(seed, 'lawn_dry', 'hat_straw', 1.1, 0.6, 12)
    for k in range(3):
        a = 2 * math.pi * k / 3 + hsh(seed, k)
        tube(m, (0, 0, 0), (math.cos(a) * 0.3, math.sin(a) * 0.3, 1.5), 0.02, 'hat_straw', 3)
        m.box(math.cos(a) * 0.3, math.sin(a) * 0.3, 1.4, 0.08, 0.08, 0.3, 'sand')
    return m


def dune_grass(seed=0):
    m = Mesh()
    for c in range(3):
        a = 2 * math.pi * c / 3 + hsh(seed, c)
        add(m, grass_clump(seed + c, 'grass_dark', 'lawn_dry', 0.6, 0.45, 9), 1, 0, (math.cos(a) * 0.5, math.sin(a) * 0.5, 0))
    return m


def planter(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.2, 2.4, 0.55, 'concrete', top='mulch')
    for k in range(3):
        m.blob(0, -0.8 + k * 0.8, 0.75, 0.45, 0.45, 0.35, pick(['leaf', 'flower_pink', 'leaf_dark'], seed, k), k, n=5, rings=2)
    return m


def tree_island(seed=0):
    """A raised kerbed island in a car park with a small tree."""
    m = Mesh()
    m.box(0, 0, 0, 5, 2.2, 0.15, 'curb', top='mulch')
    add(m, tree(seed + 11), 0.7, 0, (0, 0, 0.15))
    return m


def potted_palm(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.6, 0.35, 'terracotta', n=8, r1=0.45, top='mulch')
    add(m, palm(seed), 0.3, 0, (0, 0, 0.6))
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


KINDS = {
    'palm:palm': (palm, 3), 'palm:royal_palm': (royal_palm, 3), 'palm:coconut_palm': (coconut_palm, 3),
    'palm:sabal_palm': (sabal_palm, 2), 'palm:foxtail_palm': (foxtail_palm, 2), 'palm:travelers_palm': (travelers_palm, 1),
    'tree:tree': (tree, 3), 'tree:oak': (oak, 3), 'tree:banyan': (banyan, 2), 'tree:mango': (mango, 2),
    'tree:frangipani': (frangipani, 2), 'tree:citrus': (citrus, 2), 'tree:seagrape': (seagrape, 2),
    'mangrove': (mangrove, 3),
    'bush:bush': (bush, 4), 'bush:seagrape': (seagrape, 2), 'bush:bougainvillea': (bougainvillea, 3), 'bush:hibiscus': (hibiscus, 3),
    'bush:croton': (croton, 2), 'bush:bird_paradise': (bird_paradise, 2), 'bush:agave': (agave, 2), 'bush:fern': (fern, 2),
    'bush:saw_palmetto': (saw_palmetto, 2), 'bush:ornamental_grass': (ornamental_grass, 2), 'bush:sea_oats': (sea_oats, 3),
    'bush:dune_grass': (dune_grass, 3),
    'planter': (planter, 2), 'extra:planter': (planter, 2), 'extra:tree_island': (tree_island, 2),
    'extra:potted_palm': (potted_palm, 2), 'extra:pot_cluster': (pot_cluster, 2),
}
