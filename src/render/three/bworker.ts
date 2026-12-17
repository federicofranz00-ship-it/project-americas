/** Builds the buildings of a chunk off the main thread (buildings.ts). */
import type { Building } from '../../map/types';
import { buildChunk, type Style } from './buildings';

interface Job {
  key: string;
  token: number;
  list: Building[];
  styles?: Style[];
  detail?: boolean;
}

self.onmessage = (e: MessageEvent<Job>) => {
  const { key, token, list, styles, detail } = e.data;
  const out = buildChunk(list, styles, detail ?? true);
  const transfer = [out.solid.pos.buffer, out.solid.col.buffer, out.solid.nrm.buffer, out.glass.pos.buffer, out.glass.col.buffer, out.glass.nrm.buffer];
  (self as unknown as Worker).postMessage({ key, token, out }, transfer as ArrayBuffer[]);
};
