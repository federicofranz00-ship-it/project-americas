"""Beach, waterfront, docks and the edges of the map (phase 5.2)."""
import math
from common import *


def lifeguard_tower(seed=0):
    """A raised hut on stilts with a ramp, painted in bright stripes."""
    m = Mesh()
    c = pick(['canvas_coral', 'stucco_mint', 'prop_yellow', 'stucco_sky', 'stucco_pink'], seed)
    for x in (-1.0, 1.0):
        for y in (-1.0, 1.0):
            m.box(x, y, 0, 0.18, 0.18, 2.0, 'wood')
    m.box(0, 0, 2.0, 3.0, 3.0, 0.15, 'wood')
    m.box(-0.2, 0, 2.15, 2.0, 2.2, 1.9, c)
    m.box(0.81, 0, 2.9, 0.02, 1.6, 0.8, 'glass_dark')
    for k in range(3):
        m.box(-0.2, -1.11, 2.3 + k * 0.6, 2.0, 0.02, 0.25, 'trim_white')
    m.face([(-1.4, -1.4, 4.05), (1.0, -1.4, 4.05), (-0.2, 0, 4.9)], c)
    m.face([(1.0, -1.4, 4.05), (1.0, 1.4, 4.05), (-0.2, 0, 4.9)], 'trim_white')
    m.face([(1.0, 1.4, 4.05), (-1.4, 1.4, 4.05), (-0.2, 0, 4.9)], c)
    m.face([(-1.4, 1.4, 4.05), (-1.4, -1.4, 4.05), (-0.2, 0, 4.9)], 'trim_white')
    m.face([(1.5, -0.5, 2.1), (1.5, 0.5, 2.1), (4.0, 0.5, 0.05), (4.0, -0.5, 0.05)], 'wood')
    m.cyl(-1.3, 1.3, 2.0, 5.6, 0.04, 'metal', n=4)
    m.box(-1.3, 1.6, 5.0, 0.02, 0.6, 0.4, 'mark_red')
    return m


def beach_chairs(seed=0):
    m = Mesh()
    for k, y in enumerate((-0.9, 0, 0.9)):
        c = pick(['canvas_blue', 'canvas_coral', 'prop_yellow', 'umbrella_teal', 'canvas_white'], seed, k)
        m.face([(0.4, y - 0.3, 0.25), (0.4, y + 0.3, 0.25), (-0.4, y + 0.3, 0.2), (-0.4, y - 0.3, 0.2)], c)
        m.face([(-0.4, y - 0.3, 0.2), (-0.4, y + 0.3, 0.2), (-0.65, y + 0.3, 0.8), (-0.65, y - 0.3, 0.8)], c)
        for s in (-1, 1):
            tube(m, (0.4, y + s * 0.3, 0), (-0.6, y + s * 0.3, 0.8), 0.02, 'metal', 3)
    if hsh(seed, 'u') < 0.7:
        _u = Mesh()
        _u.cyl(0.9, 0, 0, 2.3, 0.03, 'metal', n=4)
        for k in range(8):
            a0, a1 = 2 * math.pi * k / 8, 2 * math.pi * (k + 1) / 8
            c = pick(['canvas_coral', 'umbrella_teal', 'canvas_blue'], seed, 'u') if k % 2 else 'canvas_white'
            _u.face([(0.9, 0, 2.5), (0.9 + 1.4 * math.cos(a0), 1.4 * math.sin(a0), 2.0), (0.9 + 1.4 * math.cos(a1), 1.4 * math.sin(a1), 2.0)], c)
        m.merge(_u)
    return m


def beach_cabana(seed=0):
    m = Mesh()
    c = pick(['canvas_coral', 'canvas_blue', 'umbrella_teal', 'prop_yellow'], seed)
    for y in (-1.3, 1.3):
        for x in (-1.3, 1.3):
            m.box(x, y, 0, 0.08, 0.08, 2.2, 'trim_white')
    for k in range(6):
        y = -1.3 + k * 2.6 / 6
        m.face([(-1.4, y, 2.2), (1.4, y, 2.2), (1.4, y + 2.6 / 6, 2.2), (-1.4, y + 2.6 / 6, 2.2)], c if k % 2 else 'canvas_white')
    m.face([(-1.3, -1.3, 0.2), (-1.3, 1.3, 0.2), (-1.3, 1.3, 2.2), (-1.3, -1.3, 2.2)], c)
    for y in (-1.3, 1.3):
        m.face([(-1.3, y, 0.2), (-0.2, y, 0.2), (-0.5, y, 2.2), (-1.3, y, 2.2)], c)
    for y in (-0.6, 0.6):
        m.box(0.2, y, 0, 1.6, 0.7, 0.3, 'cushion')
    return m


