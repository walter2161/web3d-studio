import { describe, it, expect, beforeEach } from 'vitest';
import { fresh, host, meshOf, volume } from './helpers';
import * as ops from '../meshops';
import { geometryToMesh, buildBaseGeometry } from '../geom';

let w3d: any;
beforeEach(() => { w3d = fresh(); });
const close = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('primitives', () => {
  it('creates scene records of the interface types, with degrees converted and units kept', () => {
    const b = w3d.box({ name: 'Mesa', width: 2, height: 1, depth: 3, pos: [1, 2, 3], rot: [0, 90, 0], scale: 2 });
    const o = host().getObjects().length ? host().getObjects()[0] : b.obj;
    expect(b.obj).toMatchObject({ type: 'box', name: 'Mesa', position: [1, 2, 3], scale: [2, 2, 2] });
    close(b.obj.rotation[1], Math.PI / 2);
    expect(b.obj.geometry).toMatchObject({ width: 2, height: 1, depth: 3 });
    expect(b.rot).toEqual([0, 90, 0]);
    expect(o).toBeTruthy();
  });

  it('every primitive of the request exists and produces geometry', () => {
    const names = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'tube', 'pyramid', 'geosphere', 'capsule', 'chamferBox', 'chamferCyl'];
    for (const n of names) {
      const h = w3d[n]();
      expect(h.info().polygons, n).toBeGreaterThan(0);
    }
    const t = w3d.text({ text: 'Oi', extrude: 0.2 });
    expect(t.type).toBe('text');
    expect(t.obj.geometry.extrudeAmount).toBe(0.2);
  });

  it('names are unique and 3ds-style', () => {
    expect(w3d.box().name).toBe('Box001');
    expect(w3d.box().name).toBe('Box002');
    expect(w3d.box({ name: 'A' }).name).toBe('A');
    expect(w3d.box({ name: 'A' }).name).toBe('A_2');
  });

  it('rejects bad parameters with a clear message', () => {
    expect(() => w3d.box({ width: -1 })).toThrow(/"width" deve ser ≥/);
    expect(() => w3d.box({ width: 'dois' })).toThrow(/"width" deve ser um número/);
    expect(() => w3d.box({ widht: 2 })).toThrow(/Você quis dizer "width"/);
    expect(() => w3d.sphere({ pos: [1, 2] })).toThrow(/"pos" deve ser \[x, y, z\]/);
    expect(() => w3d.sphere({ widthSegments: 2.5 })).toThrow(/inteiro/);
    expect(() => w3d.box({ scale: 0 })).toThrow(/scale/);
    expect(() => w3d.box({ material: { colour: 'red' } })).toThrow(/parâmetro desconhecido "colour"/);
    expect(() => w3d.box({ material: { metalness: 2 } })).toThrow(/metalness/);
    expect(() => w3d.text({ text: 'x', font: 'NaoExiste' })).toThrow(/fonte/);
    expect(() => w3d.box({ parent: 'Fantasma' })).toThrow(/não encontrado/);
  });
});

