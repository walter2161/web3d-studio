import { describe, it, expect, beforeEach } from 'vitest';
import { fresh, meshOf, volume } from './helpers';
import { polygonize, fieldAt } from '../marching';

let w3d: any;
beforeEach(() => { w3d = fresh(); });
const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b), `${a} ≈ ${b}`).toBeLessThan(tol);

describe('booleans (three-bvh-csg)', () => {
  it('subtract removes the overlapping volume and deletes the operands', async () => {
    const a = w3d.box({ name: 'A', size: 2 }), b = w3d.box({ name: 'B', size: 2, pos: [1, 1, 1] });
    const r = await w3d.subtract(a, b);
    near(volume(meshOf(r)), 8 - 1, 1e-3);
    expect(w3d.list().map((o: any) => o.name)).toEqual(['A']);
    expect(r.type).toBe('compound');
  });
  it('union adds, intersect keeps the common part, keep preserves operands', async () => {
    const u = await w3d.union(w3d.box({ size: 2 }), w3d.box({ size: 2, pos: [1, 1, 1] }), { name: 'U' });
    near(volume(meshOf(u)), 15, 1e-3);
    const a = w3d.box({ size: 2, pos: [10, 0, 0] }), b = w3d.box({ size: 2, pos: [11, 1, 1] });
    const i = await w3d.intersect(a, b, { keep: true, name: 'I' });
    near(volume(meshOf(i)), 1, 1e-3);
    expect(a.exists && b.exists).toBe(true);
    // The result sits where A was.
    expect(i.pos).toEqual([10, 0, 0]);
    near(i.bbox().min[0], 10, 1e-3);
  });
  it('respects rotation and scale of the operands and accepts several cutters', async () => {
    const plate = w3d.box({ width: 4, height: 0.5, depth: 4 });
    const holes = [w3d.cylinder({ radius: 0.5, height: 2, pos: [-1, 0, 0], radialSegments: 64 }), w3d.cylinder({ radius: 0.25, height: 2, pos: [1, 0, 0], scale: [2, 1, 2], radialSegments: 64 })];
    const r = await w3d.subtract(plate, holes);
    near(volume(meshOf(r)), 8 - 2 * Math.PI * 0.25 * 0.5, 0.01);
  });
  it('explains empty results and bad operands', async () => {
    await expect(w3d.intersect(w3d.box(), w3d.box({ pos: [5, 0, 0] }))).rejects.toThrow(/vazio/);
    const a = w3d.box();
    await expect(w3d.union(a, a)).rejects.toThrow(/mesmo objeto/);
    await expect(w3d.union(a, w3d.light('omni'))).rejects.toThrow(/não é um sólido/);
  });
});

describe('extrude, lathe, sweep, loft, skinTube', () => {
  it('extrude makes a prism of area × depth, and holes are removed', () => {
    const solid = w3d.extrude(w3d.shape.rect(2, 3), { depth: 0.5 });
    near(volume(meshOf(solid)), 3, 1e-3);
    const holed = w3d.extrude({ points: w3d.shape.rect(2, 3), holes: [w3d.shape.rect(1, 1)] }, { depth: 0.5 });
    near(volume(meshOf(holed)), 2.5, 1e-3);
    const b = holed.bbox();
    near(b.min[1], 0, 1e-6); near(b.max[1], 0.5, 1e-6);   // rises along +Y from the ground
    near(b.size[0], 2, 1e-6); near(b.size[2], 3, 1e-6);   // drawn on XZ
  });
  it('extrude keeps [x, z] where it was drawn', () => {
    const e = w3d.extrude([[0, 0], [1, 0], [1, 4], [0, 4]], { depth: 1 });
    const b = e.bbox();
    near(b.min[2], 0, 1e-6); near(b.max[2], 4, 1e-6);
    expect(volume(meshOf(e))).toBeGreaterThan(0);
  });
  it('bevel keeps the outline and adds thickness', () => {
    const e = w3d.extrude(w3d.shape.rect(2, 2), { depth: 1, bevel: { size: 0.1, thickness: 0.1 } });
    const b = e.bbox();
    near(b.size[0], 2, 1e-3); near(b.min[1], 0, 1e-3); near(b.size[1], 1.2, 1e-3);
  });
  it('rejects bad shapes', () => {
    expect(() => w3d.extrude([[0, 0], [1, 1]])).toThrow(/pelo menos 3 pontos/);
    expect(() => w3d.extrude([[0, 0], [1, 0], [0, 'a']])).toThrow(/\[x, z\]/);
  });
  it('lathe revolves a profile: a rectangle becomes a cylinder', () => {
    const c = w3d.lathe([[0, 0], [1, 0], [1, 2], [0, 2]], { segments: 96 });
    near(volume(meshOf(c)), Math.PI * 2, 0.02);
    const reversed = w3d.lathe([[0, 2], [1, 2], [1, 0], [0, 0]], { segments: 96 });
    near(volume(meshOf(reversed)), Math.PI * 2, 0.02); // profile direction does not matter
    expect(() => w3d.lathe([[-1, 0], [1, 1]])).toThrow(/negativo/);
  });
  it('sweep carries a profile along a path with caps', () => {
    const s = w3d.sweep(w3d.shape.rect(1, 1), [[0, 0, 0], [0, 3, 0]], { smooth: false });
    near(volume(meshOf(s)), 3, 1e-3);
    const r = w3d.sweep(0.5, [[0, 0, 0], [4, 0, 0]], { smooth: false });
    near(volume(meshOf(r)), Math.PI * 0.25 * 4, 0.12);
    const taper = w3d.sweep(w3d.shape.rect(1, 1), [[0, 0, 0], [0, 3, 0]], { smooth: false, scaleEnd: 0.001 });
    near(volume(meshOf(taper)), 1, 0.01); // a pyramid: base × height / 3
  });
  it('loft blends between sections along the curve', () => {
    const l = w3d.loft([w3d.shape.rect(2, 2), w3d.shape.rect(1, 1)], [[0, 0, 0], [0, 1, 0], [0, 2, 0]], { smooth: false, segments: 2 });
    const b = l.bbox();
    near(b.size[1], 2, 1e-3);
    const v = volume(meshOf(l));
    expect(v).toBeGreaterThan(2);  // more than the thin end extruded
    expect(v).toBeLessThan(8);     // less than the thick end extruded
    expect(() => w3d.loft([w3d.shape.circle(1)], [[0, 0, 0], [0, 1, 0]])).toThrow(/pelo menos 2 perfis/);
  });
  it('skinTube follows points with a radius per point', () => {
    const t = w3d.skinTube([[0, 0, 0], [0, 2, 0], [0, 4, 0]], [0.5, 0.5, 0.5], { caps: 'flat', radialSegments: 48 });
    near(volume(meshOf(t)), Math.PI * 0.25 * 4, 0.03);
    const taper = w3d.skinTube([[0, 0, 0], [1, 1, 0], [2, 1, 1]], [0.4, 0.2, 0.05]);
    expect(volume(meshOf(taper))).toBeGreaterThan(0);
    expect(() => w3d.skinTube([[0, 0, 0], [1, 0, 0]], [0.1])).toThrow(/2 valores/);
  });
});

