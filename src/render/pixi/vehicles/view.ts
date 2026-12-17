import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import type { Vec } from '../../../map/types';
import { beamTexture, glowTexture, VPPM, type PartTex, type VehicleTextures } from './art';
import { collisionShape, wheelPositions, type VehicleModel } from '../../../vehicles/model';
import type { RigState } from '../../../vehicles/rigstate';
import type { VehicleView as VehicleViewApi } from '../../api';
import { Z_BEAMS, Z_DECK } from '../../layers';

export { emptyRig, type RigState } from '../../../vehicles/rigstate';

/** A car drawn from its cut-up textures (or vector fallback), in local meters, facing +x. */
export class VehicleView implements VehicleViewApi {
  readonly root = new Container();
  /** Ground-level light (beams) drawn under everything else. */
  readonly beams = new Container();
  /** Everything carried by the springs: drawn over the shadow and tyres, swaying with the body. */
  private sprung = new Container();
  private tires: Graphics[] = [];
  private paintSprites: Sprite[] = [];
  private bodySprites: Sprite[] = [];
  private doorNodes: Container[] = [];
  private hoodNode?: Container;
  private trunkNode?: Container;
  private engineBay?: Sprite;
  private trunkBay?: Sprite;
  private dentSprites: Sprite[] = [];
  private flashSprite?: Sprite;
  private headGlow: Sprite[] = [];
  private tailGlow: Sprite[] = [];
  private indGlow: { s: Sprite; left: boolean }[] = [];
  private barGlow: Sprite[] = [];
  private fallback?: Graphics;
  /** People inside, seen through the windscreen (head and shoulders, faded by the glass). */
  private heads = new Graphics();
  private headsKey = '';
  /** Metres per texture pixel. */
  private readonly S: number;