describe('handle', () => {
  it('move / rotate / scale are relative and chainable; the *To variants are absolute', () => {
    const b = w3d.box().move(1, 0, 0).move([0, 2, 0]).rotate(0, 45, 0).rotate(0, 45, 0).scale(2).scale(1, 3, 1);
    expect(b.pos).toEqual([1, 2, 0]);
    expect(b.rot).toEqual([0, 90, 0]);
    expect(b.size).toEqual([2, 6, 2]);
    b.moveTo(5, 5, 5).rotateTo(10, 0, 0).scaleTo(1);
    expect(b.pos).toEqual([5, 5, 5]);
    expect(b.rot).toEqual([10, 0, 0]);
    expect(b.size).toEqual([1, 1, 1]);
  });

  it('children follow their parent when it moves and rotates', () => {
    const p = w3d.box();
    const c = w3d.sphere({ pos: [2, 0, 0], parent: p });
    expect(c.obj.parentId).toBe(p.id);
    p.move(0, 3, 0);
    expect(c.pos).toEqual([2, 3, 0]);
    p.rotate(0, 90, 0);
    close(c.pos[0], 0); close(c.pos[1], 3); close(c.pos[2], -2);
    c.parent(null);
    p.move(10, 0, 0);
    close(c.pos[0], 0);
  });

  it('refuses circular parenting', () => {
    const a = w3d.box(), b = w3d.box({ parent: a });
    expect(() => a.parent(b)).toThrow(/circular/);
    expect(() => a.parent(a)).toThrow(/dele mesmo/);
  });

  it('set changes parameters and rejects unknown ones', () => {
    const b = w3d.box().set({ width: 4, name: 'Novo', color: '#ff0000', visible: false });
    expect(b.obj.geometry.width).toBe(4);
    expect(b.obj).toMatchObject({ name: 'Novo', color: '#ff0000', visible: false });
    expect(() => b.set({ raio: 2 })).toThrow(/não é um parâmetro de box/);
  });

  it('clone copies the object and its children; mirror reflects across a plane', () => {
    const p = w3d.box({ pos: [1, 0, 0] });
    w3d.sphere({ pos: [1, 1, 0], parent: p });
    const c = p.clone({ offset: [0, 0, 5] });
    expect(host().getObjects().length || w3d.list().length).toBe(4);
    expect(c.pos).toEqual([1, 0, 5]);
    expect(c.children[0].pos).toEqual([1, 1, 5]);
    const m = p.mirror('x');
    expect(m.id).not.toBe(p.id);
    close(m.pos[0], -1);
    close(m.children[0].pos[0], -1);
    const m2 = w3d.box({ pos: [3, 0, 0] }).mirror('x', { at: 1, clone: false });
    close(m2.pos[0], -1);
  });

  it('array makes linear and radial copies', () => {
    const line = w3d.box().array(4, { offset: [2, 0, 0] });
    expect(line.map((h: any) => h.pos[0])).toEqual([0, 2, 4, 6]);
    const ring = w3d.box({ pos: [2, 0, 0] }).array(4, { radial: { axis: 'y' } });
    expect(ring).toHaveLength(4);
    close(ring[1].pos[0], 0); close(Math.abs(ring[1].pos[2]), 2);
    close(ring[2].pos[0], -2);
  });

  it('delete removes the object with its children and keys', () => {
    const p = w3d.box();
    const c = w3d.sphere({ parent: p });
    p.key(0);
    p.delete();
    expect(w3d.list()).toHaveLength(0);
    expect(c.exists).toBe(false);
    expect(() => c.move(1, 0, 0)).toThrow(/não existe mais/);
  });

  it('modifier adds a stack entry the Modify panel understands and validates names/params', () => {
    const b = w3d.box({ height: 3, heightSegments: 8 }).modifier('Bend', { angle: 90, axis: 'y' }).modifier('turbosmooth', { iterations: 2 });
    const mods = b.obj.modifiers;
    expect(mods.map((m: any) => m.type)).toEqual(['Bend', 'TurboSmooth']);
    expect(mods[0].params).toMatchObject({ angle: 90, bendAxis: 'Y' });
    expect(mods[0].active).toBe(true);
    expect(() => b.modifier('Dobrar')).toThrow(/não existe/);
    expect(() => b.modifier('Bend', { angulo: 3 })).toThrow(/desconhecido/);
    expect(() => b.modifier('TurboSmooth', { iterations: 9 })).toThrow(/no máximo 4/);
  });

  it('ground rests the object on a height', () => {
    const s = w3d.sphere({ radius: 1, pos: [0, 5, 0] }).ground();
    close(s.bbox().min[1], 0, 1e-2);
  });
});

