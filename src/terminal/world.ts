// World building: terrain, water, sky, fog, instanced scatter and seeded
// generators (tree, rock, grass, building, city).
import * as THREE from 'three';
import { core } from './core';
import { getHost } from './host';
import { command } from './registry';
import { Handle, resolveId } from './handle';
import { COMMON_KEYS, createMesh, createObject } from './primitives';
import { W3DError, bool, checkKeys, color, num, oneOf, r4, r5, vec3 } from './validate';
import { bagToMesh, currentGeometry, geometryToMesh, hasMesh, meshBag, objectMatrix } from './geom';
import { boxMesh, ellipsoidMesh, hexToRgb, mergeMeshes, paint, transformMesh, triangulate, tubeMesh } from './meshops';
import { fbm, makeRng } from './rng';
import { makeMaterial } from './materials';
import { EXT_PRIM_DEFAULTS, FOLIAGE_SPECIES } from '@/components/3ds/utils/extendedGeometry';
import type { MeshData, SceneObject, Vec3 } from './types';

const G = 'Mundos';

// ---------------------------------------------------------------------------
// Terrain
// ---------------------------------------------------------------------------

/** Seeded height map in [0, 1], (n+1)×(n+1) samples. */
export function heightMap(n: number, seed: number, octaves: number, frequency: number, island: number): Float32Array {
  const s = n + 1;
  const h = new Float32Array(s * s);
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const u = i / n, v = j / n;
    let e = fbm(u * frequency + 11.3, v * frequency + 7.9, 0.37, seed, octaves);
    e = Math.pow(Math.max(0, (e - 0.25) / 0.6), 1.35);
    if (island > 0) {
      const d = Math.hypot(u - 0.5, v - 0.5) * 2;
      e = e * (1 - island) + e * island * Math.max(0, 1 - d * d * 1.15) - island * 0.08 * d * d;
    }
    h[j * s + i] = Math.max(-0.2, Math.min(1, e));
  }
  return h;
}

/** Droplet-based hydraulic erosion, deterministic by seed. */
export function erode(h: Float32Array, n: number, droplets: number, seed: number) {
  const s = n + 1, rng = makeRng(seed * 7919 + 13);
  const inertia = 0.05, capacityK = 4, minCap = 0.01, erodeK = 0.3, depositK = 0.3, evap = 0.02, gravity = 4;
  for (let d = 0; d < droplets; d++) {
    let x = rng.range(1, n - 1), y = rng.range(1, n - 1), dx = 0, dy = 0, speed = 1, water = 1, sediment = 0;
    for (let life = 0; life < 30; life++) {
      const xi = Math.floor(x), yi = Math.floor(y);
      if (xi < 0 || yi < 0 || xi >= n || yi >= n) break;
      const fx = x - xi, fy = y - yi, k = yi * s + xi;
      const h00 = h[k], h10 = h[k + 1], h01 = h[k + s], h11 = h[k + s + 1];
      const gx = (h10 - h00) * (1 - fy) + (h11 - h01) * fy, gy = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const height = h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
      dx = dx * inertia - gx * (1 - inertia); dy = dy * inertia - gy * (1 - inertia);
      const len = Math.hypot(dx, dy);
      if (len < 1e-9) break;
      dx /= len; dy /= len;
      x += dx; y += dy;
      const nxi = Math.floor(x), nyi = Math.floor(y);
      if (nxi < 0 || nyi < 0 || nxi >= n || nyi >= n) break;
      const nfx = x - nxi, nfy = y - nyi, nk = nyi * s + nxi;
      const nh = h[nk] * (1 - nfx) * (1 - nfy) + h[nk + 1] * nfx * (1 - nfy) + h[nk + s] * (1 - nfx) * nfy + h[nk + s + 1] * nfx * nfy;
      const dh = nh - height;
      const cap = Math.max(-dh * speed * water * capacityK, minCap);
      const w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy], idx = [k, k + 1, k + s, k + s + 1];
      if (sediment > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sediment) : (sediment - cap) * depositK;
        sediment -= dep;
        for (let q = 0; q < 4; q++) h[idx[q]] += dep * w[q];
      } else {
        const er = Math.min((cap - sediment) * erodeK, -dh);
        for (let q = 0; q < 4; q++) h[idx[q]] -= er * w[q];
        sediment += er;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - dh * gravity));
      water *= 1 - evap;
    }
  }
}

const DEFAULT_STOPS = [
  { height: 0, color: '#c2b280' }, { height: 0.06, color: '#8fae5a' }, { height: 0.35, color: '#4f7f3a' },
  { height: 0.6, color: '#6b6f5a' }, { height: 0.8, color: '#8a8580' }, { height: 0.92, color: '#f4f6f8' },
];

