// Parametric primitives. Each one creates the same kind of scene object the
// Create panel creates, so it shows up in the hierarchy and stays editable in
// the Modify panel.
import { core } from './core';
import { command } from './registry';
import { Handle, resolveId } from './handle';
import { W3DError, bool, checkKeys, color, num, oneOf, str, toRad, vec3 } from './validate';
import { makeMaterial } from './materials';
import { AVAILABLE_FONTS, EXT_PRIM_DEFAULTS, SHAPE_DEFAULTS } from '@/components/3ds/utils/extendedGeometry';
import { meshBag } from './geom';
import { hexToRgb, triangulate } from './meshops';
import type { MeshData, SceneObject } from './types';

export const COMMON_KEYS = ['name', 'pos', 'rot', 'scale', 'material', 'parent', 'color', 'visible'] as const;

/** Create a scene object from validated common options. */
export function createObject(type: string, baseName: string, geometry: any, opts: any, cmd: string, extra: Partial<SceneObject> = {}): Handle {
  core.ensure();
  const mat = opts.material !== undefined && opts.material !== null ? makeMaterial(opts.material, cmd) : undefined;
  const col = opts.color !== undefined ? color(opts.color, 'color', cmd) : mat?.color ?? extra.color ?? '#8aa4c8';
  const obj: SceneObject = {
    id: core.uid(type),
    name: core.uniqueName(baseName, opts.name !== undefined ? str(opts.name, 'name', cmd) : undefined),
    type,
    position: vec3(opts.pos, 'pos', cmd, [0, 0, 0]),
    rotation: toRad(vec3(opts.rot, 'rot', cmd, [0, 0, 0])),
    scale: vec3(opts.scale, 'scale', cmd, [1, 1, 1], true),
    visible: bool(opts.visible, 'visible', cmd, true),
    locked: false,
    modifiers: [],
    geometry,
    ref: { current: null },
    ...extra,
    color: col,
  };
  if (obj.scale.some((v) => v === 0)) throw new W3DError('"scale" não pode ter componente 0.', cmd);
  if (mat) obj.material = mat;
  if (opts.parent !== undefined && opts.parent !== null) obj.parentId = resolveId(opts.parent, cmd, 'pai');
  core.add(obj);
  return new Handle(obj.id);
}

interface PSpec { def: number; min?: number; max?: number; int?: boolean }
const L = (def: number): PSpec => ({ def, min: 1e-5 });
const S = (def: number, min = 1, max = 512): PSpec => ({ def, min, max, int: true });

interface PrimDef {
  type: string;
  base: string;
  params: Record<string, PSpec>;
  /** Friendly aliases expanded before validation. */
  pre?: (o: any) => void;
  desc: string;
  example: string;
}