describe('free mesh and mesh operations', () => {
  const pyramid = () => w3d.mesh({ vertices: [[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1], [0, 2, 0]], faces: [[0, 1, 2, 3], [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]] });

  it('builds a mesh from vertices and faces, readable back', () => {
    const m = pyramid();
    expect(m.type).toBe('compound');
    expect(m.vertices()).toHaveLength(5);
    expect(m.faces()).toEqual([[0, 1, 2, 3], [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0]]);
    expect(m.faceCount).toBe(6); // the quad is two triangles
    close(volume(meshOf(m)), (4 * 2) / 3);
  });

  it('validates mesh input', () => {
    expect(() => w3d.mesh({ vertices: [[0, 0, 0]], faces: [[0, 1, 2]] })).toThrow(/índice 1/);
    expect(() => w3d.mesh({ vertices: [], faces: [] })).toThrow(/vertices/);
    expect(() => w3d.mesh({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1]] })).toThrow(/3 ou mais/);
    expect(() => w3d.mesh({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], uvs: [[0, 0]] })).toThrow(/uvs/);
  });

  it('accepts uvs and per-vertex colours', () => {
    const m = w3d.mesh({ vertices: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], faces: [[0, 2, 1]], uvs: [[0, 0], [1, 0], [0, 1]], colors: ['#ff0000', [0, 1, 0], 'blue'] });
    expect(m.obj.geometry.uvs).toHaveLength(6);
    expect(m.obj.geometry.colors.slice(0, 3)).toEqual([1, 0, 0]);
  });

  it('edits vertices', () => {
    const m = pyramid().setVertex(4, [0, 5, 0]).setVertices((v: number[]) => [v[0] * 2, v[1], v[2]]);
    expect(m.vertices()[4]).toEqual([0, 5, 0]);
    expect(m.vertices()[1]).toEqual([2, 0, -1]);
    expect(() => m.setVertex(99, [0, 0, 0])).toThrow(/índice/);
    expect(() => m.setVertices([[0, 0, 0]])).toThrow(/5 vértices/);
  });

  it('Catmull-Clark on a cube gives 24 quads and 26 vertices, then 96 and 98', () => {
    const cube = ops.boxMesh([0, 0, 0], [2, 2, 2]);
    const s1 = ops.catmullClark(cube, 1);
    expect(s1.polys).toHaveLength(24);
    expect(s1.positions.length / 3).toBe(26);
    const s2 = ops.catmullClark(cube, 2);
    expect(s2.polys).toHaveLength(96);
    expect(s2.positions.length / 3).toBe(98);
    // Corner of a 2-unit cube moves to (5/9)·corner after one step.
    const corner = [0, 1, 2].map((k) => Math.abs(s1.positions[k]));
    corner.forEach((c) => close(c, 5 / 9, 1e-6));
    // Subdivision shrinks towards a sphere and keeps faces pointing outwards.
    expect(volume(s2)).toBeGreaterThan(0);
    expect(volume(s2)).toBeLessThan(8);
  });

  it('handle.subdivide converts a primitive into a mesh', () => {
    const b = w3d.box().subdivide(2);
    expect(b.type).toBe('compound');
    expect(b.faceCount).toBe(96 * 2);
  });

  it('builders produce outward-facing closed meshes', () => {
    expect(volume(ops.boxMesh([0, 0, 0], [1, 2, 3]))).toBeCloseTo(6, 6);
    const sphere = ops.ellipsoidMesh([0, 0, 0], [1, 1, 1], 48, 32);
    close(volume(sphere), (4 / 3) * Math.PI, 0.03);
    const tube = ops.tubeMesh([[0, 0, 0], [0, 1, 0], [0, 2, 0]], [0.5, 0.5, 0.5], 48, 'flat');
    close(volume(tube), Math.PI * 0.25 * 2, 0.02);
    expect(volume(ops.tubeMesh([[0, 0, 0], [1, 1, 0], [2, 1, 1]], [0.3, 0.2, 0.1], 12, 'round'))).toBeGreaterThan(0);
  });

  it('smooth pulls a spike back, noise is seeded, and deformers keep vertex count', () => {
    const base = geometryToMesh(buildBaseGeometry({ type: 'sphere', geometry: { radius: 1, widthSegments: 16, heightSegments: 12 } } as any)!);
    const a = ops.noise(base, { strength: 0.2, seed: 5 }), b = ops.noise(base, { strength: 0.2, seed: 5 }), c = ops.noise(base, { strength: 0.2, seed: 6 });
    expect(a.positions).toEqual(b.positions);
    expect(a.positions).not.toEqual(c.positions);
    // Pull one vertex out into a spike: smoothing must bring it back towards the surface.
    const spiked = ops.cloneMesh(base);
    const k = Math.floor(spiked.positions.length / 6) * 3;
    const len = Math.hypot(spiked.positions[k], spiked.positions[k + 1], spiked.positions[k + 2]);
    for (let a2 = 0; a2 < 3; a2++) spiked.positions[k + a2] *= 1.5 / len;
    const smoothed = ops.smooth(spiked, 3, 0.5);
    const tip = Math.hypot(smoothed.positions[k], smoothed.positions[k + 1], smoothed.positions[k + 2]);
    expect(tip).toBeLessThan(1.2);
    expect(tip).toBeGreaterThan(0.9);
    for (const m of [ops.bend(base, 90), ops.twist(base, 180), ops.taper(base, -0.5)]) expect(m.positions.length).toBe(base.positions.length);
  });

  it('twist rotates the top by the full angle and taper scales it', () => {
    const col = ops.boxMesh([0, 1, 0], [1, 2, 1]);
    const tw = ops.twist(col, 90, 'y');
    // A top corner (0.5, 2, 0.5) rotated 90° around Y.
    const top = [];
    for (let i = 0; i < tw.positions.length; i += 3) if (Math.abs(tw.positions[i + 1] - 2) < 1e-9) top.push([tw.positions[i], tw.positions[i + 2]]);
    expect(top.some(([x, z]) => Math.abs(x - 0.5) < 1e-6 && Math.abs(z + 0.5) < 1e-6)).toBe(true);
    const tp = ops.taper(col, -0.5, 'y');
    const widths = [];
    for (let i = 0; i < tp.positions.length; i += 3) if (Math.abs(tp.positions[i + 1] - 2) < 1e-9) widths.push(Math.abs(tp.positions[i]));
    widths.forEach((w) => close(w, 0.25, 1e-9));
  });

  it('bend keeps the base in place and turns the top by the angle', () => {
    const col = ops.tubeMesh([[0, 0, 0], [0, 1, 0], [0, 2, 0]], [0.01, 0.01, 0.01], 4, 'none');
    const bent = ops.bend(col, 90, 'y', 0);
    const ys = [], xs = [];
    for (let i = 0; i < bent.positions.length; i += 3) { xs.push(bent.positions[i]); ys.push(bent.positions[i + 1]); }
    // Arc of length 2 over 90°: radius 4/π; the tip ends at (R, R).
    const R = 4 / Math.PI;
    close(Math.max(...ys), R, 0.03);
    close(Math.max(...xs), R, 0.03);
  });

  it('sculpt inflates near the brush, mirrors with symmetry and leaves the rest alone', () => {
    const s = w3d.sphere({ radius: 1, widthSegments: 32, heightSegments: 24 });
    const before = s.toMesh().vertices();
    s.sculpt({ pos: [1, 0, 0], radius: 0.5, strength: 0.3, type: 'inflate', symmetry: 'x' });
    const after = s.vertices();
    let maxX = 0, minX = 0, movedFar = 0;
    after.forEach((v: number[], i: number) => {
      maxX = Math.max(maxX, v[0]); minX = Math.min(minX, v[0]);
      if (Math.abs(before[i][0]) < 0.5 && Math.hypot(v[0] - before[i][0], v[1] - before[i][1], v[2] - before[i][2]) > 1e-9) movedFar++;
    });
    close(maxX, 1.3, 0.02);
    close(minX, -1.3, 0.02);
    expect(movedFar).toBe(0);
    expect(() => s.sculpt({ pos: [0, 0, 0], radius: 0, type: 'inflate' })).toThrow(/radius/);
    expect(() => s.sculpt({ pos: [0, 0, 0], radius: 1, type: 'derreter' })).toThrow(/type/);
  });

  it('sculpt grab, smooth and crease move the surface the expected way', () => {
    const mk = () => w3d.sphere({ radius: 1, widthSegments: 32, heightSegments: 24 });
    const top = (h: any) => Math.max(...h.vertices().map((v: number[]) => v[1]));
    const g = mk().sculpt({ pos: [0, 1, 0], radius: 0.6, strength: 0.5, type: 'grab', dir: [0, 1, 0] });
    close(top(g), 1.5, 0.02);
    const c = mk().sculpt({ pos: [0, 1, 0], radius: 0.6, strength: 0.2, type: 'crease' });
    expect(top(c)).toBeLessThan(1);
    const spike = mk().sculpt({ pos: [0, 1, 0], radius: 0.3, strength: 0.6, type: 'grab', dir: [0, 1, 0] });
    const peak = top(spike);
    spike.sculpt({ pos: [0, 1.3, 0], radius: 0.8, strength: 1, type: 'smooth' });
    expect(top(spike)).toBeLessThan(peak);
  });
});
