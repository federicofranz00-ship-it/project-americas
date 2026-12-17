"""Parked vehicles, boats and aircraft that the map places as props (phase 5; drivable cars are phase 6).
Lengths follow the 2D sprite widths; everything points along +X."""
import math
from common import *
import kit


def car(seed=0):
    return kit.car(seed, PAINT[seed % len(PAINT)])


def police(seed=0):
    m = kit.car(seed, 'car_white')
    m.box(0, 0, 0.55, 2.4, 1.82, 0.35, 'police_blue')
    m.box(-0.2, 0, 1.45, 0.3, 1.1, 0.12, 'signal_red')
    m.box(-0.2, 0.3, 1.45, 0.3, 0.5, 0.13, 'canvas_blue')
    return m


def suv(seed=0, paint=None, police_=False):
    m = Mesh()
    paint = paint or pick(PAINT, seed)
    L, W = 4.9, 1.95
    m.box(0, 0, 0.35, L, W, 0.85, paint)
    m.box(-0.35, 0, 1.2, 3.4, W - 0.15, 0.6, 'car_glass')
    m.box(-0.35, 0, 1.8, 3.4, W - 0.15, 0.1, paint)
    m.box(1.4, 0, 1.2, 0.3, W - 0.2, 0.55, paint)
    for x in (-1.55, 1.55):
        for s in (-1, 1):
            wheel(m, x, s * W / 2, 0.38, 0.26)
    for s in (-1, 1):
        m.box(L / 2 + 0.01, s * 0.65, 0.8, 0.02, 0.3, 0.15, 'headlight')
        m.box(-L / 2 - 0.01, s * 0.7, 0.85, 0.02, 0.25, 0.2, 'taillight')
    if police_:
        m.box(0, 0, 0.6, 2.6, W + 0.02, 0.3, 'police_blue')
        m.box(-0.2, 0, 1.9, 0.3, 1.2, 0.12, 'signal_red')
        m.box(-0.2, 0.3, 1.9, 0.3, 0.6, 0.13, 'canvas_blue')
    return m


def van(seed=0, paint=None):
    m = Mesh()
    paint = paint or pick(['car_white', 'car_white', 'car_silver', 'prop_dark', 'car_beige'], seed)
    L, W = 5.6, 2.0
    m.box(-0.4, 0, 0.35, L - 0.8, W, 2.2, paint, top='roof_light')
    m.face([(L / 2 - 0.8, -W / 2, 2.55), (L / 2 - 0.8, W / 2, 2.55), (L / 2, W / 2, 1.3), (L / 2, -W / 2, 1.3)], 'car_glass')
    m.box(L / 2 - 0.4, 0, 0.35, 0.8, W, 0.95, paint)
    for s in (-1, 1):
        m.face([(L / 2 - 0.8, s * W / 2, 1.3), (L / 2, s * W / 2, 1.3), (L / 2 - 0.8, s * W / 2, 2.55)], paint)
        m.box(L / 2 - 1.1, s * (W / 2 + 0.01), 1.4, 0.6, 0.02, 0.6, 'car_glass')
    for x in (-1.9, 1.8):
        for s in (-1, 1):
            wheel(m, x, s * W / 2, 0.36, 0.25)
    return m


def delivery_van(seed=0):
    m = van(seed, pick(['car_white', 'prop_yellow', 'car_maroon', 'car_white'], seed))
    m.box(-0.5, 1.01, 1.4, 2.4, 0.02, 0.6, pick(['canvas_blue', 'canvas_red', 'prop_orange'], seed, 'l'))
    return m


def armored_van(seed=0):
    m = Mesh()
    L, W = 6.5, 2.3
    truck(m, L, W, 2.0, 'prop_grey', 'prop_grey', 2.6, 2.5, body='box', wheel_r=0.5)
    m.box(-0.8, W / 2 + 0.06, 1.2, 1.8, 0.02, 0.6, 'prop_dark')
    return m


def box_truck(seed=0):
    m = Mesh()
    body = pick(['prop_white', 'prop_white', 'cladding_cream', 'prop_yellow', 'canvas_red'], seed)
    truck(m, 8, 2.4, 2.0, body, pick(['car_white', 'car_red', 'car_blue', 'car_white'], seed, 'c'), 3.4, 2.6)
    return m


