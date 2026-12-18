"""
Builds the furniture kit (phase 9 of docs/lowpoly-plan.md):

    blender -b --factory-startup -P tools/blender/build_furniture.py -- [--sheet]

Every interior item of src/interior/furniture.ts gets a model built at that item's own size
(`w` across its front, `d` front to back, read from the file), so the game places it as it is.

Writes
- public/lowpoly/furniture.bin   Int16 positions (1/256 m: x forward, y right, height), then one
                                 palette cell per triangle (the same format as props.bin);
- public/lowpoly/furniture.json  type -> [first triangle, count, height];
- with --sheet, docs/review/overhaul/lowpoly9/sheet_furniture.png.

Local frame: base centre at the origin, front along +X, +Y the item's left. Upholstery uses the
palette's `cushion` cell, which the game tints with each building's fabric colour.
"""
import os
import re
import sys
import json
import math
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, 'props')]

import bpy
from mathutils.geometry import tessellate_polygon
import lp
from common import Mesh, tube, hsh, pick

Q = 256.0
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SHEET = '--sheet' in args

# --- sizes from the game ------------------------------------------------------------------------

SRC = open(os.path.join(lp.ROOT, 'src', 'interior', 'furniture.ts')).read()
SIZE = {}
for name, body in re.findall(r'^\s+(\w+): \{([^}]*)\}', SRC, re.M):
    w = re.search(r'\bw: ([\d.]+)', body)
    d = re.search(r'\bd: ([\d.]+)', body)
    if w and d:
        SIZE[name] = (float(w.group(1)), float(d.group(1)))

FAB = 'cushion'


# --- small parts --------------------------------------------------------------------------------

def legs(m, D, W, h, col, r=0.03, inset=0.05, n=4):
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * (D / 2 - inset), sy * (W / 2 - inset), 0, h, r, col, n=n)


def table_top(m, D, W, h, col, t=0.04, round_=False):
    if round_:
        m.cyl(0, 0, h - t, h, min(D, W) / 2, col, n=12, top=col, bottom=True)
    else:
        m.box(0, 0, h - t, D, W, t, col, bottom=True)


def chair(m, x, y, face, seat=FAB, frame='wood_dark', s=0.44, h=0.46, back=0.42):
    """A chair at (x, y) facing `face` (radians, 0 = +X)."""
    c, si = math.cos(face), math.sin(face)
    m.box(x, y, h - 0.05, s, s, 0.05, seat, rot=face, bottom=True)
    bx, by = x - c * (s / 2 - 0.025), y - si * (s / 2 - 0.025)
    m.box(bx, by, h, 0.05, s, back, frame, rot=face)
    for dx, dy in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
        lx, ly = dx * (s / 2 - 0.04), dy * (s / 2 - 0.04)
        m.box(x + lx * c - ly * si, y + lx * si + ly * c, 0, 0.04, 0.04, h - 0.05, frame)


def stool(m, x, y, col='plastic_black', top=FAB, h=0.72, r=0.18):
    m.cyl(x, y, 0, 0.03, r * 1.1, 'metal_dark', n=8, top='metal_dark')
    m.cyl(x, y, 0.03, h - 0.06, 0.03, 'steel', n=4)
    m.cyl(x, y, h - 0.06, h, r, col, n=10, top=top)


def cushion(m, x, y, z, sx, sy, sz, col=FAB):
    """A slightly bevelled block (seat cushions, pillows, mattresses)."""
    b = min(sx, sy, sz) * 0.25
    m.box(x, y, z, sx, sy, sz - b, col, bottom=True)
    m.box(x, y, z + sz - b, sx - 2 * b, sy - 2 * b, b, col)
    for (dx, dy, lx, ly) in ((sx / 2 - b / 2, 0, b, sy - 2 * b), (-sx / 2 + b / 2, 0, b, sy - 2 * b), (0, sy / 2 - b / 2, sx - 2 * b, b), (0, -sy / 2 + b / 2, sx - 2 * b, b)):
        pass  # (the bevel strips would double the triangles for little; the stepped top reads well enough)


def books(m, x0, x1, y0, y1, z, h, seed):
    """A row of book spines along y between y0..y1, standing at height z, depth x0..x1."""
    cols = ['cloth_red', 'cloth_blue', 'cloth_green', 'cloth_yellow', 'cloth_white', 'cloth_teal', 'cloth_orange', 'wood_dark']
    y = y0
    k = 0
    while y < y1 - 0.03:
        bw = 0.035 + 0.05 * hsh(seed, k)
        bh = h * (0.7 + 0.3 * hsh(seed, k, 'h'))
        if y + bw > y1:
            break
        m.box((x0 + x1) / 2, y + bw / 2, z, x1 - x0, bw * 0.92, bh, cols[int(hsh(seed, k, 'c') * len(cols))])
        y += bw
        k += 1


def screen(m, x, y, z, w, h, t=0.04, face=0.0):
    c, s = math.cos(face), math.sin(face)
    m.box(x, y, z, t, w, h, 'plastic_black', rot=face)
    m.face([(x + c * (t / 2 + 0.003) - s * (-w / 2 + 0.03), y + s * (t / 2 + 0.003) + c * (-w / 2 + 0.03), z + 0.03),
            (x + c * (t / 2 + 0.003) - s * (w / 2 - 0.03), y + s * (t / 2 + 0.003) + c * (w / 2 - 0.03), z + 0.03),
            (x + c * (t / 2 + 0.003) - s * (w / 2 - 0.03), y + s * (t / 2 + 0.003) + c * (w / 2 - 0.03), z + h - 0.03),
            (x + c * (t / 2 + 0.003) - s * (-w / 2 + 0.03), y + s * (t / 2 + 0.003) + c * (-w / 2 + 0.03), z + h - 0.03)], 'screen')


def cabinet(m, D, W, H, col, doors=2, handle='steel', drawers=0, top=None):
    m.box(0, 0, 0, D, W, H, col, top=top or col)
    fx = D / 2 + 0.006
    if drawers:
        for k in range(drawers):
            z = H * (k + 0.5) / drawers
            m.box(fx, 0, z - 0.012, 0.012, W * 0.3, 0.024, handle)
            if k:
                m.box(fx - 0.003, 0, H * k / drawers - 0.004, 0.006, W - 0.04, 0.008, 'prop_dark')
    elif doors:
        for k in range(1, doors):
            m.box(fx - 0.003, -W / 2 + W * k / doors, 0.02, 0.006, 0.01, H - 0.04, 'prop_dark')
        for k in range(doors):
            y = -W / 2 + W * (k + 0.5) / doors + (W / doors * 0.35) * (1 if k % 2 == 0 else -1)
            m.box(fx, y, H * 0.45, 0.012, 0.02, 0.14, handle)


def plant_leaves(m, z, r, seed, n=6, col='leaf'):
    for k in range(n):
        a = 2 * math.pi * k / n + hsh(seed, k) * 0.6
        l = r * (0.7 + 0.5 * hsh(seed, k, 'l'))
        tip = (math.cos(a) * l, math.sin(a) * l, z + 0.15 + 0.35 * hsh(seed, k, 'z'))
        w = 0.07 + 0.05 * hsh(seed, k, 'w')
        nx, ny = -math.sin(a) * w, math.cos(a) * w
        mid = (tip[0] * 0.5, tip[1] * 0.5, z + (tip[2] - z) * 0.85)
        c = col if k % 2 else 'leaf_dark'
        m.face([(0, 0, z), (mid[0] + nx, mid[1] + ny, mid[2]), tip], c)
        m.face([(0, 0, z), tip, (mid[0] - nx, mid[1] - ny, mid[2])], c)


# --- the items ----------------------------------------------------------------------------------
# Each builder gets (D, W): depth front-to-back along X, width across along Y.


def sofa(D, W):
    m = Mesh()
    m.box(0, 0, 0.06, D, W, 0.34, FAB, bottom=True)
    m.box(-D / 2 + 0.11, 0, 0.4, 0.22, W, 0.42, FAB)
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.09), 0.4, D, 0.18, 0.2, FAB)
    n = 2 if W < 1.5 else 3
    if W < 1.0:
        n = 1
    inner = W - 0.36
    for k in range(n):
        y = -inner / 2 + inner * (k + 0.5) / n
        m.box(0.08, y, 0.4, D - 0.26, inner / n - 0.03, 0.1, FAB)
        if W > 1.0:
            m.box(-D / 2 + 0.27, y, 0.5, 0.1, inner / n - 0.12, 0.3, FAB)
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box(sx * (D / 2 - 0.06), sy * (W / 2 - 0.06), 0, 0.05, 0.05, 0.06, 'wood_dark')
    return m


def armchair(D, W):
    return sofa(D, W)


def coffee_table(D, W):
    m = Mesh()
    table_top(m, D, W, 0.42, 'wood', t=0.05)
    m.box(0, 0, 0.1, D - 0.12, W - 0.12, 0.02, 'wood_dark')
    legs(m, D, W, 0.37, 'wood_dark', r=0.025, inset=0.06)
    m.box(0.05, -W * 0.2, 0.42, 0.22, 0.16, 0.03, pick(['cloth_red', 'cloth_blue', 'cloth_yellow'], D, W))
    return m


def tv_stand(D, W):
    m = Mesh()
    m.box(0, 0, 0.05, D, W, 0.4, 'wood_dark', bottom=True)
    m.box(D / 2 + 0.004, -W / 4, 0.1, 0.01, W / 2 - 0.04, 0.3, 'plastic_black')
    legs(m, D, W, 0.05, 'metal_dark', r=0.02)
    m.box(-0.02, 0, 0.45, 0.16, W * 0.4, 0.02, 'plastic_black')
    m.box(-0.02, 0, 0.47, 0.04, 0.06, 0.08, 'plastic_black')
    screen(m, -0.02, 0, 0.55, W * 0.75, W * 0.42)
    return m


def rug(D, W, round_=False):
    m = Mesh()
    if round_:
        m.cyl(0, 0, 0, 0.012, min(D, W) / 2, FAB, n=16, top=FAB)
        m.cyl(0, 0, 0.012, 0.016, min(D, W) / 2 - 0.15, 'cushion', n=16, top='cloth_white')
        return m
    m.box(0, 0, 0, D, W, 0.012, FAB)
    m.box(0, 0, 0.012, D - 0.2, W - 0.2, 0.004, 'cloth_white')
    m.box(0, 0, 0.016, D - 0.3, W - 0.3, 0.004, FAB)
    return m


