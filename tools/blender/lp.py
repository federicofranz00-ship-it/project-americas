"""
Shared low-poly toolkit for Blender 5.2 scripts (docs/lowpoly-plan.md). Run scripts headless:

    blender -b --factory-startup -P tools/blender/<script>.py -- <args>

Conventions
- 1 unit = 1 m. Map coordinates are (x, y-down); Blender is (x, -y, z-up): north is +Y.
- Every mesh uses the one palette material; a face's colour is a palette cell, set by pointing
  all its UVs at that cell's centre (see assets/lowpoly/palette.json).
- Flat shading everywhere.
"""
import bpy
import json
import math
import os
from mathutils import Vector

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
LP = os.path.join(ROOT, 'assets', 'lowpoly')
PAL = json.load(open(os.path.join(LP, 'palette.index.json')))
CELLS = 16


def uv_of(name):
    p = PAL.get(name)
    if p is None:
        raise KeyError(f'palette has no colour {name!r}')
    return ((p['c'] + 0.5) / CELLS, 1 - (p['r'] + 0.5) / CELLS)


def hsh(*vals):
    """A small stable hash, 0..1, of strings and numbers."""
    h = 2166136261
    for v in vals:
        for ch in str(v):
            h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
        h = ((h ^ 0x9E37) * 16777619) & 0xFFFFFFFF
    h ^= h >> 15
    h = (h * 0x2C1B3C6D) & 0xFFFFFFFF
    h ^= h >> 12
    return (h & 0xFFFFFF) / 0x1000000


def pick(seq, *vals):
    return seq[int(hsh(*vals) * len(seq)) % len(seq)]


def m2b(p, z=0.0):
    """Map point (x, y-down) to a Blender vector."""
    return Vector((p[0], -p[1], z))


# --- mesh building ------------------------------------------------------------------------------


class Mesh:
    """Collects coloured faces; `obj()` turns them into one flat-shaded palette mesh."""

    def __init__(self):
        self.v = []
        self.f = []
        self.c = []

    def face(self, pts, col):
        i = len(self.v)
        self.v.extend(Vector(p) for p in pts)
        self.f.append(tuple(range(i, i + len(pts))))
        self.c.append(col)

    def merge(self, other, mat=None):
        i = len(self.v)
        for p in other.v:
            self.v.append(mat @ p if mat is not None else p.copy())
        for fc in other.f:
            self.f.append(tuple(i + k for k in fc))
        self.c.extend(other.c)

    # (all solids below have their base at z0 and are axis-aligned before `rot` about their centre)

    def box(self, cx, cy, z0, sx, sy, sz, col, top=None, rot=0.0, bottom=False):
        hx, hy = sx / 2, sy / 2
        co, si = math.cos(rot), math.sin(rot)
        P = [(cx + x * co - y * si, cy + x * si + y * co) for x, y in [(-hx, -hy), (hx, -hy), (hx, hy), (-hx, hy)]]
        self.prism(P, z0, z0 + sz, col, top or col, bottom)

    def prism(self, poly, z0, z1, side, top=None, bottom=False):
        """Vertical prism over a 2D polygon (Blender x, y), counter-clockwise or not."""
        if area2(poly) < 0:
            poly = poly[::-1]
        n = len(poly)
        for k in range(n):
            a, b = poly[k], poly[(k + 1) % n]
            self.face([(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)], side)
        if top:
            self.face([(p[0], p[1], z1) for p in poly], top)
        if bottom:
            self.face([(p[0], p[1], z0) for p in poly[::-1]], bottom if isinstance(bottom, str) else side)

    def flat(self, poly, z, col):
        if area2(poly) < 0:
            poly = poly[::-1]
        self.face([(p[0], p[1], z) for p in poly], col)

    def cyl(self, cx, cy, z0, z1, r0, col, n=8, r1=None, top=None, bottom=False):
        r1 = r0 if r1 is None else r1
        ring0 = [(cx + r0 * math.cos(2 * math.pi * k / n), cy + r0 * math.sin(2 * math.pi * k / n), z0) for k in range(n)]
        ring1 = [(cx + r1 * math.cos(2 * math.pi * k / n), cy + r1 * math.sin(2 * math.pi * k / n), z1) for k in range(n)]
        for k in range(n):
            j = (k + 1) % n
            if r1 > 1e-4:
                self.face([ring0[k], ring0[j], ring1[j], ring1[k]], col)
            else:
                self.face([ring0[k], ring0[j], (cx, cy, z1)], col)
        if top and r1 > 1e-4:
            self.face(ring1, top)
        if bottom:
            self.face(ring0[::-1], col)

    def blob(self, cx, cy, cz, rx, ry, rz, col, seed=0, n=6, rings=3):
        """A lumpy low-poly ellipsoid (canopies, bushes)."""
        pts = []
        for i in range(rings + 1):
            t = math.pi * i / rings
            row = []
            for k in range(n):
                a = 2 * math.pi * (k + 0.5 * (i % 2)) / n
                j = 0.82 + 0.36 * hsh(seed, i, k)
                if i in (0, rings):
                    j = 1.0
                row.append((cx + rx * j * math.sin(t) * math.cos(a), cy + ry * j * math.sin(t) * math.sin(a), cz + rz * math.cos(t)))
            pts.append(row)
        for i in range(rings):
            for k in range(n):
                j = (k + 1) % n
                a, b, c, d = pts[i][k], pts[i][j], pts[i + 1][j], pts[i + 1][k]
                if i == 0:
                    self.face([a, d, c], col)
                elif i == rings - 1:
                    self.face([a, b, d], col)
                else:
                    self.face([a, b, c], col)
                    self.face([a, c, d], col)

    def obj(self, name, collection=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata([tuple(p) for p in self.v], [], self.f)
        uv = me.uv_layers.new(name='UVMap')
        for poly, col in zip(me.polygons, self.c):
            u = uv_of(col)
            for li in poly.loop_indices:
                uv.data[li].uv = u
        me.validate()
        me.materials.append(palette_material())
        ob = bpy.data.objects.new(name, me)
        (collection or bpy.context.scene.collection).objects.link(ob)
        return ob


def area2(poly):
    s = 0.0
    for k in range(len(poly)):
        a, b = poly[k], poly[(k + 1) % len(poly)]
        s += a[0] * b[1] - b[0] * a[1]
    return s


def offset_poly(poly, d):
    """Offsets a polygon outward by d (inward when d < 0), mitred (limited at sharp corners)."""
    if area2(poly) < 0:
        poly = poly[::-1]
    n = len(poly)
    out = []
    for k in range(n):
        p0, p1, p2 = Vector(poly[k - 1]), Vector(poly[k]), Vector(poly[(k + 1) % n])
        e0, e1 = (p1 - p0).normalized(), (p2 - p1).normalized()
        n0, n1 = Vector((e0.y, -e0.x)), Vector((e1.y, -e1.x))
        m = n0 + n1
        if m.length < 1e-6:
            m = n0
        m.normalize()
        c = m.dot(n0)
        k_ = d / max(c, 0.35)
        q = p1 + m * k_
        out.append((q.x, q.y))
    return out


# --- material -----------------------------------------------------------------------------------

_MAT = {}


def palette_material(emit_strength=0.0):
    if 'm' in _MAT:
        return _MAT['m']
    m = bpy.data.materials.new('palette')
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bs = nt.nodes.new('ShaderNodeBsdfPrincipled')
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(LP, 'palette.png'), check_existing=True)
    tex.interpolation = 'Closest'
    em = nt.nodes.new('ShaderNodeTexImage')
    em.image = bpy.data.images.load(os.path.join(LP, 'palette_emit.png'), check_existing=True)
    em.interpolation = 'Closest'
    em.image.colorspace_settings.name = 'sRGB'
    nt.links.new(tex.outputs['Color'], bs.inputs['Base Color'])
    nt.links.new(em.outputs['Color'], bs.inputs['Emission Color'])
    bs.inputs['Emission Strength'].default_value = emit_strength
    bs.inputs['Roughness'].default_value = 0.85
    try:
        bs.inputs['Specular IOR Level'].default_value = 0.2
    except KeyError:
        pass
    nt.links.new(bs.outputs['BSDF'], out.inputs['Surface'])
    _MAT['m'] = m
    _MAT['bsdf'] = bs
    return m