def food_truck(seed=0):
    m = Mesh()
    c = pick(['prop_yellow', 'canvas_coral', 'umbrella_teal', 'canvas_red'], seed)
    truck(m, 6, 2.3, 1.8, c, c, 2.9, 2.5)
    m.box(-0.8, 1.19, 1.2, 2.4, 0.02, 1.0, 'shop_lit')
    m.face([(-2.1, 1.2, 2.3), (0.5, 1.2, 2.3), (0.5, 2.1, 2.0), (-2.1, 2.1, 2.0)], 'canvas_white')
    m.box(-0.8, 1.25, 2.4, 2.0, 0.04, 0.45, 'sign_white')
    return m


def trailer(seed=0):
    """A semi trailer parked without a tractor, 13.6 m, landing legs down."""
    m = Mesh()
    c = pick(['prop_white', 'prop_white', 'metal', 'canvas_red', 'canvas_blue'], seed)
    L, W = 13.6, 2.5
    m.box(0, 0, 1.2, L, W, 2.8, c, top='roof_light')
    m.box(-L / 2 - 0.01, 0, 1.25, 0.02, W - 0.1, 2.7, 'metal')
    for k in range(13):
        m.box(-L / 2 + 0.6 + k * 1.03, W / 2 + 0.01, 1.25, 0.04, 0.02, 2.7, 'metal')
    for x in (-L / 2 + 1.2, -L / 2 + 2.6):
        for s in (-1, 1):
            wheel(m, x, s * (W / 2 - 0.15), 0.5, 0.35)
    for s in (-1, 1):
        m.box(L / 2 - 2.5, s * 0.9, 0, 0.15, 0.15, 1.2, 'metal_dark')
    return m


def tanker_truck(seed=0):
    m = Mesh()
    truck(m, 14, 2.5, 2.4, pick(['metal', 'prop_white'], seed), pick(['car_red', 'car_white', 'car_blue'], seed, 'c'), body='tank',
          axles=[5.6, -3.6, -5.2])
    return m


def airport_fuel_truck(seed=0):
    m = Mesh()
    truck(m, 11, 2.5, 2.2, 'prop_white', 'prop_yellow', body='tank', axles=[4.0, -2.5, -4.0])
    return m


def rv(seed=0):
    m = Mesh()
    L, W = 10, 2.5
    m.box(0, 0, 0.5, L, W, 2.9, pick(['prop_white', 'cladding_cream'], seed), top='roof_light')
    m.box(L / 2 + 0.01, 0, 1.6, 0.02, W - 0.3, 1.0, 'car_glass')
    for s in (-1, 1):
        m.box(0, s * (W / 2 + 0.01), 1.0, L - 1, 0.02, 0.35, pick(['canvas_blue', 'bag_brown', 'canvas_red'], seed, 'st'))
        for x in (-2.5, 0.5, 2.5):
            m.box(x, s * (W / 2 + 0.01), 1.9, 1.0, 0.02, 0.7, 'car_glass')
        wheel(m, 3.4, s * (W / 2 - 0.1), 0.5, 0.3)
        wheel(m, -2.8, s * (W / 2 - 0.1), 0.5, 0.3)
    m.box(-1, 0, 3.4, 1.2, 1.0, 0.3, 'metal')
    return m


def baggage_train(seed=0):
    m = Mesh()
    m.box(5.5, 0, 0.3, 2.2, 1.4, 0.9, 'prop_yellow')
    m.box(5.2, 0, 1.2, 1.0, 1.2, 0.8, 'glass_light')
    for k in range(3):
        x = 2.5 - k * 3.2
        m.box(x, 0, 0.4, 2.6, 1.5, 0.15, 'metal')
        for j in range(2):
            m.box(x - 0.6 + j * 1.2, 0, 0.55, 1.0, 1.3, 0.8, pick(['bag_brown', 'canvas_blue', 'prop_dark', 'canvas_red', 'prop_grey'], seed, k, j))
        for s in (-1, 1):
            wheel(m, x + 0.9, s * 0.65, 0.22, 0.15, 6)
            wheel(m, x - 0.9, s * 0.65, 0.22, 0.15, 6)
    for s in (-1, 1):
        wheel(m, 5.9, s * 0.65, 0.3, 0.2, 6)
        wheel(m, 4.9, s * 0.65, 0.3, 0.2, 6)
    return m