def plant(D, W, kind=0):
    m = Mesh()
    r = min(D, W) / 2
    m.cyl(0, 0, 0, 0.38, r * 0.55, 'terracotta', n=8, r1=r * 0.7, top='dirt')
    if kind == 1:  # palm
        tube(m, (0, 0, 0.3), (0.05, 0.02, 1.4), 0.035, 'trunk_palm', n=5)
        for k in range(7):
            a = 2 * math.pi * k / 7
            tip = (math.cos(a) * r * 1.1, math.sin(a) * r * 1.1, 1.05 + 0.25 * hsh(k, 'p'))
            nx, ny = -math.sin(a) * 0.12, math.cos(a) * 0.12
            mid = (tip[0] * 0.5, tip[1] * 0.5, 1.6)
            m.face([(0.05, 0.02, 1.4), (mid[0] + nx, mid[1] + ny, mid[2]), tip], 'palm_frond')
            m.face([(0.05, 0.02, 1.4), tip, (mid[0] - nx, mid[1] - ny, mid[2])], 'palm_dark')
    elif kind == 2:  # monstera
        for k in range(8):
            a = 2 * math.pi * k / 8 + 0.3
            l = r * (0.8 + 0.3 * hsh(k, 'm'))
            z = 0.55 + 0.5 * hsh(k, 'z')
            c = (math.cos(a) * l, math.sin(a) * l, z)
            tube(m, (0, 0, 0.35), (c[0] * 0.7, c[1] * 0.7, z), 0.012, 'leaf_dark', n=3)
            nx, ny = -math.sin(a) * 0.17, math.cos(a) * 0.17
            m.face([(c[0] * 0.55, c[1] * 0.55, z), (c[0] + nx, c[1] + ny, z + 0.05), (c[0] * 1.2, c[1] * 1.2, z - 0.06), (c[0] - nx, c[1] - ny, z + 0.05)], 'leaf' if k % 2 else 'leaf_dark')
    else:
        plant_leaves(m, 0.36, r * 1.15, D + W, n=9)
        m.blob(0, 0, 0.72, r * 0.7, r * 0.7, 0.32, 'leaf', seed=int(D * 100), n=6, rings=3)
    return m


def bookshelf(D, W, H=1.85, col='wood_dark'):
    m = Mesh()
    t = 0.03
    m.box(-D / 2 + t / 2, 0, 0, t, W, H, col)
    for s in (-1, 1):
        m.box(0, s * (W / 2 - t / 2), 0, D, t, H, col)
    n = 5
    for k in range(n + 1):
        z = min(H - t, k * (H - t) / n)
        m.box(0, 0, z, D, W - 2 * t, t, col)
        if k < n:
            books(m, -D / 2 + t, D / 2 - 0.04, -W / 2 + t, W / 2 - t, z + t, (H - t) / n - t - 0.04, k + W)
    return m


def bed(D, W, double=True, exam=False):
    # beds lie head (pillow) at the back (-X), foot at the front (+X)
    m = Mesh()
    frame = 'metal' if exam else 'wood_dark'
    h = 0.62 if exam else 0.3
    m.box(0, 0, 0.12 if exam else 0.08, D, W, h - (0.12 if exam else 0.08), frame, bottom=True)
    if exam:
        legs(m, D, W, 0.12, 'steel', r=0.02)
        m.box(0, 0, h, D - 0.04, W - 0.04, 0.09, 'foam')
        m.box(-D / 2 + 0.25, 0, h + 0.09, 0.35, W - 0.1, 0.12, 'foam')
        m.box(0.1, 0, h + 0.09, D - 0.6, W - 0.06, 0.01, 'cloth_white')
        return m
    legs(m, D, W, 0.08, 'wood_dark', r=0.03)
    m.box(-D / 2 + 0.03, 0, 0, 0.06, W, 0.95, frame)
    m.box(0, 0, h, D - 0.08, W - 0.06, 0.2, 'cloth_white')
    m.box(0.22, 0, h + 0.2, D - 0.52, W - 0.02, 0.05, FAB)
    m.box(D / 2 - 0.08, 0, h - 0.05, 0.1, W + 0.02, 0.28, FAB)
    np_ = 2 if double else 1
    pw = (W - 0.2) / np_
    for k in range(np_):
        y = -W / 2 + 0.1 + pw * (k + 0.5)
        m.box(-D / 2 + 0.28, y, h + 0.2, 0.34, pw - 0.08, 0.12, 'cloth_white')
    return m


def nightstand(D, W):
    m = Mesh()
    cabinet(m, D, W, 0.5, 'wood', drawers=2)
    m.cyl(-0.05, W * 0.15, 0.5, 0.52, 0.07, 'metal', n=6, top='metal')
    m.cyl(-0.05, W * 0.15, 0.52, 0.72, 0.012, 'metal', n=4)
    m.cyl(-0.05, W * 0.15, 0.66, 0.84, 0.12, 'lamp_warm', n=6, r1=0.08, top='lamp_warm')
    return m


def wardrobe(D, W):
    m = Mesh()
    cabinet(m, D, W, 2.0, 'wood', doors=2)
    m.box(0, 0, 2.0, D + 0.03, W + 0.03, 0.04, 'wood_dark')
    m.box(0, 0, 0, D + 0.01, W + 0.01, 0.08, 'wood_dark')
    return m


def dresser(D, W):
    m = Mesh()
    cabinet(m, D, W, 0.82, 'wood', drawers=3, handle='gold')
    m.box(-D / 2 + 0.05, 0, 0.82, 0.03, W * 0.6, 0.6, 'wood_dark')
    m.box(-D / 2 + 0.07, 0, 0.86, 0.01, W * 0.55, 0.52, 'glass_light')
    m.cyl(0.05, -W * 0.35, 0.82, 0.88, 0.05, 'gold', n=6)
    return m


def kitchen_counter(D, W):
    m = Mesh()
    m.box(0.02, 0, 0, D - 0.06, W, 0.1, 'prop_dark')
    m.box(-0.02, 0, 0.1, D - 0.05, W, 0.78, 'prop_white')
    m.box(0, 0, 0.88, D, W + 0.01, 0.04, 'travertine', bottom=True)
    nd = max(2, round(W / 0.6))
    for k in range(nd):
        y = -W / 2 + W * (k + 0.5) / nd
        m.box(D / 2 - 0.06, y, 0.12, 0.012, W / nd - 0.02, 0.74, 'trim_white')
        m.box(D / 2 - 0.045, y + (W / nd) * 0.32, 0.72, 0.01, 0.02, 0.1, 'steel')
    m.box(0, W * 0.15, 0.91, D * 0.6, W * 0.28, 0.012, 'steel')
    m.box(0.02, W * 0.15, 0.885, D * 0.5, W * 0.24, 0.03, 'metal_dark')
    tube(m, (-D / 2 + 0.08, W * 0.15, 0.92), (-D / 2 + 0.08, W * 0.15, 1.18), 0.015, 'steel', n=4)
    tube(m, (-D / 2 + 0.08, W * 0.15, 1.18), (0.02, W * 0.15, 1.15), 0.015, 'steel', n=4)
    m.box(-D / 2 + 0.12, -W * 0.3, 0.92, 0.18, 0.28, 0.12, pick(['prop_red', 'steel', 'prop_white'], W))
    return m


def stove(D, W, pro=False):
    m = Mesh()
    body = 'steel' if pro else 'plastic_black'
    m.box(0, 0, 0, D, W, 0.88, body, top='plastic_black')
    m.box(D / 2 + 0.004, 0, 0.12, 0.01, W - 0.1, 0.45, 'metal_dark')
    m.box(D / 2 + 0.008, 0, 0.6, 0.012, W - 0.1, 0.025, 'steel')
    nx = 3 if pro else 2
    for i in range(nx):
        for j in range(2):
            y = -W / 2 + W * (i + 0.5) / nx
            x = -D / 2 + D * (j + 0.5) / 2 - 0.02
            m.cyl(x, y, 0.88, 0.9, min(W / nx, D / 2) * 0.3, 'metal_dark', n=8, top='black')
    m.box(-D / 2 + 0.04, 0, 0.88, 0.08, W, 0.14, body)
    for i in range(4 if pro else 3):
        m.cyl(D / 2 + 0.01, -W / 2 + W * (i + 0.5) / (4 if pro else 3), 0.78, 0.8, 0.02, 'steel', n=5)
    if pro:
        m.box(-D / 2 + 0.15, 0, 1.9, 0.5, W + 0.1, 0.45, 'steel', bottom=True)
    return m


def fridge(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.85, 'prop_white', top='prop_white')
    m.box(D / 2 + 0.003, 0, 1.25, 0.006, W - 0.02, 0.012, 'prop_grey')
    for z0, z1 in ((0.15, 1.1), (1.35, 1.75)):
        tube(m, (D / 2 + 0.04, -W / 2 + 0.07, z0), (D / 2 + 0.04, -W / 2 + 0.07, z1), 0.012, 'steel', n=4)
    m.box(D / 2 + 0.004, W * 0.15, 1.45, 0.006, 0.08, 0.06, 'cloth_yellow')
    m.box(D / 2 + 0.004, W * 0.25, 1.0, 0.006, 0.1, 0.1, 'cloth_white')
    return m


def dining_set(D, W, round_=False, n_side=None):
    m = Mesh()
    td, tw = D * 0.58, W * 0.6
    if round_:
        table_top(m, td, tw, 0.75, 'wood', round_=True)
        m.cyl(0, 0, 0, 0.71, 0.05, 'wood_dark', n=6)
        m.cyl(0, 0, 0, 0.03, 0.25, 'wood_dark', n=8, top='wood_dark')
    else:
        table_top(m, td, tw, 0.75, 'wood')
        legs(m, td, tw, 0.71, 'wood_dark', r=0.03)
    n = n_side or max(1, round(tw / 0.65))
    for k in range(n):
        y = -tw / 2 + tw * (k + 0.5) / n
        chair(m, td / 2 + 0.18, y, math.pi, seat=FAB)
        chair(m, -td / 2 - 0.18, y, 0.0, seat=FAB)
    if not n_side:
        chair(m, 0, tw / 2 + 0.2, -math.pi / 2, seat=FAB)
        chair(m, 0, -tw / 2 - 0.2, math.pi / 2, seat=FAB)
    m.cyl(0, 0, 0.75, 0.9, 0.05, 'glass_light', n=6, r1=0.035)
    return m