command({
  name: 'terrain', group: G,
  signature: 'w3d.terrain({ size = 50, segments = 96, seed = 1, height = 8, octaves = 5, frequency = 3, erosion = 0, island = 0, colors, rockColor, rockSlope = 40, name, pos, material }) → Handle',
  description: 'Terreno procedural por seed, centrado na origem. erosion 0..1 aplica erosão hidráulica; island 0..1 afunda as bordas (ilha). colors: degraus [{ height: 0..1, color }] por altura; encostas mais íngremes que rockSlope (graus) recebem rockColor.',
  example: 'const t = w3d.terrain({ size: 80, segments: 128, seed: 42, height: 12, erosion: 0.5, island: 0.8 })\nw3d.heightAt(t, 0, 0)', returns: 'Handle do terreno (use w3d.heightAt e w3d.scatter com ele)',
}, (opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'size', 'segments', 'seed', 'height', 'octaves', 'frequency', 'erosion', 'island', 'colors', 'rockColor', 'rockSlope'], 'terrain');
  const size = num(opts.size, 'size', 'terrain', { def: 50, min: 0.01 });
  const n = num(opts.segments, 'segments', 'terrain', { def: 96, int: true, min: 2, max: 512 });
  const seed = num(opts.seed, 'seed', 'terrain', { def: 1, int: true });
  const height = num(opts.height, 'height', 'terrain', { def: 8, min: 0 });
  const octaves = num(opts.octaves, 'octaves', 'terrain', { def: 5, int: true, min: 1, max: 8 });
  const frequency = num(opts.frequency, 'frequency', 'terrain', { def: 3, min: 0.01, max: 64 });
  const erosion = num(opts.erosion, 'erosion', 'terrain', { def: 0, min: 0, max: 1 });
  const island = num(opts.island, 'island', 'terrain', { def: 0, min: 0, max: 1 });
  const rockSlope = num(opts.rockSlope, 'rockSlope', 'terrain', { def: 40, min: 0, max: 90 });
  const rock = hexToRgb(color(opts.rockColor, 'rockColor', 'terrain', '#77716a'));
  let stops = DEFAULT_STOPS;
  if (opts.colors !== undefined) {
    if (!Array.isArray(opts.colors) || !opts.colors.length) throw new W3DError('"colors" deve ser uma lista [{ height: 0..1, color }].', 'terrain');
    stops = opts.colors.map((c: any, i: number) => { checkKeys(c, ['height', 'color'], `terrain (colors[${i}])`); return { height: num(c?.height, `colors[${i}].height`, 'terrain', { min: 0, max: 1 }), color: color(c?.color, `colors[${i}].color`, 'terrain') }; }).sort((a: any, b: any) => a.height - b.height);
  }
  core.budget(n * n * 2, 'terrain');
  const h = heightMap(n, seed, octaves, frequency, island);
  if (erosion > 0) erode(h, n, Math.round(erosion * n * n * 0.7), seed);
  const s = n + 1, cell = size / n;
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], polys: number[][] = [];
  const rgbStops = stops.map((st) => ({ h: st.height, c: hexToRgb(st.color) }));
  const ramp = (t: number) => {
    if (t <= rgbStops[0].h) return rgbStops[0].c;
    for (let i = 0; i < rgbStops.length - 1; i++) {
      const a = rgbStops[i], b = rgbStops[i + 1];
      if (t <= b.h) { const u = (t - a.h) / Math.max(1e-9, b.h - a.h); return [a.c[0] + (b.c[0] - a.c[0]) * u, a.c[1] + (b.c[1] - a.c[1]) * u, a.c[2] + (b.c[2] - a.c[2]) * u]; }
    }
    return rgbStops[rgbStops.length - 1].c;
  };
  const at = (i: number, j: number) => h[Math.max(0, Math.min(n, j)) * s + Math.max(0, Math.min(n, i))];
  for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const y = at(i, j);
    positions.push(r5(-size / 2 + i * cell), r5(y * height), r5(-size / 2 + j * cell));
    uvs.push(r5(i / n), r5(1 - j / n));
    const slope = Math.atan(Math.hypot((at(i + 1, j) - at(i - 1, j)) * height / (2 * cell), (at(i, j + 1) - at(i, j - 1)) * height / (2 * cell))) * 180 / Math.PI;
    const base = ramp(Math.max(0, y));
    const k = Math.max(0, Math.min(1, (slope - rockSlope) / 10));
    colors.push(r4(base[0] + (rock[0] - base[0]) * k), r4(base[1] + (rock[1] - base[1]) * k), r4(base[2] + (rock[2] - base[2]) * k));
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * s + i; polys.push([a, a + s, a + s + 1, a + 1]); }
  const mesh: MeshData = { positions, indices: triangulate(polys), uvs, colors };
  return createMesh(mesh, 'Terrain', opts, 'terrain', { w3dTerrain: { size, segments: n } });
});

/** World height of a terrain object at world (x, z); null outside it. */
export function terrainHeight(o: SceneObject, x: number, z: number): number | null {
  const t = o.geometry?.w3dTerrain;
  if (!t) return null;
  const n = t.segments, s = n + 1, P: number[] = o.geometry.positions;
  const lx = (x - o.position[0]) / (o.scale[0] || 1), lz = (z - o.position[2]) / (o.scale[2] || 1);
  const fx = (lx + t.size / 2) / t.size * n, fz = (lz + t.size / 2) / t.size * n;
  if (fx < 0 || fz < 0 || fx > n || fz > n) return null;
  const i = Math.min(n - 1, Math.floor(fx)), j = Math.min(n - 1, Math.floor(fz)), u = fx - i, v = fz - j;
  const y = (a: number, b: number) => P[(b * s + a) * 3 + 1];
  // Interpolate the actual two triangles, not a bilinear patch.
  const h = v >= u ? y(i, j) * (1 - v) + y(i, j + 1) * (v - u) + y(i + 1, j + 1) * u : y(i, j) * (1 - u) + y(i + 1, j + 1) * v + y(i + 1, j) * (u - v);
  return h * (o.scale[1] || 1) + o.position[1];
}

command({ name: 'heightAt', group: G, signature: 'w3d.heightAt(terreno, x, z) → número | null', description: 'Altura (Y no mundo) do terreno no ponto (x, z); null fora dele.', example: 'const t = w3d.terrain({ seed: 3 })\nw3d.box({ pos: [5, w3d.heightAt(t, 5, 2) + 0.5, 2] })', returns: 'número ou null' },
  (ref: any, x: any, z: any) => {
    const o = core.get(resolveId(ref, 'heightAt', 'terreno'))!;
    if (!o.geometry?.w3dTerrain) throw new W3DError(`"${o.name}" não é um terreno criado por w3d.terrain.`, 'heightAt');
    const y = terrainHeight(o, num(x, 'x', 'heightAt'), num(z, 'z', 'heightAt'));
    return y === null ? null : r4(y);
  });

// ---------------------------------------------------------------------------
// Water, sky, fog
// ---------------------------------------------------------------------------
command({
  name: 'water', group: G, signature: 'w3d.water({ size = 50, level = 0, color = "#2a6f97", opacity = 0.85, name, pos }) → Handle',
  description: 'Plano de água translúcido na altura level.', example: 'w3d.water({ size: 120, level: 0.6 })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, ['size', 'level', 'color', 'opacity', 'name', 'pos', 'parent'], 'water');
  const size = num(opts.size, 'size', 'water', { def: 50, min: 0.01 });
  const level = num(opts.level, 'level', 'water', { def: 0 });
  const pos = vec3(opts.pos, 'pos', 'water', [0, level, 0]);
  const material = makeMaterial({ name: 'Water', color: color(opts.color, 'color', 'water', '#2a6f97'), opacity: num(opts.opacity, 'opacity', 'water', { def: 0.85, min: 0.05, max: 1 }), roughness: 0.08, metalness: 0.15, clearcoat: 1, twoSided: true }, 'water');
  return createObject('plane', 'Water', { width: size, height: size, widthSegments: 1, heightSegments: 1 }, { name: opts.name, pos, material, parent: opts.parent }, 'water', { properties: { castShadows: false, receiveShadows: true } });
});

const mix = (a: string, b: string, t: number) => {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) + (((pb >> s) & 255) - ((pa >> s) & 255)) * t);
  return '#' + [ch(16), ch(8), ch(0)].map((n) => n.toString(16).padStart(2, '0')).join('');
};

