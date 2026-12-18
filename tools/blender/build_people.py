"""
Builds the people kit (phase 7 of docs/lowpoly-plan.md):

    blender -b --factory-startup -P tools/blender/build_people.py -- [--sheet]

One low-poly body (a man's and a woman's build on the same skeleton) and pieces that go on it: hair,
hats, hoods, ties, vests, backpacks, aprons, badges, and the hand-held weapons. Every triangle is
tagged with its bone (rigid skinning) and a colour slot, so one mesh per person is posed by eleven
bones and coloured by eleven slot colours.

Bones (parent):  0 pelvis, 1 spine (0), 2 head (1), 3 upper arm L (1), 4 forearm L (3),
                 5 upper arm R (1), 6 forearm R (5), 7 thigh L (0), 8 shin L (7), 9 thigh R (0), 10 shin R (9)
Slots:           0 fixed colour, 1 skin, 2 top, 3 upper sleeve, 4 lower sleeve, 5 trousers, 6 lower legs,
                 7 shoes, 8 hair, 9 hat, 10 accent (tie, vest, bag)

Writes
- public/lowpoly/people.bin   Int16 positions (1/1024 m; x forward, y right, height), 9 per triangle;
                              then per triangle: palette cell, bone, slot;
- public/lowpoly/people.json  {bones: [[x, y, z pivot, parent]...], pieces: {name: [first, count]}};
- with --sheet, docs/review/overhaul/lowpoly7/sheet_people.png.

Blender frame: x forward, +Y the person's LEFT, z up; rest pose standing, arms down.
"""
import os
import sys
import json
import math
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE]

import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
import lp

Q = 1024.0
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SHEET = '--sheet' in args

PELVIS, SPINE, HEAD, UAL, FAL, UAR, FAR, THL, SHL, THR, SHR = range(11)
S_FIX, S_SKIN, S_TOP, S_SLV1, S_SLV2, S_PANTS, S_LEG2, S_SHOE, S_HAIR, S_HAT, S_ACC = range(11)
# colours used in the sheet for each slot (the game sets its own)
SLOT_COL = {S_SKIN: 'skin_3', S_TOP: 'cloth_blue', S_SLV1: 'cloth_blue', S_SLV2: 'skin_3', S_PANTS: 'cloth_denim',
            S_LEG2: 'cloth_denim', S_SHOE: 'shoe_white', S_HAIR: 'hair_brown', S_HAT: 'cloth_red', S_ACC: 'cloth_orange'}

# joints in the rest pose and their parents
BONES = [
    ((0, 0, 0.95), -1),      # pelvis
    ((0, 0, 1.02), PELVIS),  # spine
    ((0, 0, 1.50), SPINE),   # head (neck)
    ((0, 0.205, 1.42), SPINE), ((0, 0.22, 1.135), UAL),
    ((0, -0.205, 1.42), SPINE), ((0, -0.22, 1.135), UAR),
    ((0, 0.095, 0.92), PELVIS), ((0, 0.095, 0.50), THL),
    ((0, -0.095, 0.92), PELVIS), ((0, -0.095, 0.50), THR),
]


class Piece:
    def __init__(self):
        self.faces = []

    def face(self, pts, bone, slot, col=None):
        self.faces.append(([Vector(p) for p in pts], col or SLOT_COL.get(slot, 'black'), bone, slot))

    def mesh(self, m, bone, slot, col=None):
        for f, c in zip(m.f, m.c):
            self.faces.append(([m.v[i].copy() for i in f], col or (c if slot == S_FIX else SLOT_COL.get(slot, c)), bone, slot))

    def box(self, bone, slot, cx, cy, z0, sx, sy, sz, col=None):
        m = lp.Mesh()
        m.box(cx, cy, z0, sx, sy, sz, col or 'black', bottom=True)
        self.mesh(m, bone, slot, col if slot == S_FIX else None)

    def loft(self, bone, slot, rings, col=None, caps=True):
        """Rings of points (same count) from bottom to top, closed around."""
        for a, b in zip(rings, rings[1:]):
            n = len(a)
            for k in range(n):
                j = (k + 1) % n
                self.face([a[k], a[j], b[j], b[k]], bone, slot, col)
        if caps:
            self.face(rings[0][::-1], bone, slot, col)
            self.face(rings[-1], bone, slot, col)


