// Organic modelling: SDF shapes with smooth union and metaballs, converted to
// a mesh by marching cubes in a Web Worker.
import { core } from './core';
import { command } from './registry';
import { W3DError, bool, checkKeys, num, oneOf, vec3 } from './validate';
import { COMMON_KEYS, createMesh } from './primitives';
import { fieldBounds, polygonize, type FieldShape, type FieldSpec, type PolygonizeJob, type PolygonizeResult } from './marching';
import type { Handle } from './handle';
import type { MeshData, Vec3 } from './types';

let worker: Worker | null = null;
let workerBroken = false;
let jobId = 0;
const pending = new Map<number, { resolve: (r: PolygonizeResult) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./marching.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<any>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve({ positions: e.data.positions, indices: e.data.indices });
    };
    worker.onerror = () => {
      workerBroken = true;
      worker?.terminate();
      worker = null;
      for (const p of pending.values()) p.reject(new Error('__worker_unavailable__'));
      pending.clear();
    };
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

/** Run marching cubes in the worker; fall back to the main thread if workers are unavailable. */
export async function runPolygonize(job: PolygonizeJob): Promise<{ result: PolygonizeResult; inWorker: boolean }> {
  const w = getWorker();
  if (w) {
    try {
      const result = await new Promise<PolygonizeResult>((resolve, reject) => {
        const id = ++jobId;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, job });
      });
      return { result, inWorker: true };
    } catch (err: any) {
      if (err?.message !== '__worker_unavailable__') throw err;
    }
  }
  return { result: polygonize(job), inWorker: false };
}

const BUILD_KEYS = [...COMMON_KEYS, 'resolution'] as const;

async function buildField(spec: FieldSpec, resolution: number, opts: any, cmd: string, base: string): Promise<Handle> {
  const b = fieldBounds(spec);
  if (!b) throw new W3DError('adicione ao menos uma forma antes de gerar a malha.', cmd);
  const size = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
  const longest = Math.max(size[0], size[1], size[2]);
  const cell = longest / resolution;
  const pad = cell * 2 + (spec.kind === 'sdf' ? spec.smooth * 0.5 : 0);
  const min = b.min.map((v) => v - pad), max = b.max.map((v) => v + pad);
  const dims = [0, 1, 2].map((a) => Math.max(2, Math.ceil((max[a] - min[a]) / cell)));
  const cells = dims[0] * dims[1] * dims[2];
  if (cells > 12_000_000 && !core.allowHeavy) throw new W3DError(`resolução ${resolution} gera ${Math.round(cells / 1e6)} milhões de células; reduza "resolution" ou use w3d.config({ allowHeavy: true }).`, cmd);
  if (cells > 3_000_000) core.warn(`w3d.${cmd}: resolução alta (${Math.round(cells / 1e6)} milhões de células) — pode levar alguns segundos.`);
  for (let a = 0; a < 3; a++) max[a] = min[a] + dims[a] * cell;
  const { result, inWorker } = await runPolygonize({ spec, min, max, dims });
  core.lastJob = inWorker ? 'worker' : 'main';
  core.check();
  if (!result.indices.length) throw new W3DError('a superfície ficou vazia (formas pequenas demais para a resolução, ou totalmente subtraídas).', cmd);
  const mesh: MeshData = { positions: Array.from(result.positions), indices: Array.from(result.indices) };
  return createMesh(mesh, base, opts, cmd);
}

class SdfBuilder {
  private spec: FieldSpec;
  private resolution: number;
  constructor(smooth: number, resolution: number, mirror: [boolean, boolean, boolean]) {
    this.spec = { kind: 'sdf', shapes: [], smooth, threshold: 0, mirror };
    this.resolution = resolution;
  }
  private push(shape: FieldShape, o: any, cmd: string) {
    checkKeys(o, ['subtract', 'smooth'], cmd);
    if (o?.subtract !== undefined) shape.sub = bool(o.subtract, 'subtract', cmd, false);
    if (o?.smooth !== undefined) shape.k = num(o.smooth, 'smooth', cmd, { min: 0 });
    if (shape.sub && !this.spec.shapes.some((s) => !s.sub)) throw new W3DError('a primeira forma não pode ser subtração: não há nada para cortar ainda.', cmd);
    this.spec.shapes.push(shape);
    if (this.spec.shapes.length > 2000) throw new W3DError('limite de 2000 formas por campo SDF.', cmd);
    return this;
  }
  sphere(pos: Vec3, radius: number, o: any = {}) { return this.push({ t: 'sphere', c: vec3(pos, 'pos', 'sdf.sphere'), r: num(radius, 'radius', 'sdf.sphere', { min: 1e-6 }) }, o, 'sdf.sphere'); }
  ellipsoid(pos: Vec3, radii: Vec3, o: any = {}) {
    const r = vec3(radii, 'radii', 'sdf.ellipsoid');
    if (r.some((v) => v <= 0)) throw new W3DError('"radii" deve ter três valores positivos.', 'sdf.ellipsoid');
    return this.push({ t: 'ellipsoid', c: vec3(pos, 'pos', 'sdf.ellipsoid'), r }, o, 'sdf.ellipsoid');
  }
  capsule(a: Vec3, b: Vec3, radius: number | [number, number], o: any = {}) {
    const ra = Array.isArray(radius) ? num(radius[0], 'radius[0]', 'sdf.capsule', { min: 1e-6 }) : num(radius, 'radius', 'sdf.capsule', { min: 1e-6 });
    const rb = Array.isArray(radius) ? num(radius[1], 'radius[1]', 'sdf.capsule', { min: 1e-6 }) : ra;
    return this.push({ t: 'capsule', a: vec3(a, 'a', 'sdf.capsule'), b: vec3(b, 'b', 'sdf.capsule'), ra, rb }, o, 'sdf.capsule');
  }
  box(pos: Vec3, size: Vec3 | number, o: any = {}) {
    const { round, ...rest } = o || {};
    const s = vec3(size, 'size', 'sdf.box', undefined, true);
    if (s.some((v) => v <= 0)) throw new W3DError('"size" deve ser positivo.', 'sdf.box');
    const r = num(round, 'round', 'sdf.box', { def: 0, min: 0, max: Math.min(s[0], s[1], s[2]) / 2 });
    return this.push({ t: 'box', c: vec3(pos, 'pos', 'sdf.box'), s, round: r }, rest, 'sdf.box');
  }
  get count() { return this.spec.shapes.length; }
  async build(opts: any = {}): Promise<Handle> {
    core.check();
    checkKeys(opts, BUILD_KEYS, 'sdf.build');
    const res = num(opts.resolution, 'resolution', 'sdf.build', { def: this.resolution, int: true, min: 8, max: 256 });
    return buildField({ ...this.spec, shapes: this.spec.shapes.slice() }, res, opts, 'sdf', 'Organic');
  }
}