def set_glow(strength):
    palette_material()
    _MAT['bsdf'].inputs['Emission Strength'].default_value = strength


# --- scene, camera, light, render -----------------------------------------------------------------


def clear_scene():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE'
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    try:
        sc.eevee.taa_render_samples = 32
    except AttributeError:
        pass
    return sc


def world(color, strength):
    w = bpy.context.scene.world or bpy.data.worlds.new('world')
    bpy.context.scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (*color, 1)
    bg.inputs['Strength'].default_value = strength


def sun(elev_deg, azim_deg, strength, color=(1, 1, 1), angle_deg=3.0, name='sun'):
    """Sun from compass bearing `azim_deg` (0 = north, 90 = east), `elev_deg` above the horizon."""
    ld = bpy.data.lights.new(name, 'SUN')
    ld.energy = strength
    ld.color = color
    ld.angle = math.radians(angle_deg)
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    az, el = math.radians(azim_deg), math.radians(elev_deg)
    d = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))  # towards the sun
    ob.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    return ob


def point(p, z, watts, color, radius=0.3, name='lamp'):
    ld = bpy.data.lights.new(name, 'POINT')
    ld.energy = watts
    ld.color = color
    ld.shadow_soft_size = radius
    ob = bpy.data.objects.new(name, ld)
    ob.location = (p[0], p[1], z)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def game_camera(target, tilt_deg, view_w, aspect=16 / 9, fov_deg=30.0):
    """The game camera: north up, leaning back `tilt_deg` from straight down, framing `view_w` m across."""
    sc = bpy.context.scene
    cam = sc.camera
    if cam is None:
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
        sc.collection.objects.link(cam)
        sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle = math.radians(fov_deg)
    cam.data.clip_start = 1
    cam.data.clip_end = 5000
    vspan = view_w / aspect
    D = (vspan / 2) / math.tan(math.radians(fov_deg) / 2)
    t = math.radians(tilt_deg)
    cam.location = (target[0], target[1] - D * math.sin(t), target[2] + D * math.cos(t))
    cam.rotation_euler = (t, 0, 0)
    return cam


def render(path, w=1600, h=900):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG' if path.lower().endswith('.jpg') else 'PNG'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def export_glb(path, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_materials='NONE')