def rect_ring(cx, z, hx, hy, ch=0.3, cy=0.0):
    """A rectangle with chamfered corners (8 points), half sizes hx (forward), hy (across)."""
    cx_, cy_ = hx * ch, hy * ch
    pts = [(hx, -hy + cy_), (hx, hy - cy_), (hx - cx_, hy), (-hx + cx_, hy), (-hx, hy - cy_), (-hx, -hy + cy_), (-hx + cx_, -hy), (hx - cx_, -hy)]
    return [(cx + x, cy + y, z) for x, y in pts]


def ring(cx, cy, z, r, n=8, sx=1.0, sy=1.0):
    return [(cx + r * sx * math.cos(2 * math.pi * k / n), cy + r * sy * math.sin(2 * math.pi * k / n), z) for k in range(n)]


def limb(p, bone, slot, cx, cy, z0, z1, r0, r1, n=6):
    p.loft(bone, slot, [ring(cx, cy, z0, r0, n), ring(cx, cy, z1, r1, n)])


def body(female):
    p = Piece()
    sh = 0.19 if female else 0.215     # half shoulder width
    wa = 0.135 if female else 0.155    # half waist
    hp = 0.175 if female else 0.165    # half hips
    # pelvis (trousers) and torso (top)
    p.loft(PELVIS, S_PANTS, [rect_ring(0, 0.84, 0.105, hp - 0.01), rect_ring(0, 0.96, 0.11, hp), rect_ring(0, 1.03, 0.105, wa + 0.005)])
    chest = 0.125 if female else 0.12
    p.loft(SPINE, S_TOP, [rect_ring(0, 1.02, 0.105, wa), rect_ring(0.005, 1.20, chest, wa + 0.02),
                          rect_ring(0, 1.36, 0.12, sh - 0.01), rect_ring(-0.005, 1.45, 0.095, sh - 0.045)])
    # neck and head
    limb(p, SPINE, S_SKIN, -0.005, 0, 1.43, 1.53, 0.055, 0.05)
    hr = 0.098 if female else 0.102
    head_rings = [ring(0.005, 0, 1.52, hr * 0.78, 8, 1.0, 0.9), ring(0.01, 0, 1.58, hr, 8, 1.05, 0.92),
                  ring(0.01, 0, 1.69, hr * 1.02, 8, 1.05, 0.95), ring(0.0, 0, 1.765, hr * 0.62, 8, 1.0, 0.95)]
    p.loft(HEAD, S_SKIN, head_rings)
    for s in (-1, 1):
        p.box(HEAD, S_FIX, 0.1, s * 0.038, 1.645, 0.012, 0.022, 0.018, 'black')     # eyes
    p.box(HEAD, S_SKIN, 0.108, 0, 1.6, 0.03, 0.026, 0.045)                          # nose
    # arms: upper (sleeve 1), fore (sleeve 2), hands (skin)
    for s, ua, fa in ((1, UAL, FAL), (-1, UAR, FAR)):
        y = s * (sh + 0.005)
        p.loft(ua, S_SLV1, [ring(0, s * (sh + 0.012), 1.12, 0.052, 6), ring(0, s * (sh + 0.008), 1.36, 0.062, 6),
                            ring(0, s * (sh - 0.01), 1.43, 0.05, 6, 1.0, 0.8)])
        limb(p, fa, S_SLV2, 0.005, s * (sh + 0.012), 0.86, 1.14, 0.04, 0.048)
        p.box(fa, S_SKIN, 0.01, s * (sh + 0.012), 0.76, 0.085, 0.045, 0.11)           # hand
    # legs: thigh (trousers), shin (lower legs), foot (shoes)
    for s, th, sn in ((1, THL, SHL), (-1, THR, SHR)):
        y = s * 0.095
        limb(p, th, S_PANTS, 0, y, 0.49, 0.92, 0.065, 0.085)
        limb(p, sn, S_LEG2, 0, y, 0.09, 0.51, 0.048, 0.062)
        p.loft(sn, S_SHOE, [rect_ring(0.045, 0.0, 0.13, 0.05, 0.4, y), rect_ring(0.035, 0.07, 0.12, 0.048, 0.4, y), rect_ring(0.0, 0.11, 0.07, 0.045, 0.4, y)])
    return p