def table_4(D, W):
    m = Mesh()
    m.cyl(0, 0, 0, 0.03, 0.22, 'metal_dark', n=8, top='metal_dark')
    m.cyl(0, 0, 0.03, 0.72, 0.035, 'metal_dark', n=5)
    m.box(0, 0, 0.72, 0.78, 0.78, 0.035, 'wood', bottom=True)
    for a in range(4):
        ang = a * math.pi / 2
        chair(m, math.cos(ang) * 0.58, math.sin(ang) * 0.58, ang + math.pi, seat=FAB, frame='metal_dark', s=0.42)
    m.cyl(0.12, 0.1, 0.755, 0.77, 0.12, 'cloth_white', n=8, top='cloth_white')
    m.cyl(-0.15, -0.1, 0.755, 0.84, 0.03, 'glass_light', n=5)
    return m


def toilet(D, W):
    m = Mesh()
    m.box(-D / 2 + 0.1, 0, 0.42, 0.18, W - 0.04, 0.36, 'prop_white', top='prop_white')
    m.cyl(0.06, 0, 0, 0.3, 0.12, 'prop_white', n=8, r1=0.16)
    m.cyl(0.06, 0, 0.3, 0.42, 0.2, 'prop_white', n=10, r1=0.2, top='pool')
    m.cyl(0.06, 0, 0.42, 0.44, 0.2, 'prop_white', n=10, top='prop_white')
    return m


def bath_sink(D, W):
    m = Mesh()
    m.cyl(0, 0, 0, 0.7, 0.07, 'prop_white', n=6, r1=0.1)
    m.box(0, 0, 0.7, D, W, 0.15, 'prop_white', top='prop_white', bottom=True)
    m.box(0.03, 0, 0.83, D * 0.6, W * 0.65, 0.025, 'pool')
    tube(m, (-D / 2 + 0.05, 0, 0.85), (-D / 2 + 0.05, 0, 1.0), 0.012, 'steel', n=4)
    tube(m, (-D / 2 + 0.05, 0, 1.0), (-D / 2 + 0.14, 0, 0.98), 0.012, 'steel', n=4)
    m.box(-D / 2 + 0.01, 0, 1.0, 0.02, W * 0.8, 0.6, 'glass_light')
    return m


def bathtub(D, W):
    m = Mesh()
    t = 0.07
    m.prism([(-D / 2, -W / 2), (D / 2, -W / 2), (D / 2, W / 2), (-D / 2, W / 2)], 0, 0.55, 'prop_white')
    inner = [(-D / 2 + t, -W / 2 + t), (D / 2 - t, -W / 2 + t), (D / 2 - t, W / 2 - t), (-D / 2 + t, W / 2 - t)]
    outer = [(-D / 2, -W / 2), (D / 2, -W / 2), (D / 2, W / 2), (-D / 2, W / 2)]
    for k in range(4):
        a, b = outer[k], outer[(k + 1) % 4]
        c, d = inner[(k + 1) % 4], inner[k]
        m.face([(a[0], a[1], 0.55), (b[0], b[1], 0.55), (c[0], c[1], 0.55), (d[0], d[1], 0.55)], 'prop_white')
    m.flat(inner, 0.4, 'pool')
    tube(m, (0, W / 2 - 0.04, 0.55), (0, W / 2 - 0.04, 0.72), 0.015, 'steel', n=4)
    tube(m, (0, W / 2 - 0.04, 0.72), (0, W / 2 - 0.16, 0.7), 0.015, 'steel', n=4)
    return m


def shower(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.06, 'prop_white')
    m.box(0, 0, 0.06, D - 0.1, W - 0.1, 0.004, 'pool')
    for s in (-1, 1):
        m.box(s * (D / 2 - 0.01), 0, 0.06, 0.015, W, 1.95, 'glass_light')
    m.box(0, -W / 2 + 0.01, 0.06, D, 0.015, 1.95, 'glass_light')
    m.box(0, W / 2 - 0.01, 0.06, D, 0.015, 1.95, 'glass_light')
    tube(m, (-D / 2 + 0.05, 0, 0.06), (-D / 2 + 0.05, 0, 1.95), 0.012, 'steel', n=4)
    m.cyl(-D / 2 + 0.15, 0, 1.9, 1.93, 0.09, 'steel', n=8, top='steel', bottom=True)
    return m


def washer(D, W, dryer=False):
    m = Mesh()
    h = 0.88
    m.box(0, 0, 0, D, W, h, 'prop_white', top='prop_white')
    m.box(D / 2 - 0.08, 0, h - 0.14, 0.012, W - 0.04, 0.12, 'prop_grey')
    m.cyl(D / 2 + 0.002, 0, 0.18, 0.2, 0, 'metal', n=10)
    ring = [(D / 2 + 0.006, math.cos(2 * math.pi * k / 12) * W * 0.3, 0.42 + math.sin(2 * math.pi * k / 12) * W * 0.3) for k in range(12)]
    m.face(ring, 'pool' if not dryer else 'glass_dark')
    m.cyl(D / 2 - 0.07, W * 0.3, h - 0.08, h - 0.06, 0.025, 'metal', n=6)
    if dryer:
        m.box(0, 0, h, D, W, 0.85, 'prop_white', top='prop_white')
        ring2 = [(D / 2 + 0.006, math.cos(2 * math.pi * k / 12) * W * 0.3, 1.3 + math.sin(2 * math.pi * k / 12) * W * 0.3) for k in range(12)]
        m.face(ring2, 'glass_dark')
    return m


def desk_set(D, W):
    # desk at the back half, chair in front (the worker faces -X towards the screen)
    m = Mesh()
    dd = D * 0.55
    x0 = -D / 2 + dd / 2
    m.box(x0, 0, 0.72, dd, W, 0.035, 'wood', bottom=True)
    for s in (-1, 1):
        m.box(x0, s * (W / 2 - 0.02), 0, dd, 0.04, 0.72, 'prop_grey')
    m.box(x0 - dd / 2 + 0.02, 0, 0.3, 0.02, W - 0.06, 0.4, 'prop_grey')
    m.box(x0, W / 2 - 0.25, 0.1, dd - 0.06, 0.4, 0.6, 'prop_grey')
    screen(m, x0 - 0.12, 0, 0.8, 0.5, 0.32, face=0.0)
    m.box(x0 - 0.14, 0, 0.755, 0.12, 0.16, 0.05, 'plastic_black')
    m.box(x0 + 0.1, 0, 0.755, 0.15, 0.42, 0.015, 'plastic_black')
    m.box(x0 + 0.08, -W / 2 + 0.25, 0.755, 0.22, 0.3, 0.02, 'cloth_white')
    office_chair(m, D / 2 - 0.3, 0, math.pi)
    return m


def office_chair(m, x, y, face):
    m.cyl(x, y, 0.03, 0.42, 0.025, 'steel', n=4)
    for k in range(5):
        a = 2 * math.pi * k / 5
        tube(m, (x, y, 0.06), (x + math.cos(a) * 0.28, y + math.sin(a) * 0.28, 0.03), 0.018, 'plastic_black', n=3)
    m.cyl(x, y, 0.42, 0.5, 0.24, 'plastic_black', n=8, top='plastic_black')
    c, s = math.cos(face), math.sin(face)
    m.box(x - c * 0.22, y - s * 0.22, 0.5, 0.06, 0.42, 0.5, 'plastic_black', rot=face)


def filing_cabinet(D, W):
    m = Mesh()
    cabinet(m, D, W, 1.3, 'metal', drawers=4, handle='metal_dark')
    return m


def water_cooler(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.0, 'prop_white', top='prop_white')
    m.box(D / 2 + 0.003, 0, 0.7, 0.01, W * 0.5, 0.14, 'prop_grey')
    m.cyl(0, 0, 1.0, 1.42, min(D, W) * 0.42, 'pool', n=8, top='glass_light')
    return m


def meeting_table(D, W):
    m = Mesh()
    td, tw = D * 0.5, W * 0.72
    m.box(0, 0, 0.72, td, tw, 0.04, 'wood_dark', bottom=True)
    for s in (-1, 1):
        m.box(0, s * tw * 0.3, 0, 0.1, 0.4, 0.72, 'metal_dark')
    n = max(2, round(tw / 0.7))
    for k in range(n):
        y = -tw / 2 + tw * (k + 0.5) / n
        office_chair(m, td / 2 + 0.3, y, math.pi)
        office_chair(m, -td / 2 - 0.3, y, 0.0)
    m.box(0, 0, 0.76, 0.12, 0.12, 0.06, 'plastic_black')
    return m


def counter(D, W, top='wood', body='wood_dark', h=1.05, glass=False, kick='prop_dark', till=False, back_shelf=False):
    """A shop / bar / reception counter: the customer faces its front (+X)."""
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.08, kick)
    m.box(0.02, 0, 0.08, D - 0.04, W, h - 0.12, body)
    m.box(0.02, 0, h - 0.04, D + 0.04, W + 0.04, 0.04, top, bottom=True)
    if glass:
        m.box(0.1, 0, 0.3, D - 0.25, W - 0.1, h - 0.38, 'glass_light')
    if till:
        m.box(-D / 2 + 0.25, W * 0.25, h, 0.3, 0.35, 0.1, 'plastic_black')
        screen(m, -D / 2 + 0.2, W * 0.25, h + 0.1, 0.3, 0.2, face=math.pi)
    return m


def reception_desk(D, W):
    m = counter(D, W, top='travertine', body=pick(['wood', 'wood_dark', 'prop_white'], W), h=1.1)
    m.box(-D / 2 + 0.15, 0, 0.72, 0.3, W - 0.1, 0.03, 'wood')
    screen(m, -D / 2 + 0.2, -W * 0.2, 0.76, 0.45, 0.3, face=math.pi)
    office_chair(m, -D / 2 - 0.35, -W * 0.2, 0.0)
    m.box(0.05, W * 0.3, 1.1, 0.2, 0.2, 0.06, 'gold')
    return m


def waiting_chairs(D, W):
    m = Mesh()
    n = max(2, round(W / 0.55))
    m.box(0, 0, 0.36, 0.1, W, 0.04, 'metal_dark')
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.1), 0, 0.4, 0.05, 0.36, 'metal_dark')
    for k in range(n):
        y = -W / 2 + W * (k + 0.5) / n
        m.box(0.02, y, 0.4, D - 0.1, W / n - 0.06, 0.07, FAB, bottom=True)
        m.box(-D / 2 + 0.06, y, 0.47, 0.06, W / n - 0.06, 0.42, FAB)
    return m


