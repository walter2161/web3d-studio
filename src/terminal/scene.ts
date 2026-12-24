// Scene commands: lookup, selection, grouping, lights, cameras, views,
// undo/redo, save/load/export, and the inspection tools an AI uses to check
// its own result (inspect, snapshot, stats).
import * as THREE from 'three';
import { core } from './core';
import { getHost } from './host';
import { command, helpText, schema } from './registry';
import { Handle, followers, isHandle, resolveId } from './handle';
import { COMMON_KEYS, createObject } from './primitives';
import { W3DError, bool, checkKeys, color, num, oneOf, r4, str, toDeg, toRad, vec3 } from './validate';
import { currentGeometry, hasMesh, objectMatrix, triangleCountOf, worldBox } from './geom';
import { getAllViewportHandles, getViewportHandle, hasViewport } from '@/components/3ds/r3/viewportRegistry';
import { getProceduralTexture, isProceduralMap } from './textureCache';
import type { SceneObject, Vec3 } from './types';

const G = 'Cena';
const handles = (list: SceneObject[]) => list.map((o) => new Handle(o.id));
const typeLabel = (o: SceneObject) => (o.isGroup ? 'group' : o.type === 'compound' ? 'mesh' : o.type);

/** Accept a handle, a name, or a list of them. */
export function resolveMany(refs: any, cmd: string): string[] {
  const list = Array.isArray(refs) ? refs.flat(Infinity) : [refs];
  if (!list.length) throw new W3DError('passe ao menos um objeto.', cmd);
  return list.map((r) => resolveId(r, cmd));
}

command({ name: 'get', group: G, signature: 'w3d.get(nome | id) → Handle', description: 'Pega um objeto da cena pelo nome (ou id). Erro se não existir.', example: 'w3d.box({ name: "Mesa" })\nw3d.get("Mesa").move(0, 1, 0)', returns: 'Handle' },
  (ref: any) => new Handle(resolveId(ref, 'get')));

command({
  name: 'find', group: G, signature: 'w3d.find(padrão | { name, type, parent } | (info) => boolean) → Handle[]',
  description: 'Procura objetos. Texto aceita * como curinga e compara com nome ou tipo (sem diferenciar maiúsculas).',
  example: 'w3d.find("Tree*").forEach((t) => t.scale(1.2))\nw3d.find({ type: "sphere" })', returns: 'Handle[] (vazio se nada for encontrado)',
}, (q: any) => {
  const all = core.inTransaction ? core.objects : getHost().getObjects();
  const glob = (pattern: string) => new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i');
  if (q === undefined) return handles(all);
  if (typeof q === 'string') { const re = glob(q); return handles(all.filter((o) => re.test(o.name || '') || re.test(typeLabel(o)))); }
  if (q instanceof RegExp) return handles(all.filter((o) => q.test(o.name || '')));
  if (typeof q === 'function') return handles(all).filter((h) => !!q(h.info()));
  if (q && typeof q === 'object') {
    checkKeys(q, ['name', 'type', 'parent'], 'find');
    const nameRe = q.name !== undefined ? glob(str(q.name, 'name', 'find')) : null;
    const typeRe = q.type !== undefined ? glob(str(q.type, 'type', 'find')) : null;
    const pid = q.parent !== undefined ? resolveId(q.parent, 'find', 'pai') : null;
    return handles(all.filter((o) => (!nameRe || nameRe.test(o.name || '')) && (!typeRe || typeRe.test(typeLabel(o))) && (!pid || o.parentId === pid || o.groupId === pid)));
  }
  throw new W3DError('use um texto, { name, type, parent } ou uma função.', 'find');
});

command({ name: 'list', group: G, signature: 'w3d.list() → [{ name, type, parent, visible }]', description: 'Lista resumida de todos os objetos da cena.', example: 'w3d.list()', returns: 'lista de objetos simples' },
  () => {
    const all = core.inTransaction ? core.objects : getHost().getObjects();
    const byId = new Map(all.map((o) => [o.id, o]));
    return all.map((o) => ({ name: o.name || o.id, type: typeLabel(o), parent: (o.parentId && byId.get(o.parentId)?.name) || (o.groupId && byId.get(o.groupId)?.name) || null, visible: o.visible !== false }));
  });

command({ name: 'select', group: G, signature: 'w3d.select(objeto | [objetos] | null) → Handle[]', description: 'Define a seleção da interface. Sem argumentos devolve a seleção atual; null limpa.', example: 'w3d.box()\nw3d.select(w3d.find("Box*"))', returns: 'Handle[]' },
  (...args: any[]) => {
    if (!args.length) return (core.inTransaction ? core.selection : getHost().getSelection()).filter((id) => core.get(id) || getHost().getObjects().some((o) => o.id === id)).map((id) => new Handle(id));
    const ids = args[0] === null || (Array.isArray(args[0]) && !args[0].length) ? [] : resolveMany(args.length > 1 ? args : args[0], 'select');
    core.setSelection(ids);
    return ids.map((id) => new Handle(id));
  });

