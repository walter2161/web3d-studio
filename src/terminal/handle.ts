// Handle: the chainable reference every creation command returns. It never
// holds object data itself — it looks the object up in the scene by id, so it
// stays valid after undo/redo and edits made in the interface.
import * as THREE from 'three';
import { core } from './core';
import { method } from './registry';
import { DEG, W3DError, bool, checkKeys, color, num, oneOf, r5, r9, str, toDeg, toRad, vec3 } from './validate';
import { bagToMesh, buildBaseGeometry, currentGeometry, decompose, geometryToMesh, hasMesh, meshBag, objectMatrix, triangleCountOf, worldBox } from './geom';
import { makeMaterial } from './materials';
import * as ops from './meshops';
import { setKeys } from './anim';
import { sampleTexture, TEXTURE_TYPES } from './textures';
import type { MeshData, SceneObject, Vec3 } from './types';

export const MODIFIERS: Record<string, { params: Record<string, any> }> = {
  Bend: { params: { angle: 0, direction: 0, bendAxis: 'Z', limits: false, upperLimit: 0, lowerLimit: 0 } },
  Twist: { params: { angle: 0, bias: 0 } },
  Taper: { params: { amount: 0, curve: 0 } },
  Noise: { params: { scale: 1, seed: 1, strengthX: 0, strengthY: 0, strengthZ: 0 } },
  Stretch: { params: { amount: 0, amplify: 0, axis: 'Z', limits: false, upperLimit: 0, lowerLimit: 0 } },
  Skew: { params: { amount: 0, axis: 'Z', direction: 'X' } },
  Mirror: { params: { axis: 'X', offset: 0 } },
  Symmetry: { params: { mirrorAxis: 'X', flip: false, threshold: 0.1, weldSeam: true } },
  Slice: { params: { axis: 'Y', mode: 'refine', offset: 0 } },
  MeshSmooth: { params: { iterations: 1, strength: 0.5 } },
  TurboSmooth: { params: { iterations: 1 } },
  'UVW Map': { params: { mapping: 'planar', axis: 'Z', tileU: 1, tileV: 1 } },
  Shell: { params: { inner: 0.1, outer: 0, segments: 1, straightenCorners: true, autoSmooth: true } },
  Extrude: { params: { amount: 1, segments: 1, bevelEnabled: false, bevelSize: 0.03, bevelThickness: 0.05, bevelSegments: 2 } },
  Lathe: { params: { axis: 'Y', degrees: 360, segments: 32, direction: 0, flipNormals: false } },
  Bevel: { params: { height: 1, outline: 0.1, segments: 1, bevelSegments: 3 } },
};

const jsonClone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Everything that must follow an object when it is transformed. */
export function followers(id: string): string[] {
  const out = new Set<string>();
  const visit = (pid: string) => {
    const p = core.get(pid);
    for (const o of core.objects) {
      if (out.has(o.id) || o.id === id) continue;
      if (o.parentId === pid || (p?.isGroup && o.groupId === pid)) { out.add(o.id); visit(o.id); }
    }
  };
  visit(id);
  // Targeted lights/cameras keep their target relative to them.
  const self = core.get(id);
  const tid = self?.lightData?.targetObjectId || self?.cameraData?.targetObjectId;
  if (tid && !out.has(tid)) out.add(tid);
  return Array.from(out);
}

export function applyDelta(ids: string[], D: THREE.Matrix4) {
  for (const id of ids) {
    const o = core.get(id);
    if (!o) continue;
    core.update(id, decompose(D.clone().multiply(objectMatrix(o))));
  }
}

function groupPivot(o: SceneObject): THREE.Vector3 {
  const members = core.objects.filter((m) => m.groupId === o.id);
  const c = new THREE.Vector3();
  for (const m of members) c.add(new THREE.Vector3(...m.position));
  return members.length ? c.multiplyScalar(1 / members.length) : c;
}

function argVec(args: any[], name: string, cmd: string, scalar = false): Vec3 {
  if (args.length === 3) return vec3([args[0], args[1], args[2]], name, cmd);
  if (args.length === 1) return vec3(args[0], name, cmd, undefined, scalar);
  throw new W3DError(`use ${cmd}(x, y, z) ou ${cmd}([x, y, z])${scalar ? ` ou ${cmd}(fator)` : ''}.`, cmd);
}

export const isHandle = (v: any): v is Handle => v instanceof Handle;

/** Resolve a handle / id / name into an object id. */
export function resolveId(ref: any, cmd: string, what = 'objeto'): string {
  if (ref instanceof Handle) { ref.obj; return ref.id; }
  if (typeof ref === 'string') {
    const byId = core.get(ref);
    if (byId) return byId.id;
    const byName = core.objects.find((o) => o.name === ref);
    if (byName) return byName.id;
    throw new W3DError(`${what} "${ref}" não encontrado na cena. Use w3d.list() para ver os nomes.`, cmd);
  }
  throw new W3DError(`${what} deve ser um handle (retorno de w3d.box, w3d.get...) ou um nome, recebeu ${typeof ref}.`, cmd);
}

export class Handle {
  readonly id: string;
  constructor(id: string) { this.id = id; }