def safe(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.0, 'metal_dark', top='metal_dark')
    m.box(D / 2 + 0.005, 0, 0.06, 0.012, W - 0.1, 0.88, 'prop_dark')
    m.cyl(D / 2 + 0.02, 0, 0.5, 0.52, 0.0, 'metal', n=8)
    ring = [(D / 2 + 0.014, math.cos(2 * math.pi * k / 10) * 0.08, 0.6 + math.sin(2 * math.pi * k / 10) * 0.08) for k in range(10)]
    m.face(ring, 'steel')
    m.box(D / 2 + 0.02, W * 0.3, 0.45, 0.03, 0.04, 0.2, 'steel')
    return m


def store_counter(D, W):
    m = counter(D, W, top='wood', body=pick(['wood', 'prop_white', 'cladding_red'], W), h=0.95, till=True)
    for k in range(4):
        m.box(0.2, -W * 0.35 + k * 0.1, 0.95, 0.12, 0.08, 0.18, pick(['prop_red', 'prop_yellow', 'prop_blue', 'prop_green'], k))
    return m


def gondola(D, W, H=1.5):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.12, 'prop_white')
    m.box(0, 0, 0.12, 0.06, W, H - 0.12, 'prop_white')
    for k in range(4):
        z = 0.15 + k * (H - 0.3) / 3
        for s in (-1, 1):
            m.box(s * D / 4, 0, z, D / 2 - 0.06, W, 0.025, 'metal')
            goods(m, s * D / 4, W, z + 0.025, 0.25, k * 7 + (s > 0))
    return m


def goods(m, x, W, z, h, seed):
    cols = ['prop_red', 'prop_yellow', 'prop_blue', 'prop_green', 'prop_orange', 'prop_white', 'cloth_teal', 'cloth_pink']
    y = -W / 2 + 0.05
    k = 0
    while y < W / 2 - 0.12:
        bw = 0.12 + 0.12 * hsh(seed, k)
        if y + bw > W / 2 - 0.03:
            break
        bh = h * (0.5 + 0.5 * hsh(seed, k, 'h'))
        m.box(x, y + bw / 2, z, 0.2, bw - 0.02, bh, cols[int(hsh(seed, k, 'c') * len(cols))])
        y += bw
        k += 1


def wall_shelf(D, W):
    m = Mesh()
    H = 1.9
    m.box(-D / 2 + 0.02, 0, 0, 0.04, W, H, 'wood')
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.02), 0, D, 0.04, H, 'wood')
    for k in range(5):
        z = 0.08 + k * (H - 0.12) / 4
        m.box(0, 0, z, D, W - 0.04, 0.03, 'wood')
        if k < 4:
            goods(m, 0, W - 0.04, z + 0.03, 0.28, k + 31)
    return m


def drinks_cooler(D, W):
    m = Mesh()
    H = 2.0
    m.box(0, 0, 0, D, W, H, 'prop_white', top='prop_white')
    m.box(D / 2 - 0.03, 0, 1.75, 0.05, W - 0.04, 0.2, 'shop_lit')
    n = max(2, round(W / 0.7))
    for k in range(n):
        y = -W / 2 + W * (k + 0.5) / n
        m.box(D / 2 + 0.004, y, 0.12, 0.01, W / n - 0.05, 1.58, 'glass_light')
        for j in range(5):
            goods(m, D / 2 - 0.12, W / n - 0.1, 0.15 + j * 0.31, 0.22, k * 11 + j)
    return m


def gun_case(D, W):
    m = counter(D, W, top='glass_light', body='metal_dark', h=0.95, glass=True)
    for k in range(4):
        y = -W / 2 + W * (k + 0.5) / 4
        m.box(0.05, y, 0.6, 0.12, W / 4 - 0.15, 0.04, 'plastic_black')
        m.box(0.05, y - W / 10, 0.56, 0.08, 0.03, 0.06, 'plastic_black')
    return m


def gun_rack(D, W):
    m = Mesh()
    m.box(-D / 2 + 0.03, 0, 0, 0.06, W, 2.0, 'wood_dark')
    m.box(0, 0, 0, D, W, 0.3, 'wood_dark', top='wood_dark')
    n = max(3, round(W / 0.18))
    for k in range(n):
        y = -W / 2 + W * (k + 0.5) / n
        tube(m, (0.02, y, 0.3), (-D / 2 + 0.08, y, 1.65), 0.03, 'plastic_black', n=4)
        m.box(0, y, 0.3, 0.1, 0.05, 0.25, 'wood')
    return m


def bar_counter(D, W):
    m = counter(D, W, top='wood_dark', body='wood', h=1.08, kick='metal_dark')
    m.box(D / 2 - 0.02, 0, 0.15, 0.03, W, 0.03, 'gold')
    for k in range(5):
        m.cyl(-D / 2 + 0.2, -W * 0.4 + k * W * 0.08, 1.08, 1.3, 0.035, pick(['glass_light', 'glass_dark', 'prop_green'], k), n=5, r1=0.02)
    for k in range(3):
        tube(m, (-D / 2 + 0.12, W * 0.25 + k * 0.1, 1.08), (-D / 2 + 0.12, W * 0.25 + k * 0.1, 1.35), 0.015, 'steel', n=4)
    return m


def bar_stool(D, W):
    m = Mesh()
    stool(m, 0, 0, col='plastic_black', top=FAB, h=0.74, r=min(D, W) * 0.42)
    m.cyl(0, 0, 0.28, 0.3, 0.16, 'steel', n=8)
    return m


def pool_table(D, W):
    m = Mesh()
    m.box(0, 0, 0.62, D, W, 0.16, 'wood_dark', bottom=True)
    m.flat([(-D / 2 + 0.1, -W / 2 + 0.1), (D / 2 - 0.1, -W / 2 + 0.1), (D / 2 - 0.1, W / 2 - 0.1), (-D / 2 + 0.1, W / 2 - 0.1)], 0.785, 'grass')
    for (x0, y0, sx, sy) in ((0, -W / 2 + 0.05, D, 0.1), (0, W / 2 - 0.05, D, 0.1), (-D / 2 + 0.05, 0, 0.1, W), (D / 2 - 0.05, 0, 0.1, W)):
        m.box(x0, y0, 0.78, sx, sy, 0.04, 'wood_dark')
    for sx in (-1, 1):
        for sy in (-1, 0, 1):
            m.cyl(sx * (D / 2 - 0.1), sy * (W / 2 - 0.1), 0.8, 0.825, 0.045, 'black', n=6, top='black')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box(sx * (D / 2 - 0.15), sy * (W / 2 - 0.15), 0, 0.14, 0.14, 0.62, 'wood_dark')
    for k, c in enumerate(['prop_white', 'prop_red', 'prop_yellow', 'prop_blue', 'black', 'prop_orange']):
        m.cyl(-0.3 + (k % 3) * 0.06, 0.4 + (k // 3) * 0.06, 0.78, 0.83, 0.028, c, n=5, top=c)
    tube(m, (0.2, -0.3, 0.84), (-0.6, 0.5, 0.84), 0.012, 'wood', n=3)
    return m


def prep_table(D, W):
    m = Mesh()
    m.box(0, 0, 0.88, D, W, 0.04, 'steel', bottom=True)
    m.box(0, 0, 0.2, D - 0.06, W - 0.06, 0.02, 'steel')
    legs(m, D, W, 0.88, 'steel', r=0.02)
    m.box(0.05, -W * 0.25, 0.92, 0.3, 0.4, 0.02, 'wood')
    m.cyl(-0.1, W * 0.25, 0.92, 1.05, 0.12, 'steel', n=8, top='metal_dark')
    return m


def pallet_rack(D, W):
    m = Mesh()
    H = 2.6
    for sx in (-1, 1):
        for k in range(3):
            y = -W / 2 + 0.04 + (W - 0.08) * k / 2
            m.box(sx * (D / 2 - 0.04), y, 0, 0.07, 0.07, H, 'cladding_blue')
    for z in (0.15, 1.3, 2.4):
        for sx in (-1, 1):
            m.box(sx * (D / 2 - 0.04), 0, z, 0.06, W, 0.1, 'prop_orange')
        if z < 2.4:
            for k in range(2):
                y = -W / 4 + k * W / 2
                pallets_on(m, 0, y, z + 0.1, min(D - 0.1, 1.1), W / 2 - 0.15, k + int(z * 10))
    return m


def pallets_on(m, x, y, z, sx, sy, seed):
    m.box(x, y, z, sx, sy, 0.12, 'wood')
    h = 0.35 + 0.45 * hsh(seed, 'h')
    m.box(x, y, z + 0.12, sx - 0.06, sy - 0.06, h, pick(['cushion', 'wood', 'prop_white', 'canvas_white'], seed) if False else pick(['bag_brown', 'wood', 'prop_white', 'canvas_white'], seed))


def pallets(D, W):
    m = Mesh()
    for k in range(3):
        z = k * 0.14
        m.box(0, 0, z + 0.02, D, W, 0.03, 'wood')
        for s in (-1, 0, 1):
            m.box(0, s * (W / 2 - 0.05), z, D, 0.1, 0.12, 'wood_dark')
    return m


def boxes(D, W, seed=0):
    m = Mesh()
    m.box(-D * 0.2, -W * 0.15, 0, D * 0.55, W * 0.6, 0.45, 'bag_brown')
    m.box(D * 0.22, W * 0.2, 0, D * 0.5, W * 0.55, 0.38, 'wood')
    m.box(-D * 0.18, -W * 0.1, 0.45, D * 0.42, W * 0.45, 0.3, 'bag_brown')
    m.box(-D * 0.2, -W * 0.15, 0.45, D * 0.55, 0.06, 0.004, 'canvas_white')
    return m


def workbench(D, W):
    m = Mesh()
    m.box(0, 0, 0.86, D, W, 0.06, 'wood', bottom=True)
    legs(m, D, W, 0.86, 'metal_dark', r=0.035)
    m.box(0, 0, 0.18, D - 0.1, W - 0.1, 0.03, 'wood_dark')
    m.box(-D / 2 + 0.02, 0, 0.92, 0.03, W, 0.9, 'prop_grey')
    for k in range(6):
        y = -W / 2 + 0.2 + k * (W - 0.4) / 5
        m.box(-D / 2 + 0.06, y, 1.3 + 0.15 * (k % 2), 0.03, 0.05, 0.3, pick(['prop_red', 'steel', 'prop_yellow', 'plastic_black'], k))
    m.box(0.1, W * 0.3, 0.92, 0.2, 0.15, 0.12, 'metal_dark')
    m.box(-0.05, -W * 0.25, 0.92, 0.3, 0.2, 0.15, 'prop_red')
    return m


def tool_cabinet(D, W):
    m = Mesh()
    cabinet(m, D, W, 1.0, 'cladding_red', drawers=6, handle='steel', top='rubber')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * (D / 2 - 0.06), sy * (W / 2 - 0.06), 0, 0.06, 0.04, 'plastic_black', n=5)
    return m


def car_lift(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.01, 'mark_yellow')
    m.box(0, 0, 0.01, D - 0.15, W - 0.15, 0.004, 'concrete_dark')
    for s in (-1, 1):
        m.box(0, s * W * 0.32, 0, D * 0.8, W * 0.14, 0.12, 'prop_red')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box(sx * D * 0.3, sy * (W / 2 + 0.05), 0, 0.2, 0.2, 2.2, 'metal_dark')
    return m


def floor_lamp(D, W):
    m = Mesh()
    m.cyl(0, 0, 0, 0.03, 0.15, 'metal_dark', n=8, top='metal_dark')
    m.cyl(0, 0, 0.03, 1.45, 0.015, 'metal_dark', n=4)
    m.cyl(0, 0, 1.4, 1.7, 0.2, 'lamp_warm', n=8, r1=0.13, top='lamp_warm', bottom=True)
    return m


def side_table(D, W):
    m = Mesh()
    r = min(D, W) / 2
    m.cyl(0, 0, 0.5, 0.54, r, 'wood', n=10, top='wood', bottom=True)
    m.cyl(0, 0, 0, 0.5, 0.03, 'wood_dark', n=5)
    m.cyl(0, 0, 0, 0.02, r * 0.6, 'wood_dark', n=8, top='wood_dark')
    m.cyl(0.05, 0.05, 0.54, 0.66, 0.05, pick(['prop_white', 'terracotta', 'prop_blue'], D), n=6, r1=0.04, top='leaf')
    return m


def ottoman(D, W):
    m = Mesh()
    m.box(0, 0, 0.05, D, W, 0.32, FAB, bottom=True)
    m.box(0, 0, 0.37, D - 0.06, W - 0.06, 0.04, FAB)
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * (D / 2 - 0.08), sy * (W / 2 - 0.08), 0, 0.05, 0.025, 'wood_dark', n=4)
    return m


