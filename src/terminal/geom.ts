// Geometry bridge: builds the same base geometry the viewport builds for a
// scene object, and converts between three.js BufferGeometry and MeshData.
import * as THREE from 'three';
import { buildExtendedPrimitive, buildShape, EXT_PRIM_DEFAULTS, SHAPE_DEFAULTS } from '@/components/3ds/utils/extendedGeometry';
import type { MeshData, SceneObject } from './types';
import { r5, r9 } from './validate';

const EXT = new Set(Object.keys(EXT_PRIM_DEFAULTS));
const SHAPES = new Set(Object.keys(SHAPE_DEFAULTS));

/** Types that have no mesh of their own (lights, cameras, helpers, rigs...). */
export const hasMesh = (o: SceneObject) =>
  !o.isGroup && (['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'compound', 'instances'].includes(o.type) || EXT.has(o.type) || SHAPES.has(o.type));

export function meshToGeometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.positions), 3));
  if (m.uvs && m.uvs.length / 2 === m.positions.length / 3) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(m.uvs), 2));
  if (m.colors && m.colors.length === m.positions.length) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(m.colors), 3));
  g.setIndex(m.indices);
  g.computeVertexNormals();
  return g;
}

/**
 * BufferGeometry → MeshData. Non-indexed geometry is welded on
 * position + normal + uv so hard edges and UV seams survive while the stored
 * arrays stay small.
 */
export function geometryToMesh(g: THREE.BufferGeometry): MeshData {
  const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return { positions: [], indices: [] };
  const uv = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (g.index) {
    const positions: number[] = [], uvs: number[] | undefined = uv ? [] : undefined, colors: number[] | undefined = col ? [] : undefined;
    for (let i = 0; i < pos.count; i++) {
      positions.push(r5(pos.getX(i)), r5(pos.getY(i)), r5(pos.getZ(i)));
      if (uvs) uvs.push(r5(uv!.getX(i)), r5(uv!.getY(i)));
      if (colors) colors.push(r5(col!.getX(i)), r5(col!.getY(i)), r5(col!.getZ(i)));
    }
    return { positions, indices: Array.from(g.index.array as ArrayLike<number>), uvs, colors };
  }
  let nor = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!nor) { g = g.clone(); g.computeVertexNormals(); nor = g.getAttribute('normal') as THREE.BufferAttribute; }
  const seen = new Map<string, number>();
  const positions: number[] = [], indices: number[] = [];
  const uvs: number[] | undefined = uv ? [] : undefined, colors: number[] | undefined = col ? [] : undefined;
  const q = (n: number, s: number) => Math.round(n * s);
  for (let i = 0; i < pos.count; i++) {
    const key = `${q(pos.getX(i), 1e4)},${q(pos.getY(i), 1e4)},${q(pos.getZ(i), 1e4)}|${q(nor.getX(i), 50)},${q(nor.getY(i), 50)},${q(nor.getZ(i), 50)}` +
      (uv ? `|${q(uv.getX(i), 1e3)},${q(uv.getY(i), 1e3)}` : '');
    let idx = seen.get(key);
    if (idx === undefined) {
      idx = positions.length / 3;
      seen.set(key, idx);
      positions.push(r5(pos.getX(i)), r5(pos.getY(i)), r5(pos.getZ(i)));
      if (uvs) uvs.push(r5(uv!.getX(i)), r5(uv!.getY(i)));
      if (colors) colors.push(r5(col!.getX(i)), r5(col!.getY(i)), r5(col!.getZ(i)));
    }
    indices.push(idx);
  }
  // Drop triangles that collapsed in the weld.
  const clean: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) {
    if (indices[i] !== indices[i + 1] && indices[i + 1] !== indices[i + 2] && indices[i] !== indices[i + 2]) clean.push(indices[i], indices[i + 1], indices[i + 2]);
  }
  return { positions, indices: clean, uvs, colors };
}

/** The geometry bag stored on a free-mesh object (type "compound"). */
export function meshBag(m: MeshData, extra: Record<string, any> = {}): any {
  const bag: any = {
    positions: m.positions.map(r5),
    indices: m.indices.slice(),
    w3dMesh: true,
    ...extra,
  };
  if (m.uvs && m.uvs.length / 2 === m.positions.length / 3) bag.uvs = m.uvs.map(r5);
  if (m.colors && m.colors.length === m.positions.length) bag.colors = m.colors.map(r5);
  if (m.polys) bag.polys = m.polys;
  return bag;
}

export function bagToMesh(geom: any): MeshData {
  const positions: number[] = Array.from(geom?.positions || []);
  let indices: number[] = geom?.indices ? Array.from(geom.indices) : [];
  if (!indices.length) indices = positions.length ? Array.from({ length: positions.length / 3 }, (_, i) => i) : [];
  return {
    positions,
    indices,
    uvs: geom?.uvs ? Array.from(geom.uvs) : undefined,
    colors: geom?.colors ? Array.from(geom.colors) : undefined,
    polys: geom?.polys ? (geom.polys as number[][]).map((p) => p.slice()) : undefined,
  };
}

