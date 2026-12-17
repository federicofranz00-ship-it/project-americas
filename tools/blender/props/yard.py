"""Gardens, patios, pools and back yards (phase 5.2)."""
import math
from common import *
import kit


def _umbrella(m, x, y, z, r, col, n=8, pole='prop_grey'):
    m.cyl(x, y, 0, z + 0.35, 0.03, pole, n=4)
    for k in range(n):
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        c = col if k % 2 == 0 else ('canvas_white' if col != 'canvas_white' else 'canvas_blue')
        m.face([(x, y, z + 0.55), (x + r * math.cos(a0), y + r * math.sin(a0), z), (x + r * math.cos(a1), y + r * math.sin(a1), z)], c)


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
        _umbrella(m, 0, 0, 2.0, 1.4, pick(['umbrella_teal', 'canvas_coral', 'canvas_white', 'canvas_blue'], seed))
    return m


def cafe_set(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.72, 0.04, 'prop_dark', n=4)
    m.cyl(0, 0, 0.72, 0.76, 0.35, 'metal', n=8, top='metal')
    for s in (-1, 1):
        m.box(s * 0.6, 0, 0.45, 0.4, 0.4, 0.04, 'prop_dark')
        m.box(s * 0.8, 0, 0.45, 0.04, 0.4, 0.45, 'prop_dark')
        for dx, dy in [(-0.15, -0.15), (0.15, 0.15), (-0.15, 0.15), (0.15, -0.15)]:
            m.box(s * 0.6 + dx, dy, 0, 0.03, 0.03, 0.45, 'prop_dark')
    if hsh(seed, 'u') < 0.5:
        _umbrella(m, 0, 0, 2.1, 1.2, pick(['canvas_red', 'canvas_green', 'canvas_white'], seed))
    return m


def umbrella(seed=0):
    """A beach / pool umbrella."""
    m = Mesh()
    _umbrella(m, 0, 0, 2.0, 1.3, pick(['umbrella_teal', 'canvas_coral', 'canvas_blue', 'canvas_red', 'prop_yellow'], seed))
    return m


def umbrella_patio(col):
    def f(seed=0):
        m = Mesh()
        m.box(0, 0, 0, 0.5, 0.5, 0.12, 'prop_dark')
        _umbrella(m, 0, 0, 2.2, 1.4, col, n=8, pole='wood')
        return m
    return f


def lounger(seed=0):
    m = Mesh()
    c = pick(['cushion', 'canvas_white', 'canvas_blue', 'umbrella_teal'], seed)
    m.box(0, 0, 0.25, 1.9, 0.65, 0.08, 'prop_white')
    m.face([(-0.95, -0.32, 0.33), (-0.95, 0.32, 0.33), (-0.55, 0.32, 0.9), (-0.55, -0.32, 0.9)], c)
    m.box(0.15, 0, 0.33, 1.3, 0.6, 0.06, c)
    for x in (-0.8, 0.8):
        for y in (-0.28, 0.28):
            m.box(x, y, 0, 0.05, 0.05, 0.25, 'prop_white')
    return m


def lounger_pair(seed=0):
    m = Mesh()
    for y in (-0.6, 0.6):
        add(m, lounger(seed), 1, 0, (0, y, 0))
    m.cyl(-0.6, 0, 0, 0.45, 0.2, 'prop_white', n=6, top='prop_white')
    return m


def towel(seed=0):
    m = Mesh()
    c = pick(['canvas_coral', 'canvas_blue', 'prop_yellow', 'umbrella_teal', 'canvas_red'], seed)
    for i in range(4):
        m.box(-0.675 + i * 0.45, 0, 0, 0.45, 0.8, 0.02, c if i % 2 == 0 else 'canvas_white')
    if hsh(seed, 'b') < 0.4:
        m.box(0.5, 0.2, 0.02, 0.35, 0.25, 0.25, 'cushion')
    return m