def kitchen_island(D, W):
    # the island's front (+X) is where the stools are; the cooks work from the back
    m = Mesh()
    m.box(-0.08, 0, 0, D - 0.2, W, 0.9, 'prop_white')
    m.box(0, 0, 0.9, D, W + 0.04, 0.04, 'travertine', bottom=True)
    m.box(-0.1, -W * 0.22, 0.94, D * 0.4, W * 0.3, 0.01, 'steel')
    for k in range(3):
        stool(m, D / 2 + 0.22, -W * 0.3 + k * W * 0.3, h=0.68, r=0.16)
    m.cyl(-0.15, W * 0.25, 0.94, 1.05, 0.13, 'wood', n=8, top='prop_orange')
    return m


def piano(D, W):
    m = Mesh()
    m.box(-0.1, 0, 0.05, D - 0.2, W, 1.2, 'black', top='black')
    m.box(D / 2 - 0.2, 0, 0.62, 0.22, W - 0.08, 0.1, 'black')
    m.box(D / 2 - 0.2, 0, 0.72, 0.15, W - 0.14, 0.02, 'prop_white')
    for k in range(int((W - 0.16) / 0.06)):
        m.box(D / 2 - 0.24, -W / 2 + 0.11 + k * 0.06, 0.74, 0.08, 0.025, 0.015, 'black')
    m.box(D / 2 - 0.15, 0, 0.0, 0.1, W - 0.1, 0.06, 'black')
    m.box(D / 2 + 0.3, 0, 0.42, 0.35, 0.6, 0.06, 'black')
    for sy in (-1, 1):
        m.box(D / 2 + 0.3, sy * 0.25, 0, 0.3, 0.04, 0.42, 'black')
    return m


def aquarium(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.75, 'wood_dark', top='wood_dark')
    m.box(0, 0, 0.75, D, W, 0.5, 'pool_light')
    m.box(0, 0, 1.25, D + 0.02, W + 0.02, 0.06, 'plastic_black')
    m.box(0, 0, 0.75, D - 0.04, W - 0.04, 0.06, 'sand')
    for k in range(5):
        m.box(D / 2 + 0.002, -W * 0.35 + k * W * 0.17, 0.85 + 0.2 * (k % 2), 0.01, 0.08, 0.035, pick(['prop_orange', 'prop_yellow', 'neon_pink'], k))
    m.cyl(-0.05, W * 0.3, 0.81, 1.1, 0.03, 'leaf', n=4, r1=0.01)
    return m


def bar_cart(D, W):
    m = Mesh()
    for z in (0.2, 0.7):
        m.box(0, 0, z, D, W, 0.025, 'glass_light')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * (D / 2 - 0.03), sy * (W / 2 - 0.03), 0.05, 0.85, 0.012, 'gold', n=4)
    for sy in (-1, 1):
        m.cyl(0, sy * (W / 2 - 0.03), 0, 0.1, 0.07, 'plastic_black', n=8)
    for k in range(4):
        m.cyl(0, -W * 0.3 + k * W * 0.2, 0.725, 0.98, 0.035, pick(['glass_dark', 'prop_green', 'gold', 'glass_light'], k), n=5, r1=0.015)
    return m


def home_desk(D, W):
    m = Mesh()
    dd = D * 0.52
    x0 = -D / 2 + dd / 2
    m.box(x0, 0, 0.73, dd, W, 0.03, 'wood', bottom=True)
    legs(m, dd, W, 0.73, 'wood_dark', r=0.02)
    m.box(x0 - 0.05, -W * 0.1, 0.76, 0.22, 0.33, 0.015, 'metal')
    m.face([(x0 - 0.16, -W * 0.1 - 0.16, 0.775), (x0 - 0.16, -W * 0.1 + 0.16, 0.775), (x0 - 0.2, -W * 0.1 + 0.16, 0.98), (x0 - 0.2, -W * 0.1 - 0.16, 0.98)], 'screen')
    m.cyl(x0 - 0.1, W * 0.35, 0.76, 0.9, 0.06, 'terracotta', n=6, top='leaf')
    chair(m, D / 2 - 0.25, 0, math.pi, seat=FAB, frame='wood_dark')
    return m


def treadmill(D, W):
    # the runner faces -X (the console end)
    m = Mesh()
    m.box(0.1, 0, 0, D - 0.2, W, 0.16, 'plastic_black')
    m.box(0.12, 0, 0.16, D - 0.35, W - 0.18, 0.01, 'rubber')
    for s in (-1, 1):
        tube(m, (-D / 2 + 0.15, s * (W / 2 - 0.05), 0.16), (-D / 2 + 0.05, s * (W / 2 - 0.05), 1.25), 0.03, 'metal', n=4)
    m.box(-D / 2 + 0.08, 0, 1.2, 0.2, W - 0.05, 0.1, 'plastic_black')
    m.face([(-D / 2 + 0.17, -0.15, 1.31), (-D / 2 + 0.17, 0.15, 1.31), (-D / 2 + 0.07, 0.15, 1.36), (-D / 2 + 0.07, -0.15, 1.36)], 'screen')
    return m


def weight_bench(D, W):
    m = Mesh()
    m.box(0.1, 0, 0.4, D * 0.75, 0.28, 0.08, 'cloth_red', bottom=True)
    m.box(0.1, 0, 0, D * 0.7, 0.08, 0.4, 'metal_dark')
    for s in (-1, 1):
        m.box(-D / 2 + 0.15, s * (W / 2 - 0.15), 0, 0.06, 0.06, 1.2, 'metal_dark')
    tube(m, (-D / 2 + 0.15, -W / 2, 1.1), (-D / 2 + 0.15, W / 2, 1.1), 0.015, 'steel', n=4)
    for s in (-1, 1):
        m.cyl(-D / 2 + 0.15, s * (W / 2 - 0.05), 0.88, 1.32, 0.0, 'black', n=4)
        tube(m, (-D / 2 + 0.15, s * (W / 2 - 0.08), 1.1), (-D / 2 + 0.15, s * (W / 2 - 0.02), 1.1), 0.2, 'black', n=8, caps=True)
    return m


def toy_box(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.45, 'cladding_red', top='cladding_red')
    m.box(0, 0, 0.45, D + 0.02, W + 0.02, 0.04, 'prop_yellow')
    m.cyl(0.05, -W * 0.25, 0.49, 0.62, 0.07, 'prop_blue', n=6, top='prop_blue')
    m.box(-0.05, W * 0.2, 0.49, 0.15, 0.15, 0.15, 'prop_green')
    return m


def play_mat(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.015, 'cloth_teal')
    for k, c in enumerate(['cloth_yellow', 'cloth_red', 'cloth_green', 'cloth_white']):
        m.cyl(-D * 0.3 + (k % 2) * D * 0.6, -W * 0.25 + (k // 2) * W * 0.5, 0.015, 0.02, min(D, W) * 0.15, c, n=8, top=c)
    return m


def crib(D, W):
    m = Mesh()
    m.box(0, 0, 0.3, D - 0.04, W - 0.04, 0.12, 'cloth_white', bottom=True)
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box(sx * (D / 2 - 0.02), sy * (W / 2 - 0.02), 0, 0.04, 0.04, 0.95, 'prop_white')
    for s in (-1, 1):
        m.box(s * (D / 2 - 0.02), 0, 0.9, 0.04, W, 0.04, 'prop_white')
        m.box(0, s * (W / 2 - 0.02), 0.9, D, 0.04, 0.04, 'prop_white')
        m.box(0, s * (W / 2 - 0.02), 0.25, D, 0.04, 0.04, 'prop_white')
        for k in range(1, 8):
            m.box(-D / 2 + D * k / 8, s * (W / 2 - 0.02), 0.29, 0.02, 0.02, 0.61, 'prop_white')
    m.box(-D * 0.25, 0, 0.42, D * 0.35, W * 0.6, 0.06, 'cloth_pink')
    return m


def console_table(D, W):
    m = Mesh()
    m.box(0, 0, 0.78, D, W, 0.03, 'wood_dark', bottom=True)
    legs(m, D, W, 0.78, 'wood_dark', r=0.02, inset=0.03)
    m.box(0, 0, 0.15, D - 0.06, W - 0.06, 0.02, 'wood_dark')
    m.cyl(0, W * 0.3, 0.81, 1.05, 0.06, 'prop_white', n=6, r1=0.04, top='flower_pink')
    m.box(0, -W * 0.25, 0.81, 0.15, 0.3, 0.02, 'gold')
    return m


def shoe_rack(D, W):
    m = Mesh()
    for z in (0.05, 0.25, 0.45):
        m.box(0, 0, z, D, W, 0.02, 'wood')
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.01), 0, D, 0.02, 0.47, 'wood_dark')
    for k in range(int(W / 0.17)):
        for z in (0.07, 0.27):
            m.box(0, -W / 2 + 0.1 + k * 0.17, z, D * 0.8, 0.07, 0.08, pick(['shoe_black', 'shoe_brown', 'shoe_white'], k, z))
    return m


