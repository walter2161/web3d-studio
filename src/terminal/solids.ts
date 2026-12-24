// Solids: CSG booleans (three-bvh-csg), extrude with holes and bevel, lathe,
// sweep and loft along a curve, and skinTube for limbs and branches.
import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';
import { core } from './core';
import { command } from './registry';
import { Handle, resolveId } from './handle';
import { COMMON_KEYS, createMesh } from './primitives';
import { W3DError, bool, checkKeys, num, oneOf, r5, str } from './validate';
import { currentGeometry, geometryToMesh, hasMesh, objectMatrix } from './geom';
import { triangulate, tubeMesh } from './meshops';
import { resolveMany } from './scene';
import type { MeshData, SceneObject } from './types';

const G = 'Sólidos';

// ---- booleans ---------------------------------------------------------------
function brushOf(o: SceneObject, cmd: string): Brush {
  if (!hasMesh(o) || o.type === 'instances') throw new W3DError(`"${o.name}" (${o.type}) não é um sólido e não pode entrar em uma booleana.`, cmd);
  const { geometry, evaluated } = currentGeometry(o);
  if (!geometry?.getAttribute('position')?.count) throw new W3DError(`"${o.name}" não tem geometria.`, cmd);
  if (!evaluated) core.warn(`w3d.${cmd}: os modificadores de "${o.name}" não puderam ser avaliados e foram ignorados.`);
  let g = geometry.index ? geometry.toNonIndexed() : geometry;
  const clean = new THREE.BufferGeometry();
  clean.setAttribute('position', g.getAttribute('position'));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  clean.setAttribute('normal', g.getAttribute('normal'));
  const count = g.getAttribute('position').count;
  clean.setAttribute('uv', g.getAttribute('uv') ?? new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  const brush = new Brush(clean);
  const m = objectMatrix(o);
  m.decompose(brush.position, brush.quaternion, brush.scale);
  brush.updateMatrixWorld(true);
  return brush;
}

async function booleanOp(op: 'union' | 'subtract' | 'intersect', a: any, b: any, opts: any = {}): Promise<Handle> {
  checkKeys(opts, ['keep', 'name', 'material'], op);
  const aId = resolveId(a, op, 'operando A');
  const bIds = resolveMany(b, op);
  if (bIds.includes(aId)) throw new W3DError('os operandos A e B são o mesmo objeto.', op);
  await core.rendered();
  const A = core.get(aId)!;
  let tris = 0;
  for (const id of [aId, ...bIds]) { const g = currentGeometry(core.get(id)!).geometry; tris += g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0; }
  core.budget(tris * 2, op);
  const evaluator = new Evaluator();
  evaluator.attributes = ['position', 'normal', 'uv'];
  evaluator.useGroups = false;
  let result: Brush = brushOf(A, op);
  const code = op === 'union' ? ADDITION : op === 'subtract' ? SUBTRACTION : INTERSECTION;
  for (const id of bIds) {
    core.check();
    result = evaluator.evaluate(result, brushOf(core.get(id)!, op), code) as Brush;
    result.updateMatrixWorld(true);
  }
  const g = result.geometry.clone();
  if (!g.getAttribute('position')?.count) throw new W3DError(`o resultado ficou vazio (${op === 'intersect' ? 'os objetos não se tocam' : 'A foi totalmente removido'}).`, op);
  // Result is in world space: keep A's position as the pivot of the new object.
  g.translate(-A.position[0], -A.position[1], -A.position[2]);
  const mesh = geometryToMesh(g);
  const name = opts.name !== undefined ? str(opts.name, 'name', op) : A.name;
  const material = opts.material ?? A.material;
  const keep = bool(opts.keep, 'keep', op, false);
  const parent = A.parentId && core.get(A.parentId) ? A.parentId : undefined;
  if (!keep) core.remove([aId, ...bIds]);
  const h = createMesh(mesh, 'Boolean', { name, pos: A.position, material, color: material ? undefined : A.color, parent }, op);
  return h;
}

const boolDoc = (name: string, verb: string, ex: string) => ({
  name, group: G, signature: `await w3d.${name}(a, b | [b1, b2...], { keep = false, name, material }) → Handle`,
  description: `Booleana (three-bvh-csg): ${verb}. Os operandos são apagados (keep: true os mantém); o resultado herda nome, material e posição de A.`,
  example: ex, returns: 'Promise<Handle> da malha resultante',
});
command(boolDoc('union', 'une A e B em um sólido', 'const corpo = await w3d.union(w3d.box(), w3d.sphere({ pos: [0.5, 0.5, 0], radius: 0.6 }))'), (a: any, b: any, o?: any) => booleanOp('union', a, b, o));
command(boolDoc('subtract', 'remove de A o volume de B', 'const furo = await w3d.subtract(w3d.box({ size: 2 }), w3d.cylinder({ radius: 0.5, height: 3 }))'), (a: any, b: any, o?: any) => booleanOp('subtract', a, b, o));
command(boolDoc('intersect', 'mantém só o volume comum a A e B', 'const lente = await w3d.intersect(w3d.sphere({ radius: 1 }), w3d.sphere({ radius: 1, pos: [1, 0, 0] }))'), (a: any, b: any, o?: any) => booleanOp('intersect', a, b, o));

// ---- 2D shapes ----------------------------------------------------------------
type P2 = [number, number];
function pts2(v: any, name: string, cmd: string, min = 3): P2[] {
  if (!Array.isArray(v) || v.length < min) throw new W3DError(`"${name}" deve ser uma lista com pelo menos ${min} pontos [x, z].`, cmd);
  return v.map((p: any, i: number) => {
    if (!Array.isArray(p) || p.length !== 2 || p.some((n: any) => typeof n !== 'number' || !Number.isFinite(n))) throw new W3DError(`${name}[${i}] deve ser [x, z] (dois números).`, cmd);
    return [p[0], p[1]] as P2;
  });
}
function pts3(v: any, name: string, cmd: string, min = 2): number[][] {
  if (!Array.isArray(v) || v.length < min) throw new W3DError(`"${name}" deve ser uma lista com pelo menos ${min} pontos [x, y, z].`, cmd);
  return v.map((p: any, i: number) => {
    if (!Array.isArray(p) || p.length !== 3 || p.some((n: any) => typeof n !== 'number' || !Number.isFinite(n))) throw new W3DError(`${name}[${i}] deve ser [x, y, z].`, cmd);
    return [p[0], p[1], p[2]];
  });
}

const S = 'Formas 2D';
command({ name: 'shape.circle', group: S, signature: 'w3d.shape.circle(radius = 0.5, segments = 32) → pontos', description: 'Círculo como lista de pontos [x, z].', example: 'w3d.extrude(w3d.shape.circle(1), { depth: 0.2 })', returns: '[[x, z], ...]' },
  (radius: any = 0.5, segments: any = 32) => {
    const r = num(radius, 'radius', 'shape.circle', { min: 1e-6 }), n = num(segments, 'segments', 'shape.circle', { int: true, min: 3, max: 512 });
    return Array.from({ length: n }, (_, i) => [r5(Math.cos((i / n) * Math.PI * 2) * r), r5(Math.sin((i / n) * Math.PI * 2) * r)]);
  });
command({ name: 'shape.rect', group: S, signature: 'w3d.shape.rect(width = 1, depth = 1, radius = 0) → pontos', description: 'Retângulo centrado; radius arredonda os cantos.', example: 'w3d.extrude(w3d.shape.rect(2, 1, 0.2), { depth: 0.1 })', returns: '[[x, z], ...]' },
  (width: any = 1, depth: any = 1, radius: any = 0) => {
    const w = num(width, 'width', 'shape.rect', { min: 1e-6 }) / 2, d = num(depth, 'depth', 'shape.rect', { min: 1e-6 }) / 2;
    const r = num(radius, 'radius', 'shape.rect', { min: 0, max: Math.min(w, d) });
    if (r === 0) return [[-w, -d], [w, -d], [w, d], [-w, d]];
    const out: number[][] = [];
    const corners = [[w - r, d - r, 0], [-w + r, d - r, 90], [-w + r, -d + r, 180], [w - r, -d + r, 270]];
    for (const [cx, cz, a0] of corners) for (let i = 0; i <= 6; i++) { const a = ((a0 + (i / 6) * 90) * Math.PI) / 180; out.push([r5(cx + Math.cos(a) * r), r5(cz + Math.sin(a) * r)]); }
    return out;
  });
command({ name: 'shape.polygon', group: S, signature: 'w3d.shape.polygon(sides = 6, radius = 0.5) → pontos', description: 'Polígono regular.', example: 'w3d.extrude(w3d.shape.polygon(6, 1), { depth: 0.5 })', returns: '[[x, z], ...]' },
  (sides: any = 6, radius: any = 0.5) => {
    const n = num(sides, 'sides', 'shape.polygon', { int: true, min: 3, max: 256 }), r = num(radius, 'radius', 'shape.polygon', { min: 1e-6 });
    return Array.from({ length: n }, (_, i) => [r5(Math.cos((i / n) * Math.PI * 2) * r), r5(Math.sin((i / n) * Math.PI * 2) * r)]);
  });
command({ name: 'shape.star', group: S, signature: 'w3d.shape.star(points = 5, outer = 0.5, inner = 0.22) → pontos', description: 'Estrela.', example: 'w3d.extrude(w3d.shape.star(5, 1, 0.45), { depth: 0.2, bevel: 0.03 })', returns: '[[x, z], ...]' },
  (points: any = 5, outer: any = 0.5, inner: any = 0.22) => {
    const n = num(points, 'points', 'shape.star', { int: true, min: 2, max: 128 }), ro = num(outer, 'outer', 'shape.star', { min: 1e-6 }), ri = num(inner, 'inner', 'shape.star', { min: 1e-6 });
    return Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 === 0 ? ro : ri, a = (i / (n * 2)) * Math.PI * 2 + Math.PI / 2; return [r5(Math.cos(a) * r), r5(Math.sin(a) * r)]; });
  });