command({
  name: 'group', group: G, signature: 'w3d.group([objetos], nome?) → Handle',
  description: 'Agrupa objetos (o mesmo Group do menu). O handle do grupo move, gira, escala, clona e apaga todos os membros.',
  example: 'const g = w3d.group([w3d.box(), w3d.sphere({ pos: [0, 1, 0] })], "Boneco")\ng.move(3, 0, 0)', returns: 'Handle do grupo',
}, (refs: any, name?: string) => {
  const ids = Array.from(new Set(resolveMany(refs, 'group')));
  for (const id of ids) {
    const o = core.get(id)!;
    if (o.isGroup) throw new W3DError(`"${o.name}" já é um grupo; agrupe os membros dele.`, 'group');
    if (o.groupId) throw new W3DError(`"${o.name}" já pertence ao grupo "${core.get(o.groupId)?.name}". Use w3d.ungroup primeiro.`, 'group');
  }
  const gid = core.uid('grp');
  core.addFront({ id: gid, name: core.uniqueName('Group', name !== undefined ? str(name, 'nome', 'group') : undefined), type: 'box', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#888888', isGroup: true, groupOpen: false, visible: true });
  for (const id of ids) core.update(id, { groupId: gid });
  return new Handle(gid);
});

command({ name: 'ungroup', group: G, signature: 'w3d.ungroup(grupo) → Handle[]', description: 'Desfaz um grupo e devolve os membros.', example: 'const g = w3d.group([w3d.box(), w3d.sphere({ pos: [2, 0, 0] })])\nw3d.ungroup(g)', returns: 'Handle[]' },
  (ref: any) => {
    const gid = resolveId(ref, 'ungroup', 'grupo');
    if (!core.get(gid)?.isGroup) throw new W3DError('o objeto passado não é um grupo.', 'ungroup');
    const members = core.objects.filter((o) => o.groupId === gid).map((o) => o.id);
    core.remove([gid]);
    return members.map((id) => new Handle(id));
  });

command({ name: 'delete', group: G, signature: 'w3d.delete(objeto | [objetos])', description: 'Apaga objetos (com filhos e membros de grupo).', example: 'w3d.box({ name: "Temp" })\nw3d.delete(w3d.find("Temp*"))' },
  (refs: any) => {
    if (Array.isArray(refs) && !refs.length) return;
    for (const id of resolveMany(refs, 'delete')) if (core.get(id)) new Handle(id).delete();
  });

command({ name: 'clear', group: G, signature: 'w3d.clear()', description: 'Apaga todos os objetos e chaves de animação da cena (um Undo traz tudo de volta).', example: 'w3d.clear()' },
  () => { core.ensure(); core.remove(core.objects.map((o) => o.id)); core.setTracks([]); });

// ---- lights & cameras -------------------------------------------------------
const LIGHTS = { omni: 'light_omni', spot: 'light_spot', direct: 'light_direct', hemi: 'light_skylight', ambient: 'light_ambient' } as const;

function addTarget(name: string, pos: Vec3): string {
  const id = core.uid('target');
  core.add({ id, name: core.uniqueName('', name + '.Target'), type: 'target_helper', position: pos, rotation: [0, 0, 0], scale: [1, 1, 1], color: '#cccccc', visible: true, locked: false, modifiers: [], ref: { current: null } });
  return id;
}

command({
  name: 'light', group: G,
  signature: 'w3d.light(tipo, { name, pos, target, rot, color, intensity, castShadow, distance, hotspot, falloff, skyColor, groundColor }) → Handle',
  description: 'Cria uma luz editável: "omni", "spot", "direct", "hemi" (céu/solo) ou "ambient". Em spot/direct, target = ponto para onde a luz aponta.',
  example: 'w3d.light("direct", { pos: [5, 10, 5], target: [0, 0, 0], intensity: 1.2 })\nw3d.light("hemi", { skyColor: "#bcd7ff", groundColor: "#4a3a2a", intensity: 0.6 })',
  returns: 'Handle',
}, (type: any, opts: any = {}) => {
  const kind = oneOf(type, 'tipo', 'light', Object.keys(LIGHTS) as Array<keyof typeof LIGHTS>);
  checkKeys(opts, ['name', 'pos', 'target', 'rot', 'color', 'intensity', 'castShadow', 'distance', 'hotspot', 'falloff', 'skyColor', 'groundColor', 'parent'], 'light');
  const t = LIGHTS[kind];
  const defaults: Record<string, { pos: Vec3; color: string; intensity: number; base: string }> = {
    omni: { pos: [3, 5, 3], color: '#fff2cc', intensity: 1, base: 'Omni' }, spot: { pos: [0, 8, 0], color: '#ffffff', intensity: 1, base: 'Spot' },
    direct: { pos: [0, 8, 0], color: '#ffffff', intensity: 1, base: 'Direct' }, hemi: { pos: [0, 8, 0], color: '#a0c8ff', intensity: 0.6, base: 'Sky' },
    ambient: { pos: [0, 5, 0], color: '#404040', intensity: 0.4, base: 'Ambient' },
  };
  const d = defaults[kind];
  const lightData: any = {
    intensity: num(opts.intensity, 'intensity', 'light', { def: d.intensity, min: 0, max: 1000 }),
    distance: num(opts.distance, 'distance', 'light', { def: kind === 'spot' || kind === 'direct' ? 20 : 0, min: 0 }),
    decay: 2,
    castShadow: bool(opts.castShadow, 'castShadow', 'light', kind !== 'hemi' && kind !== 'ambient'),
  };
  if (kind === 'spot') {
    lightData.hotspot = num(opts.hotspot, 'hotspot', 'light', { def: 30, min: 1, max: 89 });
    lightData.falloff = num(opts.falloff, 'falloff', 'light', { def: Math.max(45, lightData.hotspot + 10), min: 1, max: 89 });
  } else if (opts.hotspot !== undefined || opts.falloff !== undefined) throw new W3DError('"hotspot" e "falloff" só valem para luz spot.', 'light');
  if (kind === 'hemi') {
    lightData.skyColor = color(opts.skyColor, 'skyColor', 'light', color(opts.color, 'color', 'light', d.color));
    lightData.groundColor = color(opts.groundColor, 'groundColor', 'light', '#4a3a2a');
  } else if (opts.skyColor !== undefined || opts.groundColor !== undefined) throw new W3DError('"skyColor" e "groundColor" só valem para luz hemi.', 'light');
  const pos = vec3(opts.pos, 'pos', 'light', d.pos);
  const name = core.uniqueName(d.base, opts.name !== undefined ? str(opts.name, 'name', 'light') : undefined);
  let rot = opts.rot;
  if (opts.target !== undefined) {
    if (kind !== 'spot' && kind !== 'direct') throw new W3DError('"target" só vale para luz spot ou direct.', 'light');
    lightData.targetObjectId = addTarget(name, vec3(opts.target, 'target', 'light'));
  } else if ((kind === 'spot' || kind === 'direct') && rot === undefined) rot = [-90, 0, 0];
  return createObject(t, d.base, undefined, { name, pos, rot, color: opts.color ?? (kind === 'hemi' ? lightData.skyColor : d.color), parent: opts.parent }, 'light', { lightData });
});

command({
  name: 'camera', group: G, signature: 'w3d.camera({ name, pos, target, rot, fov, near, far, active }) → Handle',
  description: 'Cria uma câmera. Com target ela mira o ponto; active: true faz a viewport Perspective olhar por ela.',
  example: 'w3d.camera({ pos: [8, 5, 8], target: [0, 1, 0], fov: 40, active: true })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, ['name', 'pos', 'target', 'rot', 'fov', 'near', 'far', 'active', 'parent'], 'camera');
  const cameraData: any = {
    fov: num(opts.fov, 'fov', 'camera', { def: 45, min: 1, max: 179 }),
    near: num(opts.near, 'near', 'camera', { def: 0.1, min: 0.0001 }),
    far: num(opts.far, 'far', 'camera', { def: 1000, min: 0.01 }),
  };
  const pos = vec3(opts.pos, 'pos', 'camera', [5, 4, 5]);
  const name = core.uniqueName('Camera', opts.name !== undefined ? str(opts.name, 'name', 'camera') : undefined);
  const targeted = opts.target !== undefined || opts.rot === undefined;
  let rot = opts.rot;
  if (targeted) {
    const target = vec3(opts.target, 'target', 'camera', [0, 0, 0]);
    cameraData.targetObjectId = addTarget(name, target);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...pos), new THREE.Vector3(...target), new THREE.Vector3(0, 1, 0));
    const e = new THREE.Euler().setFromRotationMatrix(m);
    rot = toDeg([e.x, e.y, e.z]);
  }
  const h = createObject(targeted ? 'camera_target' : 'camera_free', 'Camera', undefined, { name, pos, rot, color: '#4488ff', parent: opts.parent }, 'camera', { cameraData });
  if (bool(opts.active, 'active', 'camera', false)) getHost().setViewportCamera('perspective', h.id);
  return h;
});