/** Base (pre-modifier) geometry of an object, matching the viewport's builder. */
export function buildBaseGeometry(o: SceneObject): THREE.BufferGeometry | null {
  const geom = o.geometry || {};
  const t = o.type;
  if (o.isGroup) return null;
  if (t === 'compound') return meshToGeometry(bagToMesh(geom));
  if (t === 'instances') return meshToGeometry(bagToMesh(geom.source));
  if (EXT.has(t)) return buildExtendedPrimitive(t as any, geom);
  if (SHAPES.has(t)) return buildShape(t as any, geom);
  switch (t) {
    case 'box': return new THREE.BoxGeometry(geom.width || 1, geom.height || 1, geom.depth || 1, geom.widthSegments || 1, geom.heightSegments || 1, geom.depthSegments || 1);
    case 'sphere': return new THREE.SphereGeometry(geom.radius || 0.5, geom.widthSegments || 32, geom.heightSegments || 32);
    case 'cylinder': return new THREE.CylinderGeometry(geom.radiusTop || 0.5, geom.radiusBottom || 0.5, geom.height || 1, geom.radialSegments || 32, geom.heightSegments || 1);
    case 'cone': return new THREE.ConeGeometry(geom.radius || 0.5, geom.height || 1, geom.radialSegments || 32, geom.heightSegments || 1);
    case 'torus': { const g = new THREE.TorusGeometry(geom.radius || 0.5, geom.tube || 0.2, geom.radialSegments || 16, geom.tubularSegments || 100); g.rotateX(-Math.PI / 2); return g; }
    case 'plane': { const g = new THREE.PlaneGeometry(geom.width || 1, geom.height || 1, geom.widthSegments || 1, geom.heightSegments || 1); g.rotateX(-Math.PI / 2); return g; }
    default: return null;
  }
}

/**
 * Geometry as the viewport currently shows it: when the object has active
 * modifiers and is rendered, the evaluated mesh is used; otherwise the base
 * geometry. Returns a private copy.
 */
export function currentGeometry(o: SceneObject): { geometry: THREE.BufferGeometry | null; evaluated: boolean } {
  const hasMods = !!o.modifiers?.some((m) => m.active);
  const live = o.ref?.current?.geometry as THREE.BufferGeometry | undefined;
  if (hasMods && live?.getAttribute?.('position')?.count) return { geometry: live.clone(), evaluated: true };
  return { geometry: buildBaseGeometry(o), evaluated: !hasMods };
}

export function objectMatrix(o: Pick<SceneObject, 'position' | 'rotation' | 'scale'>): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...o.position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation[0], o.rotation[1], o.rotation[2], 'XYZ')),
    new THREE.Vector3(...o.scale),
  );
}

export function decompose(m: THREE.Matrix4): { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] } {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  m.decompose(p, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return { position: [r5(p.x), r5(p.y), r5(p.z)], rotation: [r9(e.x), r9(e.y), r9(e.z)], scale: [r5(s.x), r5(s.y), r5(s.z)] };
}

/** World-space bounding box of an object (null when it has no mesh). */
export function worldBox(o: SceneObject): THREE.Box3 | null {
  const { geometry } = currentGeometry(o);
  if (!geometry) return null;
  const pos = geometry.getAttribute('position');
  if (!pos || !pos.count) return null;
  geometry.computeBoundingBox();
  const m = objectMatrix(o);
  if (o.type === 'instances') {
    const box = new THREE.Box3();
    const t: number[] = o.geometry?.transforms || [];
    const local = geometry.boundingBox!;
    for (let i = 0; i + 6 < t.length; i += 7) {
      const im = new THREE.Matrix4().compose(new THREE.Vector3(t[i], t[i + 1], t[i + 2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(t[i + 3], t[i + 4], t[i + 5])), new THREE.Vector3(t[i + 6], t[i + 6], t[i + 6]));
      box.union(local.clone().applyMatrix4(im));
    }
    return box.isEmpty() ? null : box.applyMatrix4(m);
  }
  return geometry.boundingBox!.clone().applyMatrix4(m);
}

export function triangleCountOf(o: SceneObject): { triangles: number; vertices: number } {
  const { geometry } = currentGeometry(o);
  if (!geometry) return { triangles: 0, vertices: 0 };
  const pos = geometry.getAttribute('position');
  const tris = geometry.index ? geometry.index.count / 3 : (pos?.count || 0) / 3;
  const mult = o.type === 'instances' ? Math.floor((o.geometry?.transforms?.length || 0) / 7) : 1;
  return { triangles: Math.round(tris) * mult, vertices: (pos?.count || 0) * mult };
}