// ---- extrude / lathe --------------------------------------------------------------
command({
  name: 'extrude', group: G,
  signature: 'w3d.extrude(pontos | { points, holes }, { depth = 1, steps = 1, bevel, holes, name, pos, rot, scale, material, parent }) → Handle',
  description: 'Extruda uma forma 2D desenhada no chão (pontos [x, z]) para cima (+Y). holes: lista de formas que viram furos. bevel: número (tamanho) ou { size, thickness, segments }.',
  example: 'w3d.extrude(w3d.shape.rect(3, 2), { depth: 0.3, holes: [w3d.shape.circle(0.5)], bevel: 0.03, material: "#8d6e63" })', returns: 'Handle',
}, (shape: any, opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'depth', 'steps', 'bevel', 'holes'], 'extrude');
  let holesIn = opts.holes;
  if (shape && !Array.isArray(shape) && typeof shape === 'object') { checkKeys(shape, ['points', 'holes'], 'extrude (forma)'); holesIn = holesIn ?? shape.holes; shape = shape.points; }
  const outer = pts2(shape, 'forma', 'extrude');
  const depth = num(opts.depth, 'depth', 'extrude', { def: 1, min: 1e-6 });
  const steps = num(opts.steps, 'steps', 'extrude', { def: 1, int: true, min: 1, max: 256 });
  // The shape lives on the ground plane: z maps to -y of the 2D shape so that
  // rotating the extrusion upright keeps [x, z] where the user drew it.
  // three.js expects a clockwise outline with counter-clockwise holes.
  const wind = (pts: THREE.Vector2[], clockwise: boolean) => (THREE.ShapeUtils.isClockWise(pts) === clockwise ? pts : pts.slice().reverse());
  const s = new THREE.Shape(wind(outer.map((p) => new THREE.Vector2(p[0], -p[1])), true));
  if (holesIn !== undefined) {
    if (!Array.isArray(holesIn)) throw new W3DError('"holes" deve ser uma lista de formas.', 'extrude');
    holesIn.forEach((h: any, i: number) => s.holes.push(new THREE.Path(wind(pts2(h, `holes[${i}]`, 'extrude').map((p) => new THREE.Vector2(p[0], -p[1])), false))));
  }
  let bevel: { size: number; thickness: number; segments: number } | null = null;
  if (opts.bevel !== undefined && opts.bevel !== false && opts.bevel !== 0) {
    if (typeof opts.bevel === 'number') { const b = num(opts.bevel, 'bevel', 'extrude', { min: 0 }); bevel = { size: b, thickness: b, segments: 3 }; }
    else {
      checkKeys(opts.bevel, ['size', 'thickness', 'segments'], 'extrude (bevel)');
      const size = num(opts.bevel.size, 'bevel.size', 'extrude', { def: 0.05, min: 0 });
      bevel = { size, thickness: num(opts.bevel.thickness, 'bevel.thickness', 'extrude', { def: size, min: 0 }), segments: num(opts.bevel.segments, 'bevel.segments', 'extrude', { def: 3, int: true, min: 1, max: 16 }) };
    }
  }
  const g = new THREE.ExtrudeGeometry(s, { depth, steps, curveSegments: 12, bevelEnabled: !!bevel, bevelSize: bevel?.size ?? 0, bevelThickness: bevel?.thickness ?? 0, bevelSegments: bevel?.segments ?? 1, bevelOffset: bevel ? -bevel.size : 0 });
  g.rotateX(-Math.PI / 2);
  if (bevel) g.translate(0, bevel.thickness, 0);
  const mesh = geometryToMesh(g);
  if (!mesh.indices.length) throw new W3DError('a forma não gerou faces (pontos colineares ou forma que se cruza).', 'extrude');
  return createMesh(mesh, 'Extrude', opts, 'extrude');
});

