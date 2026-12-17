"""Street furniture, signs, poles, canopies, gates and utility boxes (phase 5.2)."""
import math
from common import *


def streetlight(seed=0):
    """Pole at the origin; the arm reaches out along +X (over the road)."""
    m = Mesh()
    m.cyl(0, 0, 0, 0.6, 0.2, 'prop_dark', n=6, top='prop_dark')
    m.cyl(0, 0, 0.6, 8.0, 0.12, 'prop_grey', n=6, r1=0.08)
    tube(m, (0, 0, 7.6), (2.2, 0, 8.0), 0.06, 'prop_grey', 4)
    tube(m, (2.2, 0, 8.0), (3.2, 0, 7.95), 0.06, 'prop_grey', 4)
    m.box(3.3, 0, 7.75, 0.95, 0.38, 0.22, 'prop_dark')
    m.box(3.3, 0, 7.72, 0.75, 0.28, 0.04, 'lamp_warm', top='prop_dark')
    return m


def parking_light(seed=0):
    """A car park pole with two box heads back to back."""
    m = Mesh()
    m.cyl(0, 0, 0, 0.5, 0.25, 'concrete', n=8, top='concrete')
    m.cyl(0, 0, 0.5, 6.4, 0.09, 'prop_grey', n=6)
    for s in (-1, 1):
        m.box(s * 0.55, 0, 6.2, 0.7, 0.45, 0.2, 'prop_dark')
        m.box(s * 0.55, 0, 6.17, 0.55, 0.35, 0.04, 'lamp_white', top='prop_dark')
    return m


def traffic_light(seed=0):
    """Mast at the origin; arm and signal heads over the road along +X."""
    m = Mesh()
    m.cyl(0, 0, 0, 6.2, 0.15, 'prop_dark', n=6)
    tube(m, (0, 0, 5.9), (5.2, 0, 5.9), 0.08, 'prop_dark', 4)
    tube(m, (0, 0, 5.0), (1.6, 0, 5.85), 0.04, 'prop_dark', 3)
    for x in (2.8, 4.9):
        m.box(x, 0, 4.85, 0.32, 0.36, 1.0, 'prop_dark')
        m.box(x + 0.17, 0, 4.85, 0.02, 0.5, 1.0, 'black')
        for i, c in enumerate(['signal_green', 'signal_amber', 'signal_red']):
            m.box(x - 0.17, 0, 4.95 + i * 0.3, 0.03, 0.2, 0.2, c)
    # a pedestrian signal and a push button on the mast
    m.box(0.2, 0, 2.6, 0.25, 0.3, 0.4, 'prop_dark')
    m.box(0.33, 0, 2.65, 0.02, 0.2, 0.15, 'lamp_white')
    return m


def power_pole(seed=0):
    """A wooden utility pole, crossarm across the line (the line runs along +X)."""
    m = Mesh()
    m.cyl(0, 0, 0, 9.4, 0.15, 'wood', n=6, r1=0.11)
    m.box(0, 0, 8.6, 0.14, 2.0, 0.14, 'wood')
    for y in (-0.85, 0, 0.85):
        z = 8.74 if y else 9.4
        m.cyl(0, y, z, z + 0.2, 0.05, 'prop_white', n=4)
    if hsh(seed, 't') < 0.45:
        m.cyl(-0.4, 0, 6.6, 7.6, 0.3, 'metal', n=8, top='metal_dark', bottom=True)
    tube(m, (0, 0, 8.0), (0, 0.9, 8.6), 0.03, 'wood', 3)
    return m


def stop_sign(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, 2.3, 0.04, 'metal', n=4)
    pts = [(0.06, 0.36 * math.cos(math.pi / 8 + k * math.pi / 4), 2.05 + 0.36 * math.sin(math.pi / 8 + k * math.pi / 4)) for k in range(8)]
    m.face(pts, 'mark_red')
    m.face([(0.07, p[1] * 0.75, 2.05 + (p[2] - 2.05) * 0.75) for p in pts][::-1], 'mark_white')
    m.face([(0.075, p[1] * 0.62, 2.05 + (p[2] - 2.05) * 0.62) for p in pts], 'mark_red')
    m.face([(0.04, p[1], p[2]) for p in pts][::-1], 'metal')
    return m