def laundry_basket(D, W):
    m = Mesh()
    m.cyl(0, 0, 0, 0.5, min(D, W) * 0.42, 'bag_brown', n=8, r1=min(D, W) * 0.48)
    m.cyl(0, 0, 0.35, 0.52, min(D, W) * 0.4, 'cloth_blue', n=8, top='cloth_white')
    return m


def ironing_board(D, W):
    m = Mesh()
    pts = [(-D / 2, -W / 2 + 0.05), (D / 2 - 0.05, -W / 2 + 0.05), (D / 2, -W / 2 + 0.25), (D / 2, W / 2 - 0.25), (D / 2 - 0.05, W / 2 - 0.05), (-D / 2, W / 2 - 0.05)]
    pts = [(p[1] * 0 + p[0] * 0, 0) for p in pts] if False else [(-D / 2 + 0.02, -W / 2), (D / 2 - 0.02, -W / 2), (D / 2 - 0.02, W / 2 - 0.25), (0, W / 2), (-D / 2 + 0.02, W / 2 - 0.25)]
    m.prism(pts, 0.86, 0.9, 'cloth_blue', top='cloth_blue', bottom=True)
    tube(m, (0, -W * 0.3, 0), (0, W * 0.15, 0.86), 0.015, 'steel', n=4)
    tube(m, (0, W * 0.15, 0), (0, -W * 0.3, 0.86), 0.015, 'steel', n=4)
    m.box(0, -W / 2 + 0.15, 0.9, 0.1, 0.2, 0.1, 'prop_white')
    return m


def exam_bed(D, W):
    return bed(D, W, exam=True)


def jewel_case(D, W):
    m = counter(D, W, top='glass_light', body='prop_white', h=0.95, glass=True, kick='gold')
    for k in range(5):
        m.cyl(0.05, -W * 0.4 + k * W * 0.2, 0.6, 0.65, 0.06, pick(['gold', 'steel', 'cloth_purple'], k), n=6, top=pick(['gold', 'steel'], k))
    return m


def tv_wall(D, W):
    m = Mesh()
    m.box(-D / 2 + 0.05, 0, 0, 0.1, W, 2.1, 'plastic_black')
    for r in range(2):
        for c in range(3):
            screen(m, -D / 2 + 0.13, -W / 2 + W * (c + 0.5) / 3, 0.65 + r * 0.7, W / 3 - 0.1, 0.6, t=0.06)
    m.box(0.05, 0, 0, D - 0.1, W, 0.5, 'prop_white')
    return m


def display_table(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.85, 'prop_white', top='frame')
    for k in range(4):
        x = -D * 0.25 + (k % 2) * D * 0.5
        y = -W * 0.25 + (k // 2) * W * 0.5
        m.box(x, y, 0.85, D * 0.35, W * 0.3, 0.12, pick(['cloth_blue', 'cloth_white', 'cloth_khaki', 'cloth_pink', 'plastic_black'], k, W))
    return m


def clothes_rack(D, W):
    m = Mesh()
    for s in (-1, 1):
        tube(m, (0, s * (W / 2 - 0.03), 0), (0, s * (W / 2 - 0.03), 1.6), 0.02, 'steel', n=4)
        m.box(0, s * (W / 2 - 0.03), 0, D, 0.05, 0.03, 'steel')
    tube(m, (0, -W / 2, 1.6), (0, W / 2, 1.6), 0.015, 'steel', n=4)
    n = int((W - 0.1) / 0.09)
    for k in range(n):
        y = -W / 2 + 0.08 + k * 0.09
        c = pick(['cloth_red', 'cloth_blue', 'cloth_white', 'cloth_black', 'cloth_khaki', 'cloth_pink', 'cloth_teal', 'cloth_denim'], k, W)
        m.face([(-D * 0.4, y, 1.55), (D * 0.4, y, 1.55), (D * 0.35, y, 0.75), (-D * 0.35, y, 0.75)], c)
        m.face([(D * 0.4, y + 0.004, 1.55), (-D * 0.4, y + 0.004, 1.55), (-D * 0.35, y + 0.004, 0.75), (D * 0.35, y + 0.004, 0.75)], c)
    return m


def ff_booth(D, W):
    # two benches facing across a table; the booth's open side is its front (+X)
    m = Mesh()
    for s in (-1, 1):
        y = s * (W / 2 - 0.25)
        m.box(0, y, 0, D, 0.5, 0.45, FAB, bottom=True)
        m.box(0, s * (W / 2 - 0.06), 0.45, D, 0.12, 0.6, FAB)
    m.box(0.05, 0, 0.72, D - 0.3, W - 1.1, 0.04, 'prop_white', bottom=True)
    m.box(-D / 2 + 0.15, 0, 0, 0.08, 0.08, 0.72, 'metal_dark')
    m.box(0.05, 0.1, 0.76, 0.25, 0.25, 0.015, 'prop_red')
    m.cyl(0.0, -0.15, 0.76, 0.92, 0.04, 'prop_red', n=6, r1=0.045, top='prop_white')
    return m


def fryer(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.9, 'steel', top='metal_dark')
    for s in (-1, 1):
        m.box(0, s * W / 4, 0.86, D * 0.7, W / 2 - 0.12, 0.05, 'gold')
        m.box(0.05, s * W / 4, 0.95, D * 0.4, W / 2 - 0.2, 0.15, 'metal')
        tube(m, (0.25, s * W / 4, 1.05), (D / 2 + 0.1, s * W / 4, 1.12), 0.015, 'plastic_black', n=3)
    return m


def soda_fountain(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.9, 'prop_white', top='steel')
    m.box(-0.1, 0, 0.9, D - 0.2, W, 0.65, 'steel', top='steel')
    m.box(D / 2 - 0.2, 0, 1.2, 0.02, W - 0.1, 0.3, 'shop_lit')
    for k in range(4):
        y = -W / 2 + W * (k + 0.5) / 4
        m.box(D / 2 - 0.15, y, 1.05, 0.1, 0.06, 0.1, 'plastic_black')
        m.box(0.15, y, 0.9, 0.08, 0.15, 0.06, pick(['prop_red', 'prop_orange', 'prop_green', 'prop_blue'], k))
    return m


def teller_counter(D, W):
    m = counter(D, W, top='travertine', body='wood', h=1.1)
    n = max(2, round(W / 1.3))
    for k in range(n + 1):
        y = -W / 2 + W * k / n
        m.box(0.1, y, 1.1, 0.05, 0.04, 0.75, 'frame')
    m.box(0.1, 0, 1.1, 0.02, W, 0.7, 'glass_light')
    m.box(0.1, 0, 1.82, 0.08, W, 0.05, 'frame')
    for k in range(n):
        y = -W / 2 + W * (k + 0.5) / n
        screen(m, -D / 2 + 0.15, y, 1.12, 0.4, 0.28, face=math.pi)
    return m


def atm(D, W):
    m = Mesh()
    m.box(-0.05, 0, 0, D - 0.1, W, 1.75, 'metal_dark', top='metal_dark')
    m.box(D / 2 - 0.12, 0, 0.9, 0.14, W - 0.08, 0.12, 'metal')
    m.face([(D / 2 - 0.105, -0.18, 1.12), (D / 2 - 0.105, 0.18, 1.12), (D / 2 - 0.105, 0.18, 1.4), (D / 2 - 0.105, -0.18, 1.4)], 'screen')
    m.box(D / 2 - 0.12, 0, 1.6, 0.04, W - 0.08, 0.12, 'shop_lit')
    return m


def vault_door(D, W):
    m = Mesh()
    m.box(-D / 2 + 0.1, 0, 0, 0.2, W, 2.3, 'metal_dark')
    ring = [(-D / 2 + 0.22, math.cos(2 * math.pi * k / 16) * W * 0.42, 1.15 + math.sin(2 * math.pi * k / 16) * W * 0.42) for k in range(16)]
    m.face(ring, 'steel')
    tube(m, (-D / 2 + 0.2, 0, 1.15), (-D / 2 + 0.45, 0, 1.15), W * 0.42, 'steel', n=12)
    ring2 = [(-D / 2 + 0.451, math.cos(2 * math.pi * k / 16) * W * 0.42, 1.15 + math.sin(2 * math.pi * k / 16) * W * 0.42) for k in range(16)]
    m.face(ring2, 'metal')
    for k in range(3):
        a = k * 2 * math.pi / 3
        tube(m, (-D / 2 + 0.46, 0, 1.15), (-D / 2 + 0.5, math.cos(a) * 0.3, 1.15 + math.sin(a) * 0.3), 0.025, 'gold', n=4)
    return m


def dance_floor(D, W):
    m = Mesh()
    n = max(3, round(D / 0.75))
    s = D / n
    cols = ['neon_pink', 'neon_cyan', 'neon_yellow', 'neon_green', 'rubber', 'navy']
    for i in range(n):
        for j in range(n):
            c = cols[int(hsh(i, j, 'df') * len(cols))]
            m.box(-D / 2 + s * (i + 0.5), -W / 2 + (W / n) * (j + 0.5), 0, s - 0.03, W / n - 0.03, 0.02, c)
    return m


def dj_booth(D, W):
    m = Mesh()
    m.box(0.05, 0, 0, D - 0.1, W, 1.05, 'plastic_black', top='plastic_black')
    m.box(D / 2 - 0.04, 0, 0.2, 0.02, W - 0.1, 0.5, 'neon_cyan')
    for s in (-1, 1):
        m.cyl(-0.1, s * W * 0.3, 1.05, 1.1, 0.16, 'metal_dark', n=10, top='black')
    m.box(-0.1, 0, 1.05, 0.35, 0.4, 0.06, 'metal_dark')
    m.box(-0.2, W * 0.15, 1.11, 0.25, 0.3, 0.02, 'screen')
    for s in (-1, 1):
        m.box(-D / 2 - 0.15, s * (W / 2 + 0.2), 0, 0.35, 0.35, 1.3, 'plastic_black')
    return m


def dumbbell_rack(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, 0.05, 0.75, 'metal_dark') if False else None
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.03), 0, D, 0.05, 0.8, 'metal_dark')
    for z in (0.35, 0.7):
        m.box(0, 0, z, D * 0.8, W, 0.04, 'metal_dark')
        n = int(W / 0.22)
        for k in range(n):
            y = -W / 2 + 0.15 + k * 0.22
            r = 0.05 + 0.02 * (k % 3)
            tube(m, (-D * 0.3, y, z + 0.04 + r), (D * 0.3, y, z + 0.04 + r), 0.015, 'steel', n=4)
            for sx in (-1, 1):
                tube(m, (sx * D * 0.22, y, z + 0.04 + r), (sx * D * 0.32, y, z + 0.04 + r), r, 'black', n=6, caps=True)
    return m


