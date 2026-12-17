"""
Builds the vehicle kit (phase 6 of docs/lowpoly-plan.md):

    blender -b --factory-startup -P tools/blender/build_vehicles.py -- [--sheet]

Every model in public/vehicles/*.json gets a low-poly body made from its own numbers (length, width,
axles, tyres, doors, bonnet, boot, lights), so what is drawn matches the physics. Bodies are lofted
from cross-sections along the car (bonnet, windscreen, roof, rear window, boot deck, wheel arches),
from a profile per model below.

Moving parts are tagged per triangle, so a car is one mesh and its parts move in the vertex shader:
  part 0 body, 1-4 wheels (FL, FR, RL, RR), 5-8 doors (in the order of the model's `doors`),
  9 bonnet, 10 boot / tailgate, 11 main rotor, 12 tail rotor.
Each triangle also has a kind for the shader:
  0 fixed colour, 1 paint, 2 headlight, 3 tail light, 4 left indicator, 5 right indicator,
  6 light bar red, 7 light bar blue, 8 reversing light, 9 glass.

Writes
- public/lowpoly/vehicles.bin   Int16 positions (1/128 m; x forward, y right, height), 9 per triangle;
                                then per triangle three bytes: palette cell, part, kind;
- public/lowpoly/vehicles.json  model -> {first, count, parts: {part: [x, y, z pivot]}, size};
- with --sheet, docs/review/overhaul/lowpoly6/sheet_vehicles.png.

Blender frame: x forward, +Y the vehicle's LEFT (the game's y is to the right), z up.
"""
import os
import sys
import json
import math
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, 'props')]

import bpy
from mathutils import Vector
import lp
import vehicles as boats_kit

Q = 128.0
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SHEET = '--sheet' in args

BODY, HOOD, TRUNK, ROTOR, TAIL_ROTOR = 0, 9, 10, 11, 12
K_FIX, K_PAINT, K_HEAD, K_TAIL, K_INDL, K_INDR, K_RED, K_BLUE, K_REV, K_GLASS = range(10)


class VM:
    """Faces with a palette colour, a part and a kind."""

    def __init__(self):
        self.faces = []
        self.pivots = {}

    def face(self, pts, col, part=BODY, kind=K_FIX):
        self.faces.append(([Vector(p) for p in pts], col, part, kind))

    def add(self, m, part=BODY, kind=K_FIX, kinds=None):
        """Adds an lp.Mesh; `kinds` maps a colour to a kind."""
        for f, col in zip(m.f, m.c):
            k = kinds.get(col, kind) if kinds else kind
            self.faces.append(([m.v[i].copy() for i in f], col, part, k))


def paint_col(spec):
    return 'car_white'


# --- car bodies --------------------------------------------------------------------------------

