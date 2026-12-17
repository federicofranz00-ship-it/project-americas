/** Builds the buildings and the props of a chunk off the main thread (buildings.ts, propkit.ts). */
import type { Building } from '../../map/types';
import { buildChunk, type Style } from './buildings';
import { buildProps, loadPropKit, type PropItem, type PropKit } from './propkit';

interface Job {
  key: string;
  token: number;
  list: Building[];
  styles?: Style[];
  detail?: boolean;
}

interface PropJob {
  props: true;
  key: string;
  token: number;
  items: PropItem[];
  base: string;
}

let kit: Promise<PropKit> | undefined;
const post = (msg: unknown, transfer: ArrayBufferLike[]) => (self as unknown as Worker).postMessage(msg, transfer as ArrayBuffer[]);

self.onmessage = (e: MessageEvent<Job | PropJob>) => {
  const d = e.data;
  if ('props' in d) {
    const { key, token, items } = d;
    (kit ??= loadPropKit(d.base))
      .then((k) => {
        const out = buildProps(items, k);
        post({ key, ptoken: token, props: out }, [out.solid.pos.buffer, out.solid.col.buffer, out.solid.fx.buffer, out.flat.pos.buffer, out.flat.col.buffer, out.flat.fx.buffer]);
      })
      .catch((err) => post({ key, ptoken: token, propsFail: String(err) }, []));
    return;
  }
  const { key, token, list, styles, detail } = d;
  const out = buildChunk(list, styles, detail ?? true);
  post({ key, token, out }, [out.solid.pos.buffer, out.solid.col.buffer, out.solid.nrm.buffer, out.glass.pos.buffer, out.glass.col.buffer, out.glass.nrm.buffer]);
};