command({
  name: 'lathe', group: G, signature: 'w3d.lathe(perfil, { segments = 32, angle = 360, name, pos, rot, scale, material, parent }) → Handle',
  description: 'Torneia um perfil [[raio, altura], ...] em volta do eixo Y. Comece e termine com raio 0 para um sólido fechado.',
  example: 'w3d.lathe([[0, 0], [0.5, 0], [0.6, 0.4], [0.25, 0.9], [0.3, 1.2], [0, 1.2]], { segments: 48, material: { color: "#1565c0", roughness: 0.2 } })', returns: 'Handle',
}, (profile: any, opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'segments', 'angle'], 'lathe');
  let pts = pts2(profile, 'perfil', 'lathe', 2);
  pts.forEach((p, i) => { if (p[0] < 0) throw new W3DError(`perfil[${i}]: o raio não pode ser negativo.`, 'lathe'); });
  if (pts[0][1] > pts[pts.length - 1][1]) pts = pts.slice().reverse();
  const segments = num(opts.segments, 'segments', 'lathe', { def: 32, int: true, min: 3, max: 512 });
  const angle = num(opts.angle, 'angle', 'lathe', { def: 360, min: 1, max: 360 });
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), segments, 0, (angle * Math.PI) / 180);
  const mesh = geometryToMesh(g.toNonIndexed());
  const h = createMesh(mesh, 'Lathe', opts, 'lathe');
  if (angle < 360 || pts[0][0] > 1e-6 || pts[pts.length - 1][0] > 1e-6) {
    const o = h.obj;
    // Open surfaces are seen from both sides.
    if (o.material) core.update(o.id, { material: { ...o.material, twoSided: true } }); else core.update(o.id, { material: { type: 'Standard', color: o.color, twoSided: true } });
  }
  return h;
});