def lockers(D, W):
    m = Mesh()
    H = 1.9
    m.box(0, 0, 0, D, W, H, 'cladding_blue', top='cladding_blue')
    n = max(2, round(W / 0.4))
    for k in range(n):
        y = -W / 2 + W * (k + 0.5) / n
        m.box(D / 2 + 0.003, y - W / n / 2 + 0.01, 0.05, 0.006, 0.012, H - 0.1, 'prop_dark')
        for z in (1.6, 1.68, 1.76):
            m.box(D / 2 + 0.004, y, z, 0.006, W / n * 0.5, 0.02, 'prop_dark')
        m.box(D / 2 + 0.008, y + W / n * 0.3, 1.0, 0.012, 0.03, 0.08, 'steel')
    m.box(D / 2 + 0.35, 0, 0, 0.35, W * 0.8, 0.45, 'wood')
    return m


def barber_chair(D, W):
    # the client faces +X (the mirror on the station in front)
    m = Mesh()
    m.cyl(0, 0, 0, 0.04, 0.3, 'steel', n=10, top='steel')
    m.cyl(0, 0, 0.04, 0.4, 0.07, 'steel', n=6)
    m.box(0, 0, 0.4, 0.5, 0.5, 0.12, FAB, bottom=True)
    m.box(-0.25, 0, 0.52, 0.12, 0.5, 0.6, FAB)
    m.box(-0.27, 0, 1.12, 0.1, 0.24, 0.16, FAB)
    for s in (-1, 1):
        m.box(0, s * 0.3, 0.6, 0.45, 0.08, 0.06, 'steel')
    m.box(0.38, 0, 0.15, 0.2, 0.36, 0.04, 'steel')
    return m


def barber_station(D, W):
    m = Mesh()
    m.box(-0.05, 0, 0, D - 0.1, W, 0.85, 'wood', top='travertine')
    m.box(-D / 2 + 0.03, 0, 0.9, 0.04, W * 0.85, 1.0, 'frame')
    m.box(-D / 2 + 0.06, 0, 0.95, 0.01, W * 0.78, 0.9, 'glass_light')
    for k in range(4):
        m.cyl(0.05, -W * 0.3 + k * W * 0.2, 0.85, 1.05, 0.035, pick(['prop_blue', 'prop_white', 'neon_green', 'prop_red'], k), n=5, r1=0.025)
    return m


def kiosk(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.0, 'wood', top='travertine')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * (D / 2 - 0.08), sy * (W / 2 - 0.08), 1.0, 2.3, 0.04, 'metal', n=4)
    m.box(0, 0, 2.3, D + 0.2, W + 0.2, 0.15, 'canvas_coral', bottom=True)
    m.box(D / 2 + 0.11, 0, 2.3, 0.02, W * 0.7, 0.15, 'sign_white')
    m.box(-0.2, -W * 0.2, 1.0, 0.4, 0.5, 0.25, 'glass_light')
    goods(m, 0.25, W - 0.2, 1.0, 0.15, 77)
    return m


def mall_bench(D, W):
    m = Mesh()
    m.box(0, 0, 0.4, D, W, 0.08, FAB, bottom=True)
    for s in (-1, 1):
        m.box(0, s * (W / 2 - 0.15), 0, D - 0.1, 0.1, 0.4, 'metal_dark')
    m.box(-D / 2 + 0.04, 0, 0.48, 0.08, W, 0.38, 'wood')
    return m


def dog_bed(D, W):
    m = Mesh()
    rx, ry = D / 2, W / 2
    ring_o = [(rx * math.cos(2 * math.pi * k / 12), ry * math.sin(2 * math.pi * k / 12)) for k in range(12)]
    m.prism(ring_o, 0, 0.18, 'bag_brown', top='bag_brown')
    m.flat([(p[0] * 0.75, p[1] * 0.75) for p in ring_o], 0.181, FAB if False else 'cloth_khaki')
    return m


def cat_bed(D, W):
    m = Mesh()
    r = min(D, W) / 2
    m.cyl(0, 0, 0, 0.12, r, 'cloth_grey', n=10, top='cloth_grey')
    m.cyl(0, 0, 0.12, 0.125, r * 0.75, 'cloth_white', n=10, top='cloth_white')
    m.blob(0.02, 0.02, 0.17, r * 0.45, r * 0.38, 0.07, 'prop_orange', seed=3, n=6, rings=2)
    return m


def clothes_pile(D, W):
    m = Mesh()
    for k, c in enumerate(['cloth_blue', 'cloth_white', 'cloth_denim', 'cloth_red']):
        a = k * 1.3
        m.box(math.cos(a) * D * 0.12, math.sin(a) * W * 0.12, k * 0.025, D * 0.6, W * 0.55, 0.03, c, rot=a)
    return m


def shoes(D, W):
    m = Mesh()
    for s in (-1, 1):
        m.box(0, s * W * 0.2, 0, D * 0.9, W * 0.3, 0.07, pick(['shoe_white', 'shoe_brown', 'shoe_black'], D), rot=s * 0.15)
    return m


def ceiling_fan(D, W):
    # hangs just under the cut-away ceiling; the blades turn in the game
    m = Mesh()
    m.cyl(0, 0, 2.25, 2.55, 0.015, 'gold', n=4)
    m.cyl(0, 0, 2.15, 2.27, 0.09, 'gold', n=8, top='gold', bottom=True)
    for k in range(5):
        a = 2 * math.pi * k / 5
        c, s = math.cos(a), math.sin(a)
        m.box(c * D * 0.28, s * D * 0.28, 2.2, D * 0.44, 0.13, 0.012, 'wood', rot=a, bottom=True)
    return m


def mop_bucket(D, W):
    m = Mesh()
    m.box(0, 0, 0.06, D * 0.8, W * 0.85, 0.32, 'prop_yellow', top='pool')
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.cyl(sx * D * 0.3, sy * W * 0.32, 0, 0.06, 0.03, 'plastic_black', n=5)
    tube(m, (-D * 0.1, 0, 0.38), (-D * 0.35, 0.05, 1.25), 0.015, 'steel', n=4)
    return m


def basket_stack(D, W):
    m = Mesh()
    for k in range(5):
        m.box(0, 0, k * 0.07, D * 0.9, W * 0.8, 0.07, 'cladding_red' if k < 4 else 'cladding_red', top='black' if k == 4 else None)
    m.box(0, 0, 0.35, 0.03, W * 0.8, 0.12, 'plastic_black')
    return m


def magazine_rack(D, W):
    m = Mesh()
    m.box(-D / 2 + 0.03, 0, 0, 0.06, W, 1.5, 'metal')
    for k in range(5):
        z = 0.2 + k * 0.27
        m.box(0, 0, z, D, W, 0.02, 'metal')
        n = int(W / 0.24)
        for j in range(n):
            m.box(0.02, -W / 2 + 0.14 + j * 0.24, z + 0.02, 0.02, 0.2, 0.26, pick(['cloth_red', 'cloth_blue', 'cloth_yellow', 'cloth_white', 'cloth_pink', 'cloth_green'], k, j), rot=0.0)
    return m


def vending_machine(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.85, 'cladding_red', top='cladding_red')
    m.box(D / 2 + 0.004, -W * 0.12, 0.6, 0.01, W * 0.66, 1.1, 'glass_light')
    for r in range(5):
        goods(m, D / 2 - 0.15, W * 0.62, 0.65 + r * 0.21, 0.14, r * 5 + 2)
    m.box(D / 2 + 0.004, W * 0.33, 1.1, 0.01, W * 0.2, 0.3, 'screen')
    m.box(D / 2 + 0.004, 0, 0.15, 0.01, W * 0.7, 0.2, 'black')
    return m


def copier(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 0.85, 'prop_white', top='prop_grey')
    m.box(0, 0, 0.85, D * 0.9, W * 0.9, 0.12, 'prop_white')
    m.box(D / 2 - 0.12, W * 0.3, 0.97, 0.15, 0.25, 0.04, 'screen')
    m.box(0, -W / 2 - 0.1, 0.65, D * 0.6, 0.2, 0.02, 'prop_grey')
    m.box(D / 2 + 0.003, 0, 0.1, 0.006, W - 0.1, 0.5, 'prop_grey')
    return m


def server_rack(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 2.0, 'plastic_black', top='plastic_black')
    for k in range(14):
        z = 0.15 + k * 0.12
        m.box(D / 2 + 0.003, 0, z, 0.006, W - 0.08, 0.09, 'metal_dark')
        m.box(D / 2 + 0.006, -W * 0.3, z + 0.03, 0.006, 0.03, 0.02, pick(['neon_green', 'signal_amber', 'neon_cyan'], k))
    return m