def hydrant(seed=0):
    m = Mesh()
    c = pick(['prop_red', 'prop_yellow', 'prop_red'], seed)
    m.cyl(0, 0, 0, 0.08, 0.2, c, n=6, top=c)
    m.cyl(0, 0, 0.08, 0.6, 0.14, c, n=6, top=c)
    m.cyl(0, 0, 0.6, 0.8, 0.12, c, n=6, r1=0.04)
    m.box(0, 0, 0.35, 0.42, 0.1, 0.1, 'metal')
    m.box(0.12, 0, 0.32, 0.12, 0.14, 0.14, c)
    return m


def mailbox(seed=0):
    """A blue street mailbox: box on legs with a rounded top."""
    m = Mesh()
    for x, y in [(-0.2, -0.2), (0.2, -0.2), (-0.2, 0.2), (0.2, 0.2)]:
        m.box(x, y, 0, 0.05, 0.05, 0.25, 'navy')
    m.box(0, 0, 0.25, 0.5, 0.5, 0.8, 'navy')
    n = 5
    for k in range(n):
        a0, a1 = math.pi * k / n, math.pi * (k + 1) / n
        m.face([(-0.25, 0.25 * math.cos(a0), 1.05 + 0.2 * math.sin(a0)), (0.25, 0.25 * math.cos(a0), 1.05 + 0.2 * math.sin(a0)),
                (0.25, 0.25 * math.cos(a1), 1.05 + 0.2 * math.sin(a1)), (-0.25, 0.25 * math.cos(a1), 1.05 + 0.2 * math.sin(a1))], 'navy')
    for x in (-0.25, 0.25):
        m.face([(x, 0.25 * math.cos(math.pi * k / n), 1.05 + 0.2 * math.sin(math.pi * k / n)) for k in range(n + 1)], 'navy')
    m.box(0.26, 0, 0.85, 0.02, 0.3, 0.06, 'metal')
    return m


def bin_(seed=0):
    m = Mesh()
    c = pick(['prop_green', 'prop_dark', 'prop_blue'], seed)
    m.cyl(0, 0, 0, 0.9, 0.3, c, n=8)
    m.cyl(0, 0, 0.9, 1.0, 0.33, 'prop_dark', n=8, r1=0.22, top='black')
    return m


def bench(seed=0):
    m = Mesh()
    wood = pick(['wood', 'wood_dark', 'prop_green'], seed)
    for k in range(3):
        m.box(0.12 - k * 0.14, 0, 0.42, 0.12, 1.8, 0.05, wood)
    for k in range(2):
        m.box(-0.24, 0, 0.6 + k * 0.17, 0.05, 1.8, 0.12, wood)
    for y in (-0.75, 0.75):
        m.box(0, y, 0, 0.45, 0.07, 0.42, 'prop_dark')
        m.box(-0.24, y, 0.42, 0.06, 0.07, 0.48, 'prop_dark')
    return m


def bus_stop(seed=0):
    """A shelter facing +X (the road)."""
    m = Mesh()
    L = 4.0
    roof = pick(['canvas_blue', 'prop_green', 'trim_white'], seed)
    m.box(-0.7, 0, 2.5, 1.8, L + 0.3, 0.12, roof, top='trim_white')
    m.box(-1.45, 0, 0.1, 0.05, L, 2.3, 'glass_light')
    for y in (-L / 2, L / 2):
        m.box(-0.75, y, 0.1, 1.3, 0.05, 2.3, 'glass_light')
        m.box(-1.45, y, 0, 0.1, 0.1, 2.5, 'metal')
        m.box(0.05, y, 0, 0.1, 0.1, 2.5, 'metal')
    m.box(-1.15, 0, 0.45, 0.45, L * 0.7, 0.06, 'metal')
    m.box(-1.4, L / 2 - 0.6, 0.3, 0.06, 0.9, 1.7, 'screen')
    m.cyl(0.1, -L / 2 - 0.5, 0, 2.6, 0.04, 'metal', n=4)
    m.box(0.1, -L / 2 - 0.5, 2.3, 0.04, 0.45, 0.45, 'canvas_blue')
    return m


def road_closed(seed=0):
    """A row of striped barriers (the prop is 12 m wide)."""
    m = Mesh()
    for k in range(5):
        y = -4.8 + k * 2.4
        for s in (-1, 1):
            m.box(0, y + s * 0.9, 0, 0.5, 0.08, 1.0, 'prop_white')
        for z, c in ((0.75, 'prop_orange'), (0.45, 'prop_white')):
            m.box(0.15, y, z, 0.06, 2.0, 0.22, c)
        m.cyl(0.15, y + 0.9, 1.0, 1.1, 0.06, 'signal_amber', n=4, top='signal_amber')
    return m