def hair(style):
    p = Piece()
    if style == 'short':
        p.loft(HEAD, S_HAIR, [ring(-0.01, 0, 1.64, 0.104, 8, 1.06, 0.97), ring(-0.005, 0, 1.73, 0.107, 8, 1.06, 0.98), ring(0.0, 0, 1.79, 0.07, 8)])
    elif style == 'buzz':
        p.loft(HEAD, S_HAIR, [ring(0.0, 0, 1.70, 0.104, 8, 1.05, 0.96), ring(0.0, 0, 1.775, 0.066, 8)])
    elif style == 'long':
        p.loft(HEAD, S_HAIR, [ring(-0.01, 0, 1.64, 0.104, 8, 1.06, 0.97), ring(-0.005, 0, 1.73, 0.108, 8, 1.06, 0.98), ring(0.0, 0, 1.79, 0.07, 8)])
        p.loft(HEAD, S_HAIR, [rect_ring(-0.065, 1.36, 0.045, 0.1), rect_ring(-0.07, 1.66, 0.06, 0.11)])
    elif style == 'bun':
        p.loft(HEAD, S_HAIR, [ring(-0.01, 0, 1.64, 0.104, 8, 1.06, 0.97), ring(-0.005, 0, 1.73, 0.107, 8, 1.06, 0.98), ring(0.0, 0, 1.79, 0.07, 8)])
        limb(p, HEAD, S_HAIR, -0.075, 0, 1.74, 1.84, 0.045, 0.04)
    elif style == 'curly':
        m = lp.Mesh()
        m.blob(0.0, 0, 1.72, 0.125, 0.12, 0.09, 'hair_black', seed=3, n=7, rings=3)
        p.mesh(m, HEAD, S_HAIR)
    return p


def hat(kind):
    p = Piece()
    if kind == 'cap':
        p.loft(HEAD, S_HAT, [ring(0.0, 0, 1.70, 0.108, 8, 1.05, 0.98), ring(-0.005, 0, 1.79, 0.08, 8)])
        p.loft(HEAD, S_HAT, [[(0.07, -0.08, 1.705), (0.07, 0.08, 1.705), (0.2, 0.06, 1.69), (0.2, -0.06, 1.69)],
                             [(0.07, -0.08, 1.72), (0.07, 0.08, 1.72), (0.2, 0.06, 1.705), (0.2, -0.06, 1.705)]])
    elif kind == 'helmet':
        p.loft(HEAD, S_HAT, [ring(0.0, 0, 1.63, 0.122, 8, 1.06, 1.0), ring(0.0, 0, 1.74, 0.124, 8, 1.06, 1.0), ring(-0.01, 0, 1.82, 0.08, 8)])
    elif kind == 'hardhat':
        p.loft(HEAD, S_HAT, [ring(0.01, 0, 1.70, 0.15, 10, 1.1, 1.0), ring(0.01, 0, 1.715, 0.15, 10, 1.1, 1.0),
                             ring(0.0, 0, 1.72, 0.11, 10), ring(0.0, 0, 1.80, 0.1, 10), ring(0.0, 0, 1.84, 0.05, 10)])
    elif kind == 'straw':
        p.loft(HEAD, S_HAT, [ring(0, 0, 1.71, 0.23, 10), ring(0, 0, 1.725, 0.23, 10), ring(0, 0, 1.73, 0.105, 10), ring(0, 0, 1.82, 0.095, 10)], col=None)
    elif kind == 'sunhat':
        p.loft(HEAD, S_HAT, [ring(0, 0, 1.69, 0.2, 10), ring(0, 0, 1.705, 0.19, 10), ring(0, 0, 1.72, 0.1, 10), ring(0, 0, 1.8, 0.09, 10)])
    elif kind == 'chef':
        p.loft(HEAD, S_HAT, [ring(0, 0, 1.7, 0.105, 8), ring(0, 0, 1.86, 0.11, 8), ring(0, 0, 1.92, 0.08, 8)])
    elif kind == 'beanie':
        p.loft(HEAD, S_HAT, [ring(0, 0, 1.66, 0.11, 8, 1.05, 0.98), ring(0, 0, 1.75, 0.105, 8), ring(-0.01, 0, 1.81, 0.06, 8)])
    return p