describe('SDF and metaballs (marching cubes)', () => {
  it('a sphere field polygonizes to a sphere facing outwards', () => {
    const spec = { kind: 'sdf' as const, shapes: [{ t: 'sphere' as const, c: [0, 0, 0], r: 1 }], smooth: 0, threshold: 0, mirror: [false, false, false] as [boolean, boolean, boolean] };
    expect(fieldAt(spec, 0, 0, 0)).toBeCloseTo(-1);
    expect(fieldAt(spec, 2, 0, 0)).toBeCloseTo(1);
    const r = polygonize({ spec, min: [-1.2, -1.2, -1.2], max: [1.2, 1.2, 1.2], dims: [48, 48, 48] });
    near(volume({ positions: Array.from(r.positions), indices: Array.from(r.indices) }), (4 / 3) * Math.PI, 0.05);
    // Welded: every vertex is shared by several triangles.
    expect(r.indices.length / 3).toBeGreaterThan(r.positions.length / 3);
  });
  it('builds through the public API, with smooth union, subtraction and mirror', async () => {
    const apart = await w3d.sdf({ smooth: 0, resolution: 40 }).sphere([-1.5, 0, 0], 1).sphere([1.5, 0, 0], 1).build();
    near(volume(meshOf(apart)), 2 * (4 / 3) * Math.PI, 0.25);
    const fused = await w3d.sdf({ smooth: 0.8, resolution: 40 }).sphere([-0.8, 0, 0], 1).sphere([0.8, 0, 0], 1).build();
    const hard = await w3d.sdf({ smooth: 0, resolution: 40 }).sphere([-0.8, 0, 0], 1).sphere([0.8, 0, 0], 1).build();
    expect(volume(meshOf(fused))).toBeGreaterThan(volume(meshOf(hard))); // smooth union fills the waist
    const cut = await w3d.sdf({ smooth: 0, resolution: 40 }).box([0, 0, 0], 2).sphere([1, 1, 1], 1, { subtract: true }).build();
    near(volume(meshOf(cut)), 8 - (4 / 3) * Math.PI / 8, 0.3);
    const mirrored = await w3d.sdf({ resolution: 32, mirror: 'x' }).capsule([0.5, 0, 0], [1.5, 1, 0], [0.3, 0.15]).build();
    const b = mirrored.bbox();
    near(b.min[0], -b.max[0], 1e-3);
  });
  it('validates SDF input', async () => {
    expect(() => w3d.sdf({ resolution: 4 })).toThrow(/resolution/);
    expect(() => w3d.sdf({ mirror: 'w' })).toThrow(/mirror/);
    expect(() => w3d.sdf().sphere([0, 0, 0], -1)).toThrow(/radius/);
    expect(() => w3d.sdf().sphere([0, 0, 0], 1, { subtract: true })).toThrow(/primeira forma/);
    await expect(w3d.sdf().build()).rejects.toThrow(/ao menos uma forma/);
  });
  it('metaballs merge when close and are deterministic', async () => {
    const one = await w3d.metaballs([{ pos: [0, 0, 0], radius: 1 }], { resolution: 40 });
    near(volume(meshOf(one)), (4 / 3) * Math.PI, 0.3); // threshold 1 → surface at the ball radius
    const two = await w3d.metaballs([{ pos: [-0.9, 0, 0], radius: 1 }, { pos: [0.9, 0, 0], radius: 1 }], { resolution: 40 });
    expect(volume(meshOf(two))).toBeGreaterThan(2 * volume(meshOf(one))); // fields add up between them
    const again = await w3d.metaballs([{ pos: [-0.9, 0, 0], radius: 1 }, { pos: [0.9, 0, 0], radius: 1 }], { resolution: 40 });
    expect(again.obj.geometry.positions).toEqual(two.obj.geometry.positions);
    await expect(w3d.metaballs([])).rejects.toThrow(/lista de bolas/);
  });
  it('refuses resolutions that would freeze the browser unless allowed', async () => {
    const s = w3d.sdf({ resolution: 256 }).box([0, 0, 0], 2);
    await expect(s.build()).rejects.toThrow(/milhões de células/);
  });
});