def bike_rack(seed=0):
    m = Mesh()
    for k in range(5):
        y = -0.8 + k * 0.4
        tube(m, (-0.35, y, 0), (-0.35, y, 0.7), 0.025, 'metal', 3)
        tube(m, (-0.35, y, 0.7), (0.35, y, 0.7), 0.025, 'metal', 3)
        tube(m, (0.35, y, 0.7), (0.35, y, 0), 0.025, 'metal', 3)
    return m


def newsbox(seed=0):
    m = Mesh()
    c = pick(['prop_blue', 'prop_red', 'prop_yellow', 'prop_white'], seed)
    m.box(0, 0, 0.35, 0.45, 0.5, 0.65, c)
    m.box(0.23, 0, 0.6, 0.02, 0.36, 0.3, 'glass_light')
    for x, y in [(-0.18, -0.2), (0.18, -0.2), (-0.18, 0.2), (0.18, 0.2)]:
        m.box(x, y, 0, 0.04, 0.04, 0.35, 'metal_dark')
    return m


def bollard(seed=0):
    m = Mesh()
    c = pick(['prop_yellow', 'concrete', 'prop_dark'], seed)
    m.cyl(0, 0, 0, 0.95, 0.12, c, n=6, top=c)
    m.cyl(0, 0, 0.7, 0.78, 0.125, 'trim_white', n=6)
    return m


def mailbox_kiosk(seed=0):
    """A cluster mailbox under a little roof."""
    m = Mesh()
    m.box(0, 0, 0, 0.6, 1.8, 0.2, 'concrete')
    m.box(0, 0, 0.2, 0.5, 1.6, 1.4, 'prop_grey')
    for i in range(4):
        for j in range(3):
            m.box(0.26, -0.6 + i * 0.4, 0.4 + j * 0.4, 0.02, 0.32, 0.3, 'metal')
    for s in (-1, 1):
        m.box(0.7, s * 0.95, 0, 0.1, 0.1, 2.3, 'trim_white')
        m.box(-0.5, s * 0.95, 0, 0.1, 0.1, 2.3, 'trim_white')
    m.box(0.1, 0, 2.3, 1.6, 2.2, 0.12, 'terracotta', top='terracotta')
    return m


def ev_charger(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.5, 0.5, 0.15, 'concrete')
    m.box(0, 0, 0.15, 0.3, 0.45, 1.45, 'prop_white')
    m.box(0.16, 0, 1.1, 0.02, 0.32, 0.3, 'screen')
    m.box(0.16, 0, 1.45, 0.02, 0.4, 0.06, 'neon_green')
    tube(m, (0.16, 0.18, 0.9), (0.4, 0.3, 0.3), 0.03, 'black', 3)
    return m


def cart_corral(seed=0):
    m = Mesh()
    for s in (-1, 1):
        tube(m, (-1.6, s * 0.7, 1.0), (1.6, s * 0.7, 1.0), 0.04, 'metal', 4)
        tube(m, (-1.6, s * 0.7, 0.5), (1.6, s * 0.7, 0.5), 0.04, 'metal', 4)
        for x in (-1.6, 0, 1.6):
            tube(m, (x, s * 0.7, 0), (x, s * 0.7, 1.0), 0.04, 'metal', 4)
    tube(m, (-1.6, -0.7, 1.0), (-1.6, 0.7, 1.0), 0.04, 'metal', 4)
    m.box(-1.6, 0, 1.05, 0.06, 1.2, 0.4, 'prop_red')
    for k in range(3):
        m.box(0.8 - k * 0.45, 0, 0.3, 0.9, 0.55, 0.6, 'metal')
    return m


def valet_stand(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 0.6, 0.8, 1.15, 'wood_dark', top='wood')
    m.box(0.31, 0, 0.6, 0.02, 0.6, 0.3, 'trim_white')
    m.cyl(-0.6, 0.9, 0, 2.3, 0.03, 'metal', n=4)
    m.cyl(-0.6, 0.9, 1.6, 2.4, 1.0, 'canvas_white', n=6, r1=0.02)
    return m


def tree_grate(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.6, 1.6, 0.03, 'metal_dark')
    m.box(0, 0, 0.03, 0.5, 0.5, 0.01, 'mulch')
    return m


