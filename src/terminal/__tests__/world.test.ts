import { describe, it, expect, beforeEach } from 'vitest';
import { fresh, host, meshOf, volume } from './helpers';
import { makeRng, fbm } from '../rng';
import { skyAt, heightMap, treeMesh, rockMesh, buildingMesh } from '../world';
import { texturePixels, normalPixels, sampleTexture, TEXTURE_TYPES } from '../textures';
import { computeNormals } from '../meshops';

let w3d: any;
beforeEach(() => { w3d = fresh(); });

describe('seeded randomness', () => {
  it('the same seed gives the same sequence, another seed a different one', () => {
    const a = makeRng(42), b = makeRng(42), c = makeRng(43);
    const sa = Array.from({ length: 20 }, () => a.next()), sb = Array.from({ length: 20 }, () => b.next()), sc = Array.from({ length: 20 }, () => c.next());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    sa.forEach((v) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); });
    const r = w3d.random(5);
    for (let i = 0; i < 50; i++) { const n = r.int(2, 4); expect([2, 3, 4]).toContain(n); const f = r.range(-1, 1); expect(f).toBeGreaterThanOrEqual(-1); expect(f).toBeLessThan(1); }
  });
  it('fbm stays in [0, 1] and is deterministic', () => {
    for (let i = 0; i < 200; i++) { const v = fbm(i * 0.37, i * 0.11, 0.5, 3, 5); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(fbm(1.3, 2.7, 0.1, 9)).toBe(fbm(1.3, 2.7, 0.1, 9));
  });
});