  /** Current scene record (throws when the object was deleted). */
  get obj(): SceneObject {
    let o = core.get(this.id);
    if (!o && !core.inTransaction) { core.sync(); o = core.get(this.id); }
    if (!o) throw new W3DError('este handle aponta para um objeto que não existe mais (foi apagado ou desfeito).');
    return o;
  }
  get exists() { return !!core.get(this.id); }
  get name() { return this.obj.name || this.obj.type; }
  get type() { return this.obj.type; }
  get pos(): Vec3 { const o = this.obj; if (o.isGroup) { const p = groupPivot(o); return [r5(p.x), r5(p.y), r5(p.z)]; } return [...o.position] as Vec3; }
  get rot(): Vec3 { return toDeg(this.obj.rotation); }
  get size(): Vec3 { return [...this.obj.scale] as Vec3; }
  get params(): any { return jsonClone(this.obj.geometry || {}); }
  get children(): Handle[] { const o = this.obj; return core.objects.filter((c) => c.parentId === o.id || (o.isGroup && c.groupId === o.id)).map((c) => new Handle(c.id)); }
  get parentHandle(): Handle | null { const p = this.obj.parentId; return p && core.get(p) ? new Handle(p) : null; }
  toString() { return `[w3d ${this.exists ? this.type + ' "' + this.name + '"' : 'apagado'}]`; }
  toJSON() { return this.exists ? { id: this.id, name: this.name, type: this.type, pos: this.pos, rot: this.rot, scale: this.size } : { id: this.id, deleted: true }; }

  // ---- transforms --------------------------------------------------------
  private transform(next: Partial<Pick<SceneObject, 'position' | 'rotation' | 'scale'>>) {
    core.ensure();
    const o = this.obj;
    const before = objectMatrix(o);
    const ids = followers(o.id);
    const updated = core.update(o.id, next);
    if (ids.length && Math.abs(before.determinant()) > 1e-12) applyDelta(ids, objectMatrix(updated).multiply(before.invert()));
    return this;
  }
  private transformGroup(D: (pivot: THREE.Vector3) => THREE.Matrix4) {
    core.ensure();
    const o = this.obj;
    applyDelta(followers(o.id), D(groupPivot(o)));
    return this;
  }
  move(...a: any[]) {
    const d = argVec(a, 'deslocamento', 'move');
    if (this.obj.isGroup) return this.transformGroup(() => new THREE.Matrix4().makeTranslation(d[0], d[1], d[2]));
    const p = this.obj.position;
    return this.transform({ position: [r5(p[0] + d[0]), r5(p[1] + d[1]), r5(p[2] + d[2])] });
  }
  moveTo(...a: any[]) {
    const t = argVec(a, 'pos', 'moveTo');
    if (this.obj.isGroup) return this.transformGroup((p) => new THREE.Matrix4().makeTranslation(t[0] - p.x, t[1] - p.y, t[2] - p.z));
    return this.transform({ position: t });
  }
  rotate(...a: any[]) {
    const d = toRad(argVec(a, 'rotação', 'rotate'));
    if (this.obj.isGroup) {
      const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(d[0], d[1], d[2]));
      return this.transformGroup((p) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(R).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    }
    const r = this.obj.rotation;
    return this.transform({ rotation: [r9(r[0] + d[0]), r9(r[1] + d[1]), r9(r[2] + d[2])] });
  }
  rotateTo(...a: any[]) {
    if (this.obj.isGroup) throw new W3DError('grupos não têm rotação absoluta; use .rotate(rx, ry, rz).', 'rotateTo');
    return this.transform({ rotation: toRad(argVec(a, 'rot', 'rotateTo')) });
  }
  scale(...a: any[]) {
    const s = argVec(a, 'escala', 'scale', true);
    if (s.some((v) => v === 0)) throw new W3DError('escala não pode ser 0.', 'scale');
    if (this.obj.isGroup) {
      return this.transformGroup((p) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeScale(s[0], s[1], s[2])).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    }
    const c = this.obj.scale;
    return this.transform({ scale: [r5(c[0] * s[0]), r5(c[1] * s[1]), r5(c[2] * s[2])] });
  }
  scaleTo(...a: any[]) {
    if (this.obj.isGroup) throw new W3DError('grupos não têm escala absoluta; use .scale(fator).', 'scaleTo');
    const s = argVec(a, 'scale', 'scaleTo', true);
    if (s.some((v) => v === 0)) throw new W3DError('escala não pode ser 0.', 'scaleTo');
    return this.transform({ scale: s });
  }
  /** Rest the object on a height: its lowest point goes to y. */
  ground(y = 0) {
    num(y, 'y', 'ground');
    const box = this.bbox();
    if (!box) throw new W3DError('este objeto não tem malha para apoiar no chão.', 'ground');
    return this.move(0, y - box.min[1], 0);
  }

