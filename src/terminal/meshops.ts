// Pure mesh operations on MeshData (indexed triangles in plain arrays).
// No three.js, no DOM: everything here is unit-testable and worker-safe.
import type { MeshData } from './types';
import { fbm } from './rng';

export const vertexCount = (m: MeshData) => m.positions.length / 3;
export const triangleCount = (m: MeshData) => m.indices.length / 3;

export function cloneMesh(m: MeshData): MeshData {
  return {
    positions: m.positions.slice(),
    indices: m.indices.slice(),
    uvs: m.uvs ? m.uvs.slice() : undefined,
    colors: m.colors ? m.colors.slice() : undefined,
    polys: m.polys ? m.polys.map((p) => p.slice()) : undefined,
  };
}

/** Fan-triangulate polygons (triangles, quads or n-gons) into an index list. */
export function triangulate(polys: number[][]): number[] {
  const out: number[] = [];
  for (const p of polys) for (let i = 1; i < p.length - 1; i++) out.push(p[0], p[i], p[i + 1]);
  return out;
}

export function boundsOf(positions: ArrayLike<number>) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = positions[i + k];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  if (!positions.length) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

/** Merge vertices that share a position. `map[i]` = welded index of vertex i. */
export function weldByPosition(m: MeshData, eps = 1e-5): { mesh: MeshData; map: number[] } {
  const inv = 1 / eps;
  const seen = new Map<string, number>();
  const map: number[] = new Array(vertexCount(m));
  const positions: number[] = [];
  const uvs: number[] | undefined = m.uvs ? [] : undefined;
  const colors: number[] | undefined = m.colors ? [] : undefined;
  for (let i = 0; i < map.length; i++) {
    const x = m.positions[i * 3], y = m.positions[i * 3 + 1], z = m.positions[i * 3 + 2];
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let idx = seen.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      seen.set(key, idx);
      positions.push(x, y, z);
      if (uvs) uvs.push(m.uvs![i * 2], m.uvs![i * 2 + 1]);
      if (colors) colors.push(m.colors![i * 3], m.colors![i * 3 + 1], m.colors![i * 3 + 2]);
    }
    map[i] = idx;
  }
  const remap = (list: number[]) => list.map((i) => map[i]);
  const dedupe = (p: number[]) => p.filter((v, i) => v !== p[(i + 1) % p.length]);
  const polys = m.polys ? m.polys.map((p) => dedupe(remap(p))).filter((p) => p.length >= 3) : undefined;
  const indices: number[] = [];
  for (let i = 0; i < m.indices.length; i += 3) {
    const a = map[m.indices[i]], b = map[m.indices[i + 1]], c = map[m.indices[i + 2]];
    if (a !== b && b !== c && a !== c) indices.push(a, b, c);
  }
  return { mesh: { positions, indices, uvs, colors, polys }, map };
}

/** Smooth per-vertex normals (area weighted). */
export function computeNormals(positions: ArrayLike<number>, indices: ArrayLike<number>): Float32Array {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

function neighbours(count: number, indices: ArrayLike<number>): Array<Set<number>> {
  const nb: Array<Set<number>> = Array.from({ length: count }, () => new Set<number>());
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    nb[a].add(b); nb[a].add(c); nb[b].add(a); nb[b].add(c); nb[c].add(a); nb[c].add(b);
  }
  return nb;
}

/**
 * Run a position-editing function on the welded version of the mesh, then
 * copy the result back to every original vertex. Keeps split vertices (hard
 * edges, UV seams) glued together while they move.
 */