// ---- sweep / loft -------------------------------------------------------------------
/** Resample a closed 2D loop to n points by arc length. */
function resampleLoop(loop: P2[], n: number): P2[] {
  const len: number[] = [0];
  for (let i = 0; i < loop.length; i++) { const a = loop[i], b = loop[(i + 1) % loop.length]; len.push(len[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const total = len[loop.length];
  const out: P2[] = [];
  let seg = 0;
  for (let k = 0; k < n; k++) {
    const d = (k / n) * total;
    while (seg < loop.length - 1 && len[seg + 1] < d) seg++;
    const a = loop[seg], b = loop[(seg + 1) % loop.length];
    const t = len[seg + 1] - len[seg] > 1e-12 ? (d - len[seg]) / (len[seg + 1] - len[seg]) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
const signedArea = (l: P2[]) => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

function samplePath(path: number[][], segments: number, closed: boolean, smooth: boolean): THREE.Vector3[] {
  const v = path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  if (!smooth) return v;
  const curve = new THREE.CatmullRomCurve3(v, closed, 'centripetal');
  return closed ? curve.getSpacedPoints(segments).slice(0, -1) : curve.getSpacedPoints(segments);
}

/** Sweep cross-sections (given per path sample) along a path. */
function sweepMesh(sectionAt: (t: number) => P2[], path: THREE.Vector3[], closed: boolean, twistDeg: number, scaleAt: (t: number) => number, caps: boolean): MeshData {
  const n = path.length;
  const tangents = path.map((_, i) => {
    const a = path[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    return new THREE.Vector3().subVectors(b, a).normalize();
  });
  let normal = new THREE.Vector3(0, 1, 0);
  if (Math.abs(tangents[0].dot(normal)) > 0.9) normal = new THREE.Vector3(1, 0, 0);
  normal = new THREE.Vector3().crossVectors(new THREE.Vector3().crossVectors(tangents[0], normal), tangents[0]).normalize();
  const positions: number[] = [], uvs: number[] = [], polys: number[][] = [];
  let ringSize = 0;
  const first = sectionAt(0);
  const flip = signedArea(first) < 0;
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (closed ? n : n - 1) : 0;
    if (i > 0) normal.addScaledVector(tangents[i], -normal.dot(tangents[i])).normalize();
    const binormal = new THREE.Vector3().crossVectors(tangents[i], normal).normalize();
    const tw = (twistDeg * Math.PI / 180) * t, c = Math.cos(tw), s = Math.sin(tw), k = scaleAt(t);
    let sec = sectionAt(t);
    if (flip) sec = sec.slice().reverse();
    ringSize = sec.length;
    sec.forEach((p, j) => {
      const x = (p[0] * c - p[1] * s) * k, y = (p[0] * s + p[1] * c) * k;
      positions.push(path[i].x + binormal.x * x + normal.x * y, path[i].y + binormal.y * x + normal.y * y, path[i].z + binormal.z * x + normal.z * y);
      uvs.push(j / ringSize, t);
    });
  }
  const rings = closed ? n : n - 1;
  for (let i = 0; i < rings; i++) for (let j = 0; j < ringSize; j++) {
    const a = i * ringSize + j, b = i * ringSize + ((j + 1) % ringSize);
    const a2 = ((i + 1) % n) * ringSize + j, b2 = ((i + 1) % n) * ringSize + ((j + 1) % ringSize);
    polys.push([a, a2, b2, b]);
  }
  const indices = triangulate(polys);
  if (caps && !closed) {
    for (const end of [0, n - 1]) {
      let sec = sectionAt(end === 0 ? 0 : 1);
      if (flip) sec = sec.slice().reverse();
      const tris = THREE.ShapeUtils.triangulateShape(sec.map((p) => new THREE.Vector2(p[0], p[1])), []);
      const base = end * ringSize;
      for (const tri of tris) {
        if (end === 0) indices.push(base + tri[0], base + tri[1], base + tri[2]);
        else indices.push(base + tri[0], base + tri[2], base + tri[1]);
      }
    }
  }
  return { positions, indices, uvs };
}

const SWEEP_KEYS = [...COMMON_KEYS, 'segments', 'closed', 'twist', 'scaleEnd', 'caps', 'smooth'];
function sweepOpts(opts: any, cmd: string, pathLen: number) {
  return {
    segments: num(opts.segments, 'segments', cmd, { def: Math.max(8, (pathLen - 1) * 8), int: true, min: 1, max: 2000 }),
    closed: bool(opts.closed, 'closed', cmd, false),
    twist: num(opts.twist, 'twist', cmd, { def: 0 }),
    scaleEnd: num(opts.scaleEnd, 'scaleEnd', cmd, { def: 1, min: 0.001 }),
    caps: bool(opts.caps, 'caps', cmd, true),
    smooth: bool(opts.smooth, 'smooth', cmd, true),
  };
}
const profileOf = (p: any, name: string, cmd: string): P2[] => (typeof p === 'number' ? Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * Math.PI * 2) * num(p, name, cmd, { min: 1e-6 }), Math.sin((i / 16) * Math.PI * 2) * p] as P2) : pts2(p, name, cmd));

command({
  name: 'sweep', group: G, signature: 'w3d.sweep(perfil | raio, caminho, { segments, closed, twist, scaleEnd, caps, smooth, name, pos, material, parent }) → Handle',
  description: 'Varre um perfil 2D fechado (lista de [x, y], ou um número = círculo) ao longo de um caminho 3D. smooth suaviza o caminho (curva Catmull-Rom); twist em graus; scaleEnd afina a ponta.',
  example: 'w3d.sweep(w3d.shape.rect(0.3, 0.1), [[0, 0, 0], [1, 1, 0], [2, 1, 1], [3, 0, 1]], { twist: 90, material: "#b0bec5" })', returns: 'Handle',
}, (profile: any, path: any, opts: any = {}) => {
  checkKeys(opts, SWEEP_KEYS, 'sweep');
  const sec = profileOf(profile, 'perfil', 'sweep');
  const p = pts3(path, 'caminho', 'sweep');
  const o = sweepOpts(opts, 'sweep', p.length);
  const samples = samplePath(p, o.segments, o.closed, o.smooth);
  core.budget(samples.length * sec.length * 2, 'sweep');
  return createMesh(sweepMesh(() => sec, samples, o.closed, o.twist, (t) => 1 + (o.scaleEnd - 1) * t, o.caps), 'Sweep', opts, 'sweep');
});

command({
  name: 'loft', group: G, signature: 'w3d.loft([perfil1, perfil2, ...], caminho, { segments, closed, twist, caps, smooth, points = 32, name, pos, material, parent }) → Handle',
  description: 'Loft por curva: distribui vários perfis 2D fechados ao longo do caminho e transiciona suavemente de um para o outro.',
  example: 'w3d.loft([w3d.shape.circle(0.6), w3d.shape.rect(0.8, 0.8), w3d.shape.star(5, 0.5, 0.25)], [[0, 0, 0], [0, 1.5, 0], [0, 3, 0]], { material: "#ef6c00" })', returns: 'Handle',
}, (sections: any, path: any, opts: any = {}) => {
  checkKeys(opts, [...SWEEP_KEYS.filter((k) => k !== 'scaleEnd'), 'points'], 'loft');
  if (!Array.isArray(sections) || sections.length < 2) throw new W3DError('passe pelo menos 2 perfis.', 'loft');
  const N = num(opts.points, 'points', 'loft', { def: 32, int: true, min: 3, max: 256 });
  const secs = sections.map((s: any, i: number) => {
    let loop = profileOf(s, `perfis[${i}]`, 'loft');
    if (signedArea(loop) < 0) loop = loop.slice().reverse();
    // Start every loop at its right-most point so sections line up without twisting.
    let start = 0;
    loop.forEach((p, k) => { if (Math.atan2(p[1], p[0]) ** 2 < Math.atan2(loop[start][1], loop[start][0]) ** 2) start = k; });
    return resampleLoop([...loop.slice(start), ...loop.slice(0, start)], N);
  });
  const p = pts3(path, 'caminho', 'loft');
  const o = sweepOpts({ ...opts, points: undefined }, 'loft', p.length);
  const samples = samplePath(p, o.segments, o.closed, o.smooth);
  core.budget(samples.length * N * 2, 'loft');
  const sectionAt = (t: number): P2[] => {
    const f = Math.min(0.999999, Math.max(0, t)) * (secs.length - 1), i = Math.floor(f), u = f - i, e = u * u * (3 - 2 * u);
    return secs[i].map((a, k) => [a[0] + (secs[i + 1][k][0] - a[0]) * e, a[1] + (secs[i + 1][k][1] - a[1]) * e] as P2);
  };
  return createMesh(sweepMesh(sectionAt, samples, o.closed, o.twist, () => 1, o.caps), 'Loft', opts, 'loft');
});

command({
  name: 'skinTube', group: 'Malha e orgânico', signature: 'w3d.skinTube(pontos, raios, { radialSegments = 12, segments = 6, smooth = true, caps = "round", name, pos, material, parent }) → Handle',
  description: 'Tubo orgânico por pontos 3D com um raio por ponto (ou um raio único): membros, tentáculos, galhos, caudas. smooth interpola curva e raios entre os pontos.',
  example: 'w3d.skinTube([[0, 0, 0], [0.2, 1, 0], [0.8, 1.8, 0.3], [1.6, 2, 0.8]], [0.3, 0.22, 0.14, 0.04], { material: "#6d4c41" })', returns: 'Handle',
}, (points: any, radii: any, opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'radialSegments', 'segments', 'smooth', 'caps'], 'skinTube');
  const p = pts3(points, 'pontos', 'skinTube');
  let r: number[];
  if (typeof radii === 'number') r = p.map(() => num(radii, 'raios', 'skinTube', { min: 1e-6 }));
  else if (Array.isArray(radii) && radii.length === p.length) r = radii.map((v: any, i: number) => num(v, `raios[${i}]`, 'skinTube', { min: 1e-6 }));
  else throw new W3DError(`"raios" deve ser um número ou uma lista com ${p.length} valores (um por ponto).`, 'skinTube');
  const radial = num(opts.radialSegments, 'radialSegments', 'skinTube', { def: 12, int: true, min: 3, max: 128 });
  const per = num(opts.segments, 'segments', 'skinTube', { def: 6, int: true, min: 1, max: 64 });
  const caps = oneOf(opts.caps, 'caps', 'skinTube', ['round', 'flat', 'none'] as const, 'round');
  const tube = buildSkinTube(p, r, radial, bool(opts.smooth, 'smooth', 'skinTube', true) ? per : 1, caps);
  return createMesh(tube, 'SkinTube', opts, 'skinTube');
});