const PRIMS: Record<string, PrimDef> = {
  box: {
    type: 'box', base: 'Box', desc: 'Caixa (pivô no centro).', example: 'w3d.box({ width: 2, height: 1, depth: 3, pos: [0, 0.5, 0], material: "orange" })',
    params: { width: L(1), height: L(1), depth: L(1), widthSegments: S(1), heightSegments: S(1), depthSegments: S(1) },
    pre: (o) => { if (o.size !== undefined) { const s = vec3(o.size, 'size', 'box', undefined, true); o.width ??= s[0]; o.height ??= s[1]; o.depth ??= s[2]; delete o.size; } },
  },
  sphere: {
    type: 'sphere', base: 'Sphere', desc: 'Esfera.', example: 'w3d.sphere({ radius: 1, segments: 32, pos: [0, 1, 0] })',
    params: { radius: L(0.5), widthSegments: S(32, 3), heightSegments: S(16, 2) },
    pre: (o) => { if (o.segments !== undefined) { const s = num(o.segments, 'segments', 'sphere', { int: true, min: 3, max: 512 }); o.widthSegments ??= s; o.heightSegments ??= Math.max(2, Math.round(s / 2)); delete o.segments; } },
  },
  cylinder: {
    type: 'cylinder', base: 'Cylinder', desc: 'Cilindro (eixo Y). "radius" define os dois raios; radiusTop/radiusBottom fazem tronco de cone.', example: 'w3d.cylinder({ radius: 0.5, height: 2, radialSegments: 24 })',
    params: { radiusTop: L(0.5), radiusBottom: L(0.5), height: L(1), radialSegments: S(32, 3), heightSegments: S(1) },
    pre: (o) => { if (o.radius !== undefined) { o.radiusTop ??= o.radius; o.radiusBottom ??= o.radius; delete o.radius; } },
  },
  cone: { type: 'cone', base: 'Cone', desc: 'Cone (eixo Y).', example: 'w3d.cone({ radius: 0.6, height: 1.5 })', params: { radius: L(0.5), height: L(1), radialSegments: S(32, 3), heightSegments: S(1) } },
  torus: { type: 'torus', base: 'Torus', desc: 'Toro deitado no plano XZ.', example: 'w3d.torus({ radius: 1, tube: 0.25 })', params: { radius: L(0.5), tube: L(0.2), radialSegments: S(16, 3), tubularSegments: S(64, 3) } },
  plane: {
    type: 'plane', base: 'Plane', desc: 'Plano no chão (XZ). width = X, height (ou depth) = Z.', example: 'w3d.plane({ width: 10, depth: 10, material: { color: "#556b2f", roughness: 1 } })',
    params: { width: L(1), height: L(1), widthSegments: S(1), heightSegments: S(1) },
    pre: (o) => { if (o.depth !== undefined) { o.height ??= o.depth; delete o.depth; } },
  },
  tube: { type: 'tube', base: 'Tube', desc: 'Tubo oco (radius1 externo, radius2 interno).', example: 'w3d.tube({ radius1: 0.5, radius2: 0.4, height: 1 })', params: { radius1: L(0.5), radius2: L(0.35), height: L(1), sides: S(24, 3), capSegs: S(1), heightSegs: S(1) } },
  pyramid: { type: 'pyramid', base: 'Pyramid', desc: 'Pirâmide de base retangular.', example: 'w3d.pyramid({ width: 2, depth: 2, height: 1.5 })', params: { width: L(1), depth: L(1), height: L(1) } },
  geosphere: { type: 'geoSphere', base: 'GeoSphere', desc: 'Esfera geodésica (family: 0 icosa, 1 octa, 2 tetra).', example: 'w3d.geosphere({ radius: 1, segments: 3 })', params: { radius: L(0.5), segments: S(2, 1, 6), family: S(0, 0, 2) } },
  capsule: { type: 'capsule', base: 'Capsule', desc: 'Cápsula (eixo Y).', example: 'w3d.capsule({ radius: 0.3, height: 1.5 })', params: { radius: L(0.3), height: L(1), sides: S(24, 3), heightSegs: S(8) } },
  chamferBox: { type: 'chamferBox', base: 'ChamferBox', desc: 'Caixa com cantos arredondados.', example: 'w3d.chamferBox({ width: 2, height: 1, depth: 1, fillet: 0.15 })', params: { width: L(1), height: L(1), depth: L(1), fillet: { def: 0.1, min: 0 }, segments: S(3, 1, 16) } },
  chamferCyl: { type: 'chamferCyl', base: 'ChamferCyl', desc: 'Cilindro com bordas arredondadas.', example: 'w3d.chamferCyl({ radius: 0.5, height: 1, fillet: 0.1 })', params: { radius: L(0.5), height: L(1), fillet: { def: 0.1, min: 0 }, sides: S(24, 3), segments: S(3, 1, 16) } },
};

