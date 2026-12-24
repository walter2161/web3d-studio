// Signed-distance / metaball fields and marching cubes. Pure and DOM-free so
// it runs both inside the Web Worker and (as a fallback) on the main thread.
import { edgeTable as ET, triTable as TT } from 'three/examples/jsm/objects/MarchingCubes.js';

// Flat lookup tables (256 and 256×16 entries) shipped with three.js.
const edgeTable = ET as unknown as Int32Array;
const triTable = TT as unknown as Int32Array;

export type FieldShape =
  | { t: 'sphere'; c: number[]; r: number; sub?: boolean; k?: number }
  | { t: 'ellipsoid'; c: number[]; r: number[]; sub?: boolean; k?: number }
  | { t: 'capsule'; a: number[]; b: number[]; ra: number; rb: number; sub?: boolean; k?: number }
  | { t: 'box'; c: number[]; s: number[]; round: number; sub?: boolean; k?: number };

export interface FieldSpec {
  kind: 'sdf' | 'metaballs';
  shapes: FieldShape[];
  /** Default smooth-union radius (sdf) / iso threshold (metaballs). */
  smooth: number;
  threshold: number;
  /** Mirror the field across these axes (x, y, z flags). */
  mirror: [boolean, boolean, boolean];
}

export interface PolygonizeJob { spec: FieldSpec; min: number[]; max: number[]; dims: number[] }
export interface PolygonizeResult { positions: Float32Array; indices: Uint32Array }

const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

function shapeDistance(s: FieldShape, x: number, y: number, z: number): number {
  switch (s.t) {
    case 'sphere': return Math.hypot(x - s.c[0], y - s.c[1], z - s.c[2]) - s.r;
    case 'ellipsoid': {
      const px = x - s.c[0], py = y - s.c[1], pz = z - s.c[2];
      const k0 = Math.hypot(px / s.r[0], py / s.r[1], pz / s.r[2]);
      const k1 = Math.hypot(px / (s.r[0] * s.r[0]), py / (s.r[1] * s.r[1]), pz / (s.r[2] * s.r[2]));
      return k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -Math.min(s.r[0], s.r[1], s.r[2]);
    }
    case 'capsule': {
      const bx = s.b[0] - s.a[0], by = s.b[1] - s.a[1], bz = s.b[2] - s.a[2];
      const px = x - s.a[0], py = y - s.a[1], pz = z - s.a[2];
      const l2 = bx * bx + by * by + bz * bz;
      const h = l2 > 1e-12 ? Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / l2)) : 0;
      return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - (s.ra + (s.rb - s.ra) * h);
    }
    case 'box': {
      const qx = Math.abs(x - s.c[0]) - s.s[0] / 2 + s.round, qy = Math.abs(y - s.c[1]) - s.s[1] / 2 + s.round, qz = Math.abs(z - s.c[2]) - s.s[2] / 2 + s.round;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - s.round;
    }
  }
}

/** Field value at a point: negative inside, positive outside. */
export function fieldAt(spec: FieldSpec, x: number, y: number, z: number): number {
  if (spec.mirror[0]) x = Math.abs(x);
  if (spec.mirror[1]) y = Math.abs(y);
  if (spec.mirror[2]) z = Math.abs(z);
  if (spec.kind === 'metaballs') {
    let sum = 0;
    for (const s of spec.shapes) {
      if (s.t !== 'sphere') continue;
      const d2 = (x - s.c[0]) ** 2 + (y - s.c[1]) ** 2 + (z - s.c[2]) ** 2;
      sum += (s.sub ? -1 : 1) * (s.r * s.r) / Math.max(d2, 1e-9);
    }
    return spec.threshold - sum;
  }
  let d = Infinity;
  for (const s of spec.shapes) {
    const ds = shapeDistance(s, x, y, z);
    const k = s.k ?? spec.smooth;
    if (s.sub) d = d === Infinity ? Infinity : -smin(-d, ds, k);
    else d = d === Infinity ? ds : smin(d, ds, k);
  }
  return d;
}

// Cube edge → [corner offset x, y, z, axis] of the grid edge it lies on.
const EDGE: number[][] = [
  [0, 0, 0, 0], [1, 0, 0, 1], [0, 1, 0, 0], [0, 0, 0, 1],
  [0, 0, 1, 0], [1, 0, 1, 1], [0, 1, 1, 0], [0, 0, 1, 1],
  [0, 0, 0, 2], [1, 0, 0, 2], [1, 1, 0, 2], [0, 1, 0, 2],
];
// Cube corner offsets in the table's order.
const CORNER: number[][] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];

