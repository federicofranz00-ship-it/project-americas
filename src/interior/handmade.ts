import type { Vec } from '../map/types';
import type { Ctx, R, Room } from './plan';
import { Placer } from './plan';
import { ITEMS, type ItemType } from './furniture';

/**
 * Hand-authored interiors for the key buildings (robbery targets). Coordinates are in the
 * building's local frame (u along the front wall, v inward), written relative to the footprint size
 * so small edits to the footprint in the editor keep them valid.
 *
 * Returns null if the building has no hand-made interior (the procedural generator runs instead);
 * otherwise the rooms are laid out and the returned function furnishes them, called once the street
 * doors exist so their swing areas are kept clear.
 */
export function handmadePlan(ctx: Ctx): (() => void) | null {
  const b = ctx.b;
  if (!b.key || ctx.level > 0) return null;
  if (b.type === 'minimarket') return miniMarket(ctx);
  if (b.type === 'gunshop') return gunShop(ctx);
  if (b.type === 'gas_store') return gasStore(ctx);
  return null;
}

/** Explicit placement; skipped (not forced) if it would collide or block a door. */
function put(ctx: Ctx, P: Placer, type: ItemType, room: number, c: Vec, rot: number): boolean {
  const s = ITEMS[type];
  const [fw, fd] = rot % 2 ? [s.d, s.w] : [s.w, s.d];
  const r: R = [c[0] - fw / 2, c[1] - fd / 2, c[0] + fw / 2, c[1] + fd / 2];
  if (!P.free(r, ctx.rooms[room])) return false;
  P.put(type, ctx.rooms[room], c, rot);
  return true;
}

const R_ = (ctx: Ctx, id: number): Room => ctx.rooms[id];
/** Inset from an exterior wall to the inside face (+ a hair). */
const IN = 0.3 + 0.03; // WALL_EXT (not imported: plan.ts imports this module)

function backRow(ctx: Ctx, v0: number, cuts: [Room['kind'], number][]): number[] {
  const ids: number[] = [];
  let u = 0;
  cuts.forEach(([kind, w], i) => {
    const u1 = i === cuts.length - 1 ? ctx.W : u + w;
    ids.push(ctx.room(kind, [u, v0, u1, ctx.D]));
    u = u1;
  });
  return ids;
}

const frontU = (ctx: Ctx, dflt: number) => (ctx.b.entrances.find((e) => e.kind === 'front')?.t ?? dflt) * ctx.W;

