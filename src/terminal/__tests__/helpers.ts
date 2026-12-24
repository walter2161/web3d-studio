import { createMemoryHost, setHost, getHost } from '../host';
import { core } from '../core';
import { createW3D } from '../index';
import type { MeshData } from '../types';

/** Fresh empty scene and a w3d bound to it. */
export function fresh() {
  setHost(createMemoryHost());
  core.sync();
  core.allowHeavy = false;
  return createW3D();
}
export const host = () => getHost();

/** Signed volume of a closed mesh: positive when faces point outwards. */
export function volume(m: Pick<MeshData, 'positions' | 'indices'>): number {
  const p = m.positions;
  let v = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = m.indices[i] * 3, b = m.indices[i + 1] * 3, c = m.indices[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
export const meshOf = (h: any): MeshData => { const g = h.obj.geometry; return { positions: g.positions, indices: g.indices }; };

/** Run a script and fail loudly with the script's own error message. */
export async function run(w3d: any, code: string) {
  const r = await w3d.run(code);
  if (!r.ok) throw new Error(`script falhou (linha ${r.line}): ${r.error}`);
  return r.result;
}