  constructor(
    readonly model: VehicleModel,
    private tex: VehicleTextures | null,
    public color: number,
  ) {
    this.S = 1 / (tex?.ppm ?? VPPM);
    const m = model;
    const hl = m.length / 2, hw = m.width / 2;
    // contact shadow
    const sh = new Graphics();
    const shape = collisionShape(m);
    sh.poly(shape.flatMap(([x, y]) => [x * 100 + 18, y * 100 + 22])).fill({ color: 0x000000, alpha: 0.3 });
    sh.scale.set(0.01);
    this.root.addChild(sh);
    // tyres (front ones steer; they show past the body when turned)
    for (const [i, p0] of wheelPositions(m).entries()) {
      if (m.boat) break;
      if (m.bike && i % 2 === 1) continue;
      const p: Vec = m.bike ? [p0[0], 0] : p0;
      const g = new Graphics();
      g.roundRect(-m.tire.d * 50, -m.tire.w * 50, m.tire.d * 100, m.tire.w * 100, 10).fill(0x15161a);
      g.roundRect(-m.tire.d * 50 + 8, -m.tire.w * 50 + 5, m.tire.d * 100 - 16, 6, 3).fill({ color: 0x3a3c42, alpha: 0.8 });
      g.scale.set(0.01);
      g.position.set(p[0], p[1]);
      this.tires.push(g);
      this.root.addChild(g);
    }
    this.root.addChild(this.sprung);

    if (!tex) {
      // vector fallback: rounded body, glass, lids
      const g = (this.fallback = new Graphics());
      g.roundRect(-hl * 100, -hw * 100, m.length * 100, m.width * 100, 40).fill(color);
      g.roundRect(-hl * 25, -hw * 80, m.length * 45, m.width * 80, 22).fill(0x23272e);
      g.roundRect(-hl * 10, -hw * 70, m.length * 30, m.width * 70, 18).fill(color);
      g.scale.set(0.01);
      this.sprung.addChild(g);
    } else {
      const sprite = (t: Texture, parent: Container = this.sprung) => {
        const s = new Sprite(t);
        s.anchor.set(0.5);
        s.scale.set(this.S);
        parent.addChild(s);
        return s;
      };
      if (tex.interior) sprite(tex.interior);
      if (tex.engineBay) this.engineBay = sprite(tex.engineBay);
      if (tex.trunkBay) this.trunkBay = sprite(tex.trunkBay);
      this.addPart(tex.base, this.sprung);
      // lids: a node whose x-scale squashes toward the hinge line
      const flap = (pt: PartTex | undefined, hingeX: number | undefined) => {
        if (!pt || hingeX === undefined) return undefined;
        const n = new Container();
        n.position.set(hingeX, 0);
        const inner = new Container();
        inner.position.set(-hingeX, 0);
        n.addChild(inner);
        this.addPart(pt, inner);
        this.sprung.addChild(n);
        return n;
      };
      this.hoodNode = flap(tex.hood, m.hood?.hingeX);
      this.trunkNode = flap(tex.trunk, m.trunk?.hingeX);
      tex.doors.forEach((pt, i) => {
        const d = m.doors[i];
        const n = new Container();
        n.position.set(d.hinge[0], d.hinge[1]);
        const inner = new Container();
        inner.position.set(-d.hinge[0], -d.hinge[1]);
        n.addChild(inner);
        this.addPart(pt, inner);
        this.doorNodes.push(n);
        this.sprung.addChild(n);
      });
      for (const t of tex.dents) {
        const s = sprite(t);
        s.alpha = 0;
        this.dentSprites.push(s);
      }
      this.flashSprite = sprite(tex.silhouette);
      this.flashSprite.alpha = 0;
    }
    this.setColor(color);

    // lamps
    const glow = (p: Vec, r: number, tint: number, list: Sprite[]) => {
      const s = new Sprite(glowTexture());
      s.anchor.set(0.5);
      s.position.set(p[0], p[1]);
      s.width = s.height = r;
      s.tint = tint;
      s.blendMode = 'add';
      s.visible = false;
      this.sprung.addChild(s);
      list.push(s);
      return s;
    };
    for (const p of m.lights.head) glow(p, 0.9, 0xfff3c8, this.headGlow);
    for (const p of m.lights.tail) glow(p, 0.8, 0xff2a1a, this.tailGlow);
    for (const p of [...m.lights.head, ...m.lights.tail]) {
      const s = glow([p[0] + (p[0] > 0 ? -0.08 : 0.08), p[1] * 1.04], 0.7, 0xffa31a, []);
      this.indGlow.push({ s, left: p[1] < 0 });
    }
    if (m.lightbar) {
      glow(m.lightbar.red, 1.6, 0xff2020, this.barGlow);
      glow(m.lightbar.blue, 1.6, 0x2a5cff, this.barGlow);
    }
    // headlight beams on the ground, ahead of the car
    for (const p of m.lights.head) {
      const b = new Sprite(beamTexture());
      b.anchor.set(0, 0.5);
      b.position.set(p[0], p[1]);
      b.width = 11;
      b.height = 5.5;
      b.alpha = 0.16;
      b.blendMode = 'add';
      this.beams.addChild(b);
    }
    this.beams.visible = false;
    if (!m.bike) {
      this.sprung.addChild(this.heads);
      // seen only through the windows
      if (tex?.glass) {
        const mask = new Sprite(tex.glass);
        mask.anchor.set(0.5);
        mask.scale.set(this.S);
        this.sprung.addChild(mask);
        this.heads.mask = mask;
      }
    }
  }

  /**
   * Who sits where: local seat points and colours. Drawn a little ahead of the seat, under the
   * windscreen, where you would see them from above.
   */
  /** Head position along the car: just behind the windscreen in front of the seat. */
  private headX(seat: Vec): number {
    const t = this.tex;
    if (!t) return seat[0] + 0.3;
    const row = Math.round(seat[1] * t.ppm + t.h / 2);
    if (row < 0 || row >= t.h) return seat[0] + 0.3;
    for (let x = seat[0]; x < seat[0] + 2.2; x += 1 / t.ppm) {
      const col = Math.round(x * t.ppm + t.w / 2);
      if (col >= t.w) break;
      if (t.glassA[row * t.w + col] > 128) return x + 0.07;
    }
    return seat[0] + 0.3;
  }

  setOccupants(list: { seat: Vec; hair: number; shirt: number }[]): void {
    const key = list.map((o) => `${o.seat[0]},${o.seat[1]},${o.hair},${o.shirt}`).join(';');
    if (key === this.headsKey) return;
    this.headsKey = key;
    const g = this.heads;
    g.clear();
    for (const o of list) {
      const x = this.headX(o.seat) * 100, y = o.seat[1] * 100;
      g.ellipse(x - 8, y, 16, 26).fill(o.shirt);
      g.circle(x + 6, y, 12).fill(0xc99a78);
      g.circle(x + 2, y, 11.5).fill(o.hair);
      g.ellipse(x + 30, y + 10, 16, 5).fill(0x3a2a20); // arms on the wheel
      g.ellipse(x + 30, y - 10, 16, 5).fill(0x3a2a20);
    }
    g.scale.set(0.01);
    g.alpha = 0.7;
  }