def gas_pump(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.6, 0.9, 0.25, 'concrete', top='curb')
    m.box(0, 0, 0.25, 0.9, 0.5, 1.6, 'prop_white')
    m.box(0, 0, 1.85, 0.95, 0.55, 0.15, 'mark_red')
    for s in (-1, 1):
        m.box(0, s * 0.26, 1.1, 0.5, 0.02, 0.3, 'screen')
        m.box(0, s * 0.26, 0.6, 0.6, 0.02, 0.2, 'prop_dark')
    for s in (-1, 1):
        m.cyl(s * 0.75, 0, 0.25, 1.1, 0.1, 'prop_yellow', n=6)
    return m


def gas_canopy(seed=0):
    """A forecourt canopy, 17 x 14.5 m, roof at 5 m, lit underneath."""
    m = Mesh()
    W, D, z = 17, 14.5, 5.0
    for x in (-W / 4, W / 4):
        for y in (-D / 4, D / 4):
            m.box(x, y, 0, 0.6, 0.6, z, 'stucco_white')
    m.box(0, 0, z, W, D, 0.9, 'mark_red', top='roof_light')
    m.box(0, 0, z + 0.9, W - 0.2, D - 0.2, 0.05, 'membrane')
    m.box(0, 0, z - 0.02, W - 0.4, D - 0.4, 0.02, 'lamp_white')
    m.box(W / 2 + 0.01, 0, z + 0.2, 0.02, 4, 0.5, 'trim_white')
    return m


def awning(seed=0, col='canvas_coral', w=4.0):
    """A striped shopfront awning sloping down along +X from the wall (the prop is its middle)."""
    m = Mesh()
    d, z0, z1 = 1.6, 3.3, 2.7
    x0 = -d / 2
    n = 8
    for i in range(n):
        y0, y1 = -w / 2 + w * i / n, -w / 2 + w * (i + 1) / n
        c = col if i % 2 == 0 else 'canvas_white'
        m.face([(x0, y0, z0), (x0 + d, y0, z1), (x0 + d, y1, z1), (x0, y1, z0)], c)
        m.face([(x0 + d, y0, z1), (x0 + d, y0, z1 - 0.3), (x0 + d, y1, z1 - 0.3), (x0 + d, y1, z1)], c)
    m.face([(x0, -w / 2, z0), (x0 + d, -w / 2, z1 - 0.3), (x0 + d, -w / 2, z1)], col)
    m.face([(x0, w / 2, z0), (x0 + d, w / 2, z1), (x0 + d, w / 2, z1 - 0.3)], col)
    return m


def drive_canopy(seed=0):
    """A drive-through / porte-cochere canopy, 10 m."""
    m = Mesh()
    for x in (-4, 4):
        for y in (-2.5, 2.5):
            m.box(x, y, 0, 0.4, 0.4, 3.6, 'stucco_white')
    m.box(0, 0, 3.6, 10, 6, 0.6, pick(['trim_white', 'stucco_sand'], seed), top='roof_light')
    m.box(0, 0, 3.58, 9.6, 5.6, 0.02, 'lamp_warm')
    return m


def ambulance_canopy(seed=0):
    m = Mesh()
    for x in (-5, 0, 5):
        m.box(x, 3.2, 0, 0.5, 0.5, 4.2, 'stucco_white')
    m.box(0, 0, 4.2, 12, 7.2, 0.6, 'stucco_white', top='roof_light')
    m.box(0, 3.62, 4.25, 6, 0.04, 0.5, 'mark_red')
    m.box(0, 0, 4.18, 11.6, 6.8, 0.02, 'lamp_white')
    return m


def guard_booth(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 2.2, 2.2, 0.2, 'concrete')
    m.box(0, 0, 0.2, 1.9, 1.9, 1.0, 'stucco_white')
    m.box(0, 0, 1.2, 1.9, 1.9, 1.1, 'glass_light')
    for x, y in [(-0.95, -0.95), (0.95, -0.95), (-0.95, 0.95), (0.95, 0.95)]:
        m.box(x, y, 1.2, 0.08, 0.08, 1.1, 'trim_white')
    m.box(0, 0, 2.3, 2.6, 2.6, 0.25, 'trim_white', top='roof_light')
    person_lite(m, 0, 0, 0, seed)
    # the barrier arm
    m.box(1.4, 1.3, 0, 0.3, 0.3, 1.0, 'prop_yellow')
    m.box(1.4, 3.3, 0.9, 0.08, 4.0, 0.08, 'mark_red')
    return m