function makePrimitive(key: string, def: PrimDef) {
  const keys = [...COMMON_KEYS, ...Object.keys(def.params)];
  return (opts: any = {}) => {
    if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new W3DError(`use w3d.${key}({ ... }) com um objeto de opções.`, key);
    const o = { ...opts };
    def.pre?.(o);
    checkKeys(o, keys, key);
    const base = (EXT_PRIM_DEFAULTS as any)[def.type] ? { ...(EXT_PRIM_DEFAULTS as any)[def.type] } : {};
    const geometry: any = { ...base };
    for (const [k, s] of Object.entries(def.params)) geometry[k] = num(o[k], k, key, s);
    return createObject(def.type, def.base, geometry, o, key);
  };
}

const doc = (key: string, def: PrimDef) => ({
  name: key,
  group: 'Primitivas',
  signature: `w3d.${key}({ ${Object.keys(def.params).join(', ')}, name, pos, rot, scale, material, parent }) → Handle`,
  description: `${def.desc} rot em graus; pos é o pivô no mundo.`,
  params: Object.fromEntries(Object.entries(def.params).map(([k, s]) => [k, `número${s.int ? ' inteiro' : ''} (padrão ${s.def})`])),
  returns: 'Handle encadeável (.move, .rotate, .scale, .set, .material, .parent, .clone, .mirror, .array, .delete, .modifier)',
  example: def.example,
});

for (const [key, def] of Object.entries(PRIMS)) command(doc(key, def), makePrimitive(key, def));

// ---- text -----------------------------------------------------------------
const TEXT_KEYS = ['text', 'size', 'font', 'bold', 'italic', 'extrude', 'extrudeSegments', 'bevel', 'bevelSize', 'bevelThickness', 'alignment', 'curveSegments'];
command({
  name: 'text', group: 'Primitivas',
  signature: 'w3d.text({ text, size, font, bold, italic, extrude, extrudeSegments, bevel, bevelSize, bevelThickness, alignment, name, pos, rot, scale, material, parent }) → Handle',
  description: 'Texto 3D (o mesmo objeto Text do painel Create), deitado no chão; use rot: [90, 0, 0] para ficar em pé. extrude > 0 dá volume.',
  example: 'w3d.text({ text: "Walt3D", size: 1, extrude: 0.2, bevel: true, material: "gold" })',
  returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, ...TEXT_KEYS], 'text');
  const text = str(opts.text, 'text', 'text');
  if (!text.length) throw new W3DError('"text" não pode ser vazio.', 'text');
  const font = str(opts.font, 'font', 'text', 'helvetiker');
  if (!(AVAILABLE_FONTS as string[]).includes(font)) throw new W3DError(`fonte "${font}" não existe. Algumas disponíveis: ${(AVAILABLE_FONTS as string[]).slice(0, 12).join(', ')}...`, 'text');
  const geometry = {
    ...SHAPE_DEFAULTS.text,
    text, font,
    size: num(opts.size, 'size', 'text', { def: 1, min: 0.001 }),
    bold: bool(opts.bold, 'bold', 'text', false),
    italic: bool(opts.italic, 'italic', 'text', false),
    alignment: oneOf(opts.alignment, 'alignment', 'text', ['left', 'center', 'right'] as const, 'left'),
    curveSegments: num(opts.curveSegments, 'curveSegments', 'text', { def: 6, int: true, min: 1, max: 32 }),
    extrudeAmount: num(opts.extrude, 'extrude', 'text', { def: 0, min: 0 }),
    extrudeSegments: num(opts.extrudeSegments, 'extrudeSegments', 'text', { def: 1, int: true, min: 1, max: 64 }),
    bevelEnabled: bool(opts.bevel, 'bevel', 'text', false),
    bevelSize: num(opts.bevelSize, 'bevelSize', 'text', { def: 0.02, min: 0 }),
    bevelThickness: num(opts.bevelThickness, 'bevelThickness', 'text', { def: 0.02, min: 0 }),
  };
  return createObject('text', 'Text', geometry, opts, 'text');
});