  // ---- properties --------------------------------------------------------
  set(props: Record<string, any>) {
    core.ensure();
    if (!props || typeof props !== 'object' || Array.isArray(props)) throw new W3DError('use .set({ parâmetro: valor, ... }).', 'set');
    const o = this.obj;
    const patch: any = {};
    let geom: any = null, light: any = null, cam: any = null;
    const baseKeys = o.geometry ? Object.keys(o.geometry) : [];
    for (const [k, v] of Object.entries(props)) {
      if (k === 'name') patch.name = core.uniqueName('', str(v, 'name', 'set'));
      else if (k === 'pos') this.moveTo(v);
      else if (k === 'rot') this.rotateTo(v);
      else if (k === 'scale') this.scaleTo(v);
      else if (k === 'color') { patch.color = color(v, 'color', 'set'); if (o.material) patch.material = { ...o.material, color: patch.color }; }
      else if (k === 'visible') patch.visible = bool(v, 'visible', 'set', true);
      else if (k === 'locked') patch.locked = bool(v, 'locked', 'set', false);
      else if (k === 'castShadows' || k === 'receiveShadows') patch.properties = { ...(o.properties || {}), ...(patch.properties || {}), [k]: bool(v, k, 'set', true) };
      else if (k === 'material') this.material(v);
      else if (k === 'parent') this.parent(v);
      else if (o.lightData && ['intensity', 'castShadow', 'on', 'distance', 'hotspot', 'falloff', 'skyColor', 'groundColor'].includes(k)) (light ||= {})[k] = v;
      else if (o.cameraData && ['fov', 'near', 'far'].includes(k)) (cam ||= {})[k] = num(v, k, 'set', { min: 0.001 });
      else if (o.type === 'compound' || o.type === 'instances') throw new W3DError(`"${k}" não é um parâmetro deste objeto (malhas livres não têm parâmetros; use .setVertices, .subdivide etc.).`, 'set');
      else {
        const known = knownParams(o.type);
        if (known.length && !known.includes(k) && !baseKeys.includes(k)) {
          throw new W3DError(`"${k}" não é um parâmetro de ${o.type}. Disponíveis: ${known.join(', ')}.`, 'set');
        }
        if (typeof v === 'number' && !Number.isFinite(v)) throw new W3DError(`"${k}" deve ser um número finito.`, 'set');
        (geom ||= {})[k] = v;
      }
    }
    const cur = this.obj;
    if (geom) patch.geometry = { ...(cur.geometry || {}), ...geom };
    if (light) patch.lightData = { ...(cur.lightData || {}), ...light };
    if (cam) patch.cameraData = { ...(cur.cameraData || {}), ...cam };
    if (Object.keys(patch).length) core.update(this.id, patch);
    return this;
  }
  rename(name: string) { return this.set({ name }); }
  hide() { return this.set({ visible: false }); }
  show() { return this.set({ visible: true }); }

  material(spec: any) {
    core.ensure();
    const m = makeMaterial(spec, 'material');
    const targets = this.obj.isGroup ? followers(this.id) : [this.id];
    for (const id of targets) {
      const o = core.get(id);
      if (!o || !hasMesh(o)) continue;
      core.update(id, { material: m, color: m.color });
    }
    return this;
  }

  parent(target: any) {
    core.ensure();
    if (target === null || target === undefined) { core.update(this.id, { parentId: null }); return this; }
    const pid = resolveId(target, 'parent', 'pai');
    if (pid === this.id) throw new W3DError('um objeto não pode ser pai dele mesmo.', 'parent');
    if (followers(this.id).includes(pid)) throw new W3DError('ligação circular: o pai escolhido é descendente deste objeto.', 'parent');
    core.update(this.id, { parentId: pid });
    return this;
  }

  // ---- copies ------------------------------------------------------------
  clone(opts: { name?: string; offset?: Vec3 } = {}) {
    core.ensure();
    checkKeys(opts, ['name', 'offset'], 'clone');
    const o = this.obj;
    const ids = [o.id, ...followers(o.id)];
    const map = new Map<string, string>();
    for (const id of ids) map.set(id, core.uid(core.get(id)!.type));
    for (const id of ids) {
      const src = core.get(id)!;
      const copy: SceneObject = {
        ...src,
        id: map.get(id)!,
        name: core.uniqueName('', id === o.id && opts.name ? str(opts.name, 'name', 'clone') : (src.name || src.type)),
        geometry: jsonClone(src.geometry),
        material: src.material,
        modifiers: jsonClone(src.modifiers) || [],
        lightData: jsonClone(src.lightData),
        cameraData: jsonClone(src.cameraData),
        parentId: src.parentId && map.has(src.parentId) ? map.get(src.parentId)! : src.parentId,
        groupId: src.groupId && map.has(src.groupId) ? map.get(src.groupId)! : src.groupId,
        ref: { current: null },
      };
      for (const bag of [copy.lightData, copy.cameraData]) if (bag?.targetObjectId && map.has(bag.targetObjectId)) bag.targetObjectId = map.get(bag.targetObjectId);
      if (copy.geometry?.w3dJoint?.rig && map.has(copy.geometry.w3dJoint.rig)) copy.geometry.w3dJoint.rig = map.get(copy.geometry.w3dJoint.rig);
      if (src.isGroup) core.addFront(copy); else core.add(copy);
    }
    const h = new Handle(map.get(o.id)!);
    if (opts.offset) h.move(vec3(opts.offset, 'offset', 'clone'));
    return h;
  }

  mirror(axis: 'x' | 'y' | 'z' = 'x', opts: { clone?: boolean; at?: number } = {}) {
    core.ensure();
    oneOf(axis, 'axis', 'mirror', ['x', 'y', 'z'] as const);
    checkKeys(opts, ['clone', 'at'], 'mirror');
    const at = num(opts.at, 'at', 'mirror', { def: 0 });
    const target = bool(opts.clone, 'clone', 'mirror', true) ? this.clone() : this;
    const k = { x: 0, y: 1, z: 2 }[axis];
    const s: Vec3 = [1, 1, 1]; s[k] = -1;
    const t: Vec3 = [0, 0, 0]; t[k] = at;
    const D = new THREE.Matrix4().makeTranslation(t[0], t[1], t[2]).multiply(new THREE.Matrix4().makeScale(s[0], s[1], s[2])).multiply(new THREE.Matrix4().makeTranslation(-t[0], -t[1], -t[2]));
    const o = target.obj;
    applyDelta(o.isGroup ? followers(o.id) : [o.id, ...followers(o.id)], D);
    return target;
  }