def beach_kiosk(seed=0):
    m = Mesh()
    c = pick(['stucco_mint', 'stucco_pink', 'stucco_sky', 'stucco_butter'], seed)
    m.box(0, 0, 0, 4.0, 3.0, 2.6, c)
    m.box(1.51, 0, 0.9, 0.02, 2.6, 1.0, 'shop_lit')
    m.box(1.9, 0, 0.9, 0.8, 2.8, 0.06, 'wood')
    for k in range(6):
        y = -1.5 + k * 0.5
        m.face([(1.5, y, 2.4), (1.5, y + 0.5, 2.4), (2.4, y + 0.5, 2.0), (2.4, y, 2.0)], 'canvas_red' if k % 2 else 'canvas_white')
    m.face([(-2.3, -1.8, 2.6), (2.3, -1.8, 2.6), (2.0, 0, 3.6), (-2.0, 0, 3.6)], 'roof_light')
    m.face([(2.3, 1.8, 2.6), (-2.3, 1.8, 2.6), (-2.0, 0, 3.6), (2.0, 0, 3.6)], 'roof_mid')
    m.box(1.53, 0, 2.7, 0.04, 2.2, 0.5, 'sign_white')
    return m


def beach_shower(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.2, 1.2, 0.08, 'wood')
    m.cyl(0, 0, 0.08, 2.4, 0.06, 'metal', n=6)
    tube(m, (0, 0, 2.35), (0.45, 0, 2.35), 0.04, 'metal', 4)
    m.cyl(0.45, 0, 2.2, 2.3, 0.12, 'metal', n=6, top='metal')
    return m


def volleyball(seed=0):
    """A sand court: lines, two posts and a net across the middle (16 m)."""
    m = Mesh()
    L, W = 16, 8
    for x in (-L / 2, L / 2):
        m.box(x, 0, 0.01, 0.06, W, 0.01, 'mark_white')
    for y in (-W / 2, W / 2):
        m.box(0, y, 0.01, L, 0.06, 0.01, 'mark_white')
    for y in (-W / 2 - 0.5, W / 2 + 0.5):
        m.cyl(0, y, 0, 2.5, 0.06, 'metal', n=4)
    m.face([(0, -W / 2 - 0.5, 1.5), (0, W / 2 + 0.5, 1.5), (0, W / 2 + 0.5, 2.43), (0, -W / 2 - 0.5, 2.43)], 'black')
    m.box(0, 0, 2.38, 0.03, W + 1, 0.06, 'prop_white')
    return m


def buoy(seed=0):
    m = Mesh()
    c = pick(['prop_orange', 'mark_red', 'prop_white', 'prop_yellow'], seed)
    m.cyl(0, 0, -0.2, 0.35, 0.4, c, n=8, r1=0.25, top=c)
    m.cyl(0, 0, 0.35, 0.45, 0.25, 'trim_white', n=8, top='trim_white')
    return m


def channel_marker(seed=0):
    m = Mesh()
    c = pick(['mark_red', 'prop_green'], seed)
    m.cyl(0, 0, -0.5, 4.5, 0.18, 'wood_dark', n=6)
    m.box(0, 0, 3.4, 0.05, 1.0, 0.9, c)
    m.cyl(0, 0, 4.5, 4.7, 0.12, 'signal_red' if c == 'mark_red' else 'signal_green', n=4, top='signal_red' if c == 'mark_red' else 'signal_green')
    return m


def piling(seed=0):
    m = Mesh()
    m.cyl(0, 0, -0.5, 1.4 + 0.4 * hsh(seed), 0.17, 'wood_dark', n=6, top='wood')
    if hsh(seed, 'r') < 0.4:
        m.cyl(0, 0, 1.0, 1.08, 0.18, 'trim_white', n=6)
    return m