/** Sky state for an hour of the day (0..24). Pure, used by tests too. */
export function skyAt(time: number) {
  const day = Math.max(0, Math.sin(((time - 6) / 12) * Math.PI)); // 0 at 6h/18h, 1 at noon
  const isDay = time > 5.5 && time < 18.5;
  const golden = isDay ? Math.pow(1 - day, 3) : 0;
  const elevation = isDay ? Math.max(4, day * 75) : 35;
  const azimuth = ((time - 12) / 12) * 180;
  const background = isDay ? mix(mix('#8ec1ea', '#f2a56b', golden), '#10131f', day < 0.02 ? 0.5 : 0) : '#070b18';
  return {
    isDay, elevation, azimuth, background,
    sunColor: isDay ? mix('#fff6e5', '#ff9d5c', golden) : '#9fb4ff',
    sunIntensity: isDay ? 0.35 + day * 1.0 : 0.12,
    skyColor: isDay ? mix('#bcd8ff', '#ffc49b', golden) : '#1b2547',
    groundColor: isDay ? '#5a4d3c' : '#0b0d14',
    skyIntensity: isDay ? 0.35 + day * 0.4 : 0.15,
    ambient: isDay ? mix('#5a6470', '#6b5448', golden) : '#141a2c',
  };
}

command({
  name: 'sky', group: G, signature: 'w3d.sky({ time = 12, distance = 60, fog = false }) → { sun, sky, background }',
  description: 'Céu por hora do dia (0–24): ajusta a cor de fundo e o ambiente da cena e cria/atualiza uma luz "Sun" (direcional, com sombra) e uma "Sky" (hemisférica). Chamar de novo só atualiza.',
  example: 'w3d.sky({ time: 17.5 })', returns: '{ sun: Handle, sky: Handle, background }',
}, (opts: any = {}) => {
  checkKeys(opts, ['time', 'distance', 'fog'], 'sky');
  const time = num(opts.time, 'time', 'sky', { def: 12, min: 0, max: 24 });
  const dist = num(opts.distance, 'distance', 'sky', { def: 60, min: 1 });
  const s = skyAt(time);
  const el = (s.elevation * Math.PI) / 180, az = (s.azimuth * Math.PI) / 180;
  const pos: Vec3 = [r4(Math.sin(az) * Math.cos(el) * dist), r4(Math.sin(el) * dist), r4(Math.cos(az) * Math.cos(el) * dist * 0.6 + dist * 0.2)];
  core.ensure();
  let sun = core.objects.find((o) => o.lightData?.w3dSky === 'sun');
  let sky = core.objects.find((o) => o.lightData?.w3dSky === 'sky');
  if (!sun) {
    const tid = core.uid('target');
    core.add({ id: tid, name: core.uniqueName('', 'Sun.Target'), type: 'target_helper', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#cccccc', visible: true, locked: false, modifiers: [], ref: { current: null } });
    sun = core.add({ id: core.uid('light_direct'), name: core.uniqueName('', 'Sun'), type: 'light_direct', position: pos, rotation: [0, 0, 0], scale: [1, 1, 1], color: s.sunColor, visible: true, locked: false, modifiers: [], ref: { current: null }, lightData: { intensity: s.sunIntensity, distance: dist, decay: 2, castShadow: true, targetObjectId: tid, w3dSky: 'sun' } });
  } else core.update(sun.id, { position: pos, color: s.sunColor, lightData: { ...sun.lightData, intensity: s.sunIntensity, distance: dist } });
  if (!sky) {
    sky = core.add({ id: core.uid('light_skylight'), name: core.uniqueName('', 'Sky'), type: 'light_skylight', position: [0, dist * 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: s.skyColor, visible: true, locked: false, modifiers: [], ref: { current: null }, lightData: { intensity: s.skyIntensity, distance: 0, decay: 2, castShadow: false, skyColor: s.skyColor, groundColor: s.groundColor, w3dSky: 'sky' } });
  } else core.update(sky.id, { color: s.skyColor, lightData: { ...sky.lightData, intensity: s.skyIntensity, skyColor: s.skyColor, groundColor: s.groundColor } });
  const env: Record<string, any> = { backgroundColor: s.background, ambient: s.ambient };
  if (bool(opts.fog, 'fog', 'sky', false)) Object.assign(env, { fogEnabled: true, fogColor: s.background });
  else if (getHost().getEnv().fogEnabled) env.fogColor = s.background;
  core.setEnv(env);
  return { sun: new Handle(sun.id), sky: new Handle(sky.id), background: s.background };
});

command({
  name: 'fog', group: G, signature: 'w3d.fog({ color, near = 10, far = 80 } | false) → configuração',
  description: 'Liga a névoa da cena (Environment) ou desliga com w3d.fog(false).', example: 'w3d.fog({ color: "#cfd8dc", near: 20, far: 120 })', returns: '{ enabled, color, near, far }',
}, (opts: any = {}) => {
  if (opts === false) { core.setEnv({ fogEnabled: false }); return { enabled: false }; }
  checkKeys(opts, ['color', 'near', 'far'], 'fog');
  const env = getHost().getEnv();
  const near = num(opts.near, 'near', 'fog', { def: 10, min: 0 });
  const far = num(opts.far, 'far', 'fog', { def: 80, min: 0.01 });
  if (far <= near) throw new W3DError(`"far" (${far}) deve ser maior que "near" (${near}).`, 'fog');
  const c = color(opts.color, 'color', 'fog', env.backgroundColor || '#808080');
  core.setEnv({ fogEnabled: true, fogColor: c, fogNear: near, fogFar: far });
  return { enabled: true, color: c, near, far };
});

// ---------------------------------------------------------------------------
// Scatter (InstancedMesh)
// ---------------------------------------------------------------------------
command({
  name: 'scatter', group: G,
  signature: 'w3d.scatter(objeto, superfície, { count = 100, seed = 1, minHeight, maxHeight, maxSlope, scale = [0.8, 1.2], align = false, rotate = true, sink = 0, filter, keepSource = false, name }) → Handle',
  description: 'Espalha cópias de um objeto sobre a superfície de outro (terreno ou qualquer malha) usando InstancedMesh: milhares de cópias em uma única chamada de desenho. Filtros: faixa de altura (mundo), inclinação máxima em graus e filter: (x, y, z) => boolean para áreas livres. O objeto original é removido (keepSource: true o mantém).',
  example: 'const t = w3d.terrain({ seed: 5, size: 80 })\nconst arvores = w3d.scatter(w3d.tree({ type: "pine", height: 3 }), t, { count: 300, seed: 9, minHeight: 1, maxSlope: 30 })', returns: 'Handle do conjunto de instâncias (.params.count)',
}, (src: any, target: any, opts: any = {}) => {
  checkKeys(opts, ['count', 'seed', 'minHeight', 'maxHeight', 'maxSlope', 'scale', 'align', 'rotate', 'sink', 'keepSource', 'name', 'filter'], 'scatter');
  if (opts.filter !== undefined && typeof opts.filter !== 'function') throw new W3DError('"filter" deve ser uma função (x, y, z) => true/false.', 'scatter');
  const S = core.get(resolveId(src, 'scatter', 'objeto'))!, T = core.get(resolveId(target, 'scatter', 'superfície'))!;
  if (S.id === T.id) throw new W3DError('o objeto e a superfície não podem ser o mesmo.', 'scatter');
  if (!hasMesh(S) || S.type === 'instances') throw new W3DError(`"${S.name}" não é uma malha que possa ser instanciada.`, 'scatter');
  if (!hasMesh(T) || T.type === 'instances') throw new W3DError(`"${T.name}" não é uma superfície válida.`, 'scatter');
  const count = num(opts.count, 'count', 'scatter', { def: 100, int: true, min: 1, max: 200000 });
  const rng = makeRng(num(opts.seed, 'seed', 'scatter', { def: 1, int: true }));
  const minH = num(opts.minHeight, 'minHeight', 'scatter', { def: -Infinity as any }), maxH = num(opts.maxHeight, 'maxHeight', 'scatter', { def: Infinity as any });
  const maxSlope = num(opts.maxSlope, 'maxSlope', 'scatter', { def: 90, min: 0, max: 180 });
  let sc: [number, number] = [0.8, 1.2];
  if (typeof opts.scale === 'number') sc = [num(opts.scale, 'scale', 'scatter', { min: 1e-4 }), opts.scale];
  else if (Array.isArray(opts.scale) && opts.scale.length === 2) sc = [num(opts.scale[0], 'scale[0]', 'scatter', { min: 1e-4 }), num(opts.scale[1], 'scale[1]', 'scatter', { min: 1e-4 })];
  else if (opts.scale !== undefined) throw new W3DError('"scale" deve ser um número ou [mínimo, máximo].', 'scatter');
  const align = bool(opts.align, 'align', 'scatter', false), rotate = bool(opts.rotate, 'rotate', 'scatter', true);
  const sink = num(opts.sink, 'sink', 'scatter', { def: 0 });

  const sg = currentGeometry(S).geometry, tg = currentGeometry(T).geometry;
  if (!sg || !tg) throw new W3DError('geometria indisponível.', 'scatter');
  // Bake the source's own rotation/scale so each instance only needs position, rotation and uniform scale.
  const sm = new THREE.Matrix4().compose(new THREE.Vector3(), new THREE.Quaternion().setFromEuler(new THREE.Euler(...S.rotation)), new THREE.Vector3(...S.scale));
  const source = transformMesh(geometryToMesh(sg), sm.elements);
  const srcTris = source.indices.length / 3;
  core.budget(srcTris * count, 'scatter');

  // World-space triangles of the target with cumulative areas.
  const tm = objectMatrix(T), P = tg.getAttribute('position'), I = tg.index;
  const triCount = I ? I.count / 3 : P.count / 3;
  const cum = new Float64Array(triCount);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tri = (t: number) => { for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(P, I ? I.getX(t * 3 + k) : t * 3 + k).applyMatrix4(tm); };
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), nrm = new THREE.Vector3();
  let total = 0;
  for (let t = 0; t < triCount; t++) { tri(t); total += e1.subVectors(v[1], v[0]).cross(e2.subVectors(v[2], v[0])).length() / 2; cum[t] = total; }
  if (total <= 0) throw new W3DError('a superfície não tem área.', 'scatter');
  const cosMax = Math.cos((maxSlope * Math.PI) / 180);
  const transforms: number[] = [];
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qy = new THREE.Quaternion(), eul = new THREE.Euler();
  let placed = 0;
  for (let attempt = 0; attempt < count * 40 && placed < count; attempt++) {
    const r = rng.next() * total;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    tri(lo);
    let a = rng.next(), b = rng.next();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    const px = v[0].x + (v[1].x - v[0].x) * a + (v[2].x - v[0].x) * b, py = v[0].y + (v[1].y - v[0].y) * a + (v[2].y - v[0].y) * b, pz = v[0].z + (v[1].z - v[0].z) * a + (v[2].z - v[0].z) * b;
    nrm.copy(e1.subVectors(v[1], v[0]).cross(e2.subVectors(v[2], v[0]))).normalize();
    const yaw = rotate ? rng.next() * Math.PI * 2 : 0, scale = rng.range(sc[0], sc[1]);
    if (py < minH || py > maxH || nrm.y < cosMax) continue;
    if (opts.filter && !opts.filter(px, py, pz)) continue;
    qy.setFromAxisAngle(up, yaw);
    if (align) q.setFromUnitVectors(up, nrm).multiply(qy); else q.copy(qy);
    eul.setFromQuaternion(q, 'XYZ');
    transforms.push(r4(px), r4(py - sink), r4(pz), r4(eul.x), r4(eul.y), r4(eul.z), r4(scale));
    placed++;
  }
  if (!placed) throw new W3DError('nenhum ponto da superfície passou pelos filtros (minHeight, maxHeight, maxSlope).', 'scatter');
  if (placed < count) core.warn(`w3d.scatter: só ${placed} de ${count} cópias couberam nos filtros.`);
  const material = S.material, col = S.color;
  const name = opts.name ?? `${S.name || 'Scatter'}_x${placed}`;
  if (!bool(opts.keepSource, 'keepSource', 'scatter', false)) new Handle(S.id).delete();
  const hasColors = !!source.colors;
  return createObject('instances', 'Scatter', { source: meshBag(source), transforms, count: placed }, { name, material, color: material ? undefined : hasColors ? '#ffffff' : col }, 'scatter');
});

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------
const TREES: Record<string, { species: number; shape: 'broadleaf' | 'conifer' | 'palm' | 'shrub'; leaf: string; bark: string; height: number }> = {
  oak:    { species: 0,  shape: 'broadleaf', leaf: '#3f7d33', bark: '#5b4130', height: 6 },
  elm:    { species: 1,  shape: 'broadleaf', leaf: '#4c8a3a', bark: '#5f4a38', height: 8 },
  banyan: { species: 4,  shape: 'broadleaf', leaf: '#356e2e', bark: '#54402f', height: 7 },
  willow: { species: 5,  shape: 'broadleaf', leaf: '#6f9b4a', bark: '#5a4a36', height: 6 },
  cherry: { species: 7,  shape: 'broadleaf', leaf: '#e8a3b8', bark: '#4a3328', height: 4.5 },
  birch:  { species: 10, shape: 'broadleaf', leaf: '#7fae45', bark: '#d8d2c4', height: 6 },
  pine:   { species: 9,  shape: 'conifer',   leaf: '#2c5a34', bark: '#4f3a2b', height: 7 },
  spruce: { species: 8,  shape: 'conifer',   leaf: '#2f5f4a', bark: '#4a3729', height: 7 },
  palm:   { species: 6,  shape: 'palm',      leaf: '#4f8f3a', bark: '#8a7458', height: 6 },
  yucca:  { species: 3,  shape: 'palm',      leaf: '#5f8f4a', bark: '#7a6a52', height: 2 },
  shrub:  { species: 11, shape: 'shrub',     leaf: '#4a7f36', bark: '#5b4130', height: 1.2 },
};

/** Light seeded tree mesh (a few hundred triangles) with vertex colours; pivot at the trunk base. */
export function treeMesh(type: string, height: number, seed: number): MeshData {
  const def = TREES[type], rng = makeRng(seed * 131 + def.species);
  const leaf = hexToRgb(def.leaf), bark = hexToRgb(def.bark);
  const tint = (rgb: number[], k: number): [number, number, number] => [rgb[0] * k, rgb[1] * k, rgb[2] * k];
  const parts: MeshData[] = [];
  const H = height;
  const blob = (c: number[], r: number[], k: number) => {
    const m = ellipsoidMesh(c, r, 7, 5);
    const s = rng.int(1, 9999);
    for (let i = 0; i < m.positions.length; i += 3) {
      const d = 0.8 + fbm(m.positions[i] * 1.3 / r[0], m.positions[i + 1] * 1.3 / r[1], m.positions[i + 2] * 1.3 / r[2], s, 2) * 0.45;
      for (let a = 0; a < 3; a++) m.positions[i + a] = c[a] + (m.positions[i + a] - c[a]) * d;
    }
    m.polys = undefined;
    return paint(m, tint(leaf, k));
  };
  if (def.shape === 'shrub') {
    for (let i = 0; i < 4; i++) parts.push(blob([rng.range(-0.3, 0.3) * H, H * rng.range(0.35, 0.6), rng.range(-0.3, 0.3) * H], [H * rng.range(0.35, 0.5), H * rng.range(0.3, 0.45), H * rng.range(0.35, 0.5)], rng.range(0.8, 1.15)));
    return mergeMeshes(parts);
  }
  const lean = [rng.range(-0.06, 0.06) * H, rng.range(-0.06, 0.06) * H];
  if (def.shape === 'conifer') {
    const trunkH = H * 0.22;
    parts.push(paint(tubeLite([[0, 0, 0], [lean[0] * 0.3, trunkH * 1.4, lean[1] * 0.3]], [H * 0.035, H * 0.028], 6), bark as [number, number, number]));
    const tiers = 4 + (seed % 2);
    for (let t = 0; t < tiers; t++) {
      const u = t / tiers, y0 = trunkH + (H - trunkH) * u * 0.82, r = H * 0.26 * (1 - u * 0.72) * rng.range(0.9, 1.1), h = (H - trunkH) * 0.42 * (1 - u * 0.35);
      parts.push(paint(coneLite([lean[0] * u, y0, lean[1] * u], r, h, 8), tint(leaf, 0.85 + u * 0.35)));
    }
    return mergeMeshes(parts);
  }
  if (def.shape === 'palm') {
    const bend = [rng.range(-0.18, 0.18) * H, rng.range(-0.18, 0.18) * H];
    const top = [bend[0], H * 0.9, bend[1]];
    parts.push(paint(tubeLite([[0, 0, 0], [bend[0] * 0.25, H * 0.35, bend[1] * 0.25], [bend[0] * 0.7, H * 0.68, bend[1] * 0.7], top], [H * 0.035, H * 0.028, H * 0.024, H * 0.022], 6), bark as [number, number, number]));
    const fronds = 8 + (seed % 3);
    for (let f = 0; f < fronds; f++) {
      const a = (f / fronds) * Math.PI * 2 + rng.range(-0.2, 0.2), len = H * rng.range(0.36, 0.5), w = H * 0.05, droop = rng.range(0.5, 0.9);
      const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, m: MeshData = { positions: [], indices: [], colors: [] };
      const segs = 4;
      for (let k = 0; k <= segs; k++) {
        const t = k / segs, out = len * t, y = len * (0.28 * Math.sin(t * Math.PI * 0.6) - droop * t * t * 0.55), ww = w * (1 - t * 0.85);
        for (const sgn of [-1, 1]) { m.positions.push(top[0] + dx * out + px * ww * sgn, top[1] + y, top[2] + dz * out + pz * ww * sgn); const c = tint(leaf, 0.8 + t * 0.4); m.colors!.push(c[0], c[1], c[2]); }
        if (k < segs) { const b = k * 2; m.indices.push(b, b + 1, b + 3, b, b + 3, b + 2); }
      }
      parts.push(m);
    }
    return mergeMeshes(parts);
  }
  // Broadleaf: trunk plus a cluster of leafy blobs.
  const trunkTop = [lean[0], H * 0.5, lean[1]];
  parts.push(paint(tubeLite([[0, 0, 0], [lean[0] * 0.4, H * 0.28, lean[1] * 0.4], trunkTop], [H * 0.05, H * 0.036, H * 0.026], 6), bark as [number, number, number]));
  const n = 4 + (seed % 3), R = H * 0.3;
  parts.push(blob([trunkTop[0], H * 0.68, trunkTop[2]], [R * 1.05, R * 0.9, R * 1.05], 1));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng.range(-0.4, 0.4), d = R * rng.range(0.55, 0.9), r = R * rng.range(0.55, 0.8);
    parts.push(blob([trunkTop[0] + Math.cos(a) * d, H * rng.range(0.55, 0.82), trunkTop[2] + Math.sin(a) * d], [r, r * 0.85, r], rng.range(0.82, 1.18)));
  }
  return mergeMeshes(parts);
}

function tubeLite(points: number[][], radii: number[], radial: number): MeshData {
  const m = tubeMesh(points, radii, radial, 'flat');
  return { positions: m.positions, indices: m.indices };
}
function coneLite(base: number[], r: number, h: number, radial: number): MeshData {
  const positions: number[] = [base[0], base[1] + h, base[2], base[0], base[1], base[2]], indices: number[] = [];
  for (let i = 0; i < radial; i++) { const a = (i / radial) * Math.PI * 2; positions.push(base[0] + Math.cos(a) * r, base[1], base[2] + Math.sin(a) * r); }
  for (let i = 0; i < radial; i++) { const a = 2 + i, b = 2 + ((i + 1) % radial); indices.push(0, b, a, 1, a, b); }
  return { positions, indices };
}

command({
  name: 'tree', group: G, signature: 'w3d.tree({ type = "oak", height, seed = 1, detail = "low" | "high", name, pos, rot, scale, parent }) → Handle',
  description: `Árvore procedural por seed, com pivô na base do tronco. Tipos: ${Object.keys(TREES).join(', ')}. detail "low" gera uma malha leve (ideal para w3d.scatter); "high" cria o objeto Foliage do painel Create (paramétrico no Modify, bem mais pesado).`,
  example: 'w3d.tree({ type: "pine", height: 6, seed: 4, pos: [3, 0, 0] })\nw3d.tree({ type: "oak", detail: "high", pos: [-3, 0, 0] })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, ['type', 'height', 'seed', 'detail', 'name', 'pos', 'rot', 'scale', 'parent', 'visible'], 'tree');
  const type = oneOf(opts.type, 'type', 'tree', Object.keys(TREES), 'oak');
  const def = TREES[type];
  const height = num(opts.height, 'height', 'tree', { def: def.height, min: 0.2, max: 200 });
  const seed = num(opts.seed, 'seed', 'tree', { def: 1, int: true, min: 1 });
  const detail = oneOf(opts.detail, 'detail', 'tree', ['low', 'high'] as const, 'low');
  if (detail === 'low') {
    return createMesh(treeMesh(type, height, seed), 'Tree', { name: opts.name, pos: opts.pos, rot: opts.rot, scale: opts.scale, parent: opts.parent, visible: opts.visible, material: { name: 'Foliage', color: '#ffffff', roughness: 0.9, twoSided: def.shape === 'palm' } }, 'tree');
  }
  const sp = FOLIAGE_SPECIES.find((s) => s.id === def.species)!;
  const geometry = {
    ...EXT_PRIM_DEFAULTS.foliage, species: sp.id, height: Math.max(0.5, height),
    crownRadius: r4(sp.crownRadius * (height / sp.height)), leafSize: r4(sp.leafSize * Math.max(0.5, height / sp.height)),
    branchDensity: sp.branchDensity, density: 1, seed, lowPoly: true,
  };
  return createObject('foliage', 'Tree', geometry, { ...opts, color: '#ffffff' }, 'tree');
});

/** Seeded rock mesh (noise-displaced icosphere). */
export function rockMesh(seed: number, size: number, detail: number, roughness: number): MeshData {
  const rng = makeRng(seed);
  const m = geometryToMesh(new THREE.IcosahedronGeometry(0.5, detail));
  // Weld the icosphere so displacement does not open cracks.
  const seen = new Map<string, number>(), map: number[] = [], pos: number[] = [];
  for (let i = 0; i < m.positions.length; i += 3) {
    const k = `${Math.round(m.positions[i] * 1e4)},${Math.round(m.positions[i + 1] * 1e4)},${Math.round(m.positions[i + 2] * 1e4)}`;
    let idx = seen.get(k);
    if (idx === undefined) { idx = pos.length / 3; seen.set(k, idx); pos.push(m.positions[i], m.positions[i + 1], m.positions[i + 2]); }
    map.push(idx);
  }
  const sq: Vec3 = [rng.range(0.8, 1.25), rng.range(0.55, 0.9), rng.range(0.8, 1.25)];
  for (let i = 0; i < pos.length; i += 3) {
    const l = Math.hypot(pos[i], pos[i + 1], pos[i + 2]) || 1, nx = pos[i] / l, ny = pos[i + 1] / l, nz = pos[i + 2] / l;
    const d = 0.5 * (1 + (fbm(nx * 1.7 + 9, ny * 1.7 + 3, nz * 1.7 + 5, seed, 4) - 0.5) * 2 * roughness);
    pos[i] = r5(nx * d * sq[0] * size); pos[i + 1] = r5(ny * d * sq[1] * size); pos[i + 2] = r5(nz * d * sq[2] * size);
  }
  return { positions: pos, indices: m.indices.map((i) => map[i]) };
}

command({
  name: 'rock', group: G, signature: 'w3d.rock({ seed = 1, size = 1, detail = 2, roughness = 0.45, name, pos, rot, scale, material, parent }) → Handle',
  description: 'Pedra procedural por seed.', example: 'w3d.rock({ seed: 12, size: 2, pos: [0, 0.5, 0] })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS, 'seed', 'size', 'detail', 'roughness'], 'rock');
  const mesh = rockMesh(num(opts.seed, 'seed', 'rock', { def: 1, int: true }), num(opts.size, 'size', 'rock', { def: 1, min: 1e-4 }), num(opts.detail, 'detail', 'rock', { def: 2, int: true, min: 0, max: 5 }), num(opts.roughness, 'roughness', 'rock', { def: 0.45, min: 0, max: 1 }));
  return createMesh(mesh, 'Rock', opts.material === undefined && opts.color === undefined ? { ...opts, material: { name: 'Rock', color: '#7b7873', roughness: 0.95 } } : opts, 'rock');
});

command({
  name: 'grass', group: G, signature: 'w3d.grass({ seed = 1, count = 600, area = 4, height = 0.35, width = 0.035, color = "#4f8a3a", on, name, pos, parent }) → Handle',
  description: 'Tufo de grama: lâminas em uma única malha, por seed. area = lado do quadrado (ou [largura, profundidade]); on: terreno onde as lâminas se apoiam.',
  example: 'w3d.grass({ count: 1500, area: 6, seed: 3 })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, ['seed', 'count', 'area', 'height', 'width', 'color', 'on', 'name', 'pos', 'parent', 'rot', 'scale'], 'grass');
  const rng = makeRng(num(opts.seed, 'seed', 'grass', { def: 1, int: true }));
  const count = num(opts.count, 'count', 'grass', { def: 600, int: true, min: 1, max: 200000 });
  const area = typeof opts.area === 'number' || opts.area === undefined ? [num(opts.area, 'area', 'grass', { def: 4, min: 1e-3 }), num(opts.area, 'area', 'grass', { def: 4, min: 1e-3 })] : [num(opts.area?.[0], 'area[0]', 'grass', { min: 1e-3 }), num(opts.area?.[1], 'area[1]', 'grass', { min: 1e-3 })];
  const height = num(opts.height, 'height', 'grass', { def: 0.35, min: 1e-3 }), width = num(opts.width, 'width', 'grass', { def: 0.035, min: 1e-4 });
  const base = hexToRgb(color(opts.color, 'color', 'grass', '#4f8a3a'));
  const terrain = opts.on !== undefined ? core.get(resolveId(opts.on, 'grass', 'terreno'))! : null;
  if (terrain && !terrain.geometry?.w3dTerrain) throw new W3DError('"on" deve ser um terreno criado por w3d.terrain.', 'grass');
  const origin = vec3(opts.pos, 'pos', 'grass', [0, 0, 0]);
  core.budget(count * 3, 'grass');
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let b = 0; b < count; b++) {
    const x = rng.range(-area[0] / 2, area[0] / 2), z = rng.range(-area[1] / 2, area[1] / 2);
    let y = 0;
    if (terrain) { const hy = terrainHeight(terrain, origin[0] + x, origin[2] + z); if (hy === null) continue; y = hy - origin[1]; }
    const a = rng.next() * Math.PI * 2, h = height * rng.range(0.6, 1.3), w = width * rng.range(0.7, 1.3), lean = rng.range(0.05, 0.35) * h;
    const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx, shade = rng.range(0.75, 1.15), i0 = positions.length / 3;
    const add = (t: number, side: number) => {
      const wd = w * (1 - t) * side, off = lean * t * t;
      positions.push(r4(x + px * wd + dx * off), r4(y + h * t), r4(z + pz * wd + dz * off));
      const k = (0.45 + 0.75 * t) * shade;
      colors.push(r4(base[0] * k), r4(base[1] * k), r4(base[2] * k));
    };
    add(0, -1); add(0, 1); add(0.55, -1); add(0.55, 1); add(1, 0);
    indices.push(i0, i0 + 1, i0 + 3, i0, i0 + 3, i0 + 2, i0 + 2, i0 + 3, i0 + 4);
  }
  if (!indices.length) throw new W3DError('nenhuma lâmina coube sobre o terreno.', 'grass');
  return createMesh({ positions, indices, colors }, 'Grass', { name: opts.name, pos: origin, rot: opts.rot, scale: opts.scale, parent: opts.parent, material: { name: 'Grass', color: '#ffffff', roughness: 0.9, twoSided: true } }, 'grass');
});