def fire_pit(seed=0):
    """A round fire pit with Adirondack chairs around it (4 m)."""
    m = Mesh()
    m.cyl(0, 0, 0, 0.02, 2.0, 'pavers', n=10, top='pavers')
    ring(m, 0, 0, 0.02, 0.45, 0.6, 0.42, 'brick', n=8, top='concrete')
    m.cyl(0, 0, 0.02, 0.1, 0.42, 'black', n=8, top='black')
    m.blob(0, 0, 0.12, 0.2, 0.2, 0.12, 'neon_yellow', seed, n=4, rings=2)
    cols = ['prop_white', 'prop_blue', 'prop_red', 'prop_green', 'prop_yellow']
    for k in range(4):
        a = 2 * math.pi * k / 4 + 0.3
        c = pick(cols, seed, k)
        ch = Mesh()
        ch.box(0, 0, 0.3, 0.6, 0.65, 0.06, c)
        ch.face([(0.3, -0.32, 0.35), (0.3, 0.32, 0.35), (0.55, 0.32, 1.0), (0.55, -0.32, 1.0)], c)
        for s in (-1, 1):
            ch.box(0, s * 0.36, 0, 0.6, 0.06, 0.6, c)
        add(m, ch, 1, a, (math.cos(a) * 1.5, math.sin(a) * 1.5, 0))
    return m


def sandbox(seed=0):
    m = Mesh()
    ring(m, 0, 0, 0, 0.25, 0.9, 0.78, 'wood', n=4, top='wood')
    m.box(0, 0, 0, 1.25, 1.25, 0.18, 'sand', rot=math.pi / 4)
    m.box(0.2, 0.2, 0.18, 0.2, 0.2, 0.12, 'prop_red')
    m.box(-0.3, 0.1, 0.18, 0.12, 0.3, 0.06, 'prop_yellow')
    return m


def pool_equip(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.5, 0.8, 0.1, 'concrete')
    m.cyl(-0.4, 0, 0.1, 1.0, 0.25, 'canvas_blue', n=8, top='prop_dark')
    m.box(0.35, 0, 0.1, 0.6, 0.4, 0.4, 'prop_dark')
    tube(m, (-0.15, 0, 0.3), (0.1, 0, 0.3), 0.05, 'prop_white', 4)
    return m


def hot_tub(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 2.2, 2.2, 0.85, 'wood_dark')
    m.box(0, 0, 0.85, 2.3, 2.3, 0.08, 'stucco_grey')
    m.box(0, 0, 0.88, 1.8, 1.8, 0.02, 'pool')
    m.box(0.2, -0.3, 0.9, 0.5, 0.5, 0.01, 'foam')
    return m


def pergola(seed=0):
    m = Mesh()
    c = pick(['trim_white', 'wood', 'wood_dark'], seed)
    for x in (-1.8, 1.8):
        for y in (-1.5, 1.5):
            m.box(x, y, 0, 0.18, 0.18, 2.6, c)
    for y in (-1.5, 1.5):
        m.box(0, y, 2.6, 4.2, 0.12, 0.2, c)
    for k in range(9):
        m.box(-2.0 + k * 0.5, 0, 2.8, 0.08, 3.6, 0.12, c)
    if hsh(seed, 'v') < 0.6:
        for k in range(3):
            m.blob(-1.4 + k * 1.4, 0, 2.95, 0.9, 1.2, 0.3, pick(['leaf', 'flower_pink', 'leaf_dark'], seed, k), k, n=5, rings=2)
    m.box(0, 0, 0, 1.6, 0.9, 0.72, 'wood_dark', top='wood')
    return m