/** Mini-market: counter beside the door, aisles on the other side, drinks coolers, back office with the safe. */
function miniMarket(ctx: Ctx): () => void {
  const { W, D } = ctx;
  const sv1 = D - Math.max(3.5, D * 0.33);
  const sales = ctx.room('sales', [0, 0, W, sv1], 'checker');
  const [wc, office, store] = backRow(ctx, sv1, [['restroom', 2.4], ['office', 3.6], ['storage', 0]]);
  ctx.connect(sales, store, 'hinged', 0.12);
  ctx.connect(store, office, 'hinged', 0.5, 0.9, true);
  ctx.connect(sales, wc, 'hinged', 0.5, 0.85);
  return () => {
    const P = new Placer(ctx);
    const eu = frontU(ctx, 0.4);
    const right = eu < W / 2; // aisles on the roomier side of the door
    // checkout counter beside the door, cashier behind it facing the customers
    put(ctx, P, 'store_counter', sales, [Math.min(W - 1.6, Math.max(1.6, right ? eu - 3.4 : eu + 3.4)), 2.4], 2);
    // aisles: gondolas running front to back, centred in the space behind the counter line
    const v0 = 3.1, v1 = sv1 - 1.1;
    const rows = Math.max(1, Math.floor((v1 - v0 + 1.0) / 3.6));
    const len = (v1 - v0 - (rows - 1) * 1.0) / rows;
    // aisles stop short of the coolers on the far wall
    const uMax = W - IN - 0.8 - 1.0 - 0.45, uMin = IN + 0.8 + 1.0 + 0.45;
    for (let i = 0; i < 4; i++) {
      const u = right ? eu + 2.2 + i * 2.4 : eu - 2.2 - i * 2.4;
      if (u > uMax || u < uMin) break;
      for (let j = 0; j < rows; j++) {
        const vc = v0 + j * (len + 1.0) + len / 2;
        put(ctx, P, 'shelf_gondola', sales, [u, vc], 1);
      }
    }
    // drinks coolers along the far side wall
    const sideU = right ? W - IN - 0.4 : IN + 0.4;
    for (let v = 1.4; v + 2.0 < sv1 - 0.3; v += 2.05) put(ctx, P, 'drinks_cooler', sales, [sideU, v + 1.0], right ? 1 : 3);
    P.wall('plant', R_(ctx, sales), ['top'], right ? 0.02 : 0.98);
    // (Session 9) shelving along the back wall, impulse buys by the till and the door
    for (const at of [0.3, 0.5, 0.7]) P.wall('wall_shelf', R_(ctx, sales), ['top'], at);
    P.wall('magazine_rack', R_(ctx, sales), ['bottom'], right ? 0.08 : 0.92);
    P.wall('basket_stack', R_(ctx, sales), ['bottom'], right ? 0.6 : 0.4);
    P.wall('vending_machine', R_(ctx, sales), ['bottom'], right ? 0.75 : 0.25);
    P.wall('stock_boxes', R_(ctx, store), ['left', 'top'], 0.4);
    // back of house
    P.wall('desk_set', R_(ctx, office), ['bottom', 'left']);
    P.wall('safe', R_(ctx, office), ['right', 'left', 'top'], 0.9);
    P.wall('filing_cabinet', R_(ctx, office), ['left', 'right'], 0.2);
    P.wall('wall_shelf', R_(ctx, store), ['bottom', 'right'], 0.3);
    P.wall('wall_shelf', R_(ctx, store), ['right', 'bottom'], 0.5);
    P.wall('pallets', R_(ctx, store), ['bottom', 'right', 'left'], 0.9);
    P.center('boxes', R_(ctx, store), 1);
    P.wall('toilet', R_(ctx, wc), ['bottom', 'left'], 0.2);
    P.wall('bath_sink', R_(ctx, wc), ['left', 'right', 'bottom'], 0.3);
  };
}

/** Gun shop: glass display cases across the floor, wall racks, a locked armory with the safe. */
function gunShop(ctx: Ctx): () => void {
  const { W, D } = ctx;
  const sv1 = D - Math.max(3.8, D * 0.36);
  const sales = ctx.room('sales', [0, 0, W, sv1], 'wood');
  const [wc, office, armory] = backRow(ctx, sv1, [['restroom', 2.4], ['office', Math.max(3, W * 0.28)], ['storage', 0]]);
  ctx.connect(sales, armory, 'hinged', 0.3, 0.95, true);
  ctx.connect(sales, office, 'hinged', 0.5, 0.9, true);
  ctx.connect(office, wc, 'hinged', 0.5, 0.8);
  return () => {
    const P = new Placer(ctx);
    const eu = frontU(ctx, 0.5);
    // display cases in a line across the shop, split by the walkway from the door
    const cv = Math.min(sv1 - 1.6, 3.6);
    for (const du of [3.4, 5.5, 7.6]) for (const s of [-1, 1]) put(ctx, P, 'gun_case', sales, [eu + s * du, cv], 2);
    // till at the back corner
    put(ctx, P, 'store_counter', sales, [eu > W / 2 ? 2.0 : W - 2.0, sv1 - 1.0], 2);
    // racks on the side walls
    for (const v of [1.9, 4.4]) {
      if (v + 1.3 > sv1 - 0.2) break;
      put(ctx, P, 'gun_rack', sales, [IN + 0.2, v], 3);
      put(ctx, P, 'gun_rack', sales, [W - IN - 0.2, v], 1);
    }
    P.wall('gun_rack', R_(ctx, armory), ['bottom', 'right'], 0.4);
    P.wall('gun_rack', R_(ctx, armory), ['right', 'bottom'], 0.5);
    P.wall('safe', R_(ctx, armory), ['left', 'bottom'], 0.8);
    P.wall('boxes', R_(ctx, armory), ['bottom', 'left'], 0.95);
    P.wall('desk_set', R_(ctx, office), ['bottom', 'left']);
    P.wall('filing_cabinet', R_(ctx, office), ['right', 'left'], 0.8);
    P.wall('toilet', R_(ctx, wc), ['bottom', 'left'], 0.3);
    P.wall('bath_sink', R_(ctx, wc), ['left', 'right', 'bottom'], 0.3);
  };
}