command({
  name: 'sdf', group: 'Malha e orgânico',
  signature: 'w3d.sdf({ smooth = 0.1, resolution = 48, mirror }) → construtor; depois .sphere(pos, r) .ellipsoid(pos, [rx, ry, rz]) .capsule(a, b, r | [ra, rb]) .box(pos, size, { round }) e await .build({ name, pos, material, resolution })',
  description: 'Modelagem orgânica por campos de distância: as formas se fundem com união suave (smooth = raio da fusão) e viram malha por marching cubes em Web Worker. Cada forma aceita { subtract: true, smooth }. mirror: "x" espelha tudo no eixo (simetria).',
  example: 'const s = w3d.sdf({ smooth: 0.25, resolution: 56, mirror: "x" })\ns.ellipsoid([0, 1, 0], [0.6, 0.8, 0.5])\n .sphere([0, 2, 0.1], 0.45)\n .capsule([0.5, 1.3, 0], [1.1, 0.6, 0.2], [0.18, 0.1])\n .sphere([0.18, 2.1, 0.45], 0.1, { subtract: true })\nconst corpo = await s.build({ name: "Criatura", material: { color: "#7fbf6a", roughness: 0.8 } })',
  returns: 'construtor encadeável; .build() devolve Promise<Handle>',
}, (opts: any = {}) => {
  checkKeys(opts, ['smooth', 'resolution', 'mirror'], 'sdf');
  const m = opts.mirror;
  const axes = m === undefined || m === null || m === false ? '' : String(m).toLowerCase();
  if (axes && !/^[xyz]{1,3}$/.test(axes)) throw new W3DError('"mirror" deve ser "x", "y", "z" ou combinação (ex.: "xz").', 'sdf');
  return new SdfBuilder(
    num(opts.smooth, 'smooth', 'sdf', { def: 0.1, min: 0 }),
    num(opts.resolution, 'resolution', 'sdf', { def: 48, int: true, min: 8, max: 256 }),
    [axes.includes('x'), axes.includes('y'), axes.includes('z')],
  );
});

command({
  name: 'metaballs', group: 'Malha e orgânico',
  signature: 'await w3d.metaballs([{ pos, radius, negative }], { threshold = 1, resolution = 48, name, pos, material }) → Handle',
  description: 'Metaballs clássicas: cada bola soma um campo de influência e a superfície aparece onde a soma atinge o threshold (menor = mais gordo). Malha gerada por marching cubes em Web Worker.',
  example: 'const blob = await w3d.metaballs([\n  { pos: [0, 1, 0], radius: 0.8 },\n  { pos: [0.9, 1.3, 0], radius: 0.5 },\n  { pos: [-0.7, 0.6, 0.3], radius: 0.6 },\n], { resolution: 56, material: { color: "#d94f70", roughness: 0.3, clearcoat: 1 } })',
  returns: 'Promise<Handle>',
}, async (balls: any, opts: any = {}) => {
  checkKeys(opts, [...BUILD_KEYS, 'threshold'], 'metaballs');
  if (!Array.isArray(balls) || !balls.length) throw new W3DError('passe uma lista de bolas [{ pos, radius }].', 'metaballs');
  if (balls.length > 2000) throw new W3DError('limite de 2000 bolas.', 'metaballs');
  const shapes: FieldShape[] = balls.map((b: any, i: number) => {
    checkKeys(b, ['pos', 'radius', 'negative'], `metaballs[${i}]`);
    return { t: 'sphere', c: vec3(b?.pos, `[${i}].pos`, 'metaballs'), r: num(b?.radius, `[${i}].radius`, 'metaballs', { min: 1e-6 }), sub: bool(b?.negative, 'negative', 'metaballs', false) };
  });
  const spec: FieldSpec = { kind: 'metaballs', shapes, smooth: 0, threshold: num(opts.threshold, 'threshold', 'metaballs', { def: 1, min: 0.05, max: 50 }), mirror: [false, false, false] };
  return buildField(spec, num(opts.resolution, 'resolution', 'metaballs', { def: 48, int: true, min: 8, max: 256 }), opts, 'metaballs', 'Metaballs');
});

export { oneOf };