def _plane(L, span, h, tail, engines, livery):
    m = Mesh()
    r = h / 2
    z = 1.6 + r
    n = 8
    # fuselage: an octagon tube, tapered at nose and tail
    xs = [L / 2, L / 2 - 1.5, L / 2 - 4, -L / 2 + 6, -L / 2 + 1]
    rs = [0.25 * r, 0.8 * r, r, r, 0.35 * r]
    zs = [z - 0.2 * r, z - 0.05 * r, z, z, z + 0.5 * r]
    rings = [[(x, rr * math.cos(2 * math.pi * k / n), zz + rr * math.sin(2 * math.pi * k / n)) for k in range(n)] for x, rr, zz in zip(xs, rs, zs)]
    for i in range(len(rings) - 1):
        for k in range(n):
            j = (k + 1) % n
            col = livery if (k in (6, 7, 0) and 0 < i < 3) else 'prop_white'
            m.face([rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]], col)
    m.face(rings[0], 'prop_white')
    m.face(rings[-1][::-1], 'prop_white')
    m.box(L / 2 - 1.6, 0, z + 0.25 * r, 0.6, 0.9 * r * 1.6, 0.3, 'car_glass')
    for k in range(int(L / 1.6)):
        x = L / 2 - 5 - k * 1.2
        if x < -L / 2 + 7:
            break
        for s in (-1, 1):
            m.box(x, s * (r + 0.005), z + 0.2 * r, 0.3, 0.02, 0.25, 'glass_dark')
    # wings, swept back
    wx = -0.05 * L
    for s in (-1, 1):
        m.face([(wx + 2.5, s * r * 0.8, z - 0.5 * r), (wx - 1.5, s * r * 0.8, z - 0.5 * r), (wx - 5.5, s * span / 2, z - 0.1 * r), (wx - 4.2, s * span / 2, z - 0.1 * r)], 'prop_grey')
        m.face([(-L / 2 + 3.2, s * 0.3, z + 0.3 * r), (-L / 2 + 1.0, s * 0.3, z + 0.3 * r), (-L / 2 + 0.2, s * span * 0.18, z + 0.4 * r), (-L / 2 + 1.2, s * span * 0.18, z + 0.4 * r)], 'prop_grey')
        for e in range(engines):
            ey = s * span * (0.2 + 0.15 * e)
            ex = wx + 2.0 - abs(ey) * 0.3
            tube(m, (ex + 1.0, ey, z - 0.95 * r), (ex - 2.0, ey, z - 0.95 * r), r * 0.45 + 0.1, 'prop_grey' if e % 2 else livery, 8, caps=True)
    # tail fin
    m.face([(-L / 2 + 5, 0, z + r * 0.8), (-L / 2 + 1.2, 0, z + r * 0.8), (-L / 2 + 0.2, 0, z + r * 0.8 + tail), (-L / 2 + 2.2, 0, z + r * 0.8 + tail)], livery)
    # landing gear
    for x, ys in ((L / 2 - 3, [0]), (wx - 1.5, [-r * 1.1, r * 1.1])):
        for y in ys:
            m.box(x, y, 0.6, 0.2, 0.2, 1.0 + r * 0.4, 'metal_dark')
            wheel(m, x, y + 0.2 if y >= 0 else y - 0.2, 0.55, 0.3, 6)
    return m


def airliner(seed=0):
    return _plane(38, 34, 3.9, 7.5, 1, pick(['navy', 'canvas_blue', 'mark_red'], seed))


def regional_jet(seed=0):
    return _plane(27, 24, 2.8, 5.0, 1, pick(['umbrella_teal', 'canvas_coral', 'navy'], seed))


# --- boats --------------------------------------------------------------------------------------

def speedboat(seed=0):
    m = Mesh()
    c = pick(['prop_white', 'prop_white', 'navy', 'canvas_red'], seed)
    hull(m, 7, 2.4, 1.0, c, 'prop_white', 0.3, -0.4)
    m.box(0.6, 0, 0.6, 0.06, 1.8, 0.5, 'glass_light')
    m.box(-0.4, 0, 0.6, 1.4, 1.8, 0.35, 'cushion')
    m.box(-3.2, 0, -0.1, 0.5, 0.5, 0.9, 'prop_dark')
    return m