/** Gas-station store: counter facing the pumps, two aisles, coolers on the back wall, office with the safe. */
function gasStore(ctx: Ctx): () => void {
  const { W, D } = ctx;
  const sv1 = D - Math.max(3.2, D * 0.34);
  const sales = ctx.room('sales', [0, 0, W, sv1], 'checker');
  const [wc, office, store] = backRow(ctx, sv1, [['restroom', 2.4], ['office', 3.0], ['storage', 0]]);
  ctx.connect(sales, wc, 'hinged', 0.5, 0.85);
  ctx.connect(sales, store, 'hinged', 0.15);
  ctx.connect(store, office, 'hinged', 0.5, 0.9, true);
  return () => {
    const P = new Placer(ctx);
    const eu = frontU(ctx, 0.5);
    const counterLeft = eu > W / 2;
    put(ctx, P, 'store_counter', sales, [counterLeft ? eu - 3.0 : eu + 3.0, 2.2], 2);
    // aisles on the other side of the door
    const vc = Math.max(3.2, sv1 - IN - 1.6);
    for (let i = 0; i < 3; i++) put(ctx, P, 'shelf_gondola', sales, [counterLeft ? eu + 2.2 + i * 2.2 : eu - 2.2 - i * 2.2, vc], 1);
    P.wall('drinks_cooler', R_(ctx, sales), [counterLeft ? 'right' : 'left', 'bottom'], 0.6);
    P.wall('wall_shelf', R_(ctx, sales), [counterLeft ? 'left' : 'right'], 0.7);
    P.wall('desk_set', R_(ctx, office), ['bottom', 'left']);
    P.wall('safe', R_(ctx, office), ['right', 'left', 'top'], 0.9);
    P.wall('wall_shelf', R_(ctx, store), ['bottom', 'right'], 0.5);
    P.wall('boxes', R_(ctx, store), ['right', 'bottom'], 0.7);
    // (Session 9) a fuller shop: a second row of aisles, more coolers, snacks and magazines by the till
    for (let i = 0; i < 3; i++) put(ctx, P, 'shelf_gondola', sales, [counterLeft ? eu + 2.2 + i * 2.2 : eu - 2.2 - i * 2.2, vc - 2.4], 1);
    P.wall('drinks_cooler', R_(ctx, sales), [counterLeft ? 'right' : 'left', 'bottom'], 0.25);
    P.wall('drinks_cooler', R_(ctx, sales), ['top'], counterLeft ? 0.85 : 0.15);
    P.wall('magazine_rack', R_(ctx, sales), ['bottom'], counterLeft ? 0.35 : 0.65);
    P.wall('basket_stack', R_(ctx, sales), ['bottom'], counterLeft ? 0.62 : 0.38);
    P.wall('wall_shelf', R_(ctx, sales), [counterLeft ? 'left' : 'right'], 0.3);
    // whatever floor is still open gets aisles, a walkway round each
    P.grid('shelf_gondola', R_(ctx, sales), 1, 1.4, 1.5, 1.6, 6);
    P.wall('stock_boxes', R_(ctx, store), ['left', 'top'], 0.3);
    P.wall('stock_boxes', R_(ctx, store), ['top', 'left'], 0.7);
    P.wall('mop_bucket', R_(ctx, store), ['bottom', 'left'], 0.1);
    P.wall('toilet', R_(ctx, wc), ['bottom', 'left'], 0.2);
    P.wall('bath_sink', R_(ctx, wc), ['left', 'right', 'bottom'], 0.3);
  };
}