/** Seeded building mesh with vertex colours; pivot at ground centre. */
export function buildingMesh(o: { width: number; depth: number; floors: number; floorHeight: number; seed: number; roof: 'flat' | 'gable' | 'hip'; wall: string; windowColor: string; roofColor: string }): MeshData {
  const rng = makeRng(o.seed);
  const H = o.floors * o.floorHeight, w = o.width, d = o.depth;
  const parts: MeshData[] = [paint(boxMesh([0, H / 2, 0], [w, H, d]), hexToRgb(o.wall))];
  const lit = hexToRgb('#ffd98a'), dark = hexToRgb(o.windowColor);
  const quad = (c: number[], u: number[], v: number[], n: number[], rgb: number[]): MeshData => {
    const p = (su: number, sv: number) => [c[0] + u[0] * su + v[0] * sv + n[0] * 0.02, c[1] + u[1] * su + v[1] * sv + n[1] * 0.02, c[2] + u[2] * su + v[2] * sv + n[2] * 0.02];
    const pts = [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)];
    return paint({ positions: pts.flat(), indices: [0, 1, 2, 0, 2, 3] }, rgb as [number, number, number]);
  };
  // Windows on the four sides. u × v must equal the outward normal n.
  const sides: Array<{ len: number; origin: number[]; u: number[]; n: number[] }> = [
    { len: w, origin: [0, 0, d / 2], u: [1, 0, 0], n: [0, 0, 1] }, { len: w, origin: [0, 0, -d / 2], u: [-1, 0, 0], n: [0, 0, -1] },
    { len: d, origin: [w / 2, 0, 0], u: [0, 0, -1], n: [1, 0, 0] }, { len: d, origin: [-w / 2, 0, 0], u: [0, 0, 1], n: [-1, 0, 0] },
  ];
  for (const s of sides) {
    const cols = Math.max(1, Math.floor(s.len / 1.6));
    const cw = s.len / cols;
    for (let f = 0; f < o.floors; f++) for (let c = 0; c < cols; c++) {
      const isDoor = f === 0 && s === sides[0] && c === Math.floor(cols / 2);
      const along = -s.len / 2 + cw * (c + 0.5), y = f * o.floorHeight + (isDoor ? o.floorHeight * 0.36 : o.floorHeight * 0.55);
      const hw = isDoor ? Math.min(0.5, cw * 0.3) : cw * 0.28, hh = isDoor ? o.floorHeight * 0.36 : o.floorHeight * 0.24;
      const center = [s.origin[0] + s.u[0] * along, y, s.origin[2] + s.u[2] * along];
      parts.push(quad(center, [s.u[0] * hw, 0, s.u[2] * hw], [0, hh, 0], s.n, isDoor ? hexToRgb('#4e342e') : rng.chance(0.3) ? lit : dark));
    }
  }
  const roofRgb = hexToRgb(o.roofColor);
  if (o.roof === 'flat') {
    parts.push(paint(boxMesh([0, H + 0.15, 0], [w + 0.3, 0.3, d + 0.3]), roofRgb));
  } else {
    const rh = Math.min(w, d) * 0.45, ov = 0.25, x = w / 2 + ov, z = d / 2 + ov;
    const ridge = o.roof === 'gable' ? z : Math.max(0, z - x);
    const P = [[-x, H, -z], [x, H, -z], [x, H, z], [-x, H, z], [0, H + rh, -ridge], [0, H + rh, ridge]];
    const polys = [[0, 3, 5, 4], [1, 4, 5, 2], [0, 4, 1], [3, 2, 5], [0, 1, 2, 3]];
    const m: MeshData = { positions: [], indices: [] };
    for (const q of polys) { const b = m.positions.length / 3; for (const i of q) m.positions.push(...P[i]); for (let i = 1; i < q.length - 1; i++) m.indices.push(b, b + i, b + i + 1); }
    parts.push(paint(m, roofRgb));
  }
  return mergeMeshes(parts);
}