def jetski(seed=0):
    m = Mesh()
    c = pick(['prop_yellow', 'canvas_red', 'umbrella_teal', 'navy'], seed)
    hull(m, 3.0, 1.1, 0.6, 'prop_white', c, 0.35, -0.2)
    m.box(-0.3, 0, 0.4, 1.2, 0.45, 0.25, 'black')
    m.box(0.45, 0, 0.4, 0.3, 0.6, 0.35, c)
    return m


def yacht(seed=0):
    m = Mesh()
    hull(m, 16, 4.6, 1.8, 'prop_white', 'wood', 0.28, -0.6)
    m.box(-0.8, 0, 1.2, 8, 3.6, 1.6, 'prop_white', top='prop_white')
    m.box(-0.4, 0, 1.6, 7.2, 3.62, 0.7, 'glass_dark')
    m.box(-1.6, 0, 2.8, 5, 3.0, 1.2, 'prop_white', top='prop_white')
    m.box(-1.2, 0, 3.05, 4.2, 3.02, 0.55, 'glass_dark')
    m.cyl(-2.0, 0, 4.0, 5.2, 0.08, 'metal', n=4)
    m.box(-6.5, 0, 1.2, 1.5, 3.4, 0.1, 'cushion')
    return m


def fishing(seed=0):
    m = Mesh()
    hull(m, 9, 3.0, 1.4, pick(['prop_white', 'umbrella_teal', 'prop_blue'], seed), 'metal', 0.3, -0.5)
    m.box(1.2, 0, 0.9, 2.2, 2.0, 1.8, 'prop_white', top='roof_light')
    m.box(2.31, 0, 1.9, 0.02, 1.8, 0.6, 'glass_dark')
    m.cyl(-0.5, 0, 0.9, 6.0, 0.08, 'metal', n=4)
    tube(m, (-0.5, 0, 5.5), (-3.5, 0, 2.2), 0.04, 'metal', 3)
    tube(m, (-0.5, 0, 5.5), (2.0, 1.5, 3.0), 0.03, 'metal', 3)
    return m


def tug(seed=0):
    m = Mesh()
    hull(m, 12, 4.6, 2.2, 'mark_red', 'black', 0.25, -0.9)
    m.box(1.2, 0, 1.3, 4, 3.4, 2.2, 'prop_white', top='prop_white')
    m.box(1.8, 0, 3.5, 2.4, 2.8, 1.6, 'prop_white', top='prop_dark')
    m.box(1.8, 0, 4.1, 2.42, 2.82, 0.6, 'glass_dark')
    m.cyl(0, 0, 3.5, 6.0, 0.4, 'prop_dark', n=8, top='black')
    for s in (-1, 1):
        for k in range(5):
            m.cyl(-4 + k * 2, s * 2.3, 0.3, 1.2, 0.3, 'tyre', n=5)
    return m


def ferry(seed=0):
    m = Mesh()
    hull(m, 32, 9, 2.6, 'prop_white', 'canvas_blue', 0.18, -1.2, 0.95)
    m.box(-1, 0, 1.4, 22, 7.6, 2.6, 'prop_white', top='prop_white')
    m.box(-1, 0, 2.0, 22, 7.62, 0.9, 'glass_dark')
    m.box(2, 0, 4.0, 10, 6, 2.2, 'prop_white', top='roof_light')
    m.box(2.5, 0, 4.6, 10.02, 6.02, 0.7, 'glass_dark')
    m.cyl(-3, 0, 6.2, 8.5, 0.7, 'canvas_blue', n=8, top='black')
    return m


def cargo(seed=0):
    """A small container feeder ship, ~60 m."""
    m = Mesh()
    L = 60
    hull(m, L, 12, 5.5, 'prop_dark', 'mark_red', 0.15, -3.0, 0.95)
    m.box(-L / 2 + 5, 0, 2.5, 7, 11, 9, 'prop_white', top='prop_white')
    m.box(-L / 2 + 5.5, 0, 9.0, 7.04, 11.04, 1.0, 'glass_dark')
    m.cyl(-L / 2 + 3.5, 0, 11.5, 14, 0.9, 'prop_red', n=8, top='black')
    for i in range(6):
        for j in range(4):
            for k in range(2):
                m.box(-15 + i * 6.3, -4.5 + j * 3, 2.5 + k * 2.6, 6.1, 2.44, 2.6, pick(['rust', 'prop_blue', 'prop_red', 'prop_green', 'cladding_cream', 'prop_orange'], seed, i, j, k))
    return m