def cabana(seed=0):
    m = Mesh()
    c = pick(['canvas_white', 'umbrella_teal', 'canvas_coral'], seed)
    for x in (-1.3, 1.3):
        for y in (-1.3, 1.3):
            m.box(x, y, 0, 0.12, 0.12, 2.5, 'wood')
    m.face([(-1.4, -1.4, 2.5), (1.4, -1.4, 2.5), (0, 0, 3.4)], c)
    m.face([(1.4, -1.4, 2.5), (1.4, 1.4, 2.5), (0, 0, 3.4)], 'canvas_white')
    m.face([(1.4, 1.4, 2.5), (-1.4, 1.4, 2.5), (0, 0, 3.4)], c)
    m.face([(-1.4, 1.4, 2.5), (-1.4, -1.4, 2.5), (0, 0, 3.4)], 'canvas_white')
    for y in (-1.3, 1.3):
        m.face([(-1.3, y, 0.3), (-0.6, y, 0.3), (-0.8, y, 2.4), (-1.3, y, 2.4)], 'canvas_white')
    m.box(0, 0, 0, 2.0, 1.8, 0.45, 'wood', top='cushion')
    return m


def shade_sail(seed=0):
    m = Mesh()
    c = pick(['canvas_white', 'umbrella_teal', 'canvas_coral', 'prop_yellow'], seed)
    pts = [(-2.4, -2.0, 3.2), (2.4, -1.6, 2.5), (0.2, 2.3, 3.0)]
    for p in pts:
        m.cyl(p[0], p[1], 0, p[2] + 0.2, 0.06, 'metal', n=4)
    m.face(pts, c)
    m.face([(p[0] * 0.98, p[1] * 0.98, p[2] - 0.02) for p in pts][::-1], c)
    return m


def bbq_pavilion(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 6.2, 4.6, 0.15, 'concrete')
    for x in (-2.8, 2.8):
        for y in (-2.0, 2.0):
            m.box(x, y, 0.15, 0.25, 0.25, 2.6, 'wood')
    z = 2.75
    m.face([(-3.3, -2.5, z), (3.3, -2.5, z), (3.3, 0, z + 1.2), (-3.3, 0, z + 1.2)], 'terracotta')
    m.face([(3.3, 2.5, z), (-3.3, 2.5, z), (-3.3, 0, z + 1.2), (3.3, 0, z + 1.2)], 'terracotta_dark')
    m.face([(-3.3, 2.5, z), (-3.3, -2.5, z), (-3.3, 0, z + 1.2)], 'wood')
    m.face([(3.3, -2.5, z), (3.3, 2.5, z), (3.3, 0, z + 1.2)], 'wood')
    m.box(-2.2, 1.4, 0.15, 1.4, 0.7, 0.85, 'brick', top='concrete')
    m.box(-2.2, 1.4, 1.0, 0.6, 0.45, 0.25, 'black')
    m.box(0.8, 0, 0.15, 2.4, 0.9, 0.75, 'wood', top='wood')
    for s in (-1, 1):
        m.box(0.8, s * 0.8, 0.15, 2.4, 0.3, 0.45, 'wood_dark')
    return m


def dog_run(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 6.2, 4.0, 0.02, 'gravel')
    fence_run(m, [(-3.1, -2.0), (3.1, -2.0), (3.1, 2.0), (-3.1, 2.0), (-3.1, -2.0)], 1.2, 'metal', 'metal_dark', 2.0)
    m.box(2.2, 1.2, 0.02, 0.8, 0.6, 0.7, 'wood', top='terracotta')
    m.cyl(-2.2, -1.2, 0.02, 0.1, 0.18, 'prop_blue', n=6, top='water')
    return m


def shed(seed=0):
    m = Mesh()
    c = pick(['wood', 'cladding_green', 'stucco_cream', 'cladding_cream', 'prop_grey'], seed)
    m.box(0, 0, 0, 2.6, 2.2, 2.1, c)
    m.face([(-1.4, -1.2, 2.1), (1.4, -1.2, 2.1), (1.4, 0, 2.6), (-1.4, 0, 2.6)], 'shingle')
    m.face([(1.4, 1.2, 2.1), (-1.4, 1.2, 2.1), (-1.4, 0, 2.6), (1.4, 0, 2.6)], 'shingle_dark')
    for s in (-1, 1):
        m.face([(s * 1.3, -1.1, 2.1), (s * 1.3, 1.1, 2.1), (s * 1.3, 0, 2.55)], c)
    m.box(1.31, 0, 0, 0.02, 1.2, 1.9, 'door_wood' if c != 'wood' else 'trim_white')
    return m