  private addPart(pt: PartTex, parent: Container): void {
    const b = new Sprite(pt.tex);
    b.anchor.set(0.5);
    b.scale.set(this.S);
    parent.addChild(b);
    this.bodySprites.push(b);
    if (pt.paint) {
      const p = new Sprite(pt.paint);
      p.anchor.set(0.5);
      p.scale.set(this.S);
      p.blendMode = 'multiply';
      parent.addChild(p);
      this.paintSprites.push(p);
    }
  }

  setRaised(up: boolean): void {
    this.beams.zIndex = up ? Z_DECK + 0.5 : Z_BEAMS;
  }

  destroy(): void {
    this.beams.destroy({ children: true });
  }

  setColor(c: number): void {
    this.color = c;
    for (const p of this.paintSprites) p.tint = c;
  }

  update(s: RigState, dt: number): void {
    const m = this.model;
    // the beams sit in the object layer under all cars: they follow the car's node
    const at = this.root.parent;
    if (at && !this.beams.destroyed) {
      this.beams.position.copyFrom(at.position);
      this.beams.rotation = at.rotation;
    }
    // body sway: the body slides over its tyres and shadow, and the side it leans toward grows a touch
    const px = s.pitch ?? 0, py = s.roll ?? 0;
    if (m.bike) {
      // a bike leans into the turn: seen from above it narrows and its top moves to the inside
      const ln = s.lean ?? 0;
      this.sprung.position.set(0, Math.sin(ln) * 0.35);
      this.sprung.scale.set(1, Math.cos(ln));
    } else {
      this.sprung.position.set(px, py);
      this.sprung.scale.set(1 + Math.abs(px) * 0.12, 1 + Math.abs(py) * 0.15);
    }
    // tyres: front ones steer; popped ones sit flat and dark
    this.tires.forEach((t, j) => {
      const i = m.bike ? j * 2 : j;
      t.rotation = i < 2 ? s.steer : 0;
      t.alpha = s.burnt ? 0.4 : 1;
      t.scale.y = s.popped[i] ? 0.007 : 0.01;
    });
    m.doors.forEach((d, i) => {
      const n = this.doorNodes[i];
      if (n) n.rotation = d.open * ease(s.doors[i]);
    });
    // lids flip up: squash toward the hinge and lighten as they face the sun
    const lid = (n: Container | undefined, bay: Sprite | undefined, k: number) => {
      if (!n) return;
      const e = ease(k);
      n.scale.x = 1 - e * 0.82;
      n.alpha = 1;
      if (bay) bay.visible = k > 0.01;
    };
    lid(this.hoodNode, this.engineBay, s.hood);
    lid(this.trunkNode, this.trunkBay, s.trunk);
    for (let z = 0; z < 4; z++) if (this.dentSprites[z]) this.dentSprites[z].alpha = Math.min(1, s.dents[z] * 1.3);
    const burntTint = s.burnt ? 0x3a3734 : 0xffffff;
    for (const b of this.bodySprites) b.tint = burntTint;
    for (const p of this.paintSprites) p.visible = !s.burnt;
    if (this.fallback) this.fallback.tint = s.burnt ? 0x3a3734 : 0xffffff;
    if (this.flashSprite) this.flashSprite.alpha = s.flash * 0.6;

    const lit = !s.burnt;
    for (const g of this.headGlow) g.visible = lit && s.headlights && !s.headBroken;
    this.beams.visible = lit && s.headlights && !s.headBroken;
    for (const g of this.tailGlow) {
      g.visible = lit && !s.tailBroken && (s.brake || s.headlights || s.reverse);
      g.alpha = s.brake ? 1 : 0.45;
      g.tint = s.reverse && !s.brake ? 0xfff6e0 : 0xff2a1a;
    }
    for (const { s: g, left } of this.indGlow) g.visible = lit && (left ? s.indL : s.indR);
    if (this.barGlow.length) {
      const on = lit && s.lightbar > 0;
      const ph = Math.floor(s.lightbar * 6) % 4;
      this.barGlow[0].visible = on && ph < 2 && ph !== 1;
      this.barGlow[1].visible = on && ph >= 2 && ph !== 3;
      void dt;
    }
  }
}

const ease = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