/** Shared by skinTube and the character/skin generators. */
export function buildSkinTube(p: number[][], r: number[], radial = 12, per = 6, caps: 'round' | 'flat' | 'none' = 'round'): MeshData {
  if (per <= 1 || p.length < 3) {
    if (per <= 1 || p.length < 2) return tubeMesh(p, r, radial, caps);
    // Two points: just add intermediate rings so the taper is smooth.
    const pts: number[][] = [], rad: number[] = [];
    for (let i = 0; i <= per; i++) { const t = i / per; pts.push([0, 1, 2].map((a) => p[0][a] + (p[1][a] - p[0][a]) * t)); rad.push(r[0] + (r[1] - r[0]) * t); }
    return tubeMesh(pts, rad, radial, caps);
  }
  const curve = new THREE.CatmullRomCurve3(p.map((q) => new THREE.Vector3(q[0], q[1], q[2])), false, 'centripetal');
  const total = (p.length - 1) * per;
  const pts: number[][] = [], rad: number[] = [];
  for (let i = 0; i <= total; i++) {
    const u = i / total;
    const v = curve.getPoint(u);
    pts.push([v.x, v.y, v.z]);
    const f = u * (p.length - 1), k = Math.min(p.length - 2, Math.floor(f)), t = f - k, e = t * t * (3 - 2 * t);
    rad.push(r[k] + (r[k + 1] - r[k]) * e);
  }
  return tubeMesh(pts, rad, radial, caps);
}