function editWelded(m: MeshData, fn: (pos: number[], idx: number[], normals: Float32Array) => void): MeshData {
  const { mesh: w, map } = weldByPosition(m);
  const normals = computeNormals(w.positions, w.indices);
  fn(w.positions, w.indices, normals);
  const out = cloneMesh(m);
  for (let i = 0; i < map.length; i++) {
    out.positions[i * 3] = w.positions[map[i] * 3];
    out.positions[i * 3 + 1] = w.positions[map[i] * 3 + 1];
    out.positions[i * 3 + 2] = w.positions[map[i] * 3 + 2];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Subdivision
// ---------------------------------------------------------------------------

/** One or more Catmull-Clark iterations. Output polygons are quads. */
export function catmullClark(m: MeshData, iterations = 1): MeshData {
  let cur = m;
  for (let it = 0; it < iterations; it++) cur = catmullClarkOnce(cur);
  return cur;
}

function catmullClarkOnce(m: MeshData): MeshData {
  const { mesh: w } = weldByPosition(m);
  const P = w.positions;
  const V = P.length / 3;
  const faces = w.polys ?? chunk3(w.indices);
  const F = faces.length;
  const hasUv = !!w.uvs, hasCol = !!w.colors;

  const facePt = new Float64Array(F * 3);
  for (let f = 0; f < F; f++) {
    const p = faces[f];
    for (const v of p) for (let k = 0; k < 3; k++) facePt[f * 3 + k] += P[v * 3 + k] / p.length;
  }

  interface Edge { a: number; b: number; faces: number[]; index: number }
  const edges = new Map<number, Edge>();
  const edgeList: Edge[] = [];
  const edgeOf = (a: number, b: number) => edges.get(a < b ? a * V + b : b * V + a)!;
  const vertFaces: number[][] = Array.from({ length: V }, () => []);
  const vertEdges: Edge[][] = Array.from({ length: V }, () => []);
  for (let f = 0; f < F; f++) {
    const p = faces[f];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      vertFaces[a].push(f);
      const key = a < b ? a * V + b : b * V + a;
      let e = edges.get(key);
      if (!e) {
        e = { a: Math.min(a, b), b: Math.max(a, b), faces: [], index: edgeList.length };
        edges.set(key, e);
        edgeList.push(e);
        vertEdges[a].push(e);
        vertEdges[b].push(e);
      }
      e.faces.push(f);
    }
  }
  const E = edgeList.length;
  const out = new Array<number>((V + E + F) * 3);

  // Edge points
  for (const e of edgeList) {
    const o = (V + e.index) * 3;
    for (let k = 0; k < 3; k++) {
      let s = P[e.a * 3 + k] + P[e.b * 3 + k];
      if (e.faces.length >= 2) {
        for (const f of e.faces) s += facePt[f * 3 + k];
        out[o + k] = s / (2 + e.faces.length);
      } else {
        out[o + k] = s / 2;
      }
    }
  }
  // Face points
  for (let f = 0; f < F; f++) for (let k = 0; k < 3; k++) out[(V + E + f) * 3 + k] = facePt[f * 3 + k];
  // Original vertices
  for (let v = 0; v < V; v++) {
    const es = vertEdges[v];
    const boundary = es.filter((e) => e.faces.length < 2);
    const n = vertFaces[v].length;
    for (let k = 0; k < 3; k++) {
      const p = P[v * 3 + k];
      if (boundary.length === 2) {
        let s = 6 * p;
        for (const e of boundary) s += P[(e.a === v ? e.b : e.a) * 3 + k];
        out[v * 3 + k] = s / 8;
      } else if (boundary.length > 0 || n < 3 || es.length === 0) {
        out[v * 3 + k] = p;
      } else {
        let fs = 0, rs = 0;
        for (const f of vertFaces[v]) fs += facePt[f * 3 + k];
        for (const e of es) rs += (P[e.a * 3 + k] + P[e.b * 3 + k]) / 2;
        out[v * 3 + k] = (fs / n + 2 * (rs / es.length) + (n - 3) * p) / n;
      }
    }
  }

  // Attributes are interpolated linearly (not smoothed).
  const lerpAttr = (src: number[] | undefined, size: number): number[] | undefined => {
    if (!src) return undefined;
    const r = new Array<number>((V + E + F) * size).fill(0);
    for (let i = 0; i < V * size; i++) r[i] = src[i];
    for (const e of edgeList) for (let k = 0; k < size; k++) r[(V + e.index) * size + k] = (src[e.a * size + k] + src[e.b * size + k]) / 2;
    for (let f = 0; f < F; f++) for (const v of faces[f]) for (let k = 0; k < size; k++) r[(V + E + f) * size + k] += src[v * size + k] / faces[f].length;
    return r;
  };

  const polys: number[][] = [];
  for (let f = 0; f < F; f++) {
    const p = faces[f];
    for (let i = 0; i < p.length; i++) {
      const prev = p[(i + p.length - 1) % p.length], cur = p[i], next = p[(i + 1) % p.length];
      polys.push([cur, V + edgeOf(cur, next).index, V + E + f, V + edgeOf(prev, cur).index]);
    }
  }
  return { positions: out, indices: triangulate(polys), uvs: hasUv ? lerpAttr(w.uvs, 2) : undefined, colors: hasCol ? lerpAttr(w.colors, 3) : undefined, polys };
}

const chunk3 = (idx: number[]) => { const r: number[][] = []; for (let i = 0; i < idx.length; i += 3) r.push([idx[i], idx[i + 1], idx[i + 2]]); return r; };

/**
 * Rebuild quads from consecutive triangle pairs that share an edge and face
 * the same way (how three.js primitives are triangulated). Adds `polys`.
 */
export function recoverQuads(m: MeshData): MeshData {
  if (m.polys) return m;
  const P = m.positions, I = m.indices, polys: number[][] = [];
  const normal = (a: number, b: number, c: number) => {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  for (let t = 0; t < I.length; t += 3) {
    const a = [I[t], I[t + 1], I[t + 2]];
    if (t + 5 < I.length) {
      const b = [I[t + 3], I[t + 4], I[t + 5]];
      const extra = b.filter((v) => !a.includes(v));
      if (extra.length === 1) {
        const na = normal(a[0], a[1], a[2]), nb = normal(b[0], b[1], b[2]);
        if (na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2] > 0.7) {
          // Insert the fourth vertex on the shared edge of the first triangle.
          for (let k = 0; k < 3; k++) {
            const u = a[k], v = a[(k + 1) % 3];
            if (b.includes(u) && b.includes(v)) { polys.push([a[(k + 2) % 3], u, extra[0], v]); break; }
          }
          t += 3;
          continue;
        }
      }
    }
    polys.push(a);
  }
  return { ...m, polys };
}

// ---------------------------------------------------------------------------
// Deformers
// ---------------------------------------------------------------------------

/** Laplacian smoothing. strength 0..1 per iteration. */
export function smooth(m: MeshData, iterations = 1, strength = 0.5): MeshData {
  return editWelded(m, (pos, idx) => {
    const nb = neighbours(pos.length / 3, idx);
    for (let it = 0; it < iterations; it++) {
      const next = pos.slice();
      for (let v = 0; v < nb.length; v++) {
        if (!nb[v].size) continue;
        let x = 0, y = 0, z = 0;
        for (const j of nb[v]) { x += pos[j * 3]; y += pos[j * 3 + 1]; z += pos[j * 3 + 2]; }
        const k = nb[v].size;
        next[v * 3] += (x / k - pos[v * 3]) * strength;
        next[v * 3 + 1] += (y / k - pos[v * 3 + 1]) * strength;
        next[v * 3 + 2] += (z / k - pos[v * 3 + 2]) * strength;
      }
      for (let i = 0; i < pos.length; i++) pos[i] = next[i];
    }
  });
}

export interface NoiseOpts { strength?: number; scale?: number; seed?: number; octaves?: number }
/** Push vertices along their normal by seeded fractal noise. */
export function noise(m: MeshData, o: NoiseOpts = {}): MeshData {
  const strength = o.strength ?? 0.1, scale = o.scale ?? 1, seed = o.seed ?? 1, octaves = o.octaves ?? 3;
  return editWelded(m, (pos, _idx, nrm) => {
    for (let i = 0; i < pos.length; i += 3) {
      const d = (fbm(pos[i] * scale + 31.7, pos[i + 1] * scale + 17.3, pos[i + 2] * scale + 5.1, seed, octaves) * 2 - 1) * strength;
      pos[i] += nrm[i] * d; pos[i + 1] += nrm[i + 1] * d; pos[i + 2] += nrm[i + 2] * d;
    }
  });
}

/** Push vertices along their normal by fn(x, y, z, index) * strength. */
export function displace(m: MeshData, fn: (x: number, y: number, z: number, i: number) => number, strength = 1): MeshData {
  return editWelded(m, (pos, _idx, nrm) => {
    for (let i = 0; i < pos.length; i += 3) {
      const d = fn(pos[i], pos[i + 1], pos[i + 2], i / 3) * strength;
      if (!Number.isFinite(d)) continue;
      pos[i] += nrm[i] * d; pos[i + 1] += nrm[i + 1] * d; pos[i + 2] += nrm[i + 2] * d;
    }
  });
}

type Axis = 'x' | 'y' | 'z';
// [along, u, v] — chosen so a positive twist is right-handed about the axis
// and bend direction 0 points along u (+X for the Y axis).
const AX: Record<Axis, [number, number, number]> = { x: [0, 2, 1], y: [1, 0, 2], z: [2, 1, 0] };

function alongAxis(m: MeshData, axis: Axis, fn: (t: number, h: number, u: number, v: number) => [number, number, number]): MeshData {
  const [a, ui, vi] = AX[axis];
  const { min, max } = boundsOf(m.positions);
  const h = Math.max(1e-9, max[a] - min[a]);
  const out = cloneMesh(m);
  for (let i = 0; i < out.positions.length; i += 3) {
    const r = fn(out.positions[i + a] - min[a], h, out.positions[i + ui], out.positions[i + vi]);
    out.positions[i + a] = min[a] + r[0];
    out.positions[i + ui] = r[1];
    out.positions[i + vi] = r[2];
  }
  return out;
}

/** Bend along an axis. angle and direction in degrees. */
export function bend(m: MeshData, angleDeg: number, axis: Axis = 'y', directionDeg = 0): MeshData {
  const angle = (angleDeg * Math.PI) / 180;
  if (Math.abs(angle) < 1e-6) return cloneMesh(m);
  const dir = (directionDeg * Math.PI) / 180, c = Math.cos(dir), s = Math.sin(dir);
  return alongAxis(m, axis, (t, h, u, v) => {
    const R = h / angle;
    const theta = t / R;
    const d = u * c + v * s; // coordinate along the bend direction
    const p = -u * s + v * c; // perpendicular, unchanged
    const d2 = R - (R - d) * Math.cos(theta);
    const t2 = (R - d) * Math.sin(theta);
    return [t2, d2 * c - p * s, d2 * s + p * c];
  });
}

/** Twist around an axis. angle in degrees over the full length. */
export function twist(m: MeshData, angleDeg: number, axis: Axis = 'y'): MeshData {
  const angle = (angleDeg * Math.PI) / 180;
  return alongAxis(m, axis, (t, h, u, v) => {
    const a = angle * (t / h), c = Math.cos(a), s = Math.sin(a);
    return [t, u * c + v * s, -u * s + v * c];
  });
}

/** Taper: scale the cross-section by 1 + amount at the far end. */
export function taper(m: MeshData, amount: number, axis: Axis = 'y'): MeshData {
  return alongAxis(m, axis, (t, h, u, v) => {
    const k = Math.max(0, 1 + amount * (t / h));
    return [t, u * k, v * k];
  });
}

// ---------------------------------------------------------------------------
// Sculpt
// ---------------------------------------------------------------------------

export type SculptType = 'inflate' | 'grab' | 'smooth' | 'crease';
export interface SculptOpts {
  pos: [number, number, number];
  radius: number;
  strength: number;
  type: SculptType;
  symmetry?: Axis | null;
  dir?: [number, number, number];
}

/** One brush dab (plus its mirror when symmetry is set), in mesh-local space. */
export function sculpt(m: MeshData, o: SculptOpts): MeshData {
  const dabs: Array<{ c: number[]; d?: number[] }> = [{ c: o.pos, d: o.dir }];
  if (o.symmetry) {
    const k = { x: 0, y: 1, z: 2 }[o.symmetry];
    if (Math.abs(o.pos[k]) > 1e-9) {
      const c = o.pos.slice(); c[k] = -c[k];
      const d = o.dir ? o.dir.slice() : undefined; if (d) d[k] = -d[k];
      dabs.push({ c, d });
    }
  }
  const r2 = o.radius * o.radius;
  return editWelded(m, (pos, idx, nrm) => {
    const nb = o.type === 'smooth' ? neighbours(pos.length / 3, idx) : null;
    for (const dab of dabs) {
      // Default grab direction = normal of the vertex closest to the brush centre.
      let dir = dab.d;
      if (o.type === 'grab' && !dir) {
        let best = Infinity, bi = 0;
        for (let i = 0; i < pos.length; i += 3) {
          const d = (pos[i] - dab.c[0]) ** 2 + (pos[i + 1] - dab.c[1]) ** 2 + (pos[i + 2] - dab.c[2]) ** 2;
          if (d < best) { best = d; bi = i; }
        }
        dir = [nrm[bi], nrm[bi + 1], nrm[bi + 2]];
      }
      const src = pos.slice();
      for (let i = 0; i < pos.length; i += 3) {
        const dx = src[i] - dab.c[0], dy = src[i + 1] - dab.c[1], dz = src[i + 2] - dab.c[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2) continue;
        const f = (1 - d2 / r2) ** 2;
        if (o.type === 'inflate') {
          for (let k = 0; k < 3; k++) pos[i + k] += nrm[i + k] * o.strength * f;
        } else if (o.type === 'grab') {
          for (let k = 0; k < 3; k++) pos[i + k] += dir![k] * o.strength * f;
        } else if (o.type === 'crease') {
          const pinch = Math.min(1, Math.abs(o.strength) / Math.max(1e-9, o.radius)) * 0.5 * f;
          pos[i] += -nrm[i] * o.strength * f * f - dx * pinch;
          pos[i + 1] += -nrm[i + 1] * o.strength * f * f - dy * pinch;
          pos[i + 2] += -nrm[i + 2] * o.strength * f * f - dz * pinch;
        } else if (nb) {
          const set = nb[i / 3];
          if (!set.size) continue;
          let x = 0, y = 0, z = 0;
          for (const j of set) { x += src[j * 3]; y += src[j * 3 + 1]; z += src[j * 3 + 2]; }
          const w = Math.max(0, Math.min(1, o.strength * f));
          pos[i] += (x / set.size - src[i]) * w;
          pos[i + 1] += (y / set.size - src[i + 1]) * w;
          pos[i + 2] += (z / set.size - src[i + 2]) * w;
        }
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Building blocks used by generators
// ---------------------------------------------------------------------------

/** Concatenate meshes into one (indices re-based; attributes kept when all have them). */
export function mergeMeshes(list: MeshData[]): MeshData {
  const allUv = list.every((m) => m.uvs), anyCol = list.some((m) => m.colors);
  const out: MeshData = { positions: [], indices: [], uvs: allUv ? [] : undefined, colors: anyCol ? [] : undefined };
  for (const m of list) {
    const base = out.positions.length / 3;
    for (const v of m.positions) out.positions.push(v);
    for (const i of m.indices) out.indices.push(i + base);
    if (allUv) for (const v of m.uvs!) out.uvs!.push(v);
    if (anyCol) {
      if (m.colors) for (const v of m.colors) out.colors!.push(v);
      else for (let i = 0; i < m.positions.length; i++) out.colors!.push(1);
    }
  }
  return out;
}

/** Apply a 4x4 column-major matrix (three.js elements order) to positions. */
export function transformMesh(m: MeshData, e: ArrayLike<number>): MeshData {
  const out = cloneMesh(m);
  const p = out.positions;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    p[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    p[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    p[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  const det = e[0] * (e[5] * e[10] - e[6] * e[9]) - e[4] * (e[1] * e[10] - e[2] * e[9]) + e[8] * (e[1] * e[6] - e[2] * e[5]);
  if (det < 0) {
    for (let i = 0; i < out.indices.length; i += 3) { const t = out.indices[i + 1]; out.indices[i + 1] = out.indices[i + 2]; out.indices[i + 2] = t; }
    if (out.polys) out.polys = out.polys.map((q) => q.slice().reverse());
  }
  return out;
}

export function paint(m: MeshData, rgb: [number, number, number]): MeshData {
  const colors = new Array<number>(m.positions.length);
  for (let i = 0; i < colors.length; i += 3) { colors[i] = rgb[0]; colors[i + 1] = rgb[1]; colors[i + 2] = rgb[2]; }
  return { ...m, colors };
}

export const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', ''), 16);
  // sRGB → linear, because vertex colours are consumed in linear space.
  const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
};

/** Rounded tube through a list of points with a radius per point. */
export function tubeMesh(points: number[][], radii: number[], radial = 12, caps: 'round' | 'flat' | 'none' = 'round'): MeshData {
  const n = points.length;
  // Tangents
  const tan: number[][] = points.map((_, i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  });
  // Parallel-transport frame
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  let up = Math.abs(tan[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let nrm = norm(cross(cross(tan[0], up), tan[0]));
  const frames: Array<{ n: number[]; b: number[] }> = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      // Project the previous normal onto the plane perpendicular to the new tangent.
      const d = nrm[0] * tan[i][0] + nrm[1] * tan[i][1] + nrm[2] * tan[i][2];
      nrm = norm([nrm[0] - d * tan[i][0], nrm[1] - d * tan[i][1], nrm[2] - d * tan[i][2]]);
    }
    frames.push({ n: nrm, b: norm(cross(tan[i], nrm)) });
  }
  // Rings: optional hemispherical caps add shrinking rings before/after.
  interface Ring { c: number[]; r: number; f: { n: number[]; b: number[] } }
  const rings: Ring[] = [];
  const capSteps = caps === 'round' ? 4 : 0;
  for (let s = capSteps; s >= 1; s--) {
    const a = (s / capSteps) * (Math.PI / 2);
    const r = radii[0];
    rings.push({ c: [points[0][0] - tan[0][0] * r * Math.sin(a), points[0][1] - tan[0][1] * r * Math.sin(a), points[0][2] - tan[0][2] * r * Math.sin(a)], r: Math.max(1e-4, r * Math.cos(a)), f: frames[0] });
  }
  for (let i = 0; i < n; i++) rings.push({ c: points[i], r: radii[i], f: frames[i] });
  for (let s = 1; s <= capSteps; s++) {
    const a = (s / capSteps) * (Math.PI / 2);
    const r = radii[n - 1], t = tan[n - 1];
    rings.push({ c: [points[n - 1][0] + t[0] * r * Math.sin(a), points[n - 1][1] + t[1] * r * Math.sin(a), points[n - 1][2] + t[2] * r * Math.sin(a)], r: Math.max(1e-4, r * Math.cos(a)), f: frames[n - 1] });
  }
  const positions: number[] = [], uvs: number[] = [], polys: number[][] = [];
  for (let i = 0; i < rings.length; i++) {
    const g = rings[i];
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      positions.push(
        g.c[0] + (g.f.n[0] * c + g.f.b[0] * s) * g.r,
        g.c[1] + (g.f.n[1] * c + g.f.b[1] * s) * g.r,
        g.c[2] + (g.f.n[2] * c + g.f.b[2] * s) * g.r,
      );
      uvs.push(j / radial, i / (rings.length - 1));
    }
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + ((j + 1) % radial);
    polys.push([a, b, b + radial, a + radial]);
  }
  if (caps !== 'none') {
    const first: number[] = [], last: number[] = [];
    for (let j = 0; j < radial; j++) { first.push(radial - 1 - j); last.push((rings.length - 1) * radial + j); }
    polys.push(first, last);
  }
  return { positions, indices: triangulate(polys), uvs, polys };
}

/** Axis-aligned box centred at c with full size s. */
export function boxMesh(c: number[], s: number[]): MeshData {
  const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2];
  const positions: number[] = [];
  for (const z of [-hz, hz]) for (const y of [-hy, hy]) for (const x of [-hx, hx]) positions.push(c[0] + x, c[1] + y, c[2] + z);
  const polys = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  // Split vertices per face so the box keeps hard edges.
  const out: MeshData = { positions: [], indices: [], polys: [] };
  for (const q of polys) {
    const base = out.positions.length / 3;
    for (const v of q) out.positions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
    out.polys!.push([base, base + 1, base + 2, base + 3]);
  }
  out.indices = triangulate(out.polys!);
  return out;
}

/** UV-sphere / ellipsoid centred at c with radii r. */
export function ellipsoidMesh(c: number[], r: number[], seg = 16, rings = 10): MeshData {
  const positions: number[] = [], uvs: number[] = [], polys: number[][] = [];
  for (let i = 0; i <= rings; i++) {
    const phi = (i / rings) * Math.PI;
    for (let j = 0; j < seg; j++) {
      const th = (j / seg) * Math.PI * 2;
      positions.push(c[0] + r[0] * Math.sin(phi) * Math.cos(th), c[1] + r[1] * Math.cos(phi), c[2] + r[2] * Math.sin(phi) * Math.sin(th));
      uvs.push(j / seg, 1 - i / rings);
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + ((j + 1) % seg);
    if (i === 0) polys.push([a, b + seg, a + seg]);
    else if (i === rings - 1) polys.push([a, b, a + seg]);
    else polys.push([a, b, b + seg, a + seg]);
  }
  return { positions, indices: triangulate(polys), uvs, polys };
}