def wheelie_bins(seed=0):
    m = Mesh()
    cols = ['prop_green', 'prop_grey', 'prop_blue', 'prop_dark']
    for i in range(3):
        y = (i - 1) * 0.72
        c = pick(cols, seed, i)
        m.box(0, y, 0.05, 0.7, 0.6, 0.95, c)
        m.box(0.03, y, 1.0, 0.76, 0.64, 0.06, c)
        for s in (-1, 1):
            m.cyl(-0.35, y + s * 0.22, 0, 0.1, 0.1, 'tyre', n=5)
    return m


def ac_unit(seed=0, n=1):
    m = Mesh()
    for i in range(n):
        y = (i - (n - 1) / 2) * 1.2
        m.box(0, y, 0, 1.0, 1.0, 0.1, 'concrete')
        m.box(0, y, 0.1, 0.9, 0.9, 0.7, 'tank')
        m.cyl(0, y, 0.8, 0.83, 0.36, 'prop_dark', n=8, top='prop_dark')
        for k in range(3):
            m.box(0.46, y - 0.3 + k * 0.3, 0.2, 0.02, 0.18, 0.5, 'metal_dark')
    return m


def fountain(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 0.55, 3.2, 'travertine', n=12, top='travertine')
    m.cyl(0, 0, 0.55, 0.57, 2.9, 'pool', n=12, top='pool')
    m.cyl(0, 0, 0.55, 1.6, 0.35, 'travertine', n=8, top='travertine')
    m.cyl(0, 0, 1.6, 1.75, 1.0, 'travertine', n=8, top='pool')
    m.cyl(0, 0, 1.75, 2.4, 0.12, 'foam', n=6, r1=0.0)
    m.cyl(0, 0, 0.57, 0.62, 2.0, 'foam', n=10, r1=1.6)
    return m


def golf_cart(seed=0):
    m = Mesh()
    c = pick(['prop_white', 'car_beige', 'umbrella_teal', 'car_red'], seed)
    m.box(0, 0, 0.25, 2.3, 1.2, 0.45, c)
    m.box(-0.3, 0, 0.7, 0.6, 1.1, 0.3, 'cushion')
    m.box(-0.62, 0, 0.7, 0.12, 1.1, 0.6, c)
    for x in (0.5, -0.9):
        for s in (-1, 1):
            m.box(x, s * 0.55, 0.7, 0.05, 0.05, 1.2, 'metal')
    m.box(-0.2, 0, 1.9, 2.0, 1.3, 0.08, c, top='roof_light')
    m.box(0.52, 0, 1.0, 0.04, 1.1, 0.8, 'glass_light')
    for x in (0.75, -0.75):
        for s in (-1, 1):
            wheel(m, x, s * 0.55, 0.22, 0.2, 6)
    return m


def chicken_coop(seed=0):
    m = Mesh()
    m.box(-0.8, 0, 0, 2.0, 1.6, 0.6, 'wood_dark')
    m.box(-0.8, 0, 0.6, 2.0, 1.6, 1.0, pick(['prop_red', 'wood', 'trim_white'], seed))
    m.face([(-1.9, -0.9, 1.6), (0.3, -0.9, 1.6), (0.3, 0, 2.2), (-1.9, 0, 2.2)], 'shingle')
    m.face([(0.3, 0.9, 1.6), (-1.9, 0.9, 1.6), (-1.9, 0, 2.2), (0.3, 0, 2.2)], 'shingle_dark')
    fence_run(m, [(0.2, -0.8), (1.9, -0.8), (1.9, 0.8), (0.2, 0.8)], 1.0, 'metal', 'wood', 0.85)
    for k in range(3):
        m.box(0.8 + 0.3 * k, -0.3 + 0.3 * (k % 2), 0, 0.22, 0.14, 0.22, 'prop_white')
    return m


