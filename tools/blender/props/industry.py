"""Yards, docks and works: pallets, crates, barrels, containers, tanks, dumpsters, a tower crane (phase 5.2)."""
import math
from common import *


def dumpster(seed=0):
    m = Mesh()
    c = pick(['prop_blue', 'prop_green', 'prop_dark', 'rust'], seed)
    m.box(0, 0, 0.15, 1.6, 2.0, 1.1, c)
    m.face([(-0.85, -1.05, 1.25), (0.85, -1.05, 1.4), (0.85, 1.05, 1.4), (-0.85, 1.05, 1.25)], 'plastic_black')
    for s in (-1, 1):
        m.box(0, s * 1.02, 0.6, 1.2, 0.06, 0.12, c)
    for x, y in [(-0.6, -0.8), (0.6, -0.8), (-0.6, 0.8), (0.6, 0.8)]:
        m.cyl(x, y, 0, 0.15, 0.08, 'tyre', n=5)
    return m


def dumpster_enclosure(seed=0):
    m = Mesh()
    c = pick(['stucco_grey', 'stucco_sand', 'brick'], seed)
    for (x, y, sx, sy) in [(-1.3, 0, 0.2, 3.0), (0, -1.5, 2.8, 0.2), (0, 1.5, 2.8, 0.2)]:
        m.box(x, y, 0, sx, sy, 1.8, c, top='parapet')
    for s in (-1, 1):
        m.box(1.35, s * 0.72, 0, 0.05, 1.4, 1.6, 'wood_dark')
    m.merge(dumpster(seed))
    return m


def grease_bin(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.9, 1.2, 1.0, 'metal_dark', top='metal')
    m.box(0.46, 0, 0.7, 0.02, 0.6, 0.15, 'prop_yellow')
    return m


def pallets(seed=0):
    m = Mesh()
    n = 2 + int(hsh(seed) * 4)
    for k in range(n):
        z = k * 0.15
        for x in (-0.5, 0, 0.5):
            m.box(x, 0, z, 0.1, 1.0, 0.1, 'wood_dark')
        m.box(0, 0, z + 0.1, 1.2, 1.0, 0.04, 'wood')
    if hsh(seed, 'w') < 0.5:
        m.box(0, 0, n * 0.15, 1.1, 0.9, 0.8, pick(['cardboard' if False else 'bag_brown', 'prop_white', 'canvas_blue'], seed, 'c'))
    return m