// ---- views ------------------------------------------------------------------
function sceneBox(objs: SceneObject[]): THREE.Box3 | null {
  const box = new THREE.Box3();
  for (const o of objs) { if (o.visible === false || !hasMesh(o)) continue; const b = worldBox(o); if (b) box.union(b); }
  return box.isEmpty() ? null : box;
}

function frameOn(controls: any, box: THREE.Box3) {
  if (!controls?.object) return;
  const cam: any = controls.object;
  const center = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) * 0.5 || 1;
  const dir = new THREE.Vector3().subVectors(cam.position, controls.target).normalize();
  if (cam.isPerspectiveCamera) {
    if (dir.lengthSq() < 1e-6) dir.set(1, 1, 1).normalize();
    cam.position.copy(center).addScaledVector(dir, (radius / Math.sin((cam.fov * Math.PI) / 360)) * 1.4);
  } else if (cam.isOrthographicCamera) {
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
    cam.position.copy(center).addScaledVector(dir, Math.max(10, radius * 4));
    cam.zoom = ((cam.top - cam.bottom) * 0.5 || 10) / (radius * 1.2);
    cam.updateProjectionMatrix();
  }
  controls.target.copy(center);
  cam.lookAt(center);
  controls.update();
}

command({ name: 'frameAll', group: G, signature: 'await w3d.frameAll(objetos?) → { min, max }', description: 'Enquadra a cena inteira (ou os objetos passados) em todas as viewports — Zoom Extents All.', example: 'await w3d.frameAll()', returns: 'caixa envolvente enquadrada' },
  async (refs?: any) => {
    await core.rendered();
    const all = core.inTransaction ? core.objects : getHost().getObjects();
    const ids = refs !== undefined ? new Set(resolveMany(refs, 'frameAll').flatMap((id) => [id, ...followers(id)])) : null;
    const box = sceneBox(ids ? all.filter((o) => ids.has(o.id)) : all);
    if (!box) { core.warn('w3d.frameAll: não há malhas visíveis para enquadrar.'); return null; }
    if (getHost().live) for (const h of getAllViewportHandles()) frameOn((h as any).controls, box);
    return { min: box.min.toArray().map(r4), max: box.max.toArray().map(r4) };
  });