def jet_bridge(seed=0):
    """An airport boarding bridge reaching out along +X, 22 m."""
    m = Mesh()
    m.box(-10, 0, 0, 3, 3, 5, 'concrete')
    m.box(0, 0, 4.0, 20, 2.8, 2.6, 'metal', top='roof_light')
    for x in (-9, 0, 9):
        m.box(x, 0.8, 4.2, 6, 0.02, 0.4, 'glass')
    m.box(5, 0, 0, 0.6, 2.2, 4.0, 'metal_dark')
    for s in (-1, 1):
        wheel(m, 5, s * 1.1, 0.4)
    m.box(10.8, 0, 3.9, 1.6, 3.4, 3.0, 'prop_dark')
    return m


def gate_walk(seed=0):
    """A garden gate between two piers (the prop is 2.7 m wide)."""
    m = Mesh()
    c = pick(['stucco_white', 'stucco_cream', 'stucco_sand'], seed)
    for y in (-1.15, 1.15):
        m.box(0, y, 0, 0.45, 0.45, 1.6, c, top='trim_white')
        m.box(0, y, 1.6, 0.55, 0.55, 0.1, 'trim_white')
    for k in range(7):
        m.box(0, -0.75 + k * 0.25, 0, 0.04, 0.04, 1.2, 'metal_dark')
    m.box(0, 0, 1.15, 0.04, 1.85, 0.06, 'metal_dark')
    m.box(0, 0, 0.1, 0.04, 1.85, 0.06, 'metal_dark')
    return m


def gate_drive(seed=0):
    """A driveway gate, 4 m between piers (scaled to the drive's width)."""
    m = Mesh()
    c = pick(['stucco_white', 'stucco_cream', 'stucco_sand'], seed)
    for y in (-2.2, 2.2):
        m.box(0, y, 0, 0.6, 0.6, 1.9, c, top='trim_white')
        m.box(0, y, 1.9, 0.7, 0.7, 0.12, 'trim_white')
        m.cyl(0, y, 2.02, 2.3, 0.15, 'lamp_warm', n=4, top='prop_dark')
    for k in range(13):
        y = -1.8 + k * 0.3
        h = 1.3 + 0.35 * math.sin(math.pi * k / 12)
        m.box(0, y, 0, 0.04, 0.04, h, 'metal_dark')
    m.box(0, 0, 1.25, 0.05, 3.7, 0.06, 'metal_dark')
    m.box(0, 0, 0.12, 0.05, 3.7, 0.06, 'metal_dark')
    return m


def pier(col):
    def f(seed=0):
        m = Mesh()
        m.box(0, 0, 0, 0.55, 0.55, 1.5, col, top='trim_white')
        m.box(0, 0, 1.5, 0.65, 0.65, 0.12, 'trim_white')
        if hsh(seed, 'l') < 0.5:
            m.cyl(0, 0, 1.62, 1.95, 0.14, 'lamp_warm', n=4, top='prop_dark')
        return m
    return f


def transformer(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 2.0, 1.6, 0.15, 'concrete')
    m.box(0, 0, 0.15, 1.6, 1.4, 1.2, 'cladding_green', top='cladding_green')
    m.box(0.81, 0, 0.3, 0.02, 0.5, 0.35, 'prop_yellow')
    return m


def generator(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 3.2, 1.4, 0.15, 'concrete')
    m.box(0, 0, 0.15, 3.0, 1.2, 1.6, pick(['prop_white', 'cladding_cream', 'prop_grey'], seed))
    for k in range(5):
        m.box(1.0 - k * 0.3, 0.61, 0.6, 0.15, 0.02, 0.8, 'prop_dark')
    m.cyl(-1.1, 0, 1.75, 2.3, 0.1, 'metal_dark', n=5)
    return m


def propane_cage(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.8, 0.8, 1.9, 'metal_dark', top='metal')
    for k in range(4):
        m.cyl(-0.6 + k * 0.4, 0, 0.05, 1.0, 0.16, 'prop_white', n=6, top='prop_white')
    m.box(0.91, 0, 1.3, 0.02, 0.6, 0.3, 'canvas_blue')
    return m


def fuel_tank(seed=0):
    """A big round storage tank with a ladder."""
    m = Mesh()
    m.cyl(0, 0, 0, 0.3, 8.6, 'concrete', n=16, top='concrete')
    m.cyl(0, 0, 0.3, 9.5, 8.0, 'tank', n=16)
    m.cyl(0, 0, 9.5, 10.6, 8.0, 'tank', n=16, r1=0.6, top='tank')
    for k in range(16):
        a = 2 * math.pi * k / 16
        if k % 2 == 0:
            m.box(math.cos(a) * 8.01, math.sin(a) * 8.01, 9.3, 0.3, 0.3, 0.2, 'metal')
    tube(m, (8.05, 0, 0.3), (8.05, 0, 9.5), 0.05, 'metal_dark', 3)
    tube(m, (8.05, 0.5, 0.3), (8.05, 0.5, 9.5), 0.05, 'metal_dark', 3)
    return m