def crates(seed=0):
    m = Mesh()
    for k in range(3):
        x, y = (k % 2) * 0.95 - 0.45, (k // 2) * 0.95 - 0.3
        s = 0.8 + 0.15 * hsh(seed, k)
        m.box(x, y, 0, s, s, s, 'wood', top='wood_dark', rot=0.15 * hsh(seed, 'r', k))
    m.box(-0.45, -0.3, 0.85, 0.7, 0.7, 0.6, 'wood_dark', top='wood')
    return m


def barrels(seed=0):
    m = Mesh()
    c = pick(['prop_blue', 'prop_red', 'prop_yellow', 'rust', 'prop_dark'], seed)
    for k in range(4):
        x, y = (k % 2) * 0.62 - 0.31, (k // 2) * 0.62 - 0.31
        if k == 3 and hsh(seed, 'n') < 0.4:
            continue
        m.cyl(x, y, 0, 0.9, 0.29, c, n=8, top='metal')
        m.cyl(x, y, 0.3, 0.34, 0.3, 'metal_dark', n=8)
    return m


CONTAINER = ['rust', 'prop_blue', 'prop_red', 'prop_green', 'cladding_cream', 'prop_orange', 'prop_grey']


def container(seed=0):
    """A 40 ft shipping container, 12.2 x 2.44 x 2.6 m, ribbed."""
    m = Mesh()
    c = pick(CONTAINER, seed)
    L, W, H = 12.2, 2.44, 2.6
    m.box(0, 0, 0, L, W, H, c)
    for k in range(20):
        x = -L / 2 + 0.4 + k * (L - 0.8) / 19
        for s in (-1, 1):
            m.box(x, s * (W / 2 + 0.01), 0.1, 0.12, 0.02, H - 0.2, 'metal_dark' if k % 2 else c)
    m.box(L / 2 + 0.01, 0, 0.1, 0.02, W - 0.1, H - 0.2, 'metal_dark')
    return m


def tank(seed=0):
    """An upright process tank on legs (6 m)."""
    m = Mesh()
    r = 2.6
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        m.box(math.cos(a) * r * 0.75, math.sin(a) * r * 0.75, 0, 0.25, 0.25, 1.2, 'metal_dark')
    m.cyl(0, 0, 1.2, 6.2, r, 'tank', n=12)
    m.cyl(0, 0, 6.2, 7.0, r, 'tank', n=12, r1=0.5, top='metal')
    m.cyl(0, 0, 0.6, 1.2, r * 0.9, 'metal', n=12, r1=r)
    tube(m, (r, 0, 1.4), (r + 0.6, 0, 1.4), 0.15, 'duct', 5)
    tube(m, (r + 0.6, 0, 1.4), (r + 0.6, 0, 0), 0.15, 'duct', 5)
    return m


def forklift(seed=0):
    m = Mesh()
    c = pick(['prop_yellow', 'prop_orange', 'prop_red'], seed)
    m.box(-0.2, 0, 0.25, 2.2, 1.1, 0.8, c)
    m.box(-1.1, 0, 0.3, 0.5, 1.1, 0.9, 'prop_dark')
    for x in (-0.8, 0.5):
        for s in (-1, 1):
            m.box(x, s * 0.5, 1.05, 0.06, 0.06, 1.2, 'prop_dark')
    m.box(-0.15, 0, 2.25, 1.5, 1.1, 0.06, 'prop_dark')
    m.box(-0.4, 0, 1.05, 0.5, 0.6, 0.45, 'cushion')
    for s in (-1, 1):
        m.box(1.0, s * 0.35, 0, 0.12, 0.12, 2.6, 'prop_dark')
        m.box(1.55, s * 0.3, 0.05, 1.1, 0.12, 0.06, 'metal')
    for x in (0.55, -0.85):
        for s in (-1, 1):
            wheel(m, x, s * 0.5, 0.3, 0.25, 6)
    return m


def junk_pile(seed=0):
    """A scrapyard heap: crushed cars, tyres, scrap."""
    m = Mesh()
    for k in range(7):
        a = 2 * math.pi * hsh(seed, 'a', k)
        r = 4 * hsh(seed, 'r', k)
        c = pick(['rust', 'car_grey', 'car_blue', 'car_red', 'metal_dark', 'car_white'], seed, k)
        m.box(math.cos(a) * r, math.sin(a) * r, 0, 3.8, 1.7, 0.8 + 0.6 * hsh(seed, 'h', k), c, rot=a)
    for k in range(5):
        m.box(-1 + k * 0.6, 1 + 0.4 * k, 1.2 + 0.2 * k, 3.5, 1.6, 0.6, pick(['rust', 'car_silver', 'car_green'], seed, 's', k), rot=0.7 * k)
    for k in range(6):
        a = 2 * math.pi * hsh(seed, 't', k)
        ring(m, 4.5 * math.cos(a), 4.5 * math.sin(a), 0, 0.25 + 0.25 * (k % 3), 0.35, 0.2, 'tyre', n=6)
    return m


def crane(seed=0):
    """A tower crane: lattice mast, jib along +X (40 m), counter-jib with weights."""
    m = Mesh()
    m.box(0, 0, 0, 4, 4, 1.0, 'concrete')
    lattice(m, 34, 2.0, 'prop_yellow', 3.0)
    m.box(0, 0, 34, 2.4, 2.4, 2.2, 'prop_yellow')
    m.box(0.8, 0, 34.5, 1.4, 1.6, 1.6, 'glass_light')
    for x0, x1 in ((0, 30), (-12, 0)):
        for s in (-1, 1):
            tube(m, (x0, s * 0.7, 36.2), (x1, s * 0.7, 36.2), 0.12, 'prop_yellow', 4)
        tube(m, (x0, 0, 37.6), (x1, 0, 37.3), 0.1, 'prop_yellow', 4)
        n = int(abs(x1 - x0) / 2.5)
        for k in range(n):
            xa, xb = x0 + (x1 - x0) * k / n, x0 + (x1 - x0) * (k + 1) / n
            tube(m, (xa, 0.7, 36.2), (xb, 0, 37.5), 0.05, 'prop_yellow', 3)
            tube(m, (xa, -0.7, 36.2), (xb, 0, 37.5), 0.05, 'prop_yellow', 3)
    m.cyl(0, 0, 36.2, 41, 0.3, 'prop_yellow', n=4, r1=0.1)
    tube(m, (0, 0, 41), (30, 0, 37.5), 0.03, 'metal_dark', 3)
    tube(m, (0, 0, 41), (-12, 0, 37.5), 0.03, 'metal_dark', 3)
    m.box(-11, 0, 34.8, 2.4, 2.2, 1.4, 'concrete_dark')
    m.box(18, 0, 35.4, 1.0, 1.2, 0.6, 'prop_dark')
    tube(m, (18, 0, 35.4), (18, 0, 22), 0.03, 'metal_dark', 3)
    m.box(18, 0, 21, 0.6, 0.6, 1.0, 'prop_orange')
    return m


def silos(seed=0):
    """Two farm silos with domed tops (9 m)."""
    m = Mesh()
    for k, (x, r, h) in enumerate([(-2.2, 2.0, 11), (2.4, 2.4, 13)]):
        m.cyl(x, 0, 0, h, r, pick(['metal', 'tank', 'metal'], seed, k), n=10)
        m.cyl(x, 0, h, h + r * 0.7, r, 'metal', n=10, r1=0.25, top='metal')
        for z in range(2, int(h), 3):
            m.cyl(x, 0, z, z + 0.15, r + 0.04, 'metal_dark', n=10)
    tube(m, (0.2, 0, 11), (0.2, 0, 0), 0.05, 'metal_dark', 3)
    return m


def cattle_group(seed=0):
    """Four or five cows grazing (12 m spread)."""
    m = Mesh()
    for k in range(4 + int(hsh(seed) * 2)):
        a = 2 * math.pi * hsh(seed, 'a', k)
        r = 1.5 + 3.8 * hsh(seed, 'r', k)
        c = pick(['black', 'trunk', 'prop_white', 'bag_brown'], seed, 'c', k)
        cow = Mesh()
        cow.box(0, 0, 0.75, 2.0, 0.8, 0.75, c)
        cow.box(1.15, 0, 0.75 if hsh(seed, 'g', k) < 0.5 else 0.35, 0.55, 0.45, 0.45, c)
        for x in (-0.75, 0.75):
            for y in (-0.28, 0.28):
                cow.box(x, y, 0, 0.16, 0.16, 0.78, c)
        if c == 'black' and k % 2:
            cow.box(0.2, 0, 1.2, 0.8, 0.82, 0.31, 'prop_white')
        add(m, cow, 1, 2 * math.pi * hsh(seed, 'rot', k), (math.cos(a) * r, math.sin(a) * r, 0))
    return m


def hay_bale(seed=0):
    """A round bale lying on its side."""
    m = Mesh()
    n = 10
    r, w = 0.75, 1.2
    for k in range(n):
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        P = lambda a, y: (r * math.cos(a), y, r + r * math.sin(a))
        m.face([P(a0, -w / 2), P(a1, -w / 2), P(a1, w / 2), P(a0, w / 2)], 'hat_straw' if k % 2 else 'lawn_dry')
    for y in (-w / 2, w / 2):
        m.face([(r * math.cos(2 * math.pi * k / n), y, r + r * math.sin(2 * math.pi * k / n)) for k in range(n)], 'lawn_dry')
    return m


def tractor(seed=0):
    m = Mesh()
    c = pick(['prop_green', 'prop_red', 'prop_yellow'], seed)
    m.box(0.6, 0, 0.6, 1.8, 0.8, 0.8, c)
    m.box(-0.6, 0, 0.6, 1.0, 1.1, 0.6, c)
    m.box(-0.7, 0, 1.2, 0.9, 1.1, 1.2, 'glass_light')
    m.box(-0.7, 0, 2.4, 1.1, 1.3, 0.08, c, top='roof_light')
    m.cyl(1.0, 0.25, 1.4, 2.0, 0.06, 'metal_dark', n=4)
    for s in (-1, 1):
        wheel(m, -0.8, s * 0.8, 0.75, 0.45, 10)
        wheel(m, 1.1, s * 0.6, 0.42, 0.3, 8)
    return m


KINDS = {
    'dumpster': (dumpster, 3), 'extra:dumpster_enclosure': (dumpster_enclosure, 3), 'extra:grease_bin': (grease_bin, 1),
    'pallets': (pallets, 3), 'crates': (crates, 2), 'barrels': (barrels, 3), 'container': (container, 5), 'tank': (tank, 1),
    'forklift': (forklift, 2), 'extra:junk_pile': (junk_pile, 2), 'extra:crane': (crane, 1), 'extra:silos': (silos, 2),
    'extra:cattle_group': (cattle_group, 3), 'hay_bale': (hay_bale, 1), 'tractor': (tractor, 3),
}