def boat_lift(seed=0):
    m = Mesh()
    for x in (-1.8, 1.8):
        for y in (-1.4, 1.4):
            m.cyl(x, y, -0.5, 2.8, 0.14, 'wood_dark', n=6, top='wood')
    for y in (-1.4, 1.4):
        m.box(0, y, 2.6, 4.0, 0.2, 0.2, 'metal')
    for x in (-1.2, 1.2):
        m.box(x, 0, 0.6, 0.15, 2.8, 0.15, 'metal')
    m.box(0, 0, 2.9, 4.2, 3.2, 0.04, 'canvas_white')
    return m


def pier_end(seed=0):
    """The T at the end of a fishing pier: a deck on pilings, rails, a shelter."""
    m = Mesh()
    m.box(0, 0, 0.6, 10, 6, 0.2, 'wood')
    for x in (-4.6, -1.5, 1.5, 4.6):
        for y in (-2.7, 2.7):
            m.cyl(x, y, -1.0, 0.6, 0.18, 'wood_dark', n=6)
    fence_run(m, [(-5, -3), (5, -3), (5, 3), (-5, 3)], 1.0, 'wood', 'wood_dark', 1.6)
    for x in (-1.2, 1.2):
        for y in (-1.2, 1.2):
            m.box(x, y, 0.8, 0.12, 0.12, 2.4, 'wood')
    m.face([(-1.6, -1.6, 3.2), (1.6, -1.6, 3.2), (0, 0, 4.0)], 'roof_mid')
    m.face([(1.6, -1.6, 3.2), (1.6, 1.6, 3.2), (0, 0, 4.0)], 'roof_light')
    m.face([(1.6, 1.6, 3.2), (-1.6, 1.6, 3.2), (0, 0, 4.0)], 'roof_mid')
    m.face([(-1.6, 1.6, 3.2), (-1.6, -1.6, 3.2), (0, 0, 4.0)], 'roof_light')
    m.box(0, 0, 0.8, 1.8, 0.5, 0.45, 'wood_dark')
    return m


def fuel_dock(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.0, 0.6, 1.4, 'prop_white')
    m.box(0, 0, 1.4, 1.1, 0.7, 0.15, 'mark_red')
    m.box(0.31, 0, 0.8, 0.02, 0.4, 0.3, 'screen')
    tube(m, (0.3, 0.2, 1.0), (0.9, 0.6, 0.3), 0.03, 'black', 3)
    return m


def lighthouse(seed=0):
    """A banded lighthouse ~24 m, a lamp room and gallery at the top."""
    m = Mesh()
    m.box(0, 0, 0, 7, 7, 0.6, 'concrete')
    for k in range(6):
        z0, z1 = 0.6 + k * 3.4, 0.6 + (k + 1) * 3.4
        r0, r1 = 2.6 - 0.12 * k, 2.6 - 0.12 * (k + 1)
        m.cyl(0, 0, z0, z1, r0, 'mark_red' if k % 2 else 'prop_white', n=10, r1=r1)
    z = 0.6 + 6 * 3.4
    m.cyl(0, 0, z, z + 0.3, 2.4, 'prop_dark', n=10, top='prop_dark')
    m.cyl(0, 0, z + 0.3, z + 2.3, 1.3, 'lamp_warm', n=8)
    m.cyl(0, 0, z + 2.3, z + 3.3, 1.5, 'prop_dark', n=8, r1=0.1)
    ring(m, 0, 0, z + 0.3, z + 1.2, 2.3, 2.25, 'metal_dark', n=10)
    m.box(2.0, 0, 0.6, 1.5, 2.0, 2.2, 'prop_white', top='roof_mid')
    m.box(2.76, 0, 0.6, 0.02, 0.9, 1.9, 'door_red')
    return m


def stilt_cabin(seed=0):
    m = Mesh()
    for x in (-2.8, 0, 2.8):
        for y in (-2.0, 2.0):
            m.cyl(x, y, -0.5, 2.2, 0.15, 'wood_dark', n=5)
    m.box(0, 0, 2.2, 7, 5, 0.2, 'wood')
    m.box(-0.5, 0, 2.4, 5, 4, 2.6, pick(['wood', 'cladding_green', 'stucco_sky'], seed))
    m.box(2.01, 0, 3.0, 0.02, 1.0, 1.0, 'glass_dark')
    m.face([(-3.3, -2.4, 5.0), (2.3, -2.4, 5.0), (2.3, 0, 6.3), (-3.3, 0, 6.3)], 'metal')
    m.face([(2.3, 2.4, 5.0), (-3.3, 2.4, 5.0), (-3.3, 0, 6.3), (2.3, 0, 6.3)], 'metal')
    fence_run(m, [(2.2, -2.4), (3.4, -2.4), (3.4, 2.4), (2.2, 2.4)], 0.9, 'wood', 'wood', 1.2)
    return m