# Profile per model: zn bonnet nose height, zc scuttle (windscreen base) height, ws windscreen run,
# H roof, xr roof rear, xb rear window bottom, zd boot deck, zt tail top, cl ground clearance,
# tum tumblehome (roof inset), hatch (tailgate from the roof), round (plan corner rounding).
CARS = {
    'p911':     dict(zn=0.62, zc=0.86, ws=1.00, H=1.29, xr=-0.45, xb=-2.02, zd=0.98, zt=0.92, tum=0.2, fast=True),
    'bmw330i':  dict(zn=0.72, zc=0.98, ws=0.82, H=1.44, xr=-0.95, xb=-1.60, zd=1.04, zt=1.00),
    'bmwx3':    dict(zn=0.88, zc=1.12, ws=0.72, H=1.68, xr=-1.95, xb=-2.25, zd=1.18, zt=1.10, hatch=True, cl=0.22),
    'sf90':     dict(zn=0.55, zc=0.78, ws=1.05, H=1.19, xr=-0.55, xb=-1.95, zd=0.96, zt=0.94, tum=0.24, fast=True),
    'huracan':  dict(zn=0.50, zc=0.74, ws=1.10, H=1.17, xr=-0.50, xb=-2.00, zd=0.93, zt=0.92, tum=0.26, fast=True, round=0.3),
    'charger':  dict(zn=0.80, zc=1.00, ws=0.86, H=1.48, xr=-1.05, xb=-1.62, zd=1.06, zt=1.04),
    'cayenne':  dict(zn=0.86, zc=1.10, ws=0.76, H=1.70, xr=-2.00, xb=-2.34, zd=1.15, zt=1.10, hatch=True, cl=0.22),
    'sclass':   dict(zn=0.76, zc=1.00, ws=0.86, H=1.50, xr=-1.12, xb=-1.78, zd=1.06, zt=1.03),
    'corolla':  dict(zn=0.72, zc=0.96, ws=0.84, H=1.44, xr=-0.96, xb=-1.66, zd=1.02, zt=0.99),
    'civic':    dict(zn=0.70, zc=0.95, ws=0.86, H=1.41, xr=-0.92, xb=-1.74, zd=1.00, zt=0.98),
    'versa':    dict(zn=0.74, zc=0.98, ws=0.80, H=1.48, xr=-0.98, xb=-1.52, zd=1.02, zt=1.00),
    'elantra':  dict(zn=0.70, zc=0.95, ws=0.86, H=1.42, xr=-1.02, xb=-1.68, zd=1.01, zt=0.99),
    'rio':      dict(zn=0.74, zc=0.98, ws=0.80, H=1.45, xr=-1.62, xb=-2.04, zd=1.02, zt=0.98, hatch=True),
    'malibu':   dict(zn=0.74, zc=0.98, ws=0.86, H=1.46, xr=-1.06, xb=-1.76, zd=1.04, zt=1.01),
    'mirage':   dict(zn=0.76, zc=1.00, ws=0.78, H=1.50, xr=-1.40, xb=-1.78, zd=1.05, zt=1.00, hatch=True, round=0.28),
    'police':   dict(zn=0.76, zc=1.00, ws=0.86, H=1.48, xr=-1.12, xb=-1.70, zd=1.06, zt=1.03, livery='police'),
    'policesuv': dict(zn=0.88, zc=1.12, ws=0.72, H=1.74, xr=-2.00, xb=-2.33, zd=1.16, zt=1.10, hatch=True, cl=0.22, livery='police'),
    'taxi':     dict(zn=0.74, zc=0.98, ws=0.84, H=1.47, xr=-1.04, xb=-1.70, zd=1.04, zt=1.01, livery='taxi'),
    'van':      dict(zn=1.02, zc=1.22, ws=0.62, H=2.30, xr=-2.62, xb=-2.68, zd=2.05, zt=1.95, hatch=True, cl=0.2, tum=0.08, round=0.3),
    'bus':      dict(zn=1.05, zc=1.10, ws=0.20, H=3.05, xr=-5.85, xb=-5.95, zd=2.6, zt=2.5, hatch=True, cl=0.32, tum=0.05, round=0.18, xc=5.75, belt=1.15),
}