const VIEWS = ['perspective', 'top', 'front', 'left'] as const;
command({
  name: 'view', group: G, signature: 'w3d.view("perspective" | "top" | "front" | "left" | { pos, target })',
  description: 'Ativa uma viewport, ou posiciona o olhar da viewport Perspective em { pos, target }.',
  example: 'w3d.view("top")\nw3d.view({ pos: [10, 6, 10], target: [0, 1, 0] })',
}, (v: any) => {
  const host = getHost();
  if (typeof v === 'string') { host.setActiveViewport(oneOf(v, 'vista', 'view', VIEWS)); return; }
  checkKeys(v, ['pos', 'target'], 'view');
  const pos = vec3(v?.pos, 'pos', 'view'), target = vec3(v.target, 'target', 'view', [0, 0, 0]);
  host.setActiveViewport('perspective');
  host.setViewportCamera('perspective', null);
  if (!host.live || !hasViewport('perspective')) return;
  const c: any = getViewportHandle('perspective')?.controls;
  if (!c?.object) return;
  c.object.position.set(pos[0], pos[1], pos[2]);
  c.target.set(target[0], target[1], target[2]);
  c.object.lookAt(c.target);
  c.update();
});

// ---- undo / redo --------------------------------------------------------------
command({ name: 'undo', group: G, signature: 'await w3d.undo()', description: 'Desfaz a última ação (igual a Ctrl+Z). Dentro de um script, o que veio antes vira um passo de Undo próprio.', example: 'await w3d.undo()' },
  async () => { await core.outside(async () => { const h = getHost(); await h.afterRender(); h.undo(); await h.afterRender(); }); });
command({ name: 'redo', group: G, signature: 'await w3d.redo()', description: 'Refaz a última ação desfeita.', example: 'await w3d.redo()' },
  async () => { await core.outside(async () => { const h = getHost(); await h.afterRender(); h.redo(); await h.afterRender(); }); });

// ---- save / load / export -----------------------------------------------------
function download(name: string, data: BlobPart, mime: string) {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const strip = (list: SceneObject[]) => list.map(({ ref, ...rest }) => rest);
const current = () => (core.inTransaction ? { objects: core.objects, tracks: core.tracks } : { objects: getHost().getObjects(), tracks: getHost().getTracks() });

command({ name: 'save', group: G, signature: 'w3d.save({ filename }?) → cena (objeto JSON)', description: 'Devolve a cena inteira no formato de projeto do Walt3D (.3dsled). Com filename também baixa o arquivo.', example: 'const cena = w3d.save()\nw3d.save({ filename: "minha-cena" })', returns: 'objeto { version, objects, animationTracks, ... }' },
  (opts: any = {}) => {
    checkKeys(opts, ['filename'], 'save');
    const { objects, tracks } = current();
    const data = { version: '1.0', objects: strip(objects), animationTracks: tracks, selectedObject: getHost().getSelection()[0] ?? null, currentFrame: getHost().getFrame(), timestamp: new Date().toISOString() };
    if (opts.filename !== undefined) { const n = str(opts.filename, 'filename', 'save'); download(n.endsWith('.3dsled') ? n : n + '.3dsled', JSON.stringify(data, null, 2), 'application/json'); }
    return data;
  });

command({ name: 'load', group: G, signature: 'w3d.load(cena | textoJSON) → Handle[]', description: 'Substitui a cena pelos dados de w3d.save() / arquivo .3dsled. Só dados são lidos: nenhum código do arquivo é executado.', example: 'const copia = w3d.save()\nw3d.clear()\nw3d.load(copia)', returns: 'Handle[] dos objetos carregados' },
  (data: any) => {
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { throw new W3DError('o texto passado não é JSON válido.', 'load'); } }
    if (!data || !Array.isArray(data.objects)) throw new W3DError('dados de cena inválidos: falta a lista "objects".', 'load');
    const objs: SceneObject[] = data.objects.map((o: any, i: number) => {
      if (!o || typeof o.id !== 'string' || typeof o.type !== 'string' || !Array.isArray(o.position)) throw new W3DError(`objects[${i}] não é um objeto de cena válido.`, 'load');
      return { ...JSON.parse(JSON.stringify(o)), ref: { current: null } };
    });
    core.ensure();
    core.remove(core.objects.map((o) => o.id));
    for (const o of objs) core.add(o);
    core.setTracks(Array.isArray(data.animationTracks) ? JSON.parse(JSON.stringify(data.animationTracks)) : []);
    return handles(objs);
  });