def extra(kind, female=False):
    p = Piece()
    if kind == 'hood':        # hoodie hood lying on the back of the neck
        p.loft(SPINE, S_TOP, [rect_ring(-0.11, 1.38, 0.045, 0.12), rect_ring(-0.12, 1.5, 0.06, 0.11), rect_ring(-0.1, 1.56, 0.04, 0.08)])
    elif kind == 'tie':
        p.face([(0.126, -0.018, 1.42), (0.126, 0.018, 1.42), (0.131, 0.03, 1.12), (0.131, -0.03, 1.12)], SPINE, S_ACC)
        p.face([(0.124, 0.0, 1.07), (0.131, 0.03, 1.12), (0.131, -0.03, 1.12)], SPINE, S_ACC)
    elif kind == 'shirtfront':  # suit: the shirt in the open jacket
        p.face([(0.124, -0.05, 1.44), (0.124, 0.05, 1.44), (0.128, 0.0, 1.2)], SPINE, S_FIX, 'cloth_white')
    elif kind == 'vest':
        p.loft(SPINE, S_ACC, [rect_ring(0, 1.06, 0.13, 0.175), rect_ring(0, 1.42, 0.135, 0.185)], caps=True)
    elif kind == 'hivis':
        p.loft(SPINE, S_ACC, [rect_ring(0, 1.04, 0.118, 0.168), rect_ring(0.005, 1.38, 0.13, 0.2)], caps=False)
        for z in (1.12, 1.22):
            p.loft(SPINE, S_FIX, [rect_ring(0, z, 0.12, 0.17), rect_ring(0.002, z + 0.025, 0.122, 0.172)], col='mark_white', caps=False)
    elif kind == 'backpack':
        p.box(SPINE, S_ACC, -0.19, 0, 1.08, 0.14, 0.28, 0.34)
    elif kind == 'courier':      # a square delivery bag
        p.box(SPINE, S_ACC, -0.24, 0, 1.0, 0.26, 0.38, 0.42)
    elif kind == 'apron':
        p.face([(0.12, -0.14, 0.7), (0.12, 0.14, 0.7), (0.128, 0.13, 1.38), (0.128, -0.13, 1.38)], SPINE, S_ACC)
    elif kind == 'badge':
        p.box(SPINE, S_FIX, 0.12, 0.08, 1.3, 0.012, 0.045, 0.05, 'gold')
        p.loft(PELVIS, S_FIX, [rect_ring(0, 0.92, 0.113, 0.17), rect_ring(0, 0.98, 0.115, 0.172)], col='black', caps=False)
    elif kind == 'belt':
        p.loft(PELVIS, S_FIX, [rect_ring(0, 0.94, 0.113, 0.17), rect_ring(0, 0.98, 0.115, 0.172)], col='bag_brown', caps=False)
    elif kind == 'bikini':
        for s in (-1, 1):
            p.box(SPINE, S_ACC, 0.13, s * 0.06, 1.24, 0.02, 0.09, 0.08)
    elif kind == 'stripe':    # a band across the chest (the hero's shirt)
        p.loft(SPINE, S_ACC, [rect_ring(0.004, 1.25, 0.123, 0.19), rect_ring(0.004, 1.29, 0.124, 0.193)], caps=False)
    elif kind == 'shades':
        p.box(HEAD, S_FIX, 0.105, 0, 1.635, 0.02, 0.15, 0.035, 'black')
    elif kind == 'collar':
        p.loft(SPINE, S_FIX, [rect_ring(0, 1.42, 0.075, 0.09), rect_ring(0, 1.47, 0.07, 0.075)], col='cloth_white', caps=False)
    return p