def wheel(vm, part, x, y, r, w, outward):
    """A tyre with a two-tone rim fan (so it is seen to turn); `outward` +1 = the rim faces +Y."""
    n = 10
    y0, y1 = y - outward * w / 2, y + outward * w / 2
    ring = [(x + r * math.cos(2 * math.pi * k / n), r + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
    for k in range(n):
        a, b = ring[k], ring[(k + 1) % n]
        vm.face([(a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1]), (a[0], y1, a[1])], 'tyre', part)
        vm.face([(a[0], y0, a[1]), (b[0], y0, b[1]), (x, y0, r)], 'tyre', part)
    ri = r * 0.62
    yr = y1 + outward * 0.005
    for k in range(n):
        t0, t1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        vm.face([(x, yr, r), (x + ri * math.cos(t0), yr, r + ri * math.sin(t0)), (x + ri * math.cos(t1), yr, r + ri * math.sin(t1))],
                'rim' if k % 2 == 0 else 'metal_dark', part)
    vm.pivots[part] = (x, y, r)


def car(model, spec):
    vm = VM()
    L, W = model['length'], model['width']
    ax = model['axles']
    R = model['tire']['d'] / 2
    tw = model['tire']['w']
    cl = spec.get('cl', 0.16)
    zn, zc, H = spec['zn'], spec['zc'], spec['H']
    xn, xt0 = L / 2, -L / 2
    xc = spec.get('xc', model['hood']['hingeX'] if model.get('hood') else L / 2 - 0.9)
    xt = xc - spec['ws']
    xr, xb, zd, zt = spec['xr'], spec['xb'], spec['zd'], spec['zt']
    hatch = spec.get('hatch', False)
    tum = spec.get('tum', 0.14)
    rnd = spec.get('round', 0.22)
    belt_c = spec.get('belt', zc)
    paint = paint_col(spec)
    liv = spec.get('livery')

    def top(x):
        pts = [(xn, zn), (xn - 0.35, zn + 0.05 * (zc - zn) / max(zc - zn, 0.01) + (zc - zn) * 0.18), (xc, zc), (xt, H),
               (xr, H), (xb, zd), (xt0 + 0.12, zt), (xt0, zt - 0.06)]
        if spec.get('fast'):
            pts = [(xn, zn), (xn - 0.35, zn + (zc - zn) * 0.3), (xc, zc), (xt, H), (xr, H), (xb, zd), (xt0, zt)]
        pts.sort(key=lambda p: -p[0])
        for (xa, za), (xb_, zb) in zip(pts, pts[1:]):
            if xb_ <= x <= xa:
                t = (xa - x) / max(xa - xb_, 1e-6)
                return za + (zb - za) * t
        return pts[-1][1] if x < pts[-1][0] else pts[0][1]

    def cabin(x):
        return xb < x < xc

    def belt(x):
        if not cabin(x):
            return top(x)
        t = (xc - x) / max(xc - xb, 1e-6)
        return min(top(x), belt_c + (zd - zc) * t * 0.6)

    def half(x):
        e = min(xn - x, x - xt0)
        k = max(0.0, 1 - e / 0.45)
        return W / 2 - rnd * k * k

    wheels = [(ax['front'], ax['halfTrack']), (ax['rear'], ax['halfTrack'])]

    def sill(x):
        z = cl + 0.1
        for wx, _ in wheels:
            d = abs(x - wx)
            ra = R + 0.07
            if d < ra:
                z = max(z, R + math.sqrt(ra * ra - d * d))
        return z

    # stations: ends, profile breaks, doors, arches, pillars
    xs = {xn, xn - 0.08, xn - 0.2, xn - 0.35, xc, xt, xr, xb, xt0, xt0 + 0.08, xt0 + 0.2, xt0 + 0.35}
    for wx, _ in wheels:
        for f in (-1, -0.8, -0.55, -0.25, 0, 0.25, 0.55, 0.8, 1):
            xs.add(wx + f * (R + 0.07))
    doors = [d for d in model['doors'] if d['poly'] and d['poly'][0][0] is not None]
    for d in doors:
        x0 = min(p[0] for p in d['poly'])
        x1 = max(p[0] for p in d['poly'])
        xs.update((x0, x1, x0 + 0.06, x1 - 0.06))
    for x in (xt - 0.1, xr + 0.1):
        xs.add(x)
    xs = sorted((x for x in xs if xt0 <= x <= xn), reverse=True)
    dedup = []
    for x in xs:
        if not dedup or dedup[-1] - x > 0.02:
            dedup.append(x)
    xs = dedup

    def section(x, s):
        """Half section on side s (+1 left = +Y); points bottom centre → roof centre."""
        w = half(x)
        zb = cl
        zs = sill(x)
        zt_ = top(x)
        zbt = belt(x)
        inset = tum * max(0.0, min(1.0, (zt_ - zbt) / 0.35)) if zt_ - zbt > 0.04 else 0.1
        return [(x, 0, zb), (x, s * w * 0.62, zb), (x, s * (w - 0.06), zs), (x, s * w, min(zs + 0.12, zbt - 0.04)),
                (x, s * w, zbt - 0.03), (x, s * (w - 0.04), zbt), (x, s * (w - 0.04 - inset), zt_), (x, 0, zt_)]

    door_of = []
    for i, d in enumerate(model['doors']):
        if not d['poly'] or d['poly'][0][0] is None:
            continue
        x0 = min(p[0] for p in d['poly'])
        x1 = max(p[0] for p in d['poly'])
        door_of.append((5 + i, x0, x1, 1 if d['side'] < 0 else -1, d))
    b_pillars = sorted({d[1] for d in door_of} | {d[2] for d in door_of})
    hood = model.get('hood')
    trunk = model.get('trunk')

    for xa, xb2 in zip(xs, xs[1:]):
        xm = (xa + xb2) / 2
        for s in (1, -1):
            A, B = section(xa, s), section(xb2, s)
            dpart = next((p for p, x0, x1, side, _ in door_of if side == s and x0 <= xm <= x1), None)
            for k in range(7):
                quad = [A[k], A[k + 1], B[k + 1], B[k]]
                if s < 0:
                    quad = quad[::-1]
                col, part, kind = paint, BODY, K_PAINT
                if k <= 1:
                    col, kind = 'prop_dark', K_FIX
                elif k == 2:
                    col, kind = 'bumper', K_FIX
                elif k == 5:
                    glass = xr + 0.08 < xm < xt - 0.08 and top(xm) - belt(xm) > 0.08 and not any(abs(xm - bp) < 0.05 for bp in b_pillars)
                    if glass:
                        col, kind = 'car_glass', K_GLASS
                elif k == 6:
                    if xt < xm < xc:
                        col, kind = 'car_glass', K_GLASS
                    elif xb < xm < xr:
                        col, kind = 'car_glass', K_GLASS
                if dpart is not None and 3 <= k <= 5:
                    part = dpart
                if k >= 5 and hood and xm > xc:
                    part = HOOD
                if k >= 5 and trunk:
                    if hatch and xm < xr:
                        part = TRUNK
                    elif not hatch and xm < xb:
                        part = TRUNK
                if liv == 'police' and kind == K_PAINT:
                    col, kind = ('police_blue' if (k in (3, 4) and xr < xm < xc) or k == 6 and xr < xm < xt else 'car_white'), K_FIX
                    if k == 6 and xr < xm < xt:
                        col = 'car_white'
                    if k in (3, 4) and xr - 0.2 < xm < xc - 0.3:
                        col = 'police_blue'
                elif liv == 'taxi' and kind == K_PAINT:
                    col, kind = 'car_yellow', K_FIX
                vm.face(quad, col, part, kind)

    # end caps (bumpers), grille, lights, plates
    for x, sign in ((xn, 1), (xt0, -1)):
        L_ = section(x, 1)
        Rr = section(x, -1)
        ring = L_[1:-1] + Rr[-2:0:-1]
        if sign < 0:
            ring = ring[::-1]
        capcol, capk = (paint, K_PAINT)
        if liv == 'police':
            capcol, capk = 'car_white', K_FIX
        elif liv == 'taxi':
            capcol, capk = 'car_yellow', K_FIX
        vm.face(ring, capcol, TRUNK if (sign < 0 and hatch and trunk and False) else BODY, capk)
        w = half(x)
        zt_ = top(x)
        # bumper bar
        bar = lp.Mesh()
        bar.box(x + sign * 0.03, 0, cl + 0.12, 0.08, w * 2 - 0.1, 0.18, 'bumper')
        vm.add(bar)
        if sign > 0:
            g = lp.Mesh()
            g.box(x + 0.012, 0, cl + 0.3, 0.03, w * 0.9, max(0.08, zt_ - cl - 0.42), 'plastic_black')
            vm.add(g)
    zl = zn - 0.14
    for hx, hy in model['lights']['head']:
        lm = lp.Mesh()
        lm.box(xn - 0.01, -hy, zl, 0.05, 0.36, 0.12, 'headlight')
        vm.add(lm, BODY, K_HEAD)
        im = lp.Mesh()
        side = -hy
        im.box(xn - 0.03, side + math.copysign(0.24, side), zl, 0.05, 0.1, 0.08, 'indicator')
        vm.add(im, BODY, K_INDL if side > 0 else K_INDR)
    zr = zt - 0.2
    for tx, ty in model['lights']['tail']:
        side = -ty
        tm = lp.Mesh()
        tm.box(xt0 + 0.01, side, zr, 0.05, 0.38, 0.13, 'taillight')
        vm.add(tm, TRUNK if (hatch and trunk) else BODY, K_TAIL)
        im = lp.Mesh()
        im.box(xt0 - 0.005, side - math.copysign(0.26, side), zr, 0.05, 0.1, 0.1, 'indicator')
        vm.add(im, TRUNK if (hatch and trunk) else BODY, K_INDL if side > 0 else K_INDR)
        rv = lp.Mesh()
        rv.box(xt0 - 0.005, side - math.copysign(0.4, side), zr, 0.05, 0.1, 0.1, 'lamp_white')
        vm.add(rv, TRUNK if (hatch and trunk) else BODY, K_REV)
    # mirrors on the front doors
    for p, x0, x1, side, d in door_of:
        if x1 < xc - 0.05 and x1 > xt - 0.4:
            mm = lp.Mesh()
            mm.box(x1 - 0.12, side * (half(x1) + 0.08), belt(x1 - 0.1) + 0.02, 0.14, 0.16, 0.1, paint if liv is None else 'plastic_black')
            vm.add(mm, p, K_PAINT if liv is None else K_FIX)
    # inside: seats, dash, engine, boot floor (seen through open doors, bonnet, boot)
    inn = lp.Mesh()
    inn.box((xc + xr) / 2, 0, cl + 0.15, max(0.2, xc - xr - 0.2), W - 0.3, 0.05, 'cloth_grey')
    for sx in (xt - 0.75, xt - 1.6):
        if sx > xr + 0.2 or not hatch:
            if sx > xb:
                inn.box(sx, 0, cl + 0.2, 0.5, W - 0.5, 0.45, 'cloth_black')
    inn.box(xc - 0.05, 0, zc - 0.3, 0.3, W - 0.3, 0.25, 'plastic_black')
    vm.add(inn)
    if hood:
        en = lp.Mesh()
        en.box((xn + xc) / 2, 0, cl + 0.25, max(0.3, xn - xc - 0.5), W * 0.6, max(0.2, zc - cl - 0.4), 'metal_dark')
        vm.add(en)
    for (wx, ht), parts in ((wheels[0], (1, 2)), (wheels[1], (3, 4))):
        wheel(vm, parts[0], wx, ht, R, tw, 1)
        wheel(vm, parts[1], wx, -ht, R, tw, -1)
    # extras: light bar, taxi sign
    if model.get('lightbar'):
        lb = model['lightbar']
        zb = H
        base = lp.Mesh()
        base.box(lb['red'][0], 0, zb, 0.3, 1.1, 0.05, 'plastic_black')
        vm.add(base)
        for key, kind, col in (('red', K_RED, 'signal_red'), ('blue', K_BLUE, 'canvas_blue')):
            x, y = lb[key]
            m = lp.Mesh()
            m.box(x, -y, zb + 0.05, 0.26, 0.42, 0.1, col)
            vm.add(m, BODY, kind)
    if liv == 'taxi':
        t = lp.Mesh()
        t.box(xr + (xt - xr) * 0.4, 0, H, 0.25, 0.7, 0.2, 'sign_white', top='car_yellow')
        vm.add(t, BODY, K_HEAD)
    # pivots: doors at their hinge, bonnet and boot at theirs
    for p, x0, x1, side, d in door_of:
        hx, hy = d['hinge']
        vm.pivots[p] = (hx, -hy, 0.0)
    if hood:
        vm.pivots[HOOD] = (hood['hingeX'], 0.0, top(hood['hingeX']))
    if trunk:
        if hatch:
            vm.pivots[TRUNK] = (xr, 0.0, H)
        else:
            hx = trunk['hingeX']
            vm.pivots[TRUNK] = (hx, 0.0, top(hx))
    vm.height = H
    return vm


def box_truck(model):
    """A cab (lofted like a van) and a box body with a roller door at the back (part 10)."""
    L, W = model['length'], model['width']
    cab_back = L / 2 - 2.3
    m = dict(model)
    m['length'] = 2.3 * 2
    vm = car(dict(model, length=L), dict(zn=1.15, zc=1.45, ws=0.55, H=2.6, xr=cab_back + 0.1, xb=cab_back + 0.05, zd=2.5, zt=2.5,
                                          hatch=False, cl=0.3, tum=0.06, round=0.2, xc=L / 2 - 0.55, livery=None))
    # drop the lofted part behind the cab: keep only faces in front of the cab back or wheels/lights
    keep = []
    for f in vm.faces:
        pts, col, part, kind = f
        if part in (1, 2, 3, 4) or max(p.x for p in pts) > cab_back - 0.01 or kind in (K_TAIL, K_INDL, K_INDR, K_REV):
            keep.append(f)
    vm.faces = keep
    b = lp.Mesh()
    x0, x1 = -L / 2, cab_back - 0.12
    b.box((x0 + x1) / 2, 0, 0.55, x1 - x0, W + 0.04, 3.2, 'car_white', top='roof_light')
    vm.add(b, BODY, K_PAINT, kinds={'roof_light': K_FIX})
    ch = lp.Mesh()
    ch.box(-0.2, 0, 0.35, L - 1.0, W - 0.4, 0.2, 'prop_dark')
    vm.add(ch)
    door = lp.Mesh()
    door.box(x0 - 0.02, 0, 0.65, 0.04, W - 0.1, 3.0, 'roller_door')
    vm.add(door, TRUNK)
    vm.pivots[TRUNK] = (x0, 0.0, 3.75)
    vm.height = 3.75
    return vm


def bike(model, scooter):
    vm = VM()
    L = model['length']
    R = model['tire']['d'] / 2
    w = model['tire']['w']
    fx, rx = model['axles']['front'], model['axles']['rear']
    wheel(vm, 1, fx, 0, R, w, 1)
    wheel(vm, 3, rx, 0, R, w, 1)
    m = lp.Mesh()
    if scooter:
        m.box(0, 0, R * 0.7, fx - rx - 0.5, 0.36, 0.1, 'plastic_black')        # floorboard
        m.box(rx + 0.32, 0, R * 0.8, 0.62, 0.42, 0.32, 'car_white')            # rear body
        m.box(rx + 0.32, 0, R * 0.8 + 0.32, 0.55, 0.3, 0.08, 'cushion')         # seat
        m.box(fx - 0.2, 0, R * 0.7, 0.12, 0.4, 0.55, 'car_white')              # leg shield
    else:
        m.box(0.05, 0, R * 1.05, 0.8, 0.26, 0.28, 'car_white')                 # tank and engine
        m.box(-0.12, 0, R * 0.55, 0.55, 0.22, 0.3, 'metal_dark')               # engine
        m.box(-0.42, 0, R * 1.25, 0.55, 0.26, 0.1, 'cushion')                  # seat
        m.box(rx + 0.25, 0, R * 1.2, 0.4, 0.22, 0.08, 'car_white')             # tail
    vm.add(m, BODY, K_PAINT, kinds={'plastic_black': K_FIX, 'cushion': K_FIX, 'metal_dark': K_FIX})
    fk = lp.Mesh()
    fk.box(fx - 0.08, 0, R, 0.06, 0.14, R * 1.15, 'steel')                     # fork
    fk.box(fx - 0.14, 0, R * 2.05, 0.06, 0.7, 0.05, 'plastic_black')           # bars
    vm.add(fk, 1)
    hl = lp.Mesh()
    hl.box(fx + 0.02, 0, R * 1.75, 0.06, 0.16, 0.12, 'headlight')
    vm.add(hl, 1, K_HEAD)
    tl = lp.Mesh()
    tl.box(rx + 0.03, 0, R * 1.25, 0.05, 0.14, 0.07, 'taillight')
    vm.add(tl, BODY, K_TAIL)
    vm.height = R * 2.1
    return vm


def boat(model):
    """The phase 5 boat models, stretched to the game's sizes; nav lights as head/tail lights."""
    fn = getattr(boats_kit, model['id'])
    src = fn(0)
    xs = [p.x for p in src.v]
    ys = [p.y for p in src.v]
    sl = model['length'] / max(1e-6, max(xs) - min(xs))
    sw = model['width'] / max(1e-6, max(ys) - min(ys))
    cx = (max(xs) + min(xs)) / 2
    sz = (sl + sw) / 2
    vm = VM()
    for f, col in zip(src.f, src.c):
        vm.face([((src.v[i].x - cx) * sl, src.v[i].y * sw, src.v[i].z * sz) for i in f], col, BODY, K_PAINT if col in ('car_white', 'prop_white') and model['id'] in ('speedboat', 'jetski') else K_FIX)
    H = max(p.z for p in src.v) * sz
    for (x, y), col, kind in ((model['lights']['head'][0], 'headlight', K_HEAD), (model['lights']['tail'][0], 'taillight', K_TAIL)):
        m = lp.Mesh()
        m.box(x, -y, H * 0.55, 0.2, 0.2, 0.15, col)
        vm.add(m, BODY, kind)
    vm.height = H
    return vm


def heli():
    vm = VM()
    m = lp.Mesh()
    m.box(0.4, 0, 0.6, 3.6, 1.8, 1.7, 'police_blue')
    m.box(1.9, 0, 0.85, 0.9, 1.6, 1.2, 'car_glass')
    m.box(-3.4, 0, 1.5, 4.6, 0.38, 0.45, 'police_blue')
    m.box(-5.6, 0, 1.4, 0.5, 0.12, 1.4, 'police_blue')
    m.box(0.4, 0, 2.3, 0.8, 0.8, 0.35, 'metal_dark')
    for s in (-1, 1):
        m.box(0.4, s * 0.95, 0.0, 3.0, 0.08, 0.08, 'steel')
        m.box(0.4, s * 0.95, 0.0, 0.08, 0.08, 0.6, 'steel')
    vm.add(m, BODY, K_FIX, kinds={'car_glass': K_GLASS})
    r = lp.Mesh()
    r.box(0.4, 0, 2.62, 11.0, 0.32, 0.06, 'black')
    r.box(0.4, 0, 2.62, 0.32, 11.0, 0.06, 'black')
    vm.add(r, ROTOR)
    vm.pivots[ROTOR] = (0.4, 0.0, 2.65)
    t = lp.Mesh()
    t.box(-5.6, 0.12, 1.65, 1.6, 0.04, 0.18, 'black')
    t.box(-5.6, 0.12, 1.0, 0.18, 0.04, 1.4, 'black')
    vm.add(t, TAIL_ROTOR)
    vm.pivots[TAIL_ROTOR] = (-5.6, 0.12, 1.72)
    for y, kind, col in ((0.9, K_RED, 'signal_red'), (-0.9, K_TAIL, 'signal_green')):
        b = lp.Mesh()
        b.box(0.4, y, 1.2, 0.15, 0.06, 0.15, col)
        vm.add(b, BODY, kind)
    vm.height = 2.7
    return vm


def build(model):
    i = model['id']
    if i in CARS:
        return car(model, CARS[i])
    if i == 'boxtruck':
        return box_truck(model)
    if model['class'] in ('moto', 'scooter'):
        return bike(model, model['class'] == 'scooter')
    if model['class'] == 'boat':
        return boat(model)
    raise KeyError(i)


def tris(vm):
    from mathutils.geometry import tessellate_polygon
    out = []
    for pts, col, part, kind in vm.faces:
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
            out.append(((A, B, C), col, part, kind))
    return out


def cell(name):
    p = lp.PAL.get(name)
    if p is None:
        raise KeyError(f'palette has no colour {name!r}')
    return p['r'] * 16 + p['c']


def to_lp(vm, paint='car_red'):
    m = lp.Mesh()
    for pts, col, part, kind in vm.faces:
        m.face([tuple(p) for p in pts], paint if kind == K_PAINT else col)
    return m


def main():
    vdir = os.path.join(lp.ROOT, 'public', 'vehicles')
    ids = json.load(open(os.path.join(vdir, 'index.json')))['models']
    pos = bytearray()
    meta = bytearray()
    out = {}
    total = 0
    sheet = []
    built = [(i, build(json.load(open(os.path.join(vdir, f'{i}.json'))))) for i in ids] + [('heli', heli())]
    for i, vm in built:
        ts = tris(vm)
        lo = [1e9] * 3
        hi = [-1e9] * 3
        for (A, B, C), col, part, kind in ts:
            for P in (A, B, C):
                v = (P.x, -P.y, P.z)
                for k in range(3):
                    lo[k] = min(lo[k], v[k])
                    hi[k] = max(hi[k], v[k])
                pos += struct.pack('<3h', *[round(t * Q) for t in v])
            meta += bytes((cell(col), part, kind))
        out[i] = {
            'first': total,
            'count': len(ts),
            'parts': {str(p): [round(v[0], 3), round(-v[1], 3), round(v[2], 3)] for p, v in sorted(vm.pivots.items())},
            'size': [round(hi[0] - lo[0], 2), round(hi[1] - lo[1], 2), round(hi[2], 2)],
        }
        total += len(ts)
        sheet.append((i, vm, hi[0] - lo[0]))
        print(f'{i:12s} {len(ts):5d} tris  parts {sorted(vm.pivots)}')
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'vehicles.bin'), 'wb') as f:
        f.write(pos)
        f.write(meta)
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'vehicles.json'), 'w') as f:
        json.dump({'version': 1, 'scale': Q, 'tris': total, 'models': out}, f, separators=(',', ':'))
    print(f'vehicles: {len(out)} models, {total} triangles, {len(pos) + len(meta)} bytes')
    if SHEET:
        render_sheet(sheet)