command({ name: 'exportJSON', group: G, signature: 'w3d.exportJSON(objetos?, { filename }?) → texto JSON', description: 'JSON dos objetos passados (ou da cena toda). Com filename também baixa o arquivo.', example: 'w3d.box({ name: "Caixa" })\nw3d.exportJSON(w3d.find("Caixa*"))', returns: 'string JSON' },
  (refs?: any, opts: any = {}) => {
    if (refs && !Array.isArray(refs) && !isHandle(refs) && typeof refs === 'object') { opts = refs; refs = undefined; }
    checkKeys(opts, ['filename'], 'exportJSON');
    const { objects } = current();
    const ids = refs !== undefined ? new Set(resolveMany(refs, 'exportJSON').flatMap((id) => [id, ...followers(id)])) : null;
    const json = JSON.stringify({ app: 'Walt3D', version: 1, objects: strip(ids ? objects.filter((o) => ids.has(o.id)) : objects) }, null, 2);
    if (opts.filename !== undefined) { const n = str(opts.filename, 'filename', 'exportJSON'); download(n.endsWith('.json') ? n : n + '.json', json, 'application/json'); }
    return json;
  });

/** three.js material equivalent to a scene material payload. */
function exportMaterial(o: SceneObject): THREE.Material {
  const m = o.material || {};
  const mat = new THREE.MeshPhysicalMaterial({
    color: m.color ?? o.color ?? '#b0b0b0', metalness: m.metalness ?? 0.15, roughness: m.roughness ?? 0.55,
    emissive: m.emissive ?? '#000000', emissiveIntensity: m.emissiveIntensity ?? 0,
    opacity: m.opacity ?? 1, transparent: (m.opacity ?? 1) < 1, transmission: m.transmission ?? 0, ior: m.ior ?? 1.5,
    clearcoat: m.clearcoat ?? 0, clearcoatRoughness: m.clearcoatRoughness ?? 0.1, side: m.twoSided ? THREE.DoubleSide : THREE.FrontSide,
    vertexColors: !!o.geometry?.colors,
  });
  mat.name = m.name || `${o.name}_mat`;
  if (isProceduralMap(m.map)) mat.map = getProceduralTexture(m.map);
  if (isProceduralMap(m.normalMap)) mat.normalMap = getProceduralTexture(m.normalMap);
  return mat;
}

/** Stand-alone three.js scene built from the scene records (for export). */
export function buildExportScene(objs: SceneObject[]): THREE.Scene {
  const scene = new THREE.Scene();
  scene.name = 'Walt3D';
  for (const o of objs) {
    if (o.visible === false || o.isGroup) continue;
    if (hasMesh(o)) {
      const { geometry } = currentGeometry(o);
      if (!geometry?.getAttribute('position')?.count) continue;
      const mat = exportMaterial(o);
      let node: THREE.Object3D;
      if (o.type === 'instances') {
        const t: number[] = o.geometry?.transforms || [];
        const inst = new THREE.InstancedMesh(geometry, mat, Math.floor(t.length / 7));
        for (let i = 0; i * 7 + 6 < t.length; i++) {
          const k = i * 7;
          inst.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(t[k], t[k + 1], t[k + 2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(t[k + 3], t[k + 4], t[k + 5])), new THREE.Vector3(t[k + 6], t[k + 6], t[k + 6])));
        }
        node = inst;
      } else node = new THREE.Mesh(geometry, mat);
      node.name = o.name || o.id;
      node.applyMatrix4(objectMatrix(o));
      scene.add(node);
    } else if (o.type === 'light_omni' || o.type === 'light_spot' || o.type === 'light_direct') {
      const i = o.lightData?.intensity ?? 1;
      const light = o.type === 'light_omni' ? new THREE.PointLight(o.color, i * 55) : o.type === 'light_spot' ? new THREE.SpotLight(o.color, i * 70) : new THREE.DirectionalLight(o.color, i * 2.2);
      light.name = o.name || o.id;
      light.applyMatrix4(objectMatrix(o));
      scene.add(light);
    } else if (o.type === 'imported' && o.ref?.current?.clone) {
      try { const c = o.ref.current.clone(true); c.name = o.name || o.id; scene.add(c); } catch { core.warn(`w3d.exportGLB: o modelo importado "${o.name}" não pôde ser incluído.`); }
    }
  }
  return scene;
}

