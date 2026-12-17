"""
Shared pieces for the prop builders (phase 5 of docs/lowpoly-plan.md).

Every builder returns an lp.Mesh in local Blender space: base centre at the origin, front along
+X (the prop's map `rot` turns it), +Y is the prop's left, z up, 1 unit = 1 m.
"""
import math
from mathutils import Vector, Matrix
from lp import Mesh, hsh, pick

__all__ = ['Mesh', 'hsh', 'pick', 'tube', 'xf', 'add', 'quad_strip', 'hull', 'wheel', 'truck', 'fence_run', 'ring', 'disc',
           'lattice', 'person_lite', 'frond', 'leafy', 'PAINT']

PAINT = ['car_red', 'car_blue', 'car_white', 'car_black', 'car_silver', 'car_grey', 'car_white', 'car_silver',
         'car_yellow', 'car_green', 'car_teal', 'car_maroon', 'car_beige', 'car_orange']


def tube(m, a, b, r, col, n=4, r1=None, caps=False):
    """A cylinder between two 3D points."""
    a, b = Vector(a), Vector(b)
    d = b - a
    if d.length < 1e-6:
        return
    r1 = r if r1 is None else r1
    z = d.normalized()
    x = z.cross(Vector((0, 0, 1)) if abs(z.z) < 0.95 else Vector((1, 0, 0))).normalized()
    y = z.cross(x)
    ring0 = [a + (x * math.cos(2 * math.pi * k / n) + y * math.sin(2 * math.pi * k / n)) * r for k in range(n)]
    ring1 = [b + (x * math.cos(2 * math.pi * k / n) + y * math.sin(2 * math.pi * k / n)) * r1 for k in range(n)]
    for k in range(n):
        j = (k + 1) % n
        m.face([ring0[k], ring0[j], ring1[j], ring1[k]], col)
    if caps:
        m.face(ring1, col)
        m.face(ring0[::-1], col)


def xf(src, s=1.0, rot=0.0, t=(0, 0, 0), sz=None):
    """A transformed copy: scale (sz for height), turn about z, then move."""
    out = Mesh()
    co, si = math.cos(rot), math.sin(rot)
    szz = s if sz is None else sz
    for p in src.v:
        x, y, z = p.x * s, p.y * s, p.z * szz
        out.v.append(Vector((x * co - y * si + t[0], x * si + y * co + t[1], z + t[2])))
    out.f = list(src.f)
    out.c = list(src.c)
    return out


def add(m, src, s=1.0, rot=0.0, t=(0, 0, 0), sz=None):
    m.merge(xf(src, s, rot, t, sz))


def quad_strip(m, pts_a, pts_b, col):
    for k in range(len(pts_a) - 1):
        m.face([pts_a[k], pts_a[k + 1], pts_b[k + 1], pts_b[k]], col)


def ring(m, cx, cy, z0, z1, r_out, r_in, col, n=12, top=None):
    """A thick ring (rims, pools, wheels lying flat)."""
    P = lambda r, k, z: (cx + r * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n), z)
    for k in range(n):
        j = (k + 1) % n
        m.face([P(r_out, k, z0), P(r_out, j, z0), P(r_out, j, z1), P(r_out, k, z1)], col)
        m.face([P(r_in, j, z0), P(r_in, k, z0), P(r_in, k, z1), P(r_in, j, z1)], col)
        m.face([P(r_out, k, z1), P(r_out, j, z1), P(r_in, j, z1), P(r_in, k, z1)], top or col)


def disc(m, cx, cy, z, r, col, n=8, rx=None):
    rx = r if rx is None else rx
    m.face([(cx + rx * math.cos(2 * math.pi * k / n), cy + r * math.sin(2 * math.pi * k / n), z) for k in range(n)], col)