const BUILD_KEYS = ['width', 'depth', 'floors', 'floorHeight', 'seed', 'roof', 'wallColor', 'windowColor', 'roofColor'];
function buildingOpts(opts: any, cmd: string) {
  return {
    width: num(opts.width, 'width', cmd, { def: 6, min: 0.5 }), depth: num(opts.depth, 'depth', cmd, { def: 6, min: 0.5 }),
    floors: num(opts.floors, 'floors', cmd, { def: 3, int: true, min: 1, max: 200 }), floorHeight: num(opts.floorHeight, 'floorHeight', cmd, { def: 3, min: 0.5 }),
    seed: num(opts.seed, 'seed', cmd, { def: 1, int: true }), roof: oneOf(opts.roof, 'roof', cmd, ['flat', 'gable', 'hip'] as const, 'flat'),
    wall: color(opts.wallColor, 'wallColor', cmd, '#c9bfae'), windowColor: color(opts.windowColor, 'windowColor', cmd, '#27384d'), roofColor: color(opts.roofColor, 'roofColor', cmd, '#6d4c41'),
  };
}

command({
  name: 'building', group: G, signature: 'w3d.building({ width = 6, depth = 6, floors = 3, floorHeight = 3, seed = 1, roof = "flat" | "gable" | "hip", wallColor, windowColor, roofColor, name, pos, rot, scale, parent }) → Handle',
  description: 'Prédio/casa procedural com janelas, porta e telhado (pivô no chão).', example: 'w3d.building({ width: 5, depth: 4, floors: 2, roof: "gable", wallColor: "#e8dcc0", pos: [0, 0, 0] })', returns: 'Handle',
}, (opts: any = {}) => {
  checkKeys(opts, [...BUILD_KEYS, 'name', 'pos', 'rot', 'scale', 'parent', 'visible'], 'building');
  return createMesh(buildingMesh(buildingOpts(opts, 'building')), 'Building', { ...opts, material: { name: 'Building', color: '#ffffff', roughness: 0.85 } }, 'building');
});