command({
  name: 'exportGLB', group: G, signature: 'await w3d.exportGLB({ filename, objects }?) → ArrayBuffer',
  description: 'Exporta a cena (ou os objetos passados) como GLB binário: malhas, materiais, instâncias e luzes. Com filename também baixa o arquivo.',
  example: 'w3d.box()\nconst glb = await w3d.exportGLB() // com { filename: "cena" } baixa o arquivo\nreturn glb.byteLength', returns: 'ArrayBuffer com o arquivo .glb',
}, async (opts: any = {}) => {
  checkKeys(opts, ['filename', 'objects'], 'exportGLB');
  await core.rendered();
  const { objects } = current();
  const ids = opts.objects !== undefined ? new Set(resolveMany(opts.objects, 'exportGLB').flatMap((id) => [id, ...followers(id)])) : null;
  const scene = buildExportScene(ids ? objects.filter((o) => ids.has(o.id)) : objects);
  if (!scene.children.length) throw new W3DError('não há nada para exportar (nenhuma malha visível).', 'exportGLB');
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    new GLTFExporter().parse(scene, (res) => resolve(res as ArrayBuffer), (err) => reject(new W3DError('falha ao gerar o GLB: ' + ((err as any)?.message || err), 'exportGLB')), { binary: true });
  });
  if (opts.filename !== undefined) { const n = str(opts.filename, 'filename', 'exportGLB'); download(n.endsWith('.glb') ? n : n + '.glb', buffer, 'model/gltf-binary'); }
  return buffer;
});

// ---- inspection -----------------------------------------------------------------
command({
  name: 'inspect', group: 'Inspeção', signature: 'w3d.inspect(objetos?) → JSON',
  description: 'Descrição completa da cena para conferência: nomes, tipos, transformações, caixas envolventes, polígonos, materiais e hierarquia.',
  example: 'const cena = w3d.inspect()\ncena.totals', returns: '{ objects: [...], hierarchy: [...], totals, bbox, selection, frame }',
}, (refs?: any) => {
  const { objects, tracks } = current();
  const ids = refs !== undefined ? new Set(resolveMany(refs, 'inspect').flatMap((id) => [id, ...followers(id)])) : null;
  const list = ids ? objects.filter((o) => ids.has(o.id)) : objects;
  const byId = new Map(objects.map((o) => [o.id, o]));
  const total = new THREE.Box3();
  let polygons = 0, vertices = 0;
  const v = (p: THREE.Vector3) => [r4(p.x), r4(p.y), r4(p.z)];
  const items = list.map((o) => {
    const c = hasMesh(o) ? triangleCountOf(o) : { triangles: 0, vertices: 0 };
    const b = hasMesh(o) ? worldBox(o) : null;
    if (b && o.visible !== false) total.union(b);
    polygons += c.triangles; vertices += c.vertices;
    const parent = o.parentId ? byId.get(o.parentId) : o.groupId ? byId.get(o.groupId) : undefined;
    return {
      id: o.id, name: o.name || o.id, type: typeLabel(o),
      parent: parent?.name ?? null,
      position: o.position.map(r4), rotation: toDeg(o.rotation), scale: o.scale.map(r4),
      visible: o.visible !== false,
      polygons: c.triangles, vertices: c.vertices,
      bbox: b ? { min: v(b.min), max: v(b.max), size: v(b.getSize(new THREE.Vector3())), center: v(b.getCenter(new THREE.Vector3())) } : null,
      material: o.material ? { name: o.material.name ?? null, color: o.material.color ?? o.color, metalness: o.material.metalness, roughness: o.material.roughness, opacity: o.material.opacity, texture: o.material.map?.procedural?.type ?? (o.material.map ? 'bitmap' : null) } : { color: o.color },
      modifiers: (o.modifiers || []).filter((m) => m.active).map((m) => m.type),
      keyframes: tracks.find((t) => t.objectId === o.id)?.keyframes.length ?? 0,
      ...(o.type === 'instances' ? { instances: Math.floor((o.geometry?.transforms?.length || 0) / 7) } : {}),
      ...(o.lightData ? { light: { intensity: o.lightData.intensity, castShadow: o.lightData.castShadow !== false } } : {}),
      ...(o.cameraData ? { camera: { fov: o.cameraData.fov } } : {}),
    };
  });
  const inList = new Set(list.map((o) => o.id));
  const tree = (pid: string | null): any[] => list
    .filter((o) => { const p = o.parentId || o.groupId || null; return pid === null ? !p || !inList.has(p) : p === pid; })
    .map((o) => { const kids = tree(o.id); return kids.length ? { name: o.name || o.id, type: typeLabel(o), children: kids } : { name: o.name || o.id, type: typeLabel(o) }; });
  return {
    objects: items,
    hierarchy: tree(null),
    totals: { objects: list.length, polygons, vertices, lights: list.filter((o) => o.type.startsWith('light_')).length, cameras: list.filter((o) => o.type.startsWith('camera_')).length },
    bbox: total.isEmpty() ? null : { min: v(total.min), max: v(total.max), size: v(total.getSize(new THREE.Vector3())) },
    selection: getHost().getSelection().map((id) => byId.get(id)?.name).filter(Boolean),
    frame: getHost().getFrame(),
  };
});

