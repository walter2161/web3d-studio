// Web Worker entry: marching cubes off the main thread so the interface never
// freezes while an organic mesh is being built.
import { polygonize, type PolygonizeJob } from './marching';

self.onmessage = (e: MessageEvent<{ id: number; job: PolygonizeJob }>) => {
  try {
    const res = polygonize(e.data.job);
    (self as any).postMessage({ id: e.data.id, positions: res.positions, indices: res.indices }, [res.positions.buffer, res.indices.buffer]);
  } catch (err: any) {
    (self as any).postMessage({ id: e.data.id, error: err?.message || String(err) });
  }
};