def hull(m, L, W, H, hull_col, deck_col, bow=0.3, z0=0.0, stern_w=0.85):
    """A boat hull, bow along +X: flat deck at z0+H, a pointed bow, a narrower keel."""
    xs = [-L / 2, -L * 0.1, L * (0.5 - bow), L / 2]
    ws = [W * stern_w / 2, W / 2, W * 0.42, 0.02]
    top = [(x, w, z0 + H) for x, w in zip(xs, ws)]
    top_r = [(x, -w, z0 + H) for x, w in zip(xs, ws)]
    bot = [(x * 0.92, w * 0.45, z0) for x, w in zip(xs, ws)]
    bot_r = [(x * 0.92, -w * 0.45, z0) for x, w in zip(xs, ws)]
    quad_strip(m, top, bot, hull_col)
    quad_strip(m, bot_r, top_r, hull_col)
    quad_strip(m, bot, bot_r, hull_col)
    m.face([top[0], bot[0], bot_r[0], top_r[0]], hull_col)
    m.face([*top, *top_r[::-1]], deck_col)


def wheel(m, x, y, r, w=0.25, n=8, rim='rim'):
    side = 1 if y >= 0 else -1
    pts0 = [(x + r * math.cos(2 * math.pi * k / n), y - side * w / 2, r + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    pts1 = [(p[0], y + side * w / 2, p[2]) for p in pts0]
    for k in range(n):
        j = (k + 1) % n
        m.face([pts0[k], pts0[j], pts1[j], pts1[k]], 'tyre')
    m.face(pts1, rim)


def truck(m, L, W, cab_L, body_col, cab_col, body_h=3.2, cab_h=2.6, axles=None, body='box', wheel_r=0.48):
    """A cab-over or bonneted truck, nose along +X: cab at the front, a box / tank / flat body behind."""
    x_front = L / 2
    cab_x0 = x_front - cab_L
    m.box(cab_x0 + cab_L / 2, 0, 0.55, cab_L, W, cab_h - 0.55, cab_col)
    m.box(x_front - 0.02, 0, cab_h - 1.25, 0.06, W - 0.2, 0.8, 'car_glass')
    for s in (-1, 1):
        m.box(cab_x0 + cab_L * 0.6, s * (W / 2 + 0.01), cab_h - 1.2, cab_L * 0.45, 0.04, 0.7, 'car_glass')
    m.box(x_front + 0.03, 0, 0.45, 0.08, W, 0.3, 'bumper')
    for s in (-1, 1):
        m.box(x_front + 0.02, s * (W / 2 - 0.3), 0.85, 0.04, 0.3, 0.18, 'headlight')
    bx0, bx1 = -L / 2, cab_x0 - 0.15
    bl = bx1 - bx0
    m.box((bx0 + bx1) / 2, 0, 0.5, bl, 0.5, 0.3, 'prop_dark')
    if body == 'box':
        m.box((bx0 + bx1) / 2, 0, 0.8, bl, W + 0.1, body_h - 0.8, body_col, top='roof_light')
        m.box(bx0 - 0.02, 0, 0.9, 0.04, W, body_h - 1.0, 'metal')
    elif body == 'tank':
        n = 10
        r = W / 2 + 0.05
        for k in range(n):
            a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
            p = lambda x, a: (x, r * math.cos(a), 0.85 + r + r * math.sin(a))
            m.face([p(bx0, a0), p(bx1, a0), p(bx1, a1), p(bx0, a1)], body_col)
        for x in (bx0, bx1):
            m.face([(x, r * math.cos(2 * math.pi * k / n), 0.85 + r + r * math.sin(2 * math.pi * k / n)) for k in range(n)], 'metal')
    elif body == 'flat':
        m.box((bx0 + bx1) / 2, 0, 0.8, bl, W + 0.1, 0.2, body_col)
    for s in (-1, 1):
        m.box(bx0 + 0.02, s * (W / 2 - 0.25), 0.9, 0.04, 0.25, 0.15, 'taillight')
    axles = axles or [x_front - cab_L * 0.55, bx0 + 1.2]
    for x in axles:
        for s in (-1, 1):
            wheel(m, x, s * (W / 2 - 0.1), wheel_r, 0.32)


def fence_run(m, pts, h, col, post=None, step=2.4, rail=0.06):
    """A post-and-rail fence along a 2D polyline."""
    post = post or col
    for i in range(len(pts) - 1):
        a, b = Vector((*pts[i], 0)), Vector((*pts[i + 1], 0))
        d = b - a
        L = d.length
        n = max(1, round(L / step))
        for k in range(n + (1 if i == len(pts) - 2 else 0)):
            p = a + d * (k / n)
            m.box(p.x, p.y, 0, 0.1, 0.1, h, post)
        for z in (h * 0.45, h * 0.9):
            u = d.normalized()
            nrm = Vector((-u.y, u.x, 0)) * rail / 2
            m.face([a + nrm + Vector((0, 0, z)), b + nrm + Vector((0, 0, z)), b + nrm + Vector((0, 0, z + rail * 1.5)), a + nrm + Vector((0, 0, z + rail * 1.5))], col)


def lattice(m, h, w, col, step=3.0):
    """A square lattice mast (cranes, radio towers), w wide at the base, tapering a little."""
    n = max(2, int(h / step))
    pts = lambda z, s: [(-s, -s, z), (s, -s, z), (s, s, z), (-s, s, z)]
    for i in range(n):
        z0, z1 = h * i / n, h * (i + 1) / n
        s0, s1 = w / 2 * (1 - 0.3 * i / n), w / 2 * (1 - 0.3 * (i + 1) / n)
        A, B = pts(z0, s0), pts(z1, s1)
        for k in range(4):
            tube(m, A[k], B[k], 0.12, col, 4)
            tube(m, A[k], B[(k + 1) % 4], 0.06, col, 3)


def person_lite(m, x, y, rot, seed, sit=False):
    """A tiny stand-in figure (beach goers, the guard in a booth)."""
    skin = pick(['skin_1', 'skin_2', 'skin_3', 'skin_4', 'skin_5'], seed)
    top = pick(['cloth_red', 'cloth_blue', 'cloth_white', 'cloth_yellow', 'cloth_teal'], seed, 't')
    p = Mesh()
    z = 0.45 if sit else 0.85
    if not sit:
        p.box(0, 0, 0, 0.18, 0.3, 0.85, 'cloth_denim')
    p.box(0, 0, z, 0.24, 0.4, 0.55, top)
    p.box(0, 0, z + 0.55, 0.2, 0.2, 0.22, skin)
    add(m, p, 1, rot, (x, y, 0))


def frond(m, base, d, L, w, droop, col, lift=0.45):
    """A palm frond from `base` along unit 2D direction d: rises a little, then droops; tapered."""
    bx, by, bz = base
    s = (-d[1], d[0])
    p1 = (bx + d[0] * L * 0.45, by + d[1] * L * 0.45, bz + lift)
    p2 = (bx + d[0] * L, by + d[1] * L, bz - droop)
    a1 = (p1[0] + s[0] * w, p1[1] + s[1] * w, p1[2] - 0.15)
    b1 = (p1[0] - s[0] * w, p1[1] - s[1] * w, p1[2] - 0.15)
    m.face([base, a1, p1], col)
    m.face([base, p1, b1], col)
    m.face([p1, a1, p2], col)
    m.face([p1, p2, b1], col)


def leafy(m, cx, cy, cz, R, cols, seed, lumps=3, flat=0.8, n=7, rings=4, spread=0.55):
    """A canopy: a main blob and a few smaller lumps around it."""
    m.blob(cx, cy, cz, R, R, R * flat, pick(cols, seed, 'a'), seed, n=n, rings=rings)
    for k in range(lumps):
        a = 2 * math.pi * (k / lumps + hsh(seed, 'b', k) * 0.25)
        rr = R * (0.5 + 0.2 * hsh(seed, 'r', k))
        m.blob(cx + math.cos(a) * R * spread, cy + math.sin(a) * R * spread, cz - R * 0.15 + R * 0.3 * hsh(seed, 'z', k), rr, rr, rr * flat,
               pick(cols, seed, 'c', k), seed * 7 + k + 1, n=6, rings=3)
