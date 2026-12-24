import { describe, it, expect, beforeEach } from 'vitest';
import { fresh, host, run } from './helpers';
import { EXAMPLES } from '../examples';
import { cyclePose, chainPoints } from '../character';

let w3d: any;
beforeEach(() => { w3d = fresh(); });

describe('scene commands', () => {
  it('get / find / list', () => {
    w3d.box({ name: 'Mesa' }); w3d.box({ name: 'Mesa2' }); const s = w3d.sphere({ name: 'Bola' });
    expect(w3d.get('Bola').id).toBe(s.id);
    expect(() => w3d.get('Nada')).toThrow(/não encontrado/);
    expect(w3d.find('mesa*').map((h: any) => h.name)).toEqual(['Mesa', 'Mesa2']);
    expect(w3d.find({ type: 'sphere' })).toHaveLength(1);
    expect(w3d.find((i: any) => i.polygons === 12)).toHaveLength(2);
    expect(w3d.find('xyz')).toEqual([]);
    expect(w3d.list()).toEqual([{ name: 'Mesa', type: 'box', parent: null, visible: true }, { name: 'Mesa2', type: 'box', parent: null, visible: true }, { name: 'Bola', type: 'sphere', parent: null, visible: true }]);
  });
  it('select drives the interface selection', () => {
    const a = w3d.box(), b = w3d.sphere();
    w3d.select([a, b]);
    expect(w3d.select().map((h: any) => h.id)).toEqual([a.id, b.id]);
    w3d.select(null);
    expect(w3d.select()).toEqual([]);
  });
  it('group moves, rotates, clones and deletes its members together; ungroup releases them', () => {
    const a = w3d.box({ pos: [-1, 0, 0] }), b = w3d.box({ pos: [1, 0, 0] });
    const g = w3d.group([a, b], 'Par');
    expect(g.obj.isGroup).toBe(true);
    expect(a.obj.groupId).toBe(g.id);
    g.move(0, 2, 0);
    expect(a.pos).toEqual([-1, 2, 0]); expect(b.pos).toEqual([1, 2, 0]);
    g.rotate(0, 90, 0); // about the centre (0, 2, 0)
    expect(Math.abs(a.pos[0])).toBeLessThan(1e-4); expect(Math.abs(Math.abs(a.pos[2]) - 1)).toBeLessThan(1e-4);
    const copy = g.clone();
    expect(copy.children).toHaveLength(2);
    expect(() => w3d.group([a, w3d.cone()])).toThrow(/já pertence/);
    const released = w3d.ungroup(copy);
    expect(released).toHaveLength(2);
    g.delete();
    expect(w3d.list().map((o: any) => o.type)).toEqual(['box', 'box', 'cone']);
  });
  it('delete and clear', () => {
    w3d.box(); w3d.box(); const s = w3d.sphere(); s.key(0);
    w3d.delete(w3d.find({ type: 'box' }));
    expect(w3d.list()).toHaveLength(1);
    w3d.clear();
    expect(w3d.list()).toHaveLength(0);
    expect(host().getTracks?.() ?? []).toHaveLength(0);
  });
  it('lights: omni, spot, direct, hemi with the editable light data', () => {
    const o = w3d.light('omni', { pos: [1, 2, 3], intensity: 2, color: '#ff8800' });
    expect(o.obj).toMatchObject({ type: 'light_omni', position: [1, 2, 3], color: '#ff8800' });
    expect(o.obj.lightData.intensity).toBe(2);
    const s = w3d.light('spot', { pos: [0, 5, 0], target: [1, 0, 1], hotspot: 20, falloff: 40 });
    expect(s.obj.lightData).toMatchObject({ hotspot: 20, falloff: 40 });
    const target = w3d.get(s.name + '.Target');
    expect(target.pos).toEqual([1, 0, 1]);
    expect(s.obj.lightData.targetObjectId).toBe(target.id);
    expect(w3d.light('direct').type).toBe('light_direct');
    const h = w3d.light('hemi', { skyColor: '#aaccff', groundColor: '#332211' });
    expect(h.obj).toMatchObject({ type: 'light_skylight' });
    expect(h.obj.lightData).toMatchObject({ skyColor: '#aaccff', groundColor: '#332211', castShadow: false });
    expect(() => w3d.light('laser')).toThrow(/tipo/);
    expect(() => w3d.light('omni', { target: [0, 0, 0] })).toThrow(/target/);
    s.delete();
    expect(target.exists).toBe(false); // the target goes with its light
  });
  it('camera aims at its target and can be edited', () => {
    const c = w3d.camera({ pos: [0, 0, 10], target: [0, 0, 0], fov: 35 });
    expect(c.type).toBe('camera_target');
    expect(c.obj.cameraData.fov).toBe(35);
    expect(c.rot.map((n: number) => Math.round(n))).toEqual([0, 0, 0]); // looking down -Z
    const side = w3d.camera({ pos: [10, 0, 0], target: [0, 0, 0] });
    expect(Math.round(side.rot[1])).toBe(90);
    c.set({ fov: 60 });
    expect(c.obj.cameraData.fov).toBe(60);
  });
  it('view switches the active viewport and validates the name', () => {
    w3d.view('top');
    expect(host().getActiveViewport()).toBe('top');
    expect(() => w3d.view('cima')).toThrow(/vista/);
  });
  it('undo and redo from a script split it into separate steps', async () => {
    const r = await w3d.run('w3d.box({ name: "A" }); await w3d.undo(); const afterUndo = w3d.list().length; await w3d.redo(); w3d.sphere({ name: "B" }); return { afterUndo, end: w3d.list().map(o => o.name) }');
    expect(r.error).toBeUndefined();
    expect(r.result).toEqual({ afterUndo: 0, end: ['A', 'B'] });
    host().undo();
    expect(host().getObjects().map((o) => o.name)).toEqual(['A']);
  });
  it('save / load round-trips the scene, keyframes included, and load never runs code', () => {
    const b = w3d.box({ name: 'Mesa', pos: [1, 2, 3], material: { color: 'red', texture: 'wood' } }).modifier('Twist', { angle: 30 });
    w3d.sphere({ parent: b }); b.key(0).key(20, { pos: [5, 2, 3] });
    const saved = w3d.save();
    expect(JSON.parse(JSON.stringify(saved))).toEqual(saved); // plain data
    expect(saved.objects.every((o: any) => !('ref' in o))).toBe(true);
    w3d.clear();
    const loaded = w3d.load(JSON.stringify(saved));
    expect(loaded).toHaveLength(2);
    const again = w3d.save();
    expect(again.objects).toEqual(saved.objects);
    expect(again.animationTracks).toEqual(saved.animationTracks);
    (globalThis as any).__pwned = false;
    w3d.load({ objects: [{ id: 'x', type: 'box', name: 'X', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#fff', script: 'globalThis.__pwned = true', onLoad: 'globalThis.__pwned = true' }], script: 'globalThis.__pwned = true' });
    expect((globalThis as any).__pwned).toBe(false);
    expect(() => w3d.load('{nao json')).toThrow(/JSON/);
    expect(() => w3d.load({ foo: 1 })).toThrow(/objects/);
    expect(() => w3d.load({ objects: [{ nome: 'x' }] })).toThrow(/objects\[0\]/);
  });
  it('exportJSON and exportGLB', async () => {
    const b = w3d.box({ name: 'Caixa', material: 'red' }); w3d.sphere({ name: 'Bola', parent: b }); w3d.cone({ name: 'Fora' });
    const all = JSON.parse(w3d.exportJSON());
    expect(all.objects.map((o: any) => o.name)).toEqual(['Caixa', 'Bola', 'Fora']);
    expect(JSON.parse(w3d.exportJSON(b)).objects.map((o: any) => o.name)).toEqual(['Caixa', 'Bola']); // with children
    const glb = await w3d.exportGLB();
    expect(new TextDecoder().decode(new Uint8Array(glb, 0, 4))).toBe('glTF');
    const jsonLen = new DataView(glb).getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen)));
    expect(gltf.nodes.map((n: any) => n.name).sort()).toEqual(['Bola', 'Caixa', 'Fora']);
    expect(gltf.materials[0].pbrMetallicRoughness.baseColorFactor.slice(0, 3).map((v: number) => Math.round(v * 100) / 100)).toEqual([0.78, 0.04, 0.04]);
    w3d.clear();
    await expect(w3d.exportGLB()).rejects.toThrow(/nada para exportar/);
  });
  it('inspect describes names, types, boxes, polygons, materials and hierarchy as JSON', () => {
    const b = w3d.box({ name: 'Base', width: 2, height: 1, depth: 4, pos: [0, 0.5, 0], material: { color: '#ff0000', metalness: 0.3 } });
    w3d.sphere({ name: 'Topo', radius: 0.5, pos: [0, 1.5, 0], parent: b });
    w3d.light('omni', { name: 'Luz' });
    const i = w3d.inspect();
    expect(JSON.parse(JSON.stringify(i))).toEqual(i);
    const base = i.objects.find((o: any) => o.name === 'Base');
    expect(base).toMatchObject({ type: 'box', polygons: 12, parent: null, position: [0, 0.5, 0], material: { color: '#ff0000', metalness: 0.3 } });
    expect(base.bbox).toMatchObject({ min: [-1, 0, -2], max: [1, 1, 2], size: [2, 1, 4] });
    expect(i.objects.find((o: any) => o.name === 'Topo').parent).toBe('Base');
    expect(i.hierarchy).toEqual([{ name: 'Base', type: 'box', children: [{ name: 'Topo', type: 'sphere' }] }, { name: 'Luz', type: 'light_omni' }]);
    expect(i.totals).toMatchObject({ objects: 3, lights: 1, cameras: 0 });
    expect(i.totals.polygons).toBe(12 + i.objects.find((o: any) => o.name === 'Topo').polygons);
    expect(i.bbox.min).toEqual([-1, 0, -2]);
    expect(i.bbox.max[1]).toBeCloseTo(2, 3);
  });
  it('stats counts polygons and objects; snapshot explains it needs the viewport', async () => {
    w3d.box(); w3d.box();
    const s = await w3d.stats();
    expect(s).toMatchObject({ polygons: 24, objects: 2 });
    await expect(w3d.snapshot()).rejects.toThrow(/viewport/);
    await expect(w3d.snapshot({ width: 5 })).rejects.toThrow(/width/);
  });
  it('warns before the scene gets heavy', async () => {
    const r = await w3d.run('for (let i = 0; i < 1600; i++) w3d.box({ pos: [i, 0, 0] })');
    expect(r.ok).toBe(true);
    expect(r.logs.some((l: any) => l.level === 'warn' && /Cena pesada/.test(l.text))).toBe(true);
    const heavy = await w3d.run('w3d.sphere({ segments: 512 }).subdivide(3)');
    expect(heavy.ok).toBe(false);
    expect(heavy.error).toMatch(/muito pesada/);
  });
});

describe('animation keys', () => {
  it('key writes to the interface timeline tracks, replacing keys on the same frame', () => {
    const b = w3d.box({ name: 'Movel' });
    w3d.key(b, 0); w3d.key(b, 50, { pos: [4, 0, 0], rot: [0, 180, 0], scale: 2 }); w3d.key(b, 50, { pos: [6, 0, 0] });
    const tracks = host().getTracks().length ? host().getTracks() : w3d.save().animationTracks;
    expect(tracks).toHaveLength(1);
    const t = tracks[0];
    expect(t).toMatchObject({ objectId: b.id, objectName: 'Movel' });
    expect(t.keyframes.map((k: any) => k.frame)).toEqual([0, 50]);
    expect(t.keyframes[1].position).toEqual([6, 0, 0]);
    expect(t.keyframes[0].outTangent[0]).toBeCloseTo(2, 6); // a third of the way: straight motion
    expect(() => b.key(-1)).toThrow(/frame/);
    expect(() => b.key(1.5)).toThrow(/inteiro/);
  });
});

describe('characters', () => {
  it('humanoid, robot and creature stand on the ground at the requested height, as a linked hierarchy', () => {
    for (const [type, h] of [['humanoid', 1.8], ['robot', 2], ['creature', 1]] as const) {
      w3d.clear();
      const c = w3d.character({ type, height: h, pos: [3, 0, -2] });
      const box = w3d.group(c.parts()).bbox();
      expect(Math.abs(box.min[1]), type).toBeLessThan(0.06 * h);
      if (type !== 'creature') { expect(box.max[1]).toBeGreaterThan(h * 0.9); expect(box.max[1]).toBeLessThan(h * 1.12); }
      expect(Math.abs(box.center[0] - 3)).toBeLessThan(0.05);
      const tree = w3d.inspect().hierarchy.filter((n: any) => n.type !== 'group');
      void tree;
      expect(c.joints().length).toBeGreaterThan(10);
      for (const p of c.parts()) if (p.id !== c.id) expect(p.obj.parentId).toBeTruthy();
    }
  });
  it('posing a joint carries its children and resetPose restores them', () => {
    const c = w3d.character({ type: 'humanoid', height: 1.8 });
    const hand = c.joint('hand.L'), shoulder = c.joint('upperArm.L');
    const rest = hand.pos;
    expect(rest[1]).toBeLessThan(shoulder.pos[1]); // arm hangs down
    c.pose('upperArm.L', [0, 0, 90]); // raise sideways
    expect(Math.abs(hand.pos[1] - shoulder.pos[1])).toBeLessThan(0.02);
    expect(hand.pos[0]).toBeGreaterThan(shoulder.pos[0] + 0.4);
    expect(shoulder.pos).toEqual(c.joint('upperArm.L').pos); // the joint itself stays put
    expect(c.getPose()['upperArm.L']).toEqual([0, 0, 90]);
    c.resetPose();
    hand.pos.forEach((v: number, i: number) => expect(v).toBeCloseTo(rest[i], 4));
    expect(() => c.pose('cauda', [0, 0, 0])).toThrow(/não existe/);
    expect(() => c.pose('head', [0, 0])).toThrow(/rotação/);
  });
  it('moving and scaling the character moves every part; proportions change limb length', () => {
    const c = w3d.character({ height: 1.8 });
    const head = c.joint('head').pos;
    c.move(5, 0, 0);
    expect(c.joint('head').pos[0]).toBeCloseTo(head[0] + 5, 4);
    const tall = w3d.character({ height: 1.8, proportions: { legs: 1.3 }, pos: [10, 0, 0] });
    expect(tall.pos[1]).toBeGreaterThan(c.pos[1]);
    expect(() => w3d.character({ proportions: { legs: 9 } })).toThrow(/legs/);
    expect(() => w3d.character({ type: 'dragao' })).toThrow(/type/);
  });
  it('w3d.rig recovers the character from any part or name', () => {
    const c = w3d.character({ name: 'Heroi' });
    expect(w3d.rig('Heroi').id).toBe(c.id);
    expect(w3d.rig(c.joint('foot.R')).id).toBe(c.id);
    expect(() => w3d.rig(w3d.box())).toThrow(/não faz parte/);
  });
  it('objects linked to a part follow poses and animation', () => {
    const c = w3d.character({ height: 1.8 });
    const hand = c.joint('hand.R');
    const sword = w3d.box({ name: 'Espada', width: 0.05, height: 0.8, depth: 0.05, pos: hand.pos, parent: hand });
    const off = sword.pos.map((v: number, i: number) => v - hand.pos[i]);
    c.pose('upperArm.R', [0, 0, -90]);
    expect(Math.hypot(...sword.pos.map((v: number, i: number) => v - hand.pos[i]))).toBeCloseTo(Math.hypot(...off), 4);
    c.animate('wave', { start: 0, end: 20 });
    const tracks = w3d.save().animationTracks;
    expect(tracks.some((t: any) => t.objectId === sword.id)).toBe(true);
  });
  it('ready-made cycles: idle, walk and wave key every part across the range', () => {
    expect(w3d.cycles()).toEqual(['idle', 'walk', 'wave']);
    const c = w3d.character({ type: 'robot' });
    c.animate('walk', { start: 10, end: 58, step: 2, travel: 1.2 });
    const tracks = w3d.save().animationTracks;
    expect(tracks).toHaveLength(c.joints().length);
    for (const t of tracks) { expect(t.keyframes[0].frame).toBe(10); expect(t.keyframes[t.keyframes.length - 1].frame).toBe(58); expect(t.keyframes).toHaveLength(25); }
    const root = tracks.find((t: any) => t.objectId === c.id);
    expect(root.keyframes[24].position[2] - root.keyframes[0].position[2]).toBeCloseTo(1.2 * 2, 2); // two 24-frame cycles
    // Legs swing in opposite phase.
    const quarter = cyclePose('humanoid', 'walk', 0.25).joints;
    expect(quarter['thigh.L'][0]).toBe(-quarter['thigh.R'][0]);
    // The cycle loops: phase 0 equals phase 1.
    for (const cy of ['idle', 'walk', 'wave'] as const) {
      const a = cyclePose('humanoid', cy, 0), b = cyclePose('humanoid', cy, 1);
      expect(a.lift).toBeCloseTo(b.lift, 8);
      for (const name of Object.keys(a.joints)) a.joints[name].forEach((v, k) => expect(v).toBeCloseTo(b.joints[name][k], 8));
    }
    // Rotations never jump by more than half a turn between consecutive keys.
    for (const t of tracks) for (let i = 1; i < t.keyframes.length; i++) for (let a = 0; a < 3; a++) expect(Math.abs(t.keyframes[i].rotation[a] - t.keyframes[i - 1].rotation[a])).toBeLessThan(Math.PI);
    c.animate('idle');
    expect(w3d.save().animationTracks.every((t: any) => t.keyframes[0].frame === 0)).toBe(true); // replaced, not piled up
    expect(() => c.animate('correr')).toThrow(/ciclo/);
    expect(() => w3d.character({ type: 'creature', pos: [5, 0, 0] }).animate('wave')).toThrow(/só para humanoid e robot/);
  });
  it('a character keys all its parts with key(frame)', () => {
    const c = w3d.character();
    c.key(0); c.pose('head', [0, 45, 0]); w3d.key(c, 30);
    const tracks = w3d.save().animationTracks;
    expect(tracks).toHaveLength(c.joints().length);
    expect(tracks.every((t: any) => t.keyframes.length === 2)).toBe(true);
  });
});

describe('Biped integration', () => {
  it('creates the app Biped as linked bone chains with Bip01 names', () => {
    const bip = w3d.biped({ height: 1.8, pos: [2, 0, 0] });
    const bones = bip.bones();
    expect(bones[0]).toBe('Bip01 Pelvis');
    expect(bones).toEqual(expect.arrayContaining(['Bip01 Spine', 'Bip01 Head', 'Bip01 L Arm', 'Bip01 R Leg']));
    expect(bip.type).toBe('bone_chain');
    expect(bip.bone('Bip01 L Arm').obj.parentId).toBe(bip.id);
    const second = w3d.biped();
    expect(second.bones()[0]).not.toBe('Bip01 Pelvis'); // names never collide
    expect(() => w3d.biped({ pernas: 3 })).toThrow(/desconhecido/);
  });
  it('pose rotates a joint (FK) and moves the rest of the chain', () => {
    const bip = w3d.biped();
    const arm = bip.bone('Bip01 L Arm');
    const before = chainPoints(arm.obj);
    bip.pose('Bip01 L Arm', 1, [0, 0, 60]);
    const after = chainPoints(arm.obj);
    expect(after[1]).toEqual(before[1]);                               // the rotated joint stays
    const tip = before.length - 1;
    expect(Math.hypot(...after[tip].map((v, i) => v - before[tip][i]))).toBeGreaterThan(0.1); // the tip swings
    const len = (p: number[][]) => Math.hypot(...p[tip].map((v, i) => v - p[tip - 1][i]));
    expect(len(after)).toBeCloseTo(len(before), 5);                    // bones keep their length
    expect(() => bip.pose('Bip01 L Arm', 99, [0, 0, 0])).toThrow(/junta/);
    expect(() => bip.pose('Braço', 0, [0, 0, 0])).toThrow(/não existe/);
  });
  it('skin wraps every chain and is rebuilt when a joint is posed', () => {
    const bip = w3d.biped();
    const skins = w3d.skin(bip, { thickness: 1.2 });
    expect(skins).toHaveLength(bip.bones().length);
    const armSkin = w3d.get('Bip01 L Arm Skin');
    expect(armSkin.obj.parentId).toBe(bip.bone('Bip01 L Arm').id);
    const before = armSkin.bbox();
    bip.pose('Bip01 L Arm', 0, [0, 0, 70]);
    const after = w3d.get('Bip01 L Arm Skin').bbox();
    expect(after).not.toEqual(before);
    expect(w3d.find('*Skin')).toHaveLength(skins.length); // rebuilt in place, not duplicated
    expect(() => w3d.skin(w3d.box())).toThrow(/não é um Biped/);
  });
});

describe('the four examples', () => {
  for (const ex of EXAMPLES) {
    it(`${ex.id} runs, is one undo step, and rebuilds identically`, async () => {
      w3d.box({ name: 'Antes' });
      await new Promise((r) => setTimeout(r, 5));
      const first = await run(w3d, ex.code);
      expect(first).toBeTruthy();
      const totals = w3d.inspect().totals;
      expect(totals.objects).toBeGreaterThan(5);
      expect(totals.polygons).toBeGreaterThan(1000);
      expect(totals.polygons).toBeLessThan(400000);
      const shape = () => w3d.inspect().objects.map((o: any) => `${o.name}:${o.type}:${o.polygons}:${JSON.stringify(o.bbox?.size)}`);
      const a = shape();
      host().undo();
      expect(host().getObjects().map((o) => o.name)).toEqual(['Antes']);
      await run(w3d, ex.code);
      expect(shape()).toEqual(a); // seeded: same result every time
    });
  }
});