/** Marching cubes over the field, producing a welded indexed mesh. */
export function polygonize(job: PolygonizeJob): PolygonizeResult {
  const [nx, ny, nz] = job.dims;
  const sx = nx + 1, sy = ny + 1, sz = nz + 1;
  const dx = (job.max[0] - job.min[0]) / nx, dy = (job.max[1] - job.min[1]) / ny, dz = (job.max[2] - job.min[2]) / nz;
  const field = new Float32Array(sx * sy * sz);
  let p = 0;
  for (let k = 0; k < sz; k++) {
    const z = job.min[2] + k * dz;
    for (let j = 0; j < sy; j++) {
      const y = job.min[1] + j * dy;
      for (let i = 0; i < sx; i++) field[p++] = fieldAt(job.spec, job.min[0] + i * dx, y, z);
    }
  }
  const at = (i: number, j: number, k: number) => field[i + j * sx + k * sx * sy];
  const positions: number[] = [];
  const indices: number[] = [];
  const cache = new Map<number, number>();
  const vals = new Float32Array(8);
  const vert = new Int32Array(12);
  const step = [dx, dy, dz];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let cube = 0;
    for (let c = 0; c < 8; c++) {
      vals[c] = at(i + CORNER[c][0], j + CORNER[c][1], k + CORNER[c][2]);
      if (vals[c] < 0) cube |= 1 << c;
    }
    const bits = edgeTable[cube];
    if (!bits) continue;
    for (let e = 0; e < 12; e++) {
      if (!(bits & (1 << e))) continue;
      const [ox, oy, oz, axis] = EDGE[e];
      const gi = i + ox, gj = j + oy, gk = k + oz;
      const key = (gi + gj * sx + gk * sx * sy) * 3 + axis;
      let idx = cache.get(key);
      if (idx === undefined) {
        const a = at(gi, gj, gk);
        const b = at(gi + (axis === 0 ? 1 : 0), gj + (axis === 1 ? 1 : 0), gk + (axis === 2 ? 1 : 0));
        const t = Math.abs(b - a) > 1e-12 ? Math.max(0, Math.min(1, -a / (b - a))) : 0.5;
        const pos = [job.min[0] + gi * dx, job.min[1] + gj * dy, job.min[2] + gk * dz];
        pos[axis] += t * step[axis];
        idx = positions.length / 3;
        positions.push(pos[0], pos[1], pos[2]);
        cache.set(key, idx);
      }
      vert[e] = idx;
    }
    const row = cube * 16;
    for (let t = 0; triTable[row + t] !== -1; t += 3) {
      const a = vert[triTable[row + t]], b = vert[triTable[row + t + 1]], c = vert[triTable[row + t + 2]];
      // Negative-inside fields come out wound inwards with this table: flip.
      if (a !== b && b !== c && a !== c) indices.push(a, c, b);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Bounding box of the additive shapes, padded for blending. */
export function fieldBounds(spec: FieldSpec): { min: number[]; max: number[] } | null {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const grow = (c: number[], r: number[]) => { for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], c[a] - r[a]); max[a] = Math.max(max[a], c[a] + r[a]); } };
  for (const s of spec.shapes) {
    if (s.sub) continue;
    const m = spec.kind === 'metaballs' ? 1 / Math.sqrt(Math.max(0.05, spec.threshold)) + 0.6 : 1;
    if (s.t === 'sphere') grow(s.c, [s.r * m, s.r * m, s.r * m]);
    else if (s.t === 'ellipsoid') grow(s.c, s.r);
    else if (s.t === 'capsule') { grow(s.a, [s.ra, s.ra, s.ra]); grow(s.b, [s.rb, s.rb, s.rb]); }
    else grow(s.c, [s.s[0] / 2, s.s[1] / 2, s.s[2] / 2]);
  }
  if (!Number.isFinite(min[0])) return null;
  for (let a = 0; a < 3; a++) {
    if (spec.mirror[a]) { const m = Math.max(Math.abs(min[a]), Math.abs(max[a])); min[a] = -m; max[a] = m; }
  }
  return { min, max };
}
