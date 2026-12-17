import type { Game } from './Game';
import { makeHealth, makeTransform } from './components';
import { CAT } from '../engine/physics';
import { CHAR_RADIUS } from '../engine/units';

/** Z order of characters outdoors; indoors they are lifted above the interior layer. */
import { Z_CHARACTER } from '../render/layers';
export { Z_CHARACTER };

/** The protagonist: a dynamic circle body with the layered, procedurally animated rig. */
export function addPlayer(game: Game, x: number, y: number): number {
  const body = game.physics.dynamicCircle(CHAR_RADIUS, {
    x,
    y,
    density: 300, // ~75 kg
    fixedRotation: true,
    friction: 0,
    category: CAT.CHARACTER,
    userData: { kind: 'player' },
  });
  const { view, rig } = game.gfx.character();

  const e = game.ecs.create();
  body.setUserData({ kind: 'player', entity: e });
  game.ecs.add(e, 'transform', makeTransform(x, y));
  game.ecs.add(e, 'body', body);
  game.ecs.add(e, 'view', view);
  game.ecs.add(e, 'rig', rig);
  game.ecs.add(e, 'character', {
    walkSpeed: 1.6,
    runSpeed: 3.6,
    sprintSpeed: 6.2,
    accel: 28,
    facing: 0,
    turnRate: 14,
    moveState: 'idle',
    crouch: false,
    handsUp: false,
    prevFacing: 0,
    level: 0,
  });
  game.ecs.add(e, 'health', makeHealth());
  game.ecs.add(e, 'player', true);
  game.ecs.add(e, 'cameraTarget', true);
  game.ecs.add(e, 'faceView', true);
  game.camera.snapTo(x, y);
  return e;
}