def radio_tower(seed=0):
    """A lattice mast ~60 m with a red light on top and guy wires."""
    m = Mesh()
    m.box(0, 0, 0, 3, 3, 0.4, 'concrete')
    lattice(m, 58, 1.6, 'prop_red', 4.0)
    m.cyl(0, 0, 58, 60, 0.2, 'metal', n=4)
    m.cyl(0, 0, 60, 60.4, 0.25, 'signal_red', n=4, top='signal_red')
    for k in range(3):
        a = 2 * math.pi * k / 3
        tube(m, (0, 0, 40), (math.cos(a) * 28, math.sin(a) * 28, 0), 0.04, 'metal_dark', 3)
    return m


def rest_pavilion(seed=0):
    """A roadside picnic pavilion with a hip roof (8 m)."""
    m = Mesh()
    m.box(0, 0, 0, 8, 6, 0.2, 'concrete')
    for x in (-3.5, 0, 3.5):
        for y in (-2.6, 2.6):
            m.box(x, y, 0.2, 0.3, 0.3, 2.6, 'wood')
    hw, hd, z = 4.4, 3.4, 2.8
    m.face([(-hw, -hd, z), (hw, -hd, z), (2.4, 0, z + 1.6), (-2.4, 0, z + 1.6)], 'shingle')
    m.face([(hw, hd, z), (-hw, hd, z), (-2.4, 0, z + 1.6), (2.4, 0, z + 1.6)], 'shingle_dark')
    m.face([(-hw, hd, z), (-hw, -hd, z), (-2.4, 0, z + 1.6)], 'shingle')
    m.face([(hw, -hd, z), (hw, hd, z), (2.4, 0, z + 1.6)], 'shingle')
    for x in (-2, 2):
        m.box(x, 0, 0.2, 1.8, 0.8, 0.75, 'wood', top='wood')
        for s in (-1, 1):
            m.box(x, s * 0.75, 0.2, 1.8, 0.3, 0.45, 'wood_dark')
    return m


KINDS = {
    'streetlight': (streetlight, 1), 'parking_light': (parking_light, 1), 'traffic_light': (traffic_light, 1),
    'power_pole': (power_pole, 2), 'stop_sign': (stop_sign, 1), 'hydrant': (hydrant, 2), 'mailbox': (mailbox, 1),
    'bin': (bin_, 3), 'bench': (bench, 3), 'bus_stop': (bus_stop, 3), 'road_closed': (road_closed, 1), 'bike_rack': (bike_rack, 1),
    'gas_pump': (gas_pump, 1), 'gas_canopy': (gas_canopy, 1),
    'extra:newsbox': (newsbox, 4), 'extra:bollard': (bollard, 3), 'extra:mailbox_kiosk': (mailbox_kiosk, 1),
    'extra:ev_charger': (ev_charger, 1), 'extra:cart_corral': (cart_corral, 1), 'extra:valet_stand': (valet_stand, 1),
    'extra:tree_grate': (tree_grate, 1),
    'extra:awning_coral': (lambda s: awning(s, 'canvas_coral'), 1), 'extra:awning_blue': (lambda s: awning(s, 'canvas_blue'), 1),
    'extra:awning_green': (lambda s: awning(s, 'canvas_green'), 1), 'extra:awning_red': (lambda s: awning(s, 'canvas_red'), 1),
    'extra:drive_canopy': (drive_canopy, 2), 'extra:ambulance_canopy': (ambulance_canopy, 1), 'extra:guard_booth': (guard_booth, 1),
    'extra:jet_bridge': (jet_bridge, 1), 'extra:gate_walk': (gate_walk, 3), 'extra:gate_drive': (gate_drive, 3),
    'extra:pier_stucco': (pier('stucco_white'), 2), 'extra:pier_coral': (pier('stucco_coral'), 2),
    'extra:transformer': (transformer, 1), 'extra:generator': (generator, 2), 'extra:propane_cage': (propane_cage, 1),
    'extra:fuel_tank': (fuel_tank, 1), 'extra:radio_tower': (radio_tower, 1), 'extra:rest_pavilion': (rest_pavilion, 1),
}