def cruise_ship(seed=0):
    """A big cruise ship, 200 m, decks of balconies, a funnel; kept low-poly."""
    m = Mesh()
    L, W = 200, 30
    hull(m, L, W, 12, 'prop_white', 'canvas_blue', 0.14, -6.0, 0.95)
    m.box(-L / 2 + 6, 0, 0, 3, W * 0.9, 6, 'navy')
    for i in range(7):
        sx = L * (0.72 - 0.035 * i)
        m.box(-12 - 3 * i, 0, 6 + i * 3.2, sx, W * (0.9 - 0.02 * i), 3.2, 'prop_white', top='prop_white')
        m.box(-12 - 3 * i, 0, 6.8 + i * 3.2, sx + 0.04, W * (0.9 - 0.02 * i) + 0.04, 1.4, 'glass_dark' if i % 2 else 'umbrella_teal')
    m.box(L * 0.25, 0, 28, 14, W * 0.7, 3.4, 'prop_white', top='prop_white')
    m.box(L * 0.25 + 0.6, 0, 28.6, 14.04, W * 0.7 + 0.04, 1.8, 'glass_dark')
    m.cyl(-L * 0.25, 0, 28, 38, 5.5, 'prop_white', n=8, r1=4.6, top='black')
    m.cyl(-L * 0.25, 0, 34, 36, 5.2, 'mark_red', n=8, r1=4.9)
    for k in range(3):
        m.box(-20 + k * 16, 0, 28.4, 10, 7, 0.4, 'pool')
    for k in range(10):
        for s in (-1, 1):
            m.cyl(-60 + k * 13, s * (W / 2 - 1.5), 14, 16.8, 1.2, 'prop_orange', n=6, top='prop_orange')
    return m


def boat_console(seed=0):
    m = Mesh()
    hull(m, 7, 2.5, 0.9, pick(['prop_white', 'navy', 'umbrella_teal'], seed), 'prop_white', 0.3, -0.35)
    m.box(0.2, 0, 0.55, 0.9, 1.0, 1.0, 'prop_white')
    m.box(0.6, 0, 1.5, 0.06, 1.0, 0.45, 'glass_light')
    for s in (-1, 1):
        m.box(-0.5, s * 0.5, 0.55, 0.06, 0.06, 1.8, 'metal')
        m.box(0.6, s * 0.5, 0.55, 0.06, 0.06, 1.8, 'metal')
    m.box(0.05, 0, 2.35, 1.4, 1.3, 0.06, 'canvas_white')
    m.box(-3.1, 0, -0.1, 0.5, 0.5, 1.0, 'prop_dark')
    return m


def boat_cruiser(seed=0):
    m = Mesh()
    hull(m, 11, 3.6, 1.5, 'prop_white', 'wood', 0.3, -0.5)
    m.box(0, 0, 1.0, 5, 3.0, 1.4, 'prop_white', top='prop_white')
    m.box(0.3, 0, 1.4, 4.6, 3.02, 0.6, 'glass_dark')
    m.box(-0.4, 0, 2.4, 2.8, 2.4, 0.8, 'prop_white', top='canvas_white')
    m.box(-4, 0, 1.0, 1.8, 3.0, 0.1, 'cushion')
    return m


def boat_sail(seed=0):
    m = Mesh()
    hull(m, 9, 2.9, 1.1, pick(['prop_white', 'navy', 'prop_white'], seed), 'wood', 0.33, -0.6)
    m.box(-1.0, 0, 0.5, 3, 2.0, 0.7, 'prop_white', top='prop_white')
    m.cyl(0.8, 0, 0.5, 12.5, 0.08, 'metal', n=4)
    tube(m, (0.8, 0, 2.0), (-3.4, 0, 2.0), 0.06, 'metal', 4)
    m.face([(0.75, 0, 12.0), (0.75, 0, 2.1), (-3.3, 0, 2.1)], 'canvas_white')
    m.face([(0.85, 0, 11.0), (4.3, 0, 1.0), (0.85, 0, 2.2)], 'canvas_white')
    return m