def weapon(kind):
    """Held in the right hand: in the rest pose the hand hangs down, so 'forward when aiming' is down here."""
    p = Piece()
    hx, hy, hz = 0.01, -0.232, 0.8
    if kind == 'pistol':
        p.box(FAR, S_FIX, hx, hy, hz - 0.2, 0.035, 0.03, 0.24, 'black')      # slide (points down here)
        p.box(FAR, S_FIX, hx - 0.06, hy, hz - 0.05, 0.1, 0.028, 0.04, 'black')  # grip (backwards here)
    elif kind == 'long':
        p.box(FAR, S_FIX, hx, hy, hz - 0.62, 0.045, 0.04, 0.85, 'black')
        p.box(FAR, S_FIX, hx - 0.07, hy, hz - 0.12, 0.12, 0.035, 0.05, 'metal_dark')
        p.box(FAR, S_FIX, hx - 0.06, hy, hz - 0.42, 0.1, 0.035, 0.12, 'metal_dark')
    elif kind == 'knife':
        p.box(FAR, S_FIX, hx, hy, hz - 0.2, 0.025, 0.006, 0.17, 'steel')
        p.box(FAR, S_FIX, hx, hy, hz - 0.04, 0.03, 0.025, 0.08, 'black')
    elif kind == 'bat':
        limb(p, FAR, S_FIX, hx, hy, hz - 0.8, hz + 0.05, 0.035, 0.018)
        p.faces = [(pts, 'wood', b, s) for pts, c, b, s in p.faces]
    return p


PIECES = {
    'body_m': lambda: body(False), 'body_f': lambda: body(True),
    **{f'hair_{s}': (lambda s=s: hair(s)) for s in ('short', 'buzz', 'long', 'bun', 'curly')},
    **{f'hat_{k}': (lambda k=k: hat(k)) for k in ('cap', 'helmet', 'hardhat', 'straw', 'sunhat', 'chef', 'beanie')},
    **{k: (lambda k=k: extra(k)) for k in ('hood', 'tie', 'shirtfront', 'vest', 'hivis', 'backpack', 'courier', 'apron', 'badge', 'belt', 'bikini', 'stripe', 'shades', 'collar')},
    **{f'w_{k}': (lambda k=k: weapon(k)) for k in ('pistol', 'long', 'knife', 'bat')},
}


def tris(piece):
    out = []
    for pts, col, bone, slot in piece.faces:
        idx = [(0, 1, 2)] if len(pts) == 3 else None
        if idx is None:
            try:
                idx = tessellate_polygon([pts])
            except Exception:
                idx = [(0, k, k + 1) for k in range(1, len(pts) - 1)]
            if not idx:
                idx = [(0, k, k + 1) for k in range(1, len(pts) - 1)]
        for a, b, c in idx:
            A, B, C = pts[a], pts[b], pts[c]
            if (B - A).cross(C - A).length < 1e-9:
                continue
            out.append(((A, B, C), col, bone, slot))
    return out


def cell(name):
    p = lp.PAL.get(name)
    if p is None:
        raise KeyError(f'palette has no colour {name!r}')
    return p['r'] * 16 + p['c']


def main():
    pos = bytearray()
    meta = bytearray()
    pieces = {}
    total = 0
    built = {}
    for name, fn in PIECES.items():
        pc = fn()
        built[name] = pc
        ts = tris(pc)
        for (A, B, C), col, bone, slot in ts:
            for P in (A, B, C):
                pos += struct.pack('<3h', *[round(v * Q) for v in (P.x, -P.y, P.z)])
            meta += bytes((cell(col), bone, slot))
        pieces[name] = [total, len(ts)]
        total += len(ts)
        print(f'{name:12s} {len(ts):4d} tris')
    bones = [[p[0], -p[1], p[2], parent] for p, parent in BONES]
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'people.bin'), 'wb') as f:
        f.write(pos)
        f.write(meta)
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'people.json'), 'w') as f:
        json.dump({'version': 1, 'scale': Q, 'tris': total, 'bones': bones, 'pieces': pieces}, f, separators=(',', ':'))
    print(f'people: {len(pieces)} pieces, {total} triangles, {len(pos) + len(meta)} bytes')
    if SHEET:
        render_sheet(built)