  array(count: number, opts: { offset?: Vec3; rotate?: Vec3; scale?: number; radial?: { center?: Vec3; axis?: 'x' | 'y' | 'z'; angle?: number } } = {}): Handle[] {
    core.ensure();
    num(count, 'count', 'array', { int: true, min: 1, max: 5000 });
    checkKeys(opts, ['offset', 'rotate', 'scale', 'radial'], 'array');
    const out: Handle[] = [this];
    const radial = opts.radial;
    if (radial) checkKeys(radial, ['center', 'axis', 'angle'], 'array (radial)');
    const offset = vec3(opts.offset, 'offset', 'array', radial ? [0, 0, 0] : [1, 0, 0]);
    const rot = vec3(opts.rotate, 'rotate', 'array', [0, 0, 0]);
    const sc = num(opts.scale, 'scale', 'array', { def: 1, min: 0.001 });
    for (let i = 1; i < count; i++) {
      core.check();
      const c = this.clone();
      if (radial) {
        const center = vec3(radial.center, 'radial.center', 'array', [0, 0, 0]);
        const ax = oneOf(radial.axis, 'radial.axis', 'array', ['x', 'y', 'z'] as const, 'y');
        const total = num(radial.angle, 'radial.angle', 'array', { def: 360 });
        const a = (total / (total >= 360 ? count : Math.max(1, count - 1))) * i * DEG;
        const axisV = new THREE.Vector3(ax === 'x' ? 1 : 0, ax === 'y' ? 1 : 0, ax === 'z' ? 1 : 0);
        const D = new THREE.Matrix4().makeTranslation(center[0], center[1], center[2]).multiply(new THREE.Matrix4().makeRotationAxis(axisV, a)).multiply(new THREE.Matrix4().makeTranslation(-center[0], -center[1], -center[2]));
        const o = c.obj;
        applyDelta(o.isGroup ? followers(o.id) : [o.id, ...followers(o.id)], D);
      }
      if (offset.some((v) => v !== 0)) c.move(offset[0] * i, offset[1] * i, offset[2] * i);
      if (rot.some((v) => v !== 0)) c.rotate(rot[0] * i, rot[1] * i, rot[2] * i);
      if (sc !== 1) c.scale(Math.pow(sc, i));
      out.push(c);
    }
    return out;
  }

  delete(opts: { keepChildren?: boolean } = {}) {
    core.ensure();
    checkKeys(opts, ['keepChildren'], 'delete');
    if (!this.exists) return undefined;
    const o = this.obj;
    const ids = new Set<string>([o.id]);
    if (!opts.keepChildren || o.isGroup) for (const id of followers(o.id)) ids.add(id);
    const tid = o.lightData?.targetObjectId || o.cameraData?.targetObjectId;
    if (tid) ids.add(tid);
    core.remove(ids);
    return undefined;
  }

  select() { core.setSelection([this.id]); return this; }

  // ---- modifier stack ----------------------------------------------------
  modifier(name: string, params: Record<string, any> = {}) {
    core.ensure();
    str(name, 'nome', 'modifier');
    const key = Object.keys(MODIFIERS).find((k) => k.toLowerCase().replace(/\s/g, '') === name.toLowerCase().replace(/\s/g, ''));
    if (!key) throw new W3DError(`modificador "${name}" não existe. Disponíveis: ${Object.keys(MODIFIERS).join(', ')}.`, 'modifier');
    const o = this.obj;
    if (!hasMesh(o) || o.type === 'instances') throw new W3DError(`${o.type} não aceita modificadores.`, 'modifier');
    const def = MODIFIERS[key].params;
    const p: any = { ...params };
    // Friendly aliases: axis for Bend, a single strength for Noise.
    if (key === 'Bend' && p.axis !== undefined) { p.bendAxis = String(p.axis).toUpperCase(); delete p.axis; }
    if (key === 'Noise' && p.strength !== undefined) { p.strengthX = p.strengthY = p.strengthZ = p.strength; delete p.strength; }
    for (const ax of ['axis', 'mirrorAxis', 'bendAxis']) if (typeof p[ax] === 'string' && key !== 'Skew') p[ax] = p[ax].toUpperCase();
    checkKeys(p, Object.keys(def), `modifier("${key}")`);
    for (const [k, v] of Object.entries(p)) {
      if (typeof def[k] === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) throw new W3DError(`"${k}" deve ser um número.`, `modifier("${key}")`);
      if (typeof def[k] === 'boolean' && typeof v !== 'boolean') throw new W3DError(`"${k}" deve ser true ou false.`, `modifier("${key}")`);
    }
    if ((key === 'TurboSmooth' || key === 'MeshSmooth') && (p.iterations ?? 1) > 4) throw new W3DError('"iterations" acima de 4 trava a interface; use no máximo 4.', `modifier("${key}")`);
    core.update(o.id, { modifiers: [...(o.modifiers || []), { id: core.uid(key.replace(/\s/g, '')), type: key, params: { ...jsonClone(def), ...p }, active: true }] });
    return this;
  }
  removeModifiers() { core.update(this.id, { modifiers: [] }); return this; }

  // ---- information -------------------------------------------------------
  bbox(): { min: Vec3; max: Vec3; size: Vec3; center: Vec3 } | null {
    const o = this.obj;
    const box = new THREE.Box3();
    const ids = o.isGroup ? followers(o.id) : [o.id];
    for (const id of ids) { const b = worldBox(core.get(id)!); if (b) box.union(b); }
    if (box.isEmpty()) return null;
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const v = (p: THREE.Vector3): Vec3 => [r5(p.x), r5(p.y), r5(p.z)];
    return { min: v(box.min), max: v(box.max), size: v(size), center: v(c) };
  }
  info() {
    const o = this.obj;
    const { triangles, vertices } = triangleCountOf(o);
    return {
      id: o.id, name: o.name, type: o.isGroup ? 'group' : o.type, pos: this.pos, rot: this.rot, scale: this.size,
      parent: o.parentId ? core.get(o.parentId)?.name ?? null : null,
      children: this.children.map((c) => c.name),
      polygons: triangles, vertices, bbox: this.bbox(),
      modifiers: (o.modifiers || []).map((m) => m.type),
      material: o.material ? { name: o.material.name, color: o.material.color, metalness: o.material.metalness, roughness: o.material.roughness } : null,
      visible: o.visible !== false,
    };
  }

