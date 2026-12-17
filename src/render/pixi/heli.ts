import { Container, Graphics, Sprite } from 'pixi.js';
import type { HeliView } from '../api';
import type { PixiWorld } from './world';

/** The police helicopter seen from above: body sprite, spinning rotor, offset ground shadow, searchlight pool. */
export class PixiHeli implements HeliView {
  private view = new Container();
  private rotor = new Graphics();
  private shadow = new Container();
  private beam = new Graphics();

  constructor(world: PixiWorld) {
    const { view, shadow, rotor, beam } = this;
    const tex = world.art?.sprite('veh_heli_body');
    if (tex) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.scale.set(11.5 / tex.width);
      view.addChild(s);
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.scale.set(11.5 / tex.width);
      sh.tint = 0x000000;
      sh.alpha = 0.28;
      shadow.addChild(sh);
    } else {
      const g = new Graphics().ellipse(1.5, 0, 3, 1.4).fill(0x1d2a44).rect(-5.5, -0.25, 6, 0.5).fill(0x1d2a44);
      view.addChild(g);
      shadow.addChild(new Graphics().ellipse(1.5, 0, 3, 1.4).fill({ color: 0, alpha: 0.28 }));
    }
    rotor.circle(0, 0, 5.4).fill({ color: 0x111111, alpha: 0.07 });
    for (let i = 0; i < 4; i++) {
      const g = new Graphics().roundRect(0, -0.14, 5.3, 0.28, 0.1).fill({ color: 0x15171b, alpha: 0.55 });
      g.rotation = (i * Math.PI) / 2;
      rotor.addChild(g);
    }
    rotor.position.set(0.9, 0);
    view.addChild(rotor);
    view.zIndex = 70;
    shadow.zIndex = 7;
    beam.circle(0, 0, 10).fill({ color: 0xfff6d8, alpha: 0.12 }).circle(0, 0, 6.5).fill({ color: 0xfff6d8, alpha: 0.14 }).circle(0, 0, 3.5).fill({ color: 0xffffff, alpha: 0.12 });
    beam.blendMode = 'add';
    beam.zIndex = 27;
    world.objectLayer.addChild(shadow, beam, view);
  }

  set(x: number, y: number, angle: number, rotor: number, light: readonly [number, number], lightAlpha: number): void {
    this.view.position.set(x, y);
    this.view.rotation = angle;
    this.rotor.rotation = rotor;
    // the shadow falls south-east of a craft flying high
    this.shadow.position.set(x + 7, y + 10);
    this.shadow.rotation = angle;
    this.beam.position.set(light[0], light[1]);
    this.beam.alpha = lightAlpha;
  }

  destroy(): void {
    this.view.destroy({ children: true });
    this.shadow.destroy({ children: true });
    this.beam.destroy();
  }
}