PAINTS = ['car_red', 'car_blue', 'car_white', 'car_black', 'car_silver', 'car_yellow', 'car_green', 'car_orange', 'car_teal', 'car_maroon', 'car_grey', 'car_beige']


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
    small = [it for it in items if it[2] < 14]
    cols = 6
    cellw = 7.5
    rows_n = math.ceil(len(small) / cols)
    for n, (i, vm, L) in enumerate(small):
        cx = (n % cols) * cellw
        cy = -(n // cols) * cellw
        s = min(1.0, 6.2 / max(L, 0.1))
        ob = to_lp(vm, PAINTS[n % len(PAINTS)]).obj(i)
        ob.scale = (s, s, s)
        ob.location = (cx, cy + 0.8, 0)
        ob.rotation_euler = (0, 0, math.radians(-35))
        label(i + ('' if s == 1 else f' (x{s:.2f})'), cx, cy - 2.9, 0.6)
    w = cols * cellw
    h = rows_n * cellw
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    t = math.radians(50)
    cam.data.ortho_scale = w * 1.02
    cx, cy = (cols - 1) * cellw / 2, -(rows_n - 1) * cellw / 2
    D = 300
    cam.location = (cx, cy - D * math.sin(t), D * math.cos(t))
    cam.rotation_euler = (t, 0, 0)
    cam.data.clip_end = 2000
    fl = lp.Mesh()
    fl.flat([(cx - w, cy - h), (cx + w, cy - h), (cx + w, cy + h), (cx - w, cy + h)], -0.01, 'sidewalk')
    fl.obj('floor')
    outp = os.path.join(lp.ROOT, 'docs', 'review', 'overhaul', 'lowpoly6', 'sheet_vehicles.png')
    os.makedirs(os.path.dirname(outp), exist_ok=True)
    lp.render(outp, 2000, int(2000 * (h * math.cos(t) + 6) / (w * 1.02)))


main()