const hasObjectAncestor = (o: any): boolean => { for (let p = o.parent; p; p = p.parent) if (p.userData?.objectId) return true; return false; };
const lin2srgb = (c: number) => { const v = c / 255; return (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255; };

command({
  name: 'snapshot', group: 'Inspeção', signature: 'await w3d.snapshot({ view = "perspective", width = 960, height = 540, helpers = false }) → { dataUrl, width, height, view }',
  description: 'Renderiza a viewport pedida ("perspective", "top", "front", "left" ou "active") em PNG, para conferir o resultado (sem grade nem ícones, a menos que helpers: true). dataUrl é um "data:image/png;base64,...".',
  example: 'const foto = await w3d.snapshot({ view: "perspective", width: 800, height: 600 })\nfoto', returns: '{ dataUrl, width, height, view }',
}, async (opts: any = {}) => {
  checkKeys(opts, ['view', 'width', 'height', 'helpers'], 'snapshot');
  const helpers = bool(opts.helpers, 'helpers', 'snapshot', false);
  let view: string = oneOf(opts.view, 'view', 'snapshot', [...VIEWS, 'active'] as const, 'perspective');
  const width = num(opts.width, 'width', 'snapshot', { def: 960, int: true, min: 16, max: 4096 });
  const height = num(opts.height, 'height', 'snapshot', { def: 540, int: true, min: 16, max: 4096 });
  const host = getHost();
  if (!host.live) throw new W3DError('snapshot precisa da viewport do app aberta (não disponível fora da interface).', 'snapshot');
  await core.rendered();
  if (view === 'active') view = host.getActiveViewport();
  const h: any = getViewportHandle(view);
  if (!h?.gl) throw new W3DError('nenhuma viewport disponível para capturar.', 'snapshot');
  let cam: THREE.Camera;
  if (hasViewport(view)) {
    cam = h.camera.clone();
  } else {
    // The requested view is not on screen (e.g. single-viewport layout): build
    // an equivalent camera framing the whole scene.
    const box = sceneBox(current().objects) ?? new THREE.Box3(new THREE.Vector3(-5, -5, -5), new THREE.Vector3(5, 5, 5));
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() * 0.5 || 5;
    if (view === 'perspective') {
      const p = new THREE.PerspectiveCamera(45, width / height, 0.1, r * 20 + 100);
      p.position.copy(c).add(new THREE.Vector3(1, 0.8, 1).normalize().multiplyScalar(r * 2.6));
      p.lookAt(c);
      cam = p;
    } else {
      const o = new THREE.OrthographicCamera(-r, r, r, -r, 0.1, r * 20 + 100);
      const dir = view === 'top' ? new THREE.Vector3(0, 1, 0) : view === 'front' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(-1, 0, 0);
      if (view === 'top') o.up.set(0, 0, -1);
      o.position.copy(c).addScaledVector(dir, r * 4 + 10);
      o.lookAt(c);
      cam = o;
    }
  }
  const aspect = width / height;
  if ((cam as any).isPerspectiveCamera) { (cam as THREE.PerspectiveCamera).aspect = aspect; (cam as THREE.PerspectiveCamera).updateProjectionMatrix(); }
  else if ((cam as any).isOrthographicCamera) {
    const o = cam as THREE.OrthographicCamera;
    const halfH = (o.top - o.bottom) / 2, cx = (o.left + o.right) / 2;
    o.left = cx - halfH * aspect; o.right = cx + halfH * aspect;
    o.updateProjectionMatrix();
  }
  cam.updateMatrixWorld(true);
  const gl: THREE.WebGLRenderer = h.gl;
  const rt = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
  const prev = gl.getRenderTarget();
  const buf = new Uint8Array(width * height * 4);
  // Grid, gizmos, light/camera icons and selection outlines are hidden unless asked for.
  const hidden: THREE.Object3D[] = [];
  if (!helpers) {
    h.scene.traverse((o: any) => {
      if (!o.visible) return;
      const isHelper = o.userData?.__helper || o.userData?.__selectionWire || o.isGridHelper || o.isAxesHelper || o.isTransformControls || o.isTransformControlsGizmo
        || o.type === 'GridHelper' || o.type === 'TransformControlsGizmo' || o.type === 'TransformControlsPlane' || (o.isLine && !o.userData?.objectId && !hasObjectAncestor(o));
      if (isHelper) { o.visible = false; hidden.push(o); }
    });
  }
  try {
    gl.setRenderTarget(rt);
    gl.clear();
    gl.render(h.scene, cam);
    gl.readRenderTargetPixels(rt, 0, 0, width, height, buf);
  } finally {
    gl.setRenderTarget(prev);
    rt.dispose();
    for (const o of hidden) o.visible = true;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = lin2srgb(i);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4, dst = y * width * 4;
    for (let x = 0; x < width * 4; x += 4) {
      img.data[dst + x] = lut[buf[src + x]]; img.data[dst + x + 1] = lut[buf[src + x + 1]]; img.data[dst + x + 2] = lut[buf[src + x + 2]]; img.data[dst + x + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const dataUrl = canvas.toDataURL('image/png');
  core.emit('info', `snapshot ${view} ${width}×${height}`, dataUrl);
  return { dataUrl, width, height, view };
});

command({
  name: 'stats', group: 'Inspeção', signature: 'await w3d.stats() → { fps, polygons, vertices, objects, drawCalls, geometries, textures }',
  description: 'Desempenho atual: fps medido na viewport, polígonos e vértices da cena, draw calls do último quadro.',
  example: 'await w3d.stats()', returns: 'objeto com os números (fps e drawCalls são null fora da interface)',
}, async () => {
  await core.rendered();
  const { objects } = current();
  let polygons = 0, vertices = 0;
  for (const o of objects) { if (!hasMesh(o) || o.visible === false) continue; const c = triangleCountOf(o); polygons += c.triangles; vertices += c.vertices; }
  const base = { fps: null as number | null, polygons, vertices, objects: objects.length, drawCalls: null as number | null, geometries: null as number | null, textures: null as number | null };
  const host = getHost();
  if (!host.live || typeof requestAnimationFrame === 'undefined') return base;
  const fps = await new Promise<number>((resolve) => {
    let frames = 0; const t0 = performance.now();
    const tick = () => { frames++; const dt = performance.now() - t0; if (dt >= 500) resolve(Math.round((frames * 1000) / dt)); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const h: any = getViewportHandle(hasViewport('perspective') ? 'perspective' : host.getActiveViewport());
  const info = h?.gl?.info;
  return { ...base, fps, drawCalls: info?.render?.calls ?? null, geometries: info?.memory?.geometries ?? null, textures: info?.memory?.textures ?? null };
});

// ---- utilities --------------------------------------------------------------------
command({ name: 'wait', group: 'Utilidades', signature: 'await w3d.wait()', description: 'Espera a interface desenhar o estado atual (útil antes de ler geometria com modificadores).', example: 'await w3d.wait()' },
  async () => { await core.rendered(); });
command({ name: 'sleep', group: 'Utilidades', signature: 'await w3d.sleep(ms)', description: 'Pausa o script por alguns milissegundos (a cena já criada aparece na viewport).', example: 'await w3d.sleep(500)' },
  async (ms: any) => { num(ms, 'ms', 'sleep', { min: 0, max: 60000 }); if (core.inTransaction) core.flush(); await new Promise((r) => setTimeout(r, ms)); core.check(); });
command({ name: 'frame', group: 'Utilidades', signature: 'w3d.frame(n?) → número', description: 'Lê o frame atual da timeline, ou vai para o frame n.', example: 'w3d.frame(25)', returns: 'frame atual' },
  (n?: any) => { const h = getHost(); if (n !== undefined) h.setFrame(num(n, 'frame', 'frame', { int: true, min: 0, max: 100000 })); return n ?? h.getFrame(); });
command({ name: 'config', group: 'Utilidades', signature: 'w3d.config({ allowHeavy }) → { allowHeavy, lastHeavyJob }', description: 'allowHeavy: true libera operações acima do limite de segurança (cenas muito pesadas podem travar o navegador). lastHeavyJob informa se a última malha orgânica foi calculada em Web Worker ("worker") ou na thread principal ("main").', example: 'w3d.config({ allowHeavy: true })', returns: 'configuração atual' },
  (opts: any = {}) => { checkKeys(opts, ['allowHeavy'], 'config'); if (opts.allowHeavy !== undefined) core.allowHeavy = bool(opts.allowHeavy, 'allowHeavy', 'config', false); return { allowHeavy: core.allowHeavy, lastHeavyJob: core.lastJob }; });
command({ name: 'log', group: 'Utilidades', signature: 'w3d.log(...valores)', description: 'Escreve na saída do terminal (igual a console.log).', example: 'w3d.log("polígonos:", w3d.inspect().totals.polygons)' },
  (...args: any[]) => { core.emit('log', args.map((a) => (typeof a === 'string' ? a : safeJson(a))).join(' ')); });

export function safeJson(v: any): string {
  if (v === undefined) return 'undefined';
  if (typeof v === 'function') return '[função]';
  if (v instanceof Handle) return v.toString();
  if (v instanceof ArrayBuffer) return `[ArrayBuffer ${v.byteLength} bytes]`;
  try {
    const s = JSON.stringify(v, (_k, x) => (typeof x === 'string' && x.startsWith('data:') && x.length > 80 ? x.slice(0, 40) + `…(${x.length} caracteres)` : x instanceof ArrayBuffer ? `[ArrayBuffer ${x.byteLength} bytes]` : x), 2);
    return s === undefined ? String(v) : s;
  } catch { return String(v); }
}

// ---- help ---------------------------------------------------------------------------
command({ name: 'help', group: 'Ajuda', signature: 'w3d.help(comando?) → texto', description: 'Sem argumentos lista todos os comandos; com um nome mostra assinatura, parâmetros e exemplo.', example: 'w3d.help("box")', returns: 'texto' },
  (q?: any) => helpText(q === undefined ? undefined : String(q)));
command({ name: 'schema', group: 'Ajuda', signature: 'w3d.schema() → JSON', description: 'Todos os comandos em JSON (nome, assinatura, parâmetros, exemplo) para uso por IA/automação.', example: 'w3d.schema().commands.length', returns: '{ name, version, conventions, commands: [...] }' },
  () => schema());

// Types re-exported for other modules.
export type { Vec3 };
export { COMMON_KEYS };