def swamp_shack(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 8, 5, 0.6, 'wood_dark')
    m.box(-1, 0, 0.6, 5.5, 4.4, 2.6, pick(['wood', 'rust', 'wood_dark'], seed))
    m.face([(-4, -2.6, 3.2), (2, -2.6, 3.2), (2, 0, 4.2), (-4, 0, 4.2)], 'rust')
    m.face([(2, 2.6, 3.2), (-4, 2.6, 3.2), (-4, 0, 4.2), (2, 0, 4.2)], 'metal')
    m.box(1.76, 0.8, 1.2, 0.02, 1.0, 0.9, 'window_warm')
    m.face([(1.8, -2.5, 3.0), (4, -2.5, 2.4), (4, 2.5, 2.4), (1.8, 2.5, 3.0)], 'metal')
    for y in (-2.3, 2.3):
        m.box(3.9, y, 0.6, 0.12, 0.12, 1.8, 'wood')
    m.cyl(3, -1.5, 0.6, 1.3, 0.3, 'rust', n=6, top='black')
    return m


def stadium(seed=0):
    """A stadium bowl and roof ring (186 x 105 m oval): stands slope down to the pitch."""
    m = Mesh()
    a, b = 93.0, 52.5
    n = 32
    P = lambda k, s, z: (a * s * math.cos(2 * math.pi * k / n), b * s * math.sin(2 * math.pi * k / n), z)
    for k in range(n):
        j = (k + 1) % n
        m.face([P(k, 1, 0), P(j, 1, 0), P(j, 1, 26), P(k, 1, 26)], 'concrete' if k % 2 else 'stucco_white')
        m.face([P(k, 1, 26), P(j, 1, 26), P(j, 0.74, 24), P(k, 0.74, 24)], 'roof_light')
        m.face([P(k, 0.94, 22), P(j, 0.94, 22), P(j, 0.66, 2), P(k, 0.66, 2)], 'canvas_blue' if (k // 2) % 2 else 'prop_dark')
        m.face([P(k, 0.74, 24), P(j, 0.74, 24), P(j, 0.74, 21), P(k, 0.74, 21)], 'prop_dark')
        m.face([P(k, 0.66, 2), P(j, 0.66, 2), P(j, 0.66, 0), P(k, 0.66, 0)], 'concrete')
        if k % 4 == 0:
            m.cyl(*P(k, 0.76, 0)[:2], 24, 34, 0.4, 'metal', n=4)
            m.box(*P(k, 0.76, 0)[:2], 33, 3, 3, 1.2, 'lamp_white')
    m.face([P(k, 0.66, 0.05) for k in range(n)], 'grass')
    m.box(0, 0, 0.06, 105, 68, 0.02, 'grass_dark')
    for x in (-52.5, 0, 52.5):
        m.box(x, 0, 0.08, 0.25, 68, 0.01, 'mark_white')
    return m


KINDS = {
    'lifeguard_tower': (lifeguard_tower, 3), 'extra:beach_chairs': (beach_chairs, 3), 'extra:beach_cabana': (beach_cabana, 3),
    'extra:beach_kiosk': (beach_kiosk, 2), 'extra:beach_shower': (beach_shower, 1), 'extra:volleyball': (volleyball, 1),
    'extra:buoy': (buoy, 3), 'extra:channel_marker': (channel_marker, 2), 'extra:piling': (piling, 3), 'extra:boat_lift': (boat_lift, 1),
    'extra:pier_end': (pier_end, 1), 'extra:fuel_dock': (fuel_dock, 1), 'extra:lighthouse': (lighthouse, 1),
    'extra:stilt_cabin': (stilt_cabin, 2), 'extra:swamp_shack': (swamp_shack, 1), 'extra:stadium': (stadium, 1),
}