  // ---- mesh access -------------------------------------------------------
  /** Bake the object into a free mesh (parameters and modifiers collapse). */
  toMesh() {
    core.ensure();
    const o = this.obj;
    if (o.type === 'compound') return this;
    if (!hasMesh(o) || o.type === 'instances') throw new W3DError(`${o.type} não pode virar malha.`, 'toMesh');
    const { geometry, evaluated } = currentGeometry(o);
    if (!geometry) throw new W3DError(`${o.type} não tem geometria.`, 'toMesh');
    if (!evaluated) core.warn(`w3d: os modificadores de "${o.name}" ainda não foram avaliados pela viewport e foram descartados na conversão para malha (use "await w3d.wait()" antes para incluí-los).`);
    // Primitives are built from quads split in two triangles: recover them so
    // subdivision behaves like it does on a quad mesh.
    core.update(o.id, { type: 'compound', geometry: meshBag(ops.recoverQuads(geometryToMesh(geometry))), modifiers: [] });
    return this;
  }
  private mesh(cmd: string): MeshData {
    const o = this.obj;
    if (o.type !== 'compound') {
      if (!hasMesh(o) || o.type === 'instances') throw new W3DError(`${o.type} não tem malha editável.`, cmd);
      this.toMesh();
    }
    return bagToMesh(this.obj.geometry);
  }
  private setMesh(m: MeshData, keepPolys = false) {
    const o = this.obj;
    const { positions, indices, uvs, colors, polys, ...rest } = o.geometry || {};
    core.update(o.id, { geometry: meshBag(keepPolys ? m : { ...m, polys: m.polys }, rest) });
    return this;
  }
  get vertexCount() { const o = this.obj; return o.type === 'compound' ? (o.geometry?.positions?.length || 0) / 3 : triangleCountOf(o).vertices; }
  get faceCount() { return triangleCountOf(this.obj).triangles; }
  vertices(): Vec3[] {
    const o = this.obj;
    const src = o.type === 'compound' ? bagToMesh(o.geometry).positions : Array.from(buildBaseGeometry(o)?.getAttribute('position')?.array || []);
    const out: Vec3[] = [];
    for (let i = 0; i < src.length; i += 3) out.push([src[i], src[i + 1], src[i + 2]]);
    return out;
  }
  faces(): number[][] {
    const o = this.obj;
    if (o.type === 'compound') {
      const m = bagToMesh(o.geometry);
      if (m.polys) return m.polys.map((p) => p.slice());
      const out: number[][] = [];
      for (let i = 0; i < m.indices.length; i += 3) out.push([m.indices[i], m.indices[i + 1], m.indices[i + 2]]);
      return out;
    }
    const g = buildBaseGeometry(o);
    if (!g) return [];
    const m = geometryToMesh(g);
    const out: number[][] = [];
    for (let i = 0; i < m.indices.length; i += 3) out.push([m.indices[i], m.indices[i + 1], m.indices[i + 2]]);
    return out;
  }
  setVertex(index: number, p: any) {
    const m = this.mesh('setVertex');
    num(index, 'índice', 'setVertex', { int: true, min: 0, max: m.positions.length / 3 - 1 });
    const v = vec3(p, 'posição', 'setVertex');
    m.positions[index * 3] = v[0]; m.positions[index * 3 + 1] = v[1]; m.positions[index * 3 + 2] = v[2];
    return this.setMesh(m);
  }
  /** Replace all vertices: an array of [x,y,z] or a function (v, i) => [x,y,z]. */
  setVertices(src: Vec3[] | ((v: Vec3, i: number) => Vec3 | void)) {
    const m = this.mesh('setVertices');
    const n = m.positions.length / 3;
    if (typeof src === 'function') {
      for (let i = 0; i < n; i++) {
        const r = src([m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]], i);
        if (r === undefined) continue;
        const v = vec3(r, `retorno da função (vértice ${i})`, 'setVertices');
        m.positions[i * 3] = v[0]; m.positions[i * 3 + 1] = v[1]; m.positions[i * 3 + 2] = v[2];
      }
    } else if (Array.isArray(src)) {
      if (src.length !== n) throw new W3DError(`a malha tem ${n} vértices, mas foram passados ${src.length}. Para mudar a topologia crie outra malha com w3d.mesh().`, 'setVertices');
      src.forEach((p, i) => { const v = vec3(p, `vértice ${i}`, 'setVertices'); m.positions[i * 3] = v[0]; m.positions[i * 3 + 1] = v[1]; m.positions[i * 3 + 2] = v[2]; });
    } else throw new W3DError('passe uma lista de [x, y, z] ou uma função (v, i) => [x, y, z].', 'setVertices');
    return this.setMesh(m);
  }

  setFaces(faces: number[][]) {
    const m = this.mesh('setFaces');
    if (!Array.isArray(faces) || !faces.length) throw new W3DError('passe uma lista de faces com três ou mais índices.', 'setFaces');
    const polys = faces.map((f, i) => {
      if (!Array.isArray(f) || f.length < 3 || new Set(f).size !== f.length) throw new W3DError(`face ${i} deve ter três ou mais índices diferentes.`, 'setFaces');
      for (const idx of f) num(idx, `faces[${i}]`, 'setFaces', { int: true, min: 0, max: m.positions.length / 3 - 1 });
      return f.slice();
    });
    return this.setMesh({ ...m, polys, indices: ops.triangulate(polys) });
  }

  // ---- mesh operations (bake into the mesh) -------------------------------
  subdivide(iterations = 1) {
    num(iterations, 'iterations', 'subdivide', { int: true, min: 1, max: 5 });
    const m = this.mesh('subdivide');
    const faces = (m.polys ? m.polys.length : m.indices.length / 3) * Math.pow(4, iterations);
    core.budget(faces * 2, 'subdivide');
    return this.setMesh(ops.catmullClark(m, iterations));
  }
  smooth(opts: { iterations?: number; strength?: number } = {}) {
    checkKeys(opts, ['iterations', 'strength'], 'smooth');
    const m = this.mesh('smooth');
    return this.setMesh(ops.smooth(m, num(opts.iterations, 'iterations', 'smooth', { def: 1, int: true, min: 1, max: 50 }), num(opts.strength, 'strength', 'smooth', { def: 0.5, min: 0, max: 1 })));
  }
  noise(opts: ops.NoiseOpts = {}) {
    checkKeys(opts, ['strength', 'scale', 'seed', 'octaves'], 'noise');
    const m = this.mesh('noise');
    return this.setMesh(ops.noise(m, {
      strength: num(opts.strength, 'strength', 'noise', { def: 0.1 }), scale: num(opts.scale, 'scale', 'noise', { def: 1, min: 0.0001 }),
      seed: num(opts.seed, 'seed', 'noise', { def: 1, int: true }), octaves: num(opts.octaves, 'octaves', 'noise', { def: 3, int: true, min: 1, max: 8 }),
    }));
  }
  bend(opts: { angle: number; axis?: 'x' | 'y' | 'z'; direction?: number }) {
    checkKeys(opts, ['angle', 'axis', 'direction'], 'bend');
    const m = this.mesh('bend');
    return this.setMesh(ops.bend(m, num(opts?.angle, 'angle', 'bend'), oneOf(opts.axis, 'axis', 'bend', ['x', 'y', 'z'] as const, 'y'), num(opts.direction, 'direction', 'bend', { def: 0 })));
  }
  twist(opts: { angle: number; axis?: 'x' | 'y' | 'z' }) {
    checkKeys(opts, ['angle', 'axis'], 'twist');
    const m = this.mesh('twist');
    return this.setMesh(ops.twist(m, num(opts?.angle, 'angle', 'twist'), oneOf(opts.axis, 'axis', 'twist', ['x', 'y', 'z'] as const, 'y')));
  }
  taper(opts: { amount: number; axis?: 'x' | 'y' | 'z' }) {
    checkKeys(opts, ['amount', 'axis'], 'taper');
    const m = this.mesh('taper');
    return this.setMesh(ops.taper(m, num(opts?.amount, 'amount', 'taper', { min: -1 }), oneOf(opts.axis, 'axis', 'taper', ['x', 'y', 'z'] as const, 'y')));
  }
  displace(opts: { strength?: number; fn?: (x: number, y: number, z: number, i: number) => number; texture?: any; scale?: number; seed?: number }) {
    checkKeys(opts, ['strength', 'fn', 'texture', 'scale', 'seed'], 'displace');
    const strength = num(opts.strength, 'strength', 'displace', { def: 0.1 });
    const m = this.mesh('displace');
    if (typeof opts.fn === 'function') return this.setMesh(ops.displace(m, opts.fn, strength));
    const type = oneOf(opts.texture, 'texture', 'displace', TEXTURE_TYPES);
    if (!m.uvs) throw new W3DError('displace por textura precisa de UVs; esta malha não tem. Use { fn: (x, y, z) => altura }.', 'displace');
    const recipe = { type, seed: num(opts.seed, 'seed', 'displace', { def: 1, int: true }), scale: num(opts.scale, 'scale', 'displace', { def: 6, min: 1, max: 64 }) };
    const uvs = m.uvs;
    // Welded vertices keep the first uv of each position, so sample per original index.
    const { map } = ops.weldByPosition(m);
    const first: number[] = [];
    map.forEach((w, i) => { if (first[w] === undefined) first[w] = i; });
    return this.setMesh(ops.displace(m, (_x, _y, _z, i) => { const s = first[i] ?? 0; return sampleTexture(recipe, ((uvs[s * 2] % 1) + 1) % 1, ((uvs[s * 2 + 1] % 1) + 1) % 1).h - 0.5; }, strength));
  }
  sculpt(opts: { pos: Vec3; radius: number; strength?: number; type?: ops.SculptType; symmetry?: 'x' | 'y' | 'z' | null; dir?: Vec3 }) {
    checkKeys(opts, ['pos', 'radius', 'strength', 'type', 'symmetry', 'dir'], 'sculpt');
    const type = oneOf(opts?.type, 'type', 'sculpt', ['inflate', 'grab', 'smooth', 'crease'] as const, 'inflate');
    const radius = num(opts?.radius, 'radius', 'sculpt', { min: 1e-6 });
    const strength = num(opts.strength, 'strength', 'sculpt', { def: type === 'smooth' ? 0.5 : radius * 0.3 });
    const sym = opts.symmetry === null || opts.symmetry === undefined ? null : oneOf(opts.symmetry, 'symmetry', 'sculpt', ['x', 'y', 'z'] as const);
    const world = vec3(opts.pos, 'pos', 'sculpt');
    const m = this.mesh('sculpt');
    const o = this.obj;
    // Brush is given in world space; the mesh is edited in its local space.
    const inv = objectMatrix(o).invert();
    const lp = new THREE.Vector3(...world).applyMatrix4(inv);
    const avgScale = (Math.abs(o.scale[0]) + Math.abs(o.scale[1]) + Math.abs(o.scale[2])) / 3 || 1;
    let dir: Vec3 | undefined;
    if (opts.dir) { const d = new THREE.Vector3(...vec3(opts.dir, 'dir', 'sculpt')).transformDirection(inv); dir = [d.x, d.y, d.z]; }
    return this.setMesh(ops.sculpt(m, { pos: [lp.x, lp.y, lp.z], radius: radius / avgScale, strength: type === 'smooth' ? strength : strength / avgScale, type, symmetry: sym, dir }));
  }

  // ---- animation ---------------------------------------------------------
  key(frame: number, values: { pos?: Vec3; rot?: Vec3; scale?: Vec3 | number } = {}) {
    core.ensure();
    num(frame, 'frame', 'key', { int: true, min: 0, max: 100000 });
    checkKeys(values, ['pos', 'rot', 'scale'], 'key');
    const o = this.obj;
    if (o.isGroup) throw new W3DError('grupos não têm chaves próprias; anime os membros.', 'key');
    setKeys([{
      objectId: o.id, frame,
      position: vec3(values.pos, 'pos', 'key', o.position),
      rotation: values.rot ? toRad(vec3(values.rot, 'rot', 'key')) : o.rotation,
      scale: vec3(values.scale, 'scale', 'key', o.scale, true),
    }]);
    return this;
  }
}