# a few outfits for the review sheet (the game's looks are in src/render/three/people.ts)
SHEET_LOOKS = [
    ('hero', ['body_m', 'hair_buzz', 'stripe', 'belt', 'collar'], {S_TOP: 'cloth_blue', S_SLV1: 'cloth_blue', S_ACC: 'cloth_orange', S_PANTS: 'cloth_grey', S_LEG2: 'cloth_grey', S_SKIN: 'skin_5', S_SLV2: 'skin_5', S_HAIR: 'hair_black'}),
    ('hoodie', ['body_m', 'hood', 'hair_buzz'], {S_TOP: 'cloth_grey', S_SLV1: 'cloth_grey', S_SLV2: 'cloth_grey'}),
    ('suit', ['body_m', 'shirtfront', 'tie', 'hair_short'], {S_TOP: 'cloth_black', S_SLV1: 'cloth_black', S_SLV2: 'cloth_black', S_PANTS: 'cloth_black', S_LEG2: 'cloth_black', S_SHOE: 'shoe_black', S_ACC: 'cloth_red'}),
    ('tourist', ['body_f', 'hair_long', 'hat_sunhat', 'shades'], {S_TOP: 'cloth_pink', S_LEG2: 'skin_3', S_SHOE: 'shoe_brown', S_PANTS: 'cloth_khaki', S_HAT: 'hat_straw'}),
    ('worker', ['body_m', 'hivis', 'hat_hardhat'], {S_TOP: 'cloth_grey', S_ACC: 'prop_orange', S_HAT: 'cloth_yellow', S_SHOE: 'shoe_brown'}),
    ('cop', ['body_m', 'hat_cap', 'badge', 'collar'], {S_TOP: 'police_blue', S_SLV1: 'police_blue', S_PANTS: 'navy', S_LEG2: 'navy', S_HAT: 'police_blue', S_SHOE: 'shoe_black'}),
    ('beach', ['body_f', 'bikini', 'hair_bun'], {S_TOP: 'skin_4', S_SLV1: 'skin_4', S_SLV2: 'skin_4', S_SKIN: 'skin_4', S_PANTS: 'cloth_teal', S_LEG2: 'skin_4', S_SHOE: 'skin_4', S_ACC: 'cloth_teal'}),
    ('chef', ['body_m', 'apron', 'hat_chef'], {S_TOP: 'cloth_white', S_SLV1: 'cloth_white', S_SLV2: 'cloth_white', S_HAT: 'cloth_white', S_ACC: 'cloth_white', S_PANTS: 'cloth_black', S_LEG2: 'cloth_black'}),
    ('swat', ['body_m', 'vest', 'hat_helmet', 'w_long'], {S_TOP: 'cloth_black', S_SLV1: 'cloth_black', S_SLV2: 'cloth_black', S_PANTS: 'cloth_black', S_LEG2: 'cloth_black', S_HAT: 'cloth_black', S_ACC: 'navy', S_SHOE: 'shoe_black'}),
    ('delivery', ['body_m', 'hat_cap', 'courier', 'hair_curly'], {S_TOP: 'cloth_green', S_SLV1: 'cloth_green', S_ACC: 'cloth_green', S_HAT: 'cloth_green', S_SKIN: 'skin_5', S_SLV2: 'skin_5'}),
]


def render_sheet(built):
    lp.clear_scene()
    lp.world((0.85, 0.88, 0.92), 0.9)
    lp.sun(45, 160, 3.2)
    gap = 0.75
    for n, (name, parts, cols) in enumerate(SHEET_LOOKS):
        m = lp.Mesh()
        for pn in parts:
            for pts, col, bone, slot in built[pn].faces:
                c = col if slot == S_FIX else cols.get(slot, SLOT_COL.get(slot, col))
                if slot in (S_SKIN,) and S_SKIN in cols:
                    c = cols[S_SKIN]
                m.face([tuple(p) for p in pts], c)
        ob = m.obj(name)
        ob.location = (0, -n * gap, 0)
        ob.rotation_euler = (0, 0, math.radians(-20))
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    w = len(SHEET_LOOKS) * gap
    cam.data.ortho_scale = w * 1.05
    cx = -(len(SHEET_LOOKS) - 1) * gap / 2
    cam.location = (12, cx, 6.5)
    cam.rotation_euler = (math.radians(65), 0, math.radians(90))
    fl = lp.Mesh()
    fl.flat([(-5, cx - w), (5, cx - w), (5, cx + w), (-5, cx + w)], -0.001, 'sidewalk')
    fl.obj('floor')
    outp = os.path.join(lp.ROOT, 'docs', 'review', 'overhaul', 'lowpoly7', 'sheet_people.png')
    os.makedirs(os.path.dirname(outp), exist_ok=True)
    lp.render(outp, 2000, 700)


main()
