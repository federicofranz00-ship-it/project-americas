"""Flat ground decals (phase 5.7): low-poly shapes in palette colours, lying just above the ground.
Widths follow the 2D table (views.ts DECAL_W); the game scales them to a prop's `w`."""
import math
from common import *

Z = 0.025


def _blob(m, r, col, seed, n=9, sx=1.0, sy=1.0, z=Z, jit=0.35, cx=0.0, cy=0.0):
    m.face([(cx + sx * r * (1 - jit / 2 + jit * hsh(seed, k)) * math.cos(2 * math.pi * k / n),
             cy + sy * r * (1 - jit / 2 + jit * hsh(seed, k)) * math.sin(2 * math.pi * k / n), z) for k in range(n)], col)


def oil(seed=0):
    m = Mesh()
    _blob(m, 0.8, 'asphalt_old', seed, 10, 1.0, 0.7)
    _blob(m, 0.45, 'black', seed + 5, 8, 1.0, 0.7, Z + 0.003, cx=0.1)
    if hsh(seed, 'd') < 0.6:
        _blob(m, 0.2, 'black', seed + 9, 6, 1, 1, Z + 0.003, cx=0.7, cy=0.25)
    return m


def drain(seed=0):
    m = Mesh()
    m.box(0, 0, 0, 1.0, 0.5, Z, 'concrete')
    m.box(0, 0, Z, 0.8, 0.36, 0.004, 'metal_dark')
    for k in range(6):
        m.box(-0.3 + k * 0.12, 0, Z + 0.004, 0.04, 0.3, 0.002, 'black')
    return m


def manhole(seed=0):
    m = Mesh()
    m.cyl(0, 0, 0, Z, 0.46, 'metal_dark', n=10, top='metal_dark')
    m.cyl(0, 0, Z, Z + 0.003, 0.36, 'metal', n=10, top='metal')
    for k in range(3):
        m.box(0, -0.18 + k * 0.18, Z + 0.003, 0.5, 0.04, 0.002, 'metal_dark')
    return m


def leaves(seed=0):
    m = Mesh()
    for k in range(14):
        a = 2 * math.pi * hsh(seed, 'a', k)
        r = 0.75 * math.sqrt(hsh(seed, 'r', k))
        x, y = math.cos(a) * r, math.sin(a) * r
        b = 2 * math.pi * hsh(seed, 'b', k)
        c = pick(['leaf_autumn', 'hat_straw', 'leaf_light', 'trunk', 'flower_yellow'], seed, k)
        s = 0.09 + 0.05 * hsh(seed, 's', k)
        m.face([(x + math.cos(b) * s * 1.6, y + math.sin(b) * s * 1.6, Z), (x - math.sin(b) * s, y + math.cos(b) * s, Z),
                (x - math.cos(b) * s * 1.6, y - math.sin(b) * s * 1.6, Z), (x + math.sin(b) * s, y - math.cos(b) * s, Z)], c)
    return m


def crack(seed=0):
    m = Mesh()
    x, y = -1.0, 0.0
    for k in range(7):
        nx, ny = x + 0.3, y + (hsh(seed, k) - 0.5) * 0.35
        w = 0.035 * (1 - k / 9)
        m.face([(x, y - w, Z), (nx, ny - w, Z), (nx, ny + w, Z), (x, y + w, Z)], 'black')
        if k in (2, 4):
            bx, by = nx + 0.25, ny + (0.3 if hsh(seed, 'b', k) < 0.5 else -0.3)
            m.face([(nx, ny - 0.02, Z), (bx, by - 0.01, Z), (bx, by + 0.01, Z), (nx, ny + 0.02, Z)], 'black')
        x, y = nx, ny
    return m


def patch(seed=0):
    m = Mesh()
    w, h = 1.2 + 0.4 * hsh(seed, 'w'), 0.8 + 0.5 * hsh(seed, 'h')
    m.box(0, 0, 0, w * 2, h * 2, Z, 'asphalt_light', rot=0.1 * (hsh(seed) - 0.5))
    return m


def puddle(seed=0):
    m = Mesh()
    _blob(m, 1.0, 'water', seed, 11, 1.0, 0.6, Z, 0.4)
    _blob(m, 0.55, 'pool', seed + 3, 8, 1.0, 0.5, Z + 0.003, 0.3, cx=-0.15)
    return m


def skid(seed=0):
    m = Mesh()
    for s in (-0.8, 0.8):
        pts = [(-2 + k * 0.5, s + 0.25 * math.sin(k * 0.6 + hsh(seed) * 3), Z) for k in range(9)]
        for a, b in zip(pts, pts[1:]):
            m.face([(a[0], a[1] - 0.11, Z), (b[0], b[1] - 0.11, Z), (b[0], b[1] + 0.11, Z), (a[0], a[1] + 0.11, Z)], 'asphalt_old')
    return m


KINDS = {
    'decal:oil': (oil, 3), 'decal:drain': (drain, 1), 'decal:manhole': (manhole, 1), 'decal:leaves': (leaves, 3),
    'decal:crack': (crack, 3), 'decal:patch': (patch, 3), 'decal:puddle': (puddle, 3), 'decal:skid': (skid, 2),
}