def boat_pontoon(seed=0):
    m = Mesh()
    for s in (-1, 1):
        tube(m, (-3.3, s * 1.0, 0.1), (3.0, s * 1.0, 0.1), 0.32, 'metal', 8, caps=True)
        tube(m, (3.0, s * 1.0, 0.1), (3.5, s * 1.0, 0.3), 0.32, 'metal', 8, r1=0.1)
    m.box(0, 0, 0.42, 7, 2.5, 0.1, 'wood')
    fence_run(m, [(-3.4, -1.2), (3.2, -1.2), (3.2, 1.2), (-3.4, 1.2)], 0.8, pick(['prop_white', 'canvas_blue'], seed), 'metal', 1.6)
    for k in range(3):
        m.box(-1.8 + k * 1.4, 0.7, 0.52, 1.0, 0.6, 0.45, 'cushion')
    m.box(1.6, -0.6, 0.52, 0.6, 0.6, 1.0, 'prop_white')
    m.box(0, 0, 2.3, 4.4, 2.4, 0.05, 'canvas_white')
    for x in (-2, 2):
        for s in (-1, 1):
            m.box(x, s * 1.15, 0.52, 0.04, 0.04, 1.8, 'metal')
    return m


def kayak_single(seed=0):
    m = Mesh()
    c = pick(['prop_yellow', 'canvas_red', 'umbrella_teal', 'prop_orange'], seed)
    hull(m, 3.0, 0.65, 0.3, c, c, 0.45, 0.0, 0.5)
    m.box(0, 0, 0.3, 0.6, 0.4, 0.04, 'black')
    tube(m, (0, -0.9, 0.35), (0, 0.9, 0.35), 0.03, 'prop_dark', 3)
    return m


def airboat(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 5.5, 2.4, 0.5, 'metal')
    m.face([(2.75, -1.2, 0.5), (2.75, 1.2, 0.5), (3.2, 1.0, 0.7), (3.2, -1.0, 0.7)], 'metal')
    m.box(0.5, 0, 0.5, 1.2, 1.4, 1.6, 'prop_dark')
    m.box(0.5, 0, 2.1, 0.7, 0.7, 0.1, 'cushion')
    m.box(-1.5, 0, 0.5, 0.5, 0.5, 1.0, 'prop_dark')
    for k in range(10):
        a0, a1 = 2 * math.pi * k / 10, 2 * math.pi * (k + 1) / 10
        P = lambda a, x: (x, 1.2 * math.cos(a), 2.0 + 1.2 * math.sin(a))
        m.face([P(a0, -2.0), P(a1, -2.0), P(a1, -2.3), P(a0, -2.3)], 'canvas_blue')
    return m


KINDS = {
    'parked_car:car': (car, 8), 'parked_car:police': (police, 1), 'parked_car:policesuv': (lambda s: suv(s, 'car_white', True), 1),
    'parked_car:van': (van, 2), 'parked_car:suv': (suv, 4),
    'food_truck': (food_truck, 3), 'extra:delivery_van': (delivery_van, 3), 'extra:armored_van': (armored_van, 1),
    'extra:box_truck': (box_truck, 3), 'extra:trailer': (trailer, 4), 'extra:tanker_truck': (tanker_truck, 2),
    'extra:airport_fuel_truck': (airport_fuel_truck, 1), 'extra:rv': (rv, 2), 'extra:baggage_train': (baggage_train, 2),
    'extra:airliner': (airliner, 2), 'extra:regional_jet': (regional_jet, 2),
    'boat:speedboat': (speedboat, 3), 'boat:jetski': (jetski, 3), 'boat:yacht': (yacht, 1), 'boat:fishing': (fishing, 2),
    'boat:tug': (tug, 1), 'boat:ferry': (ferry, 1), 'boat:cargo': (cargo, 1),
    'extra:boat_console': (boat_console, 3), 'extra:boat_cruiser': (boat_cruiser, 1), 'extra:boat_sail': (boat_sail, 2),
    'extra:boat_pontoon': (boat_pontoon, 2), 'extra:kayak_single': (kayak_single, 3), 'extra:airboat': (airboat, 1),
    'extra:cruise_ship': (cruise_ship, 1),
}
