"""
Builds the prop kit (phase 5 of docs/lowpoly-plan.md):

    blender -b --factory-startup -P tools/blender/build_props.py -- [--sheet] [--only family]

Writes
- public/lowpoly/props.bin   every model's triangles: Int16 positions (1/128 m, map-local x, y-down, height),
                             then one palette cell (row*16+col) per triangle;
- public/lowpoly/props.json  kind -> variants [first triangle, count, minx, maxx, miny, maxy, height];
- assets/lowpoly/props.csv   the list (kind, family, variants, triangles, size);
- with --sheet, docs/review/overhaul/lowpoly5/sheet_<family>.png: a labelled render of every kind.

Local frame of a model: base centre at the origin, front along +X (map rot turns it), +Y is its left.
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
from mathutils.geometry import tessellate_polygon
import lp
import veg, street, yard, industry, vehicles, beach, decals

FAMILIES = [('vegetation', veg), ('street', street), ('yard', yard), ('industry', industry), ('vehicles', vehicles),
            ('beach', beach), ('decals', decals)]
Q = 128.0

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SHEET = '--sheet' in args
ONLY = args[args.index('--only') + 1] if '--only' in args else None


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
            if (B - A).cross(C - A).length < 1e-7:
                continue
            out.append(((A, B, C), col))
    return out


def cell(name):
    p = lp.PAL.get(name)
    if p is None:
        raise KeyError(f'palette has no colour {name!r}')
    return p['r'] * 16 + p['c']


def main():
    pos = bytearray()
    cells = bytearray()
    kinds = {}
    rows = []
    sheet_items = {}
    total = 0
    for fam, mod in FAMILIES:
        for kind, (fn, nvar) in mod.KINDS.items():
            if kind in kinds:
                print('duplicate kind', kind, 'in', fam)
                continue
            variants = []
            for v in range(nvar):
                mesh = fn(v)
                ts = tris_of(mesh)
                lo = [1e9, 1e9, 1e9]
                hi = [-1e9, -1e9, -1e9]
                for (A, B, C), col in ts:
                    c = cell(col)
                    for P in (A, B, C):
                        x, y, h = P.x, -P.y, P.z
                        for i, val in enumerate((x, y, h)):
                            lo[i] = min(lo[i], val)
                            hi[i] = max(hi[i], val)
                        q = [round(val * Q) for val in (x, y, h)]
                        if max(abs(t) for t in q) > 32767:
                            raise ValueError(f'{kind} is too big for the format')
                        pos += struct.pack('<3h', *q)
                    cells.append(c)
                variants.append([total, len(ts), round(lo[0], 2), round(hi[0], 2), round(lo[1], 2), round(hi[1], 2), round(hi[2], 2)])
                total += len(ts)
                if v == 0:
                    sheet_items.setdefault(fam, []).append((kind, mesh, hi[0] - lo[0], hi[1] - lo[1], hi[2]))
            kinds[kind] = variants
            v0 = variants[0]
            rows.append(f'{kind},{fam},{nvar},{v0[1]},{v0[3] - v0[2]:.1f},{v0[5] - v0[4]:.1f},{v0[6]:.1f}')
    os.makedirs(os.path.join(lp.ROOT, 'public', 'lowpoly'), exist_ok=True)
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'props.bin'), 'wb') as f:
        f.write(pos)
        f.write(cells)
    with open(os.path.join(lp.ROOT, 'public', 'lowpoly', 'props.json'), 'w') as f:
        json.dump({'version': 1, 'scale': Q, 'tris': total, 'kinds': kinds}, f, separators=(',', ':'))
    with open(os.path.join(lp.LP, 'props.csv'), 'w') as f:
        f.write('kind,family,variants,triangles,length_m,width_m,height_m\n' + '\n'.join(rows) + '\n')
    print(f'props: {len(kinds)} kinds, {sum(len(v) for v in kinds.values())} models, {total} triangles, {len(pos) + len(cells)} bytes')
    if SHEET:
        for fam, items in sheet_items.items():
            if ONLY and fam != ONLY:
                continue
            render_sheet(fam, items)


def label(text, x, y, size):
    cu = bpy.data.curves.new('lbl', 'FONT')
    cu.body = text
    cu.size = size
    cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('lbl', cu)
    ob.location = (x, y, 0.02)
    bpy.context.scene.collection.objects.link(ob)
    mat = bpy.data.materials.get('label') or bpy.data.materials.new('label')
    mat.diffuse_color = (0.05, 0.05, 0.08, 1)
    mat.use_nodes = True
    bs = mat.node_tree.nodes.get('Principled BSDF')
    if bs:
        bs.inputs['Base Color'].default_value = (0.03, 0.03, 0.05, 1)
    cu.materials.append(mat)


def render_sheet(fam, items):
    lp.clear_scene()
    lp.world((0.85, 0.88, 0.92), 0.9)
    lp.sun(50, 150, 3.2)
    cols = 8 if len(items) > 20 else 6
    cellw = 10.0
    rows_n = math.ceil(len(items) / cols)
    for i, (kind, mesh, L, W, H) in enumerate(items):
        cx = (i % cols) * cellw
        cy = -(i // cols) * cellw * 1.35
        s = min(1.0, 7.0 / max(L, W, H * 0.8, 0.1))
        if max(L, W) < 1.2:
            s = 7.0 / max(L, W, H, 0.1) * 0.45
        ob = mesh.obj(kind)
        ob.scale = (s, s, s)
        ob.location = (cx, cy + 1.2, 0)
        ob.rotation_euler = (0, 0, math.radians(-30))
        name = kind.split(':')[-1]
        label(f'{name}\n{max(L, W):.1f} m' + ('' if s == 1 else f'  (x{s:.2f})'), cx, cy - 4.4, 0.75)
    w = cols * cellw
    h = rows_n * cellw * 1.35
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    t = math.radians(40)
    cam.data.ortho_scale = w * 1.04
    cx, cy = (cols - 1) * cellw / 2, -(rows_n - 1) * cellw * 1.35 / 2
    D = 300
    cam.location = (cx, cy - D * math.sin(t), D * math.cos(t))
    cam.rotation_euler = (t, 0, 0)
    cam.data.clip_end = 2000
    # a light floor so shadows read
    fl = lp.Mesh()
    fl.flat([(cx - w, cy - h), (cx + w, cy - h), (cx + w, cy + h), (cx - w, cy + h)], -0.01, 'sidewalk')
    fl.obj('floor')
    out = os.path.join(lp.ROOT, 'docs', 'review', 'overhaul', 'lowpoly5', f'sheet_{fam}.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    lp.render(out, 2000, int(2000 * (h * math.cos(t) + 9) / (w * 1.04)))


def cos_guard(t):
    return max(0.3, math.cos(t))


main()