def arcade_machine(D, W):
    m = Mesh()
    m.box(-0.08, 0, 0, D - 0.16, W, 1.75, pick(['rubber', 'cladding_blue', 'cladding_red'], W), top='black')
    m.box(D / 2 - 0.12, 0, 0.85, 0.24, W, 0.12, 'plastic_black')
    m.face([(D / 2 - 0.25, -W / 2 + 0.08, 1.0), (D / 2 - 0.25, W / 2 - 0.08, 1.0), (D / 2 - 0.36, W / 2 - 0.08, 1.45), (D / 2 - 0.36, -W / 2 + 0.08, 1.45)], 'screen')
    m.box(D / 2 - 0.25, 0, 1.55, 0.04, W, 0.2, 'neon_pink')
    m.cyl(D / 2 - 0.1, -W * 0.2, 0.97, 1.05, 0.012, 'plastic_black', n=4)
    for k in range(3):
        m.cyl(D / 2 - 0.08, W * 0.05 + k * 0.08, 0.97, 0.99, 0.025, pick(['prop_red', 'prop_yellow', 'prop_blue'], k), n=6, top=pick(['prop_red', 'prop_yellow', 'prop_blue'], k))
    return m


def jukebox(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.2, 'wood_dark', top='wood_dark')
    arc = [(0, -W / 2 + W * (0.5 - 0.5 * math.cos(math.pi * k / 8)), 1.2 + 0.35 * math.sin(math.pi * k / 8)) for k in range(9)]
    for k in range(8):
        a, b = arc[k], arc[k + 1]
        m.face([(-D / 2, a[1], 1.2), (-D / 2, b[1], 1.2), (-D / 2, b[1], b[2]), (-D / 2, a[1], a[2])], 'neon_yellow')
        m.face([(-D / 2, a[1], a[2]), (-D / 2, b[1], b[2]), (D / 2, b[1], b[2]), (D / 2, a[1], a[2])], 'neon_pink')
    m.face([(D / 2 + 0.003, a[1], 1.2) for a in arc][::-1] + [(D / 2 + 0.003, -W / 2, 1.2)], 'neon_yellow')
    m.box(D / 2 + 0.004, 0, 0.55, 0.01, W * 0.7, 0.45, 'glass_light')
    return m


def office_bin(D, W):
    m = Mesh()
    m.cyl(0, 0, 0, 0.4, min(D, W) * 0.38, 'prop_dark', n=8, r1=min(D, W) * 0.45, top='black')
    m.blob(0.03, 0, 0.42, 0.07, 0.07, 0.05, 'cloth_white', seed=1, n=5, rings=2)
    return m


def stock_boxes(D, W):
    return boxes(D, W)


def ac_unit(D, W):
    m = Mesh()
    m.box(0, 0, 0, D, W, 1.0, 'metal', top='metal')
    return m


def make(name, D, W):
    """Builds the model for item `name`, depth D (front to back), width W."""
    F = {
        'sofa': sofa, 'armchair': armchair, 'coffee_table': coffee_table, 'tv_stand': tv_stand,
        'rug': lambda D, W: rug(D, W), 'rug_round': lambda D, W: rug(D, W, True), 'rug_runner': lambda D, W: rug(D, W),
        'plant': lambda D, W: plant(D, W, 0), 'plant_palm': lambda D, W: plant(D, W, 1), 'plant_monstera': lambda D, W: plant(D, W, 2),
        'bookshelf': bookshelf, 'bed_double': lambda D, W: bed(D, W, True), 'bed_single': lambda D, W: bed(D, W, False),
        'nightstand': nightstand, 'wardrobe': wardrobe, 'dresser': dresser, 'kitchen_counter': kitchen_counter,
        'stove': stove, 'pro_stove': lambda D, W: stove(D, W, True), 'fridge': fridge, 'dining_set': dining_set,
        'toilet': toilet, 'bath_sink': bath_sink, 'bathtub': bathtub, 'shower': shower, 'washer': washer,
        'dryer': lambda D, W: washer(D, W, True), 'desk_set': desk_set, 'filing_cabinet': filing_cabinet,
        'water_cooler': water_cooler, 'meeting_table': meeting_table, 'reception_desk': reception_desk,
        'waiting_chairs': waiting_chairs, 'safe': safe, 'store_counter': store_counter, 'ac_unit': ac_unit,
        'shelf_gondola': gondola, 'wall_shelf': wall_shelf, 'drinks_cooler': drinks_cooler, 'gun_case': gun_case,
        'gun_rack': gun_rack, 'table_4': table_4, 'bar_counter': bar_counter, 'bar_stool': bar_stool,
        'pool_table': pool_table, 'prep_table': prep_table, 'pallet_rack': pallet_rack, 'pallets': pallets,
        'boxes': boxes, 'stock_boxes': stock_boxes, 'workbench': workbench, 'tool_cabinet': tool_cabinet, 'car_lift': car_lift,
        'floor_lamp': floor_lamp, 'side_table': side_table, 'ottoman': ottoman, 'kitchen_island': kitchen_island,
        'piano': piano, 'aquarium': aquarium, 'bar_cart': bar_cart, 'home_desk': home_desk, 'treadmill': treadmill,
        'weight_bench': weight_bench, 'toy_box': toy_box, 'play_mat': play_mat, 'crib': crib,
        'console_table': console_table, 'shoe_rack': shoe_rack, 'laundry_basket': laundry_basket,
        'ironing_board': ironing_board, 'exam_bed': exam_bed, 'jewel_case': jewel_case, 'tv_wall': tv_wall,
        'display_table': display_table, 'clothes_rack': clothes_rack, 'ff_booth': ff_booth, 'fryer': fryer,
        'soda_fountain': soda_fountain, 'teller_counter': teller_counter, 'atm': atm, 'vault_door': vault_door,
        'dance_floor': dance_floor, 'dj_booth': dj_booth, 'dumbbell_rack': dumbbell_rack, 'lockers': lockers,
        'barber_chair': barber_chair, 'barber_station': barber_station, 'kiosk': kiosk, 'mall_bench': mall_bench,
        'dog_bed': dog_bed, 'cat_bed': cat_bed, 'clothes_pile': clothes_pile, 'shoes': shoes,
        'ceiling_fan': ceiling_fan, 'mop_bucket': mop_bucket, 'basket_stack': basket_stack,
        'magazine_rack': magazine_rack, 'vending_machine': vending_machine, 'copier': copier,
        'server_rack': server_rack, 'arcade_machine': arcade_machine, 'jukebox': jukebox, 'office_bin': office_bin,
    }
    f = F.get(name)
    return f(D, W) if f else None


# --- writing ------------------------------------------------------------------------------------


def tris_of(mesh):
    out = []
    for f, col in zip(mesh.f, mesh.c):
        pts = [mesh.v[i] for i in f]
        if len(pts) == 3:
            idx = [(0, 1, 2)]
        else:
            try:
                idx = tessellate_polygon([pts])
            except Exception:
                idx = [(0, k, k + 1) for k in range(1, len(pts) - 1)]
        for a, b, c in idx:
            A, B, C = pts[a], pts[b], pts[c]
            if (B - A).cross(C - A).length < 1e-8:
                continue
            out.append(((A, B, C), col))
    return out


def main():
    pos = bytearray()
    cells = bytearray()
    kinds = {}
    sheet = []
    total = 0
    missing = []
    for name, (w, d) in SIZE.items():
        mesh = make(name, d, w)
        if mesh is None:
            missing.append(name)
            continue
        ts = tris_of(mesh)
        hi = 0.0
        for (A, B, C), col in ts:
            p = lp.PAL.get(col)
            if p is None:
                raise KeyError(f'{name}: palette has no colour {col!r}')
            for P in (A, B, C):
                hi = max(hi, P.z)
                pos += struct.pack('<3h', round(P.x * Q), round(-P.y * Q), round(P.z * Q))
            cells.append(p['r'] * 16 + p['c'])
        kinds[name] = [total, len(ts), round(hi, 2)]
        total += len(ts)
        sheet.append((name, mesh, d, w, hi))
    out = os.path.join(lp.ROOT, 'public', 'lowpoly')
    with open(os.path.join(out, 'furniture.bin'), 'wb') as f:
        f.write(pos)
        f.write(cells)
    with open(os.path.join(out, 'furniture.json'), 'w') as f:
        json.dump({'version': 1, 'scale': Q, 'tris': total, 'kinds': kinds}, f, separators=(',', ':'))
    print(f'furniture: {len(kinds)} kinds, {total} triangles, {len(pos) + len(cells)} bytes; no model for {missing}')
    if SHEET:
        render_sheet(sheet)


def label(text, x, y, size):
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = text
    cu.size = size
    cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('lbl', cu)
    ob.location = (x, y, 0.02)
    bpy.context.scene.collection.objects.link(ob)
    mat = bpy.data.materials.get('label') or bpy.data.materials.new('label')
    mat.use_nodes = True
    bs = mat.node_tree.nodes.get('Principled BSDF')
    if bs:
        bs.inputs['Base Color'].default_value = (0.03, 0.03, 0.05, 1)
    cu.materials.append(mat)


def render_sheet(items):
    lp.clear_scene()
    lp.world((0.85, 0.88, 0.92), 0.9)
    lp.sun(50, 150, 3.2)
    cols = 12
    cell = 5.0
    rows_n = math.ceil(len(items) / cols)
    for i, (name, mesh, D, W, H) in enumerate(items):
        cx = (i % cols) * cell
        cy = -(i // cols) * cell * 1.2
        s = min(1.0, 3.6 / max(D, W, H, 0.1))
        ob = mesh.obj(name)
        ob.scale = (s, s, s)
        ob.location = (cx, cy + 0.6, 0)
        # front toward the viewer
        ob.rotation_euler = (0, 0, math.radians(-90 + 25))
        label(name, cx, cy - 2.1, 0.42)
    w = cols * cell
    h = rows_n * cell * 1.2
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    t = math.radians(42)
    cam.data.ortho_scale = w * 1.03
    cx, cy = (cols - 1) * cell / 2, -(rows_n - 1) * cell * 1.2 / 2
    D = 300
    cam.location = (cx, cy - D * math.sin(t), D * math.cos(t))
    cam.rotation_euler = (t, 0, 0)
    cam.data.clip_end = 2000
    fl = lp.Mesh()
    fl.flat([(cx - w, cy - h), (cx + w, cy - h), (cx + w, cy + h), (cx - w, cy + h)], -0.01, 'travertine')
    fl.obj('floor')
    out = os.path.join(lp.ROOT, 'docs', 'review', 'overhaul', 'lowpoly9', 'sheet_furniture.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    lp.render(out, 2400, int(2400 * (h * math.cos(t) + 4) / (w * 1.03)))


main()