def greenhouse(seed=0):
    """A long glasshouse with a pitched roof, 16 m."""
    m = Mesh()
    L, W, h = 16, 6.5, 2.2
    m.box(0, 0, 0, L, W, 0.4, 'concrete')
    m.box(0, 0, 0.4, L, W, h - 0.4, 'glass_light')
    m.face([(-L / 2, -W / 2, h), (L / 2, -W / 2, h), (L / 2, 0, h + 1.6), (-L / 2, 0, h + 1.6)], 'glass_light')
    m.face([(L / 2, W / 2, h), (-L / 2, W / 2, h), (-L / 2, 0, h + 1.6), (L / 2, 0, h + 1.6)], 'glass')
    for s in (-1, 1):
        m.face([(s * L / 2, -W / 2, h), (s * L / 2, W / 2, h), (s * L / 2, 0, h + 1.6)], 'glass_light')
    for k in range(9):
        x = -L / 2 + k * L / 8
        for s in (-1, 1):
            m.box(x, s * W / 2, 0, 0.08, 0.08, h, 'trim_white')
        tube(m, (x, -W / 2, h), (x, 0, h + 1.6), 0.04, 'trim_white', 3)
        tube(m, (x, W / 2, h), (x, 0, h + 1.6), 0.04, 'trim_white', 3)
    for y in (-1.6, 1.6):
        m.box(0, y, 0.4, L - 1, 1.2, 0.5, 'leaf_light')
    return m


def stepping_stone(seed=0):
    m = Mesh()
    r = 0.3 + 0.08 * hsh(seed)
    m.face([(r * (0.85 + 0.3 * hsh(seed, k)) * math.cos(2 * math.pi * k / 6), r * (0.85 + 0.3 * hsh(seed, k)) * math.sin(2 * math.pi * k / 6), 0.03) for k in range(6)], 'slab')
    return m


def stepping_stone_b(seed=0):
    m = Mesh()
    m.face([(-0.25, -0.2, 0.03), (0.25, -0.2, 0.03), (0.25, 0.2, 0.03), (-0.25, 0.2, 0.03)], 'travertine')
    return m


KINDS = {
    'patio_set': (patio_set, 3), 'patio_set:outdoor_sofa': (kit.outdoor_sofa, 1), 'cafe_set': (cafe_set, 3), 'umbrella': (umbrella, 4),
    'lounger': (lounger, 3), 'shed': (shed, 4), 'wheelie_bins': (wheelie_bins, 3), 'ac_unit': (ac_unit, 1), 'fountain': (fountain, 1),
    'trampoline': (kit.trampoline, 1),
    'extra:umbrella_patio': (umbrella_patio('canvas_white'), 1), 'extra:umbrella_patio_teal': (umbrella_patio('umbrella_teal'), 1),
    'extra:lounger_pair': (lounger_pair, 3), 'extra:towel': (towel, 4), 'extra:outdoor_sofa': (kit.outdoor_sofa, 1),
    'extra:playset': (kit.playset, 1), 'extra:koi_pond': (kit.koi_pond, 1), 'extra:birdbath': (kit.birdbath, 1),
    'extra:hammock': (kit.hammock, 1), 'extra:raised_beds': (kit.raised_beds, 1), 'extra:outdoor_kitchen': (kit.outdoor_kitchen, 1),
    'extra:dining_terrace': (kit.dining_terrace, 1), 'extra:stepping_stone': (stepping_stone, 3), 'extra:stepping_stone_b': (stepping_stone_b, 1),
    'extra:fire_pit': (fire_pit, 3), 'extra:sandbox': (sandbox, 1), 'extra:pool_equip': (pool_equip, 1), 'extra:hot_tub': (hot_tub, 1),
    'extra:pergola': (pergola, 3), 'extra:cabana': (cabana, 3), 'extra:shade_sail': (shade_sail, 3), 'extra:bbq_pavilion': (bbq_pavilion, 1),
    'extra:dog_run': (dog_run, 1), 'extra:ac_pair': (lambda s: ac_unit(s, 2), 1), 'extra:golf_cart': (golf_cart, 4),
    'extra:chicken_coop': (chicken_coop, 2), 'extra:greenhouse': (greenhouse, 1),
}
