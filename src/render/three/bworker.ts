/** Builds the buildings of a chunk off the main thread (buildings.ts). */
import type { Building } from '../../map/types';
import { buildChunk } from './buildings';

interface Job {
  key: string;
  token: number;
  list: Building[];
}

self.onmessage = (e: MessageEvent<Job>) => {
  const { key, token, list } = e.data;
  const out = buildChunk(list);
  const transfer = [out.solid.pos.buffer, out.solid.col.buffer, out.solid.nrm.buffer, out.glass.pos.buffer, out.glass.col.buffer, out.glass.nrm.buffer];
  (self as unknown as Worker).postMessage({ key, token, out }, transfer as ArrayBuffer[]);
};