describe('materials and procedural textures', () => {
  it('builds a PBR payload with all requested channels', () => {
    const m = w3d.material({ name: 'Vidro', color: '#cfe8ff', metalness: 0.1, roughness: 0.05, emissive: 'red', emissiveIntensity: 2, opacity: 0.9, transmission: 1, clearcoat: 0.5 });
    expect(m).toMatchObject({ name: 'Vidro', color: '#cfe8ff', metalness: 0.1, roughness: 0.05, emissive: '#e53935', emissiveIntensity: 2, opacity: 0.9, transmission: 1, clearcoat: 0.5, type: 'Standard' });
  });
  it('applies to objects through { material } and .material(), keeping colour in sync', () => {
    const gold = w3d.material({ color: 'gold', metalness: 1, roughness: 0.2 });
    const a = w3d.box({ material: gold }), b = w3d.sphere().material(gold), c = w3d.cone().material('#00ff00');
    expect(a.obj.material).toBe(b.obj.material);
    expect(a.obj.color).toBe('#d4af37');
    expect(c.obj.material.color).toBe('#00ff00');
  });
  it('every procedural texture exists, with a colour map recipe and a normal map', () => {
    expect(w3d.textures()).toEqual(['noise', 'wood', 'marble', 'brick', 'metal', 'skin', 'grass', 'checker']);
    for (const type of TEXTURE_TYPES) {
      const m = w3d.material({ texture: { type, seed: 3, repeat: 2 } });
      expect(m.map.procedural.type).toBe(type);
      expect(m.map.repeat).toEqual([2, 2]);
    }
    expect(w3d.material({ texture: 'wood' }).normalMap.kind).toBe('normal');
    expect(w3d.material({ texture: { type: 'brick', normal: false } }).normalMap).toBeUndefined();
  });
  it('texture pixels are deterministic by seed, vary across the image and tile seamlessly', () => {
    for (const type of TEXTURE_TYPES) {
      const r = { type, seed: 7, scale: 4, color1: '#000000', color2: '#ffffff', size: 32 };
      const a = texturePixels(r), b = texturePixels(r);
      expect(Array.from(a)).toEqual(Array.from(b));
      expect(new Set(Array.from(a).filter((_, i) => i % 4 === 0)).size, type).toBeGreaterThan(1);
      // Seamless: sampling just past the right/top edge equals wrapping around.
      for (const v of [0.13, 0.5, 0.87]) {
        expect(sampleTexture(r, 0, v).t, type).toBeCloseTo(sampleTexture(r, 1, v).t, 6);
        expect(sampleTexture(r, v, 0).t, type).toBeCloseTo(sampleTexture(r, v, 1).t, 6);
      }
    }
    if (TEXTURE_TYPES.includes('noise')) {
      const base = { type: 'noise' as const, scale: 4, color1: '#000000', color2: '#ffffff', size: 32 };
      expect(Array.from(texturePixels({ ...base, seed: 1 }))).not.toEqual(Array.from(texturePixels({ ...base, seed: 2 })));
    }
  });
  it('normal maps are unit-length-ish and flat where the height is flat', () => {
    const flat = normalPixels({ type: 'checker', seed: 1, scale: 4, color1: '#000', color2: '#fff', size: 16 } as any);
    for (let i = 0; i < flat.length; i += 4) { expect(flat[i]).toBeGreaterThan(126); expect(flat[i]).toBeLessThan(130); expect(flat[i + 2]).toBe(255); }
    const bumpy = normalPixels({ type: 'brick', seed: 1, scale: 4, color1: '#000', color2: '#fff', size: 32 } as any);
    expect(new Set(Array.from(bumpy).filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(2);
  });
  it('validates material and texture input', () => {
    expect(() => w3d.material({ roughness: 3 })).toThrow(/roughness/);
    expect(() => w3d.material({ color: 'azulzinho' })).toThrow(/cor/);
    expect(() => w3d.material({ texture: 'lava' })).toThrow(/texture.type/);
    expect(() => w3d.material({ texture: { type: 'wood', size: 100 } })).toThrow(/potência de 2/);
    expect(() => w3d.material({ ior: 9 })).toThrow(/ior/);
  });
});

describe('terrain', () => {
  it('is deterministic by seed and changes with it', () => {
    const a = w3d.terrain({ seed: 5, segments: 24, size: 20, height: 4 }), b = w3d.terrain({ seed: 5, segments: 24, size: 20, height: 4 }), c = w3d.terrain({ seed: 6, segments: 24, size: 20, height: 4 });
    expect(a.obj.geometry.positions).toEqual(b.obj.geometry.positions);
    expect(a.obj.geometry.positions).not.toEqual(c.obj.geometry.positions);
  });
  it('has the requested size, segments and height range, facing up, coloured per vertex', () => {
    const t = w3d.terrain({ seed: 2, segments: 32, size: 40, height: 6 });
    expect(t.vertexCount).toBe(33 * 33);
    expect(t.faceCount).toBe(32 * 32 * 2);
    const b = t.bbox();
    expect(b.size[0]).toBeCloseTo(40, 3); expect(b.size[2]).toBeCloseTo(40, 3);
    expect(b.max[1]).toBeLessThanOrEqual(6 + 1e-6);
    expect(b.max[1]).toBeGreaterThan(1);
    const g = t.obj.geometry;
    expect(g.colors).toHaveLength(g.positions.length);
    const n = computeNormals(g.positions, g.indices);
    for (let i = 1; i < n.length; i += 3) expect(n[i]).toBeGreaterThan(0);
  });
  it('heightAt matches the surface and returns null outside', () => {
    const t = w3d.terrain({ seed: 9, segments: 16, size: 16, height: 5, pos: [10, 2, 0] });
    const v = t.vertices()[5 * 17 + 7]; // grid vertex (i = 7, j = 5), local space
    expect(w3d.heightAt(t, v[0] + 10, v[2])).toBeCloseTo(v[1] + 2, 3);
    expect(w3d.heightAt(t, 500, 0)).toBeNull();
    expect(() => w3d.heightAt(w3d.box(), 0, 0)).toThrow(/não é um terreno/);
  });
  it('island sinks the borders and erosion changes the relief deterministically', () => {
    const flat = heightMap(32, 4, 5, 3, 0), isl = heightMap(32, 4, 5, 3, 1);
    const edge = (h: Float32Array) => { let s = 0; for (let i = 0; i <= 32; i++) s += h[i]; return s / 33; };
    expect(edge(isl)).toBeLessThan(edge(flat));
    expect(edge(isl)).toBeLessThanOrEqual(0);
    const plain = w3d.terrain({ seed: 4, segments: 32, erosion: 0 }), e1 = w3d.terrain({ seed: 4, segments: 32, erosion: 0.6 }), e2 = w3d.terrain({ seed: 4, segments: 32, erosion: 0.6 });
    expect(e1.obj.geometry.positions).toEqual(e2.obj.geometry.positions);
    expect(e1.obj.geometry.positions).not.toEqual(plain.obj.geometry.positions);
  });
  it('colours follow height stops and steep slopes become rock', () => {
    const t = w3d.terrain({ seed: 3, segments: 24, height: 0, colors: [{ height: 0, color: '#ff0000' }, { height: 1, color: '#ff0000' }] });
    const c = t.obj.geometry.colors;
    for (let i = 0; i < c.length; i += 3) { expect(c[i]).toBeCloseTo(1, 3); expect(c[i + 1]).toBeCloseTo(0, 3); }
    const steep = w3d.terrain({ seed: 3, segments: 24, size: 10, height: 60, rockSlope: 5, rockColor: '#0000ff', colors: [{ height: 0, color: '#ff0000' }] });
    const sc = steep.obj.geometry.colors;
    let blue = 0;
    for (let i = 0; i < sc.length; i += 3) if (sc[i + 2] > 0.9) blue++;
    expect(blue).toBeGreaterThan(sc.length / 3 / 2);
  });
  it('validates input and refuses absurd sizes', () => {
    expect(() => w3d.terrain({ segments: 1 })).toThrow(/segments/);
    expect(() => w3d.terrain({ segments: 4096 })).toThrow(/segments/);
    expect(() => w3d.terrain({ erosion: 2 })).toThrow(/erosion/);
    expect(() => w3d.terrain({ colors: [{ height: 3, color: 'red' }] })).toThrow(/height/);
  });
});

describe('water, sky, fog', () => {
  it('water is a translucent plane at the level', () => {
    const w = w3d.water({ size: 30, level: 1.5 });
    expect(w.type).toBe('plane');
    expect(w.pos[1]).toBe(1.5);
    expect(w.obj.material.opacity).toBeLessThan(1);
    expect(w.obj.geometry).toMatchObject({ width: 30, height: 30 });
  });
  it('sky follows the hour: sun high and bright at noon, low and warm near sunset, dim at night', () => {
    const noon = skyAt(12), dusk = skyAt(17.8), night = skyAt(23);
    expect(noon.elevation).toBeGreaterThan(dusk.elevation);
    expect(noon.sunIntensity).toBeGreaterThan(dusk.sunIntensity);
    expect(dusk.sunIntensity).toBeGreaterThan(night.sunIntensity);
    expect(noon.isDay && dusk.isDay && !night.isDay).toBe(true);
    expect(dusk.background).not.toBe(noon.background);
  });
  it('sky sets the environment, creates Sun and Sky once and only updates them afterwards', () => {
    const a = w3d.sky({ time: 12 });
    expect(a.sun.type).toBe('light_direct');
    expect(a.sky.type).toBe('light_skylight');
    expect(host().getEnv().backgroundColor).toBe(a.background);
    const highY = a.sun.pos[1];
    const b = w3d.sky({ time: 17.5 });
    expect(b.sun.id).toBe(a.sun.id);
    expect(w3d.find({ type: 'light_*' })).toHaveLength(2);
    expect(b.sun.pos[1]).toBeLessThan(highY);
    expect(() => w3d.sky({ time: 30 })).toThrow(/time/);
  });
  it('fog turns on with its range, off with false, and validates near < far', () => {
    expect(w3d.fog({ color: '#aabbcc', near: 5, far: 50 })).toEqual({ enabled: true, color: '#aabbcc', near: 5, far: 50 });
    expect(host().getEnv()).toMatchObject({ fogEnabled: true, fogColor: '#aabbcc', fogNear: 5, fogFar: 50 });
    w3d.fog(false);
    expect(host().getEnv().fogEnabled).toBe(false);
    expect(() => w3d.fog({ near: 50, far: 10 })).toThrow(/maior que "near"/);
  });
  it('environment changes are rolled back when the script fails', async () => {
    const before = host().getEnv().backgroundColor;
    const r = await w3d.run('w3d.sky({ time: 18 }); w3d.fog({ near: 1, far: 9 }); throw new Error("x")');
    expect(r.ok).toBe(false);
    expect(host().getEnv().backgroundColor).toBe(before);
    expect(host().getEnv().fogEnabled).toBe(false);
  });
});

describe('scatter (instances)', () => {
  it('places the requested count as one instanced object, deterministically', () => {
    const t = w3d.terrain({ seed: 1, segments: 24, size: 30, height: 3 });
    const a = w3d.scatter(w3d.rock({ seed: 1 }), t, { count: 200, seed: 7 });
    expect(a.type).toBe('instances');
    expect(a.obj.geometry.transforms).toHaveLength(200 * 7);
    expect(w3d.inspect([a]).objects[0].instances).toBe(200);
    expect(w3d.find({ type: 'mesh' }).filter((h: any) => h.name.startsWith('Rock'))).toHaveLength(0); // the source was consumed
    const b = w3d.scatter(w3d.rock({ seed: 1 }), t, { count: 200, seed: 7 });
    expect(b.obj.geometry.transforms).toEqual(a.obj.geometry.transforms);
    const c = w3d.scatter(w3d.rock({ seed: 1 }), t, { count: 200, seed: 8 });
    expect(c.obj.geometry.transforms).not.toEqual(a.obj.geometry.transforms);
  });
  it('copies sit on the surface and respect height, slope and custom filters', () => {
    const t = w3d.terrain({ seed: 2, segments: 32, size: 40, height: 8 });
    const s = w3d.scatter(w3d.box({ size: 0.2 }), t, { count: 150, seed: 3, minHeight: 2, maxHeight: 5, filter: (x: number) => x > 0, rotate: false, scale: 1 });
    const tr = s.obj.geometry.transforms;
    for (let i = 0; i < tr.length; i += 7) {
      expect(tr[i]).toBeGreaterThan(0);
      expect(tr[i + 1]).toBeGreaterThanOrEqual(2); expect(tr[i + 1]).toBeLessThanOrEqual(5);
      expect(Math.abs(w3d.heightAt(t, tr[i], tr[i + 2]) - tr[i + 1])).toBeLessThan(0.05);
      expect(tr[i + 6]).toBe(1);
    }
    const flat = w3d.plane({ width: 10, depth: 10 });
    const onFlat = w3d.scatter(w3d.box({ size: 0.1 }), flat, { count: 20, maxSlope: 1 });
    expect(onFlat.obj.geometry.transforms).toHaveLength(140);
  });
  it('explains impossible filters and bad arguments', () => {
    const t = w3d.terrain({ seed: 2, segments: 16 });
    expect(() => w3d.scatter(w3d.box(), t, { minHeight: 9999 })).toThrow(/nenhum ponto/);
    expect(() => w3d.scatter(w3d.light('omni'), t)).toThrow(/não é uma malha/);
    expect(() => w3d.scatter(t, t)).toThrow(/mesmo/);
    expect(() => w3d.scatter(w3d.box(), t, { count: 0 })).toThrow(/count/);
  });
  it('refuses a scatter heavy enough to freeze the app, unless allowed', () => {
    const t = w3d.terrain({ seed: 2, segments: 16 });
    expect(() => w3d.scatter(w3d.sphere({ segments: 64 }), t, { count: 5000 })).toThrow(/muito pesada/);
    w3d.config({ allowHeavy: true });
    expect(w3d.scatter(w3d.sphere({ segments: 64 }), t, { count: 400 }).type).toBe('instances');
    w3d.config({ allowHeavy: false });
  });
});

describe('generators', () => {
  it('tree, rock and building are deterministic by seed and light', () => {
    for (const type of ['oak', 'pine', 'palm', 'shrub', 'birch']) {
      const a = treeMesh(type, 5, 3), b = treeMesh(type, 5, 3), c = treeMesh(type, 5, 4);
      expect(a.positions).toEqual(b.positions);
      expect(a.positions).not.toEqual(c.positions);
      expect(a.indices.length / 3, type).toBeLessThan(900);
      expect(a.colors).toHaveLength(a.positions.length);
      const ys = a.positions.filter((_, i) => i % 3 === 1);
      expect(Math.min(...ys)).toBeGreaterThan(-0.2);          // pivot at the base
      expect(Math.max(...ys)).toBeGreaterThan(5 * 0.6);
    }
    expect(rockMesh(1, 1, 2, 0.4).positions).toEqual(rockMesh(1, 1, 2, 0.4).positions);
    expect(volume(rockMesh(3, 2, 2, 0.4))).toBeGreaterThan(0);
    const opts = { width: 6, depth: 5, floors: 3, floorHeight: 3, seed: 2, roof: 'gable' as const, wall: '#cccccc', windowColor: '#223344', roofColor: '#884422' };
    expect(buildingMesh(opts).positions).toEqual(buildingMesh(opts).positions);
  });
  it('tree has a light mesh mode and the editable Foliage mode', () => {
    const low = w3d.tree({ type: 'pine', height: 4, seed: 2 });
    expect(low.type).toBe('compound');
    const high = w3d.tree({ type: 'oak', detail: 'high', height: 4 });
    expect(high.type).toBe('foliage');
    expect(high.obj.geometry).toMatchObject({ species: 0, height: 4, seed: 1 });
    expect(() => w3d.tree({ type: 'baoba' })).toThrow(/type/);
  });
  it('building has the requested footprint and height, standing on the ground', () => {
    const b = w3d.building({ width: 8, depth: 6, floors: 4, floorHeight: 3, roof: 'flat' }).bbox();
    expect(b.min[1]).toBeCloseTo(0, 3);
    expect(b.max[1]).toBeCloseTo(12.3, 2);          // 4 floors × 3 + roof slab
    expect(b.size[0]).toBeCloseTo(8.3, 1); expect(b.size[2]).toBeCloseTo(6.3, 1);
    const g = w3d.building({ width: 6, depth: 6, floors: 1, roof: 'gable' }).bbox();
    expect(g.max[1]).toBeGreaterThan(3.5);          // gable rises above the wall
  });
  it('grass stays inside its area and follows a terrain when asked', () => {
    const g = w3d.grass({ count: 300, area: 4, seed: 2, height: 0.3 }).bbox();
    expect(g.size[0]).toBeLessThan(4.6); expect(g.min[1]).toBeCloseTo(0, 3);
    const t = w3d.terrain({ seed: 6, segments: 24, size: 30, height: 6 });
    const on = w3d.grass({ count: 200, area: 6, on: t, pos: [3, 0, 3] });
    const y = w3d.heightAt(t, 3, 3);
    expect(Math.abs(on.bbox().center[1] - y)).toBeLessThan(2);
    expect(() => w3d.grass({ on: w3d.box() })).toThrow(/terreno/);
  });
  it('city builds a grouped block grid by seed and explains impossible layouts', () => {
    const c = w3d.city({ size: 100, blocks: 3, seed: 4, maxFloors: 10 });
    expect(c.obj.isGroup).toBe(true);
    const members = c.children;
    expect(members.length).toBeGreaterThan(5);
    expect(members.length).toBeLessThanOrEqual(3 * 3 * 4 + 2);
    const names = (h: any) => h.children.map((m: any) => `${m.name}@${m.pos.join(',')}`);
    const first = names(c);
    w3d.clear();
    expect(names(w3d.city({ size: 100, blocks: 3, seed: 4, maxFloors: 10 }))).toEqual(first);
    expect(() => w3d.city({ size: 20, blocks: 10 })).toThrow(/não sobra espaço/);
    void meshOf;
  });
});