const PRIM_PARAM_HINTS: Record<string, string[]> = {
  box: ['width', 'height', 'depth', 'widthSegments', 'heightSegments', 'depthSegments'],
  sphere: ['radius', 'widthSegments', 'heightSegments'],
  cylinder: ['radiusTop', 'radiusBottom', 'height', 'radialSegments', 'heightSegments'],
  cone: ['radius', 'height', 'radialSegments', 'heightSegments'],
  torus: ['radius', 'tube', 'radialSegments', 'tubularSegments'],
  plane: ['width', 'height', 'widthSegments', 'heightSegments'],
};
function knownParams(type: string): string[] { return PRIM_PARAM_HINTS[type] || []; }

// ---- documentation of handle methods (shown by w3d.help) -------------------
const H = 'Handle (objeto retornado)';
method({ name: '.move', group: H, signature: '.move(x, y, z) | .move([x, y, z]) → Handle', description: 'Desloca o objeto (relativo). Filhos e membros de grupo acompanham.', example: 'w3d.box().move(0, 1, 0)' });
method({ name: '.moveTo', group: H, signature: '.moveTo(x, y, z) → Handle', description: 'Posição absoluta no mundo.', example: 'w3d.box().moveTo(2, 0, 0)' });
method({ name: '.rotate', group: H, signature: '.rotate(rx, ry, rz) → Handle', description: 'Soma rotação em graus (Euler XYZ). Em grupos gira em torno do centro.', example: 'w3d.box().rotate(0, 45, 0)' });
method({ name: '.rotateTo', group: H, signature: '.rotateTo(rx, ry, rz) → Handle', description: 'Rotação absoluta em graus.', example: 'w3d.box().rotateTo(0, 90, 0)' });
method({ name: '.scale', group: H, signature: '.scale(fator) | .scale(sx, sy, sz) → Handle', description: 'Multiplica a escala atual.', example: 'w3d.sphere().scale(1, 2, 1)' });
method({ name: '.scaleTo', group: H, signature: '.scaleTo(fator | [sx, sy, sz]) → Handle', description: 'Escala absoluta.', example: 'w3d.box().scaleTo(2)' });
method({ name: '.ground', group: H, signature: '.ground(y = 0) → Handle', description: 'Apoia o objeto: o ponto mais baixo vai para a altura y.', example: 'w3d.sphere({ radius: 1 }).ground()' });
method({ name: '.set', group: H, signature: '.set({ name, pos, rot, scale, color, visible, material, parent, ...parâmetros }) → Handle', description: 'Altera propriedades e parâmetros do objeto (os mesmos do painel Modify).', example: 'w3d.box().set({ width: 3, heightSegments: 4, name: "Mesa" })' });
method({ name: '.material', group: H, signature: '.material(cor | { color, metalness, roughness, ... } | w3d.material(...)) → Handle', description: 'Aplica um material PBR.', example: 'w3d.sphere().material({ color: "gold", metalness: 1, roughness: 0.2 })' });
method({ name: '.parent', group: H, signature: '.parent(handle | nome | null) → Handle', description: 'Liga o objeto a um pai (Select and Link). null desfaz a ligação.', example: 'const a = w3d.box(); w3d.sphere({ pos: [0, 1, 0] }).parent(a)' });
method({ name: '.clone', group: H, signature: '.clone({ name, offset }) → Handle', description: 'Duplica o objeto e seus filhos.', example: 'w3d.box().clone({ offset: [2, 0, 0] })' });
method({ name: '.mirror', group: H, signature: '.mirror(eixo = "x", { clone = true, at = 0 }) → Handle', description: 'Espelha no plano perpendicular ao eixo (na coordenada "at"). Por padrão cria uma cópia.', example: 'w3d.box({ pos: [1, 0, 0] }).mirror("x")' });
method({ name: '.array', group: H, signature: '.array(count, { offset, rotate, scale, radial: { center, axis, angle } }) → Handle[]', description: 'Cria cópias em linha ou em círculo (count inclui o original).', example: 'w3d.cylinder({ radius: 0.1, pos: [2, 0, 0] }).array(8, { radial: { axis: "y" } })' });
method({ name: '.delete', group: H, signature: '.delete({ keepChildren = false })', description: 'Apaga o objeto (e filhos).', example: 'const b = w3d.box()\nb.delete()' });
method({ name: '.modifier', group: H, signature: '.modifier(nome, params) → Handle', description: `Adiciona um modificador não destrutivo à pilha (editável no painel Modify). Nomes: ${Object.keys(MODIFIERS).join(', ')}.`, example: 'w3d.box({ height: 3, heightSegments: 12 }).modifier("Bend", { angle: 90, axis: "y" })' });
method({ name: '.select', group: H, signature: '.select() → Handle', description: 'Seleciona o objeto na interface.', example: 'w3d.box().select()' });
method({ name: '.bbox', group: H, signature: '.bbox() → { min, max, size, center }', description: 'Caixa envolvente no mundo.', example: 'w3d.sphere().bbox().size' });
method({ name: '.info', group: H, signature: '.info() → objeto', description: 'Resumo: nome, tipo, transformações, polígonos, material, hierarquia.', example: 'w3d.box().info()' });
method({ name: '.key', group: H, signature: '.key(frame, { pos, rot, scale }) → Handle', description: 'Cria uma chave de animação no frame (valores omitidos = estado atual).', example: 'const b = w3d.box(); b.key(0).key(50, { pos: [5, 0, 0], rot: [0, 180, 0] })' });
const M = 'Malha (métodos do handle)';
method({ name: '.toMesh', group: M, signature: '.toMesh() → Handle', description: 'Converte o objeto em malha livre (parâmetros e modificadores são fixados).', example: 'w3d.box().toMesh()' });
method({ name: '.vertices', group: M, signature: '.vertices() → [[x, y, z], ...]', description: 'Lê os vértices (espaço local).', example: 'w3d.box().vertices().length' });
method({ name: '.faces', group: M, signature: '.faces() → [[i, j, k, ...], ...]', description: 'Lê as faces (índices de vértices).', example: 'w3d.box().toMesh().faces()' });
method({ name: '.setVertex', group: M, signature: '.setVertex(i, [x, y, z]) → Handle', description: 'Move um vértice.', example: 'w3d.box().setVertex(0, [-1, -1, -1])' });
method({ name: '.setVertices', group: M, signature: '.setVertices(lista | (v, i) => [x, y, z]) → Handle', description: 'Edita todos os vértices de uma vez.', example: 'w3d.sphere().setVertices((v) => [v[0], v[1] * 1.5, v[2]])' });
method({ name: '.subdivide', group: M, signature: '.subdivide(iterações = 1) → Handle', description: 'Subdivisão Catmull-Clark.', example: 'w3d.box().subdivide(2)' });
method({ name: '.smooth', group: M, signature: '.smooth({ iterations, strength }) → Handle', description: 'Suavização Laplaciana.', example: 'w3d.rock().smooth({ iterations: 2 })' });
method({ name: '.noise', group: M, signature: '.noise({ strength, scale, seed, octaves }) → Handle', description: 'Ruído fractal ao longo da normal (por seed).', example: 'w3d.sphere({ radius: 1 }).noise({ strength: 0.2, scale: 2, seed: 7 })' });
method({ name: '.bend', group: M, signature: '.bend({ angle, axis = "y", direction = 0 }) → Handle', description: 'Entorta a malha ao longo do eixo (graus); direction gira para onde ela entorta (0 = +X quando o eixo é Y). Para a versão editável use .modifier("Bend").', example: 'w3d.cylinder({ height: 4, heightSegments: 16 }).bend({ angle: 90 })' });
method({ name: '.twist', group: M, signature: '.twist({ angle, axis = "y" }) → Handle', description: 'Torce a malha (graus).', example: 'w3d.box({ height: 3, heightSegments: 12 }).twist({ angle: 180 })' });
method({ name: '.taper', group: M, signature: '.taper({ amount, axis = "y" }) → Handle', description: 'Afunila: escala a seção por 1 + amount na ponta.', example: 'w3d.cylinder({ height: 2 }).taper({ amount: -0.6 })' });
method({ name: '.displace', group: M, signature: '.displace({ strength, fn: (x, y, z, i) => altura } | { strength, texture, scale, seed }) → Handle', description: `Desloca ao longo da normal por função ou textura procedural (${TEXTURE_TYPES.join(', ')}).`, example: 'w3d.plane({ width: 4, height: 4, widthSegments: 40, heightSegments: 40 }).displace({ strength: 0.3, fn: (x, y, z) => Math.sin(x * 3) * Math.cos(z * 3) })' });
method({ name: '.sculpt', group: M, signature: '.sculpt({ pos, radius, strength, type: "inflate" | "grab" | "smooth" | "crease", symmetry: "x" | "y" | "z", dir }) → Handle', description: 'Uma pincelada de escultura na posição (mundo). Com symmetry a pincelada é espelhada.', example: 'w3d.sphere({ radius: 1, widthSegments: 48, heightSegments: 32 }).sculpt({ pos: [0.6, 0.5, 0.7], radius: 0.4, strength: 0.2, type: "inflate", symmetry: "x" })' });

method({ name: '.setFaces', group: M, signature: '.setFaces([[a,b,c,...], ...]) → Handle', description: 'Substitui as faces da malha (índices dos vértices existentes).', example: 'w3d.mesh({ vertices: [[0,0,0],[1,0,0],[0,1,0]], faces: [[0,1,2]] }).setFaces([[0,2,1]])' });