command({
  name: 'city', group: G, signature: 'w3d.city({ size = 120, blocks = 4, seed = 1, minFloors = 1, maxFloors = 12, street = 8, name }) → Handle (grupo)',
  description: 'Cidade procedural por seed: quarteirões em grade, ruas, calçadas e prédios de alturas variadas (mais altos no centro), agrupados.',
  example: 'const cidade = w3d.city({ size: 160, blocks: 5, seed: 7, maxFloors: 20 })\nawait w3d.frameAll()', returns: 'Handle do grupo',
}, (opts: any = {}) => {
  checkKeys(opts, ['size', 'blocks', 'seed', 'minFloors', 'maxFloors', 'street', 'name', 'pos'], 'city');
  const size = num(opts.size, 'size', 'city', { def: 120, min: 10 }), blocks = num(opts.blocks, 'blocks', 'city', { def: 4, int: true, min: 1, max: 24 });
  const seed = num(opts.seed, 'seed', 'city', { def: 1, int: true }), street = num(opts.street, 'street', 'city', { def: 8, min: 0.5 });
  const minF = num(opts.minFloors, 'minFloors', 'city', { def: 1, int: true, min: 1 }), maxF = num(opts.maxFloors, 'maxFloors', 'city', { def: 12, int: true, min: minF, max: 200 });
  const origin = vec3(opts.pos, 'pos', 'city', [0, 0, 0]);
  const block = (size - street * (blocks + 1)) / blocks;
  if (block < 4) throw new W3DError(`com size ${size}, ${blocks} quarteirões e ruas de ${street} não sobra espaço para prédios; aumente size ou reduza blocks/street.`, 'city');
  const rng = makeRng(seed);
  const members: Handle[] = [];
  members.push(createObject('plane', 'CityGround', { width: size, height: size, widthSegments: 1, heightSegments: 1 }, { name: 'Streets', pos: origin, material: { name: 'Asphalt', color: '#2e3136', roughness: 0.95 } }, 'city'));
  const walls = ['#c9bfae', '#b8c4cc', '#d9cdb8', '#a9aeb5', '#c7b299', '#9fb0bd'];
  const slabs: MeshData[] = [];
  for (let bi = 0; bi < blocks; bi++) for (let bj = 0; bj < blocks; bj++) {
    core.check();
    const cx = -size / 2 + street + block / 2 + bi * (block + street), cz = -size / 2 + street + block / 2 + bj * (block + street);
    slabs.push(paint(boxMesh([cx, 0.08, cz], [block, 0.16, block]), hexToRgb('#8d9094')));
    const lots = block > 22 ? 2 : 1, lot = block / lots;
    const centre = 1 - Math.min(1, Math.hypot(cx, cz) / (size * 0.55));
    for (let li = 0; li < lots; li++) for (let lj = 0; lj < lots; lj++) {
      if (rng.chance(0.08)) continue; // empty lot
      const w = lot * rng.range(0.55, 0.82), d = lot * rng.range(0.55, 0.82);
      const floors = Math.max(minF, Math.min(maxF, Math.round(minF + (maxF - minF) * Math.pow(rng.next(), 1.6) * (0.35 + centre * 0.9))));
      const mesh = buildingMesh({ width: w, depth: d, floors, floorHeight: 3, seed: rng.int(1, 1e6), roof: floors <= 2 && rng.chance(0.5) ? 'gable' : 'flat', wall: rng.pick(walls), windowColor: '#27384d', roofColor: rng.pick(['#6d4c41', '#55606b', '#7a5b4a']) });
      members.push(createMesh(mesh, 'Building', { pos: [origin[0] + cx - block / 2 + lot * (li + 0.5), origin[1] + 0.16, origin[2] + cz - block / 2 + lot * (lj + 0.5)], rot: [0, rng.pick([0, 90, 180, 270]), 0], material: { name: 'Building', color: '#ffffff', roughness: 0.85 } }, 'city'));
    }
  }
  members.push(createMesh(mergeMeshes(slabs), 'Sidewalks', { name: 'Sidewalks', pos: origin, material: { name: 'Concrete', color: '#ffffff', roughness: 0.9 } }, 'city'));
  const gid = core.uid('grp');
  core.addFront({ id: gid, name: core.uniqueName('City', opts.name), type: 'box', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#888888', isGroup: true, groupOpen: false, visible: true });
  for (const m of members) core.update(m.id, { groupId: gid });
  return new Handle(gid);
});

command({ name: 'random', group: 'Utilidades', signature: 'w3d.random(seed = 1) → { next(), range(a, b), int(a, b), pick(lista), chance(p) }', description: 'Gerador de números aleatórios por seed: a mesma seed sempre produz a mesma sequência (use no lugar de Math.random).', example: 'const r = w3d.random(42)\nfor (let i = 0; i < 10; i++) w3d.box({ pos: [r.range(-5, 5), 0.5, r.range(-5, 5)], scale: r.range(0.5, 1.5) })', returns: 'gerador' },
  (seed: any = 1) => makeRng(num(seed, 'seed', 'random', { int: true })));

export { bagToMesh };