// ---- free mesh --------------------------------------------------------------
/** Create a free-mesh scene object from MeshData. */
export function createMesh(m: MeshData, baseName: string, opts: any, cmd: string, bagExtra: Record<string, any> = {}): Handle {
  core.budget(m.indices.length / 3, cmd);
  const hasColors = !!m.colors && m.colors.length === m.positions.length;
  return createObject('compound', baseName, meshBag(m, bagExtra), opts, cmd, hasColors && opts.color === undefined && opts.material === undefined ? { color: '#ffffff' } : {});
}

command({
  name: 'mesh', group: 'Malha e orgânico',
  signature: 'w3d.mesh({ vertices, faces, uvs, colors, name, pos, rot, scale, material, parent }) → Handle',
  description: 'Malha livre. vertices: [[x,y,z],...]; faces: [[a,b,c] | [a,b,c,d] | n-gon] em ordem anti-horária vista de fora; uvs: [[u,v],...] por vértice; colors: [[r,g,b] 0..1 ou "#rrggbb"] por vértice.',
  example: 'w3d.mesh({\n  vertices: [[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0.5,1,0.5]],\n  faces: [[0,1,2,3],[0,4,1],[1,4,2],[2,4,3],[3,4,0]],\n}).subdivide(2)',
  returns: 'Handle (com .vertices, .faces, .setVertices, .subdivide, .smooth, .sculpt...)',
}, (opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'vertices', 'faces', 'uvs', 'colors'], 'mesh');
  const V = opts.vertices, F = opts.faces;
  if (!Array.isArray(V) || !V.length) throw new W3DError('"vertices" é obrigatório: lista de [x, y, z].', 'mesh');
  if (!Array.isArray(F) || !F.length) throw new W3DError('"faces" é obrigatório: lista de [a, b, c] (ou quads/n-gons).', 'mesh');
  const positions: number[] = [];
  V.forEach((p: any, i: number) => { const v = vec3(p, `vertices[${i}]`, 'mesh'); positions.push(v[0], v[1], v[2]); });
  const n = V.length;
  const polys: number[][] = F.map((f: any, i: number) => {
    if (!Array.isArray(f) || f.length < 3) throw new W3DError(`faces[${i}] deve ter 3 ou mais índices.`, 'mesh');
    for (const idx of f) if (!Number.isInteger(idx) || idx < 0 || idx >= n) throw new W3DError(`faces[${i}] usa o índice ${idx}, mas só existem ${n} vértices (0 a ${n - 1}).`, 'mesh');
    if (new Set(f).size !== f.length) throw new W3DError(`faces[${i}] repete um vértice.`, 'mesh');
    return f.slice();
  });
  const m: MeshData = { positions, indices: triangulate(polys), polys };
  if (opts.uvs !== undefined) {
    if (!Array.isArray(opts.uvs) || opts.uvs.length !== n) throw new W3DError(`"uvs" deve ter um [u, v] por vértice (${n}).`, 'mesh');
    m.uvs = [];
    opts.uvs.forEach((uv: any, i: number) => {
      if (!Array.isArray(uv) || uv.length !== 2 || uv.some((x: any) => typeof x !== 'number' || !Number.isFinite(x))) throw new W3DError(`uvs[${i}] deve ser [u, v].`, 'mesh');
      m.uvs!.push(uv[0], uv[1]);
    });
  }
  if (opts.colors !== undefined) {
    if (!Array.isArray(opts.colors) || opts.colors.length !== n) throw new W3DError(`"colors" deve ter uma cor por vértice (${n}).`, 'mesh');
    m.colors = [];
    opts.colors.forEach((c: any, i: number) => { const rgb = hexToRgb(color(c, `colors[${i}]`, 'mesh')); m.colors!.push(rgb[0], rgb[1], rgb[2]); });
  }
  return createMesh(m, 'Mesh', opts, 'mesh');
});
