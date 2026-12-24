// Characters: jointed figures built from pivoted parts (pose per joint,
// keyframes, ready-made cycles) and integration with the existing Biped.
import * as THREE from 'three';
import { core } from './core';
import { command, method } from './registry';
import { Handle, followers, resolveId } from './handle';
import { COMMON_KEYS, createMesh } from './primitives';
import { DEG, W3DError, checkKeys, color, num, oneOf, r4, r5, str, toRad, vec3 } from './validate';
import { decompose, meshBag, objectMatrix } from './geom';
import { boxMesh, ellipsoidMesh, mergeMeshes } from './meshops';
import { buildSkinTube } from './solids';
import { setKeys, clearKeys } from './anim';
import { makeMaterial } from './materials';
import { buildBiped, normalizeBipedParams } from '@/components/3ds/rig/biped';
import type { MeshData, SceneObject, Vec3 } from './types';

const G = 'Personagens';
type Kind = 'humanoid' | 'robot' | 'creature';

interface PartDef { name: string; parent: string | null; offset: Vec3; mesh: MeshData; color?: string }

const tube = (a: Vec3, b: Vec3, ra: number, rb: number, radial = 10) => buildSkinTube([a, b], [ra, rb], radial, 3, 'round');

function humanoidParts(H: number, p: Record<string, number>, robot: boolean): { parts: PartDef[]; rootY: number } {
  const arm = p.arms, leg = p.legs, sh = p.shoulders, hd = p.head, to = p.torso, bk = p.bulk;
  const thigh = 0.245 * leg * H, shin = 0.235 * leg * H, foot = 0.035 * H;
  const upper = 0.16 * arm * H, fore = 0.15 * arm * H;
  const spine = 0.06 * to * H, chest = 0.2 * to * H;
  const u = (n: number) => n * H;
  const parts: PartDef[] = [];
  const add = (name: string, parent: string | null, offset: Vec3, mesh: MeshData, col?: string) => parts.push({ name, parent, offset, mesh, color: col });
  if (robot) {
    const j = (r: number) => ellipsoidMesh([0, 0, 0], [u(r), u(r), u(r)], 10, 6);
    add('hips', null, [0, 0, 0], boxMesh([0, u(0.02), 0], [u(0.17 * bk), u(0.09), u(0.11 * bk)]));
    add('spine', 'hips', [0, u(0.05), 0], boxMesh([0, spine / 2, 0], [u(0.1 * bk), spine, u(0.08 * bk)]), '#3b4350');
    add('chest', 'spine', [0, spine, 0], boxMesh([0, chest / 2, 0], [u(0.24 * sh * bk), chest, u(0.14 * bk)]));
    add('neck', 'chest', [0, chest, 0], boxMesh([0, u(0.02), 0], [u(0.05), u(0.04), u(0.05)]), '#3b4350');
    add('head', 'neck', [0, u(0.04), 0], mergeMeshes([boxMesh([0, u(0.065 * hd), 0], [u(0.13 * hd), u(0.13 * hd), u(0.12 * hd)]), boxMesh([0, u(0.075 * hd), u(0.061 * hd)], [u(0.1 * hd), u(0.03 * hd), u(0.01)]), boxMesh([0, u(0.16 * hd), 0], [u(0.01), u(0.06 * hd), u(0.01)])]));
    for (const [s, sign] of [['L', 1], ['R', -1]] as const) {
      add(`upperArm.${s}`, 'chest', [sign * u(0.12 * sh * bk + 0.035), chest - u(0.03), 0], mergeMeshes([j(0.032), boxMesh([0, -upper / 2, 0], [u(0.05 * bk), upper * 0.8, u(0.05 * bk)])]));
      add(`forearm.${s}`, `upperArm.${s}`, [0, -upper, 0], mergeMeshes([j(0.026), boxMesh([0, -fore / 2, 0], [u(0.042 * bk), fore * 0.8, u(0.042 * bk)])]));
      add(`hand.${s}`, `forearm.${s}`, [0, -fore, 0], boxMesh([0, -u(0.03), 0], [u(0.04), u(0.06), u(0.05)]), '#3b4350');
      add(`thigh.${s}`, 'hips', [sign * u(0.055 * bk), -u(0.02), 0], mergeMeshes([j(0.036), boxMesh([0, -thigh / 2, 0], [u(0.07 * bk), thigh * 0.82, u(0.07 * bk)])]));
      add(`shin.${s}`, `thigh.${s}`, [0, -thigh, 0], mergeMeshes([j(0.03), boxMesh([0, -shin / 2, 0], [u(0.06 * bk), shin * 0.82, u(0.06 * bk)])]));
      add(`foot.${s}`, `shin.${s}`, [0, -shin, 0], boxMesh([0, -foot / 2, u(0.035)], [u(0.065), foot, u(0.15)]), '#3b4350');
    }
  } else {
    add('hips', null, [0, 0, 0], ellipsoidMesh([0, 0, 0], [u(0.088 * bk), u(0.065), u(0.062 * bk)], 14, 8));
    add('spine', 'hips', [0, u(0.04), 0], tube([0, 0, 0], [0, spine, 0], u(0.068 * bk), u(0.072 * bk), 12));
    add('chest', 'spine', [0, spine, 0], ellipsoidMesh([0, chest * 0.5, 0], [u(0.105 * sh * bk), chest * 0.62, u(0.068 * bk)], 14, 8));
    add('neck', 'chest', [0, chest, 0], tube([0, -u(0.01), 0], [0, u(0.045), 0], u(0.03), u(0.027), 8));
    add('head', 'neck', [0, u(0.045), 0], ellipsoidMesh([0, u(0.07 * hd), u(0.005)], [u(0.056 * hd), u(0.074 * hd), u(0.064 * hd)], 14, 10));
    for (const [s, sign] of [['L', 1], ['R', -1]] as const) {
      add(`upperArm.${s}`, 'chest', [sign * u(0.105 * sh * bk + 0.02), chest - u(0.035), 0], tube([0, 0, 0], [0, -upper, 0], u(0.032 * bk), u(0.027 * bk)));
      add(`forearm.${s}`, `upperArm.${s}`, [0, -upper, 0], tube([0, 0, 0], [0, -fore, 0], u(0.026 * bk), u(0.02 * bk)));
      add(`hand.${s}`, `forearm.${s}`, [0, -fore, 0], ellipsoidMesh([0, -u(0.04), 0], [u(0.022), u(0.046), u(0.013)], 8, 6));
      add(`thigh.${s}`, 'hips', [sign * u(0.05 * bk), -u(0.02), 0], tube([0, 0, 0], [0, -thigh, 0], u(0.05 * bk), u(0.038 * bk)));
      add(`shin.${s}`, `thigh.${s}`, [0, -thigh, 0], tube([0, 0, 0], [0, -shin, 0], u(0.037 * bk), u(0.026 * bk)));
      add(`foot.${s}`, `shin.${s}`, [0, -shin, 0], ellipsoidMesh([0, -foot * 0.45, u(0.04)], [u(0.032), foot * 0.6, u(0.075)], 10, 6));
    }
  }
  return { parts, rootY: 0.02 * H + thigh + shin + foot };
}

function creatureParts(H: number, p: Record<string, number>): { parts: PartDef[]; rootY: number } {
  const leg = p.legs, hd = p.head, bk = p.bulk, to = p.torso;
  const u = (n: number) => n * H;
  const upper = 0.3 * leg * H, lower = 0.3 * leg * H, len = 0.9 * to * H;
  const parts: PartDef[] = [];
  const add = (name: string, parent: string | null, offset: Vec3, mesh: MeshData) => parts.push({ name, parent, offset, mesh });
  add('body', null, [0, 0, 0], ellipsoidMesh([0, 0, 0], [u(0.22 * bk), u(0.2 * bk), len / 2], 16, 10));
  add('neck', 'body', [0, u(0.08), len * 0.42], tube([0, 0, 0], [0, u(0.22), u(0.14)], u(0.11 * bk), u(0.08 * bk)));
  add('head', 'neck', [0, u(0.22), u(0.14)], mergeMeshes([ellipsoidMesh([0, u(0.03), u(0.08 * hd)], [u(0.1 * hd), u(0.095 * hd), u(0.15 * hd)], 12, 8), tube([u(0.06 * hd), u(0.1 * hd), 0], [u(0.09 * hd), u(0.2 * hd), -u(0.02)], u(0.03), u(0.01), 6), tube([-u(0.06 * hd), u(0.1 * hd), 0], [-u(0.09 * hd), u(0.2 * hd), -u(0.02)], u(0.03), u(0.01), 6)]));
  const tailLen = u(0.2);
  add('tail1', 'body', [0, u(0.05), -len * 0.46], tube([0, 0, 0], [0, 0, -tailLen], u(0.07 * bk), u(0.05 * bk), 8));
  add('tail2', 'tail1', [0, 0, -tailLen], tube([0, 0, 0], [0, 0, -tailLen], u(0.05 * bk), u(0.03 * bk), 8));
  add('tail3', 'tail2', [0, 0, -tailLen], tube([0, 0, 0], [0, 0, -tailLen], u(0.03 * bk), u(0.008), 8));
  for (const [f, z] of [['F', len * 0.32], ['B', -len * 0.32]] as const) for (const [s, sign] of [['L', 1], ['R', -1]] as const) {
    add(`leg${f}${s}`, 'body', [sign * u(0.15 * bk), -u(0.06), z], tube([0, 0, 0], [0, -upper, 0], u(0.075 * bk), u(0.05 * bk)));
    add(`shin${f}${s}`, `leg${f}${s}`, [0, -upper, 0], mergeMeshes([tube([0, 0, 0], [0, -lower, 0], u(0.048 * bk), u(0.032 * bk)), ellipsoidMesh([0, -lower, u(0.03)], [u(0.05), u(0.03), u(0.07)], 8, 5)]));
  }
  return { parts, rootY: 0.06 * H + upper + lower + 0.03 * H };
}

// ---------------------------------------------------------------------------
// Rig evaluation
// ---------------------------------------------------------------------------
interface JointData { rig: string; name: string; parent: string | null; offset: Vec3; rot: Vec3; kind: Kind; height: number }
const jointOf = (o: SceneObject): JointData | undefined => o.geometry?.w3dJoint;

function rigParts(rootId: string): SceneObject[] {
  return core.objects.filter((o) => jointOf(o)?.rig === rootId);
}

/** Recompute every part's world transform from the root transform and joint rotations. */
function evaluateRig(rootId: string, joints?: Map<string, Vec3>, rootOverride?: THREE.Matrix4): Map<string, { id: string; m: THREE.Matrix4 }> {
  const parts = rigParts(rootId);
  const byName = new Map(parts.map((o) => [jointOf(o)!.name, o]));
  const out = new Map<string, { id: string; m: THREE.Matrix4 }>();
  const solve = (name: string): THREE.Matrix4 => {
    const hit = out.get(name);
    if (hit) return hit.m;
    const o = byName.get(name)!, j = jointOf(o)!;
    let m: THREE.Matrix4;
    if (!j.parent) m = rootOverride ? rootOverride.clone() : objectMatrix(o);
    else {
      const rot = joints?.get(name) ?? j.rot;
      m = solve(j.parent).clone()
        .multiply(new THREE.Matrix4().makeTranslation(j.offset[0], j.offset[1], j.offset[2]))
        .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'XYZ')));
    }
    out.set(name, { id: o.id, m });
    return m;
  };
  for (const name of byName.keys()) solve(name);
  return out;
}

/** Non-rig objects linked under a rig part (eyes, armour...) with their transform relative to it. */
function attachments(rootId: string): Array<{ id: string; partId: string; local: THREE.Matrix4 }> {
  const out: Array<{ id: string; partId: string; local: THREE.Matrix4 }> = [];
  const isPart = (o?: SceneObject) => !!o && jointOf(o)?.rig === rootId;
  for (const o of core.objects) {
    if (isPart(o) || !o.parentId) continue;
    let p = core.get(o.parentId), guard = 0;
    while (p && !isPart(p) && p.parentId && guard++ < 64) p = core.get(p.parentId);
    if (!isPart(p)) continue;
    const pm = objectMatrix(p!);
    if (Math.abs(pm.determinant()) < 1e-12) continue;
    out.push({ id: o.id, partId: p!.id, local: pm.invert().multiply(objectMatrix(o)) });
  }
  return out;
}

function applyRig(rootId: string) {
  const att = attachments(rootId);
  const world = evaluateRig(rootId);
  const byId = new Map<string, THREE.Matrix4>();
  for (const { id, m } of world.values()) {
    byId.set(id, m);
    if (jointOf(core.get(id)!)!.parent) core.update(id, decompose(m));
  }
  for (const a of att) core.update(a.id, decompose(byId.get(a.partId)!.clone().multiply(a.local)));
}

/** Pick the Euler representation closest to the previous key so interpolation never spins. */
function unwrapEuler(prev: Vec3 | null, cur: Vec3): Vec3 {
  if (!prev) return cur;
  const near = (v: number, ref: number) => v + Math.round((ref - v) / (Math.PI * 2)) * Math.PI * 2;
  const cands: Vec3[] = [cur, [cur[0] + Math.PI, Math.PI - cur[1], cur[2] + Math.PI]];
  let best: Vec3 = cur, bestD = Infinity;
  for (const c of cands) {
    const w: Vec3 = [near(c[0], prev[0]), near(c[1], prev[1]), near(c[2], prev[2])];
    const d = Math.abs(w[0] - prev[0]) + Math.abs(w[1] - prev[1]) + Math.abs(w[2] - prev[2]);
    if (d < bestD) { bestD = d; best = w; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Cycles
// ---------------------------------------------------------------------------
export const CYCLES = ['idle', 'walk', 'wave'] as const;
type Cycle = typeof CYCLES[number];

/** Joint rotations (degrees) and root lift for a cycle at phase 0..1. */
export function cyclePose(kind: Kind, cycle: Cycle, phase: number): { joints: Record<string, Vec3>; lift: number } {
  const a = phase * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
  const j: Record<string, Vec3> = {};
  if (kind === 'creature') {
    if (cycle === 'wave') throw new W3DError('o ciclo "wave" existe só para humanoid e robot; para creature use "idle" ou "walk".', 'animate');
    if (cycle === 'walk') {
      const sw = 26;
      j.legFL = [-sw * s, 0, 0]; j.legBR = [-sw * s, 0, 0]; j.legFR = [sw * s, 0, 0]; j.legBL = [sw * s, 0, 0];
      j.shinFL = [18 * Math.max(0, c), 0, 0]; j.shinBR = [18 * Math.max(0, c), 0, 0]; j.shinFR = [18 * Math.max(0, -c), 0, 0]; j.shinBL = [18 * Math.max(0, -c), 0, 0];
      j.neck = [4 * Math.sin(a * 2), 0, 0]; j.head = [-4 * Math.sin(a * 2), 0, 0];
      j.tail1 = [0, 10 * s, 0]; j.tail2 = [0, 14 * s, 0]; j.tail3 = [0, 18 * s, 0];
      return { joints: j, lift: 0.012 * Math.abs(c) };
    }
    j.neck = [3 * s, 0, 0]; j.head = [0, 8 * Math.sin(a), 0];
    j.tail1 = [0, 12 * s, 0]; j.tail2 = [0, 16 * Math.sin(a - 0.6), 0]; j.tail3 = [0, 20 * Math.sin(a - 1.2), 0];
    return { joints: j, lift: 0.004 * s };
  }
  if (cycle === 'walk') {
    const sw = 28;
    j['thigh.L'] = [-sw * s, 0, 0]; j['thigh.R'] = [sw * s, 0, 0];
    j['shin.L'] = [38 * Math.max(0, c), 0, 0]; j['shin.R'] = [38 * Math.max(0, -c), 0, 0];
    j['foot.L'] = [-8 * s, 0, 0]; j['foot.R'] = [8 * s, 0, 0];
    j['upperArm.L'] = [22 * s, 0, 4]; j['upperArm.R'] = [-22 * s, 0, -4];
    j['forearm.L'] = [-14 - 8 * Math.max(0, s), 0, 0]; j['forearm.R'] = [-14 - 8 * Math.max(0, -s), 0, 0];
    j.spine = [2, 4 * s, 0]; j.chest = [0, -6 * s, 0]; j.head = [0, 2 * s, 0];
    return { joints: j, lift: -0.012 * Math.abs(s) };
  }
  if (cycle === 'wave') {
    const w = Math.sin(a * 3);
    j['upperArm.R'] = [0, 0, -150 + 6 * w]; j['forearm.R'] = [0, 0, -18 + 28 * w]; j['hand.R'] = [0, 0, 12 * w];
    j['upperArm.L'] = [2 * s, 0, 5]; j['forearm.L'] = [-6, 0, 0];
    j.head = [0, -8, 4 + 2 * w]; j.chest = [0, 0, 2 * s]; j.spine = [0, 0, 1.5 * s];
    return { joints: j, lift: 0 };
  }
  j.spine = [1.2 * s, 0, 0]; j.chest = [1.6 * s, 0, 0]; j.head = [-1.5 * s, 5 * Math.sin(a), 0];
  j['upperArm.L'] = [1.5 * s, 0, 5 + 1.2 * s]; j['upperArm.R'] = [1.5 * s, 0, -5 - 1.2 * s];
  j['forearm.L'] = [-8, 0, 0]; j['forearm.R'] = [-8, 0, 0];
  return { joints: j, lift: 0.004 * s };
}

// ---------------------------------------------------------------------------
// Character handle
// ---------------------------------------------------------------------------
export class CharacterHandle extends Handle {
  private data() { const j = jointOf(this.obj); if (!j) throw new W3DError('este objeto não é um personagem criado por w3d.character.'); return j; }
  get kind(): Kind { return this.data().kind; }
  joints(): string[] { return rigParts(this.id).map((o) => jointOf(o)!.name); }
  joint(name: string): Handle {
    const o = rigParts(this.id).find((p) => jointOf(p)!.name === name);
    if (!o) throw new W3DError(`junta "${name}" não existe. Juntas: ${this.joints().join(', ')}.`, 'joint');
    return new Handle(o.id);
  }
  /** Set joint rotations in degrees: pose("upperArm.L", [0, 0, 60]) or pose({ ... }). */
  pose(a: any, b?: any) {
    core.ensure();
    const map: Record<string, any> = typeof a === 'string' ? { [a]: b } : a;
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new W3DError('use pose("junta", [rx, ry, rz]) ou pose({ junta: [rx, ry, rz], ... }).', 'pose');
    for (const [name, rot] of Object.entries(map)) {
      const part = this.joint(name), o = part.obj, j = jointOf(o)!;
      const r = vec3(rot, `rotação de "${name}"`, 'pose');
      if (!j.parent) { part.rotateTo(r); continue; }
      core.update(o.id, { geometry: { ...o.geometry, w3dJoint: { ...j, rot: r } } });
    }
    applyRig(this.id);
    return this;
  }
  getPose(): Record<string, Vec3> {
    const out: Record<string, Vec3> = {};
    for (const o of rigParts(this.id)) { const j = jointOf(o)!; out[j.name] = j.parent ? [...j.rot] as Vec3 : this.rot; }
    return out;
  }
  resetPose() {
    core.ensure();
    for (const o of rigParts(this.id)) { const j = jointOf(o)!; if (j.parent) core.update(o.id, { geometry: { ...o.geometry, w3dJoint: { ...j, rot: [0, 0, 0] } } }); }
    applyRig(this.id);
    return this;
  }
  /** Key every part of the character at a frame (current pose). */
  key(frame: number): this {
    num(frame, 'frame', 'key', { int: true, min: 0, max: 100000 });
    core.ensure();
    setKeys(rigParts(this.id).map((o) => ({ objectId: o.id, frame, position: o.position, rotation: o.rotation, scale: o.scale })));
    return this;
  }
  animate(cycle: Cycle, opts: { start?: number; end?: number; period?: number; step?: number; travel?: number } = {}) {
    core.ensure();
    oneOf(cycle, 'ciclo', 'animate', CYCLES);
    checkKeys(opts, ['start', 'end', 'period', 'step', 'travel'], 'animate');
    const start = num(opts.start, 'start', 'animate', { def: 0, int: true, min: 0 });
    const end = num(opts.end, 'end', 'animate', { def: 100, int: true, min: start + 1, max: 100000 });
    const period = num(opts.period, 'period', 'animate', { def: cycle === 'walk' ? 24 : cycle === 'wave' ? 40 : 50, min: 2 });
    const step = num(opts.step, 'step', 'animate', { def: 2, int: true, min: 1, max: 50 });
    const travel = num(opts.travel, 'travel', 'animate', { def: 0 });
    const data = this.data(), root = this.obj;
    const parts = rigParts(this.id);
    if ((end - start) / step * parts.length > 60000) throw new W3DError('animação longa demais: aumente "step" ou reduza o intervalo.', 'animate');
    cyclePose(data.kind, cycle, 0); // validates the cycle for this kind before touching the scene
    const att = attachments(this.id);
    clearKeys([...parts.map((p) => p.id), ...att.map((x) => x.id)]);
    const base = objectMatrix(root);
    const forward = new THREE.Vector3(0, 0, 1).transformDirection(base);
    const entries: Parameters<typeof setKeys>[0] = [];
    const last = new Map<string, Vec3>();
    const frames: number[] = [];
    for (let f = start; f < end; f += step) frames.push(f);
    frames.push(end);
    for (const f of frames) {
      const t = (f - start) / period;
      const pose = cyclePose(data.kind, cycle, t % 1);
      const m = new THREE.Matrix4().makeTranslation(forward.x * travel * t, pose.lift * data.height * Math.abs(root.scale[1]), forward.z * travel * t).multiply(base);
      const rootRot = pose.joints[data.name];
      if (rootRot) m.multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rootRot[0] * DEG, rootRot[1] * DEG, rootRot[2] * DEG)));
      const world = evaluateRig(this.id, new Map(Object.entries(pose.joints)), m);
      const push = (id: string, wm: THREE.Matrix4) => {
        const d = decompose(wm);
        const rot = unwrapEuler(last.get(id) ?? null, d.rotation);
        last.set(id, rot);
        entries.push({ objectId: id, frame: f, position: d.position, rotation: rot, scale: d.scale });
      };
      const byId = new Map<string, THREE.Matrix4>();
      for (const { id, m: wm } of world.values()) { byId.set(id, wm); push(id, wm); }
      for (const x of att) push(x.id, byId.get(x.partId)!.clone().multiply(x.local));
    }
    setKeys(entries);
    return this;
  }
  parts(): Handle[] { return rigParts(this.id).map((o) => new Handle(o.id)); }
}

const PROP_KEYS = ['head', 'arms', 'legs', 'torso', 'shoulders', 'bulk'];

command({
  name: 'character', group: G,
  signature: 'w3d.character({ type = "humanoid" | "robot" | "creature", height = 1.75, proportions: { head, arms, legs, torso, shoulders, bulk }, color, name, pos, rot, scale, material }) → Character',
  description: 'Cria um personagem articulado, de pé sobre pos e olhando para +Z: cada parte é um objeto ligado em hierarquia com pivô na junta. O retorno tem .joints(), .joint(nome), .pose(...), .resetPose(), .key(frame), .animate(ciclo) e todos os métodos de handle.',
  example: 'const heroi = w3d.character({ type: "humanoid", height: 1.8, proportions: { legs: 1.1, shoulders: 1.2 }, color: "#c98f6b" })\nheroi.pose({ "upperArm.L": [0, 0, 70], "forearm.L": [-40, 0, 0] })\nheroi.animate("walk", { start: 0, end: 100 })',
  returns: 'Character (handle da raiz com métodos de pose e animação)',
}, (opts: any = {}) => {
  checkKeys(opts, [...COMMON_KEYS.filter((k) => k !== 'parent' && k !== 'visible'), 'type', 'height', 'proportions'], 'character');
  const kind = oneOf<Kind>(opts.type, 'type', 'character', ['humanoid', 'robot', 'creature'], 'humanoid');
  const H = num(opts.height, 'height', 'character', { def: kind === 'creature' ? 1 : 1.75, min: 0.05, max: 1000 });
  checkKeys(opts.proportions, PROP_KEYS, 'character (proportions)');
  const p: Record<string, number> = {};
  for (const k of PROP_KEYS) p[k] = num(opts.proportions?.[k], `proportions.${k}`, 'character', { def: 1, min: 0.3, max: 3 });
  const base = vec3(opts.pos, 'pos', 'character', [0, 0, 0]);
  const scale = vec3(opts.scale, 'scale', 'character', [1, 1, 1], true);
  if (scale[0] !== scale[1] || scale[1] !== scale[2]) throw new W3DError('personagens só aceitam escala uniforme (um número).', 'character');
  const col = color(opts.color, 'color', 'character', kind === 'robot' ? '#9aa7b4' : kind === 'creature' ? '#7a9a5b' : '#d2a07c');
  const material = opts.material !== undefined ? makeMaterial(opts.material, 'character') : makeMaterial(kind === 'robot' ? { name: 'RobotMetal', color: col, metalness: 0.45, roughness: 0.4 } : { name: kind === 'creature' ? 'CreatureSkin' : 'Skin', color: col, roughness: 0.75 }, 'character');
  const { parts, rootY } = kind === 'creature' ? creatureParts(H, p) : humanoidParts(H, p, kind === 'robot');
  const prefix = core.uniqueName(kind === 'robot' ? 'Robot' : kind === 'creature' ? 'Creature' : 'Character', opts.name !== undefined ? str(opts.name, 'name', 'character') : undefined);
  const ids = new Map<string, string>();
  let rootId = '';
  for (const part of parts) {
    const isRoot = !part.parent;
    const mat = part.color ? { ...material, name: material.name + 'Dark', color: part.color } : material;
    const h = createMesh(part.mesh, 'Part', {
      name: isRoot ? prefix : `${prefix}.${part.name}`,
      pos: isRoot ? [base[0], base[1] + rootY * scale[1], base[2]] : [0, 0, 0],
      rot: isRoot ? opts.rot : undefined, scale: isRoot ? scale : undefined, material: mat,
    }, 'character');
    if (isRoot) rootId = h.id;
    ids.set(part.name, h.id);
    const o = core.get(h.id)!;
    core.update(h.id, {
      parentId: part.parent ? ids.get(part.parent)! : null,
      geometry: { ...o.geometry, w3dJoint: { rig: rootId, name: part.name, parent: part.parent, offset: part.offset.map(r5) as Vec3, rot: [0, 0, 0], kind, height: H } as JointData },
    });
  }
  applyRig(rootId);
  return new CharacterHandle(rootId);
});

command({ name: 'rig', group: G, signature: 'w3d.rig(objeto | nome) → Character', description: 'Recupera o controle de personagem (pose, animate) a partir de qualquer parte de um personagem já existente na cena.', example: 'w3d.character({ name: "Heroi" })\nw3d.rig("Heroi").pose("head", [0, 30, 0])', returns: 'Character' },
  (ref: any) => {
    const o = core.get(resolveId(ref, 'rig'))!;
    const j = jointOf(o);
    if (!j || !core.get(j.rig)) throw new W3DError(`"${o.name}" não faz parte de um personagem criado por w3d.character.`, 'rig');
    return new CharacterHandle(j.rig);
  });

command({ name: 'pose', group: G, signature: 'w3d.pose(personagem, { junta: [rx, ry, rz], ... }) → Character', description: 'Define a rotação (graus) de juntas de um personagem; os filhos acompanham.', example: 'const r = w3d.character({ type: "robot" })\nw3d.pose(r, { "upperArm.R": [0, 0, -120], head: [0, 25, 0] })', returns: 'Character' },
  (ref: any, map: any) => {
    const o = core.get(resolveId(ref, 'pose', 'personagem'))!, j = jointOf(o);
    if (!j) throw new W3DError(`"${o.name}" não é um personagem.`, 'pose');
    return new CharacterHandle(j.rig).pose(map);
  });

command({
  name: 'key', group: G, signature: 'w3d.key(objeto, frame, { pos, rot, scale }) → Handle',
  description: 'Cria uma chave de animação na timeline (rot em graus; valores omitidos = estado atual). Em um personagem, chaveia todas as partes na pose atual.',
  example: 'const b = w3d.box()\nw3d.key(b, 0)\nw3d.key(b, 60, { pos: [4, 0, 0], rot: [0, 180, 0] })', returns: 'Handle',
}, (ref: any, frame: any, values: any = {}) => {
  const id = resolveId(ref, 'key');
  const o = core.get(id)!, j = jointOf(o);
  if (j && !j.parent && !Object.keys(values || {}).length) return new CharacterHandle(id).key(frame);
  return new Handle(id).key(frame, values);
});

command({ name: 'cycles', group: G, signature: 'w3d.cycles() → ["idle", "walk", "wave"]', description: 'Ciclos prontos para personagem.animate(ciclo, { start, end, period, step, travel }).', example: 'w3d.character().animate("wave", { start: 0, end: 80 })', returns: 'lista de nomes' },
  () => [...CYCLES]);

const C = 'Personagem (métodos)';
method({ name: '.joints', group: C, signature: 'personagem.joints() → nomes', description: 'Lista as juntas.', example: 'w3d.character().joints()' });
method({ name: '.joint', group: C, signature: 'personagem.joint(nome) → Handle', description: 'Handle da parte ligada à junta.', example: 'w3d.character().joint("head").material("red")' });
method({ name: '.pose', group: C, signature: 'personagem.pose(junta, [rx, ry, rz]) | .pose({ junta: [...] }) → Character', description: 'Rotação local da junta em graus. Humanoid/robot olham para +Z: X negativo leva braço/perna para a frente; Z levanta o braço para o lado (+ no esquerdo, − no direito).', example: 'w3d.character().pose({ "upperArm.L": [0, 0, 80], "upperArm.R": [0, 0, -80] })' });
method({ name: '.resetPose', group: C, signature: 'personagem.resetPose() → Character', description: 'Volta à pose de descanso.', example: 'w3d.character().pose("head", [0, 40, 0]).resetPose()' });
method({ name: '.animate', group: C, signature: 'personagem.animate("idle" | "walk" | "wave", { start = 0, end = 100, period, step = 2, travel = 0 }) → Character', description: 'Gera as chaves de um ciclo pronto na timeline (substitui as chaves do personagem). period = frames por ciclo; travel = distância percorrida por ciclo.', example: 'w3d.character({ type: "robot" }).animate("walk", { end: 96, travel: 1.4 })' });

// ---------------------------------------------------------------------------
// Biped integration
// ---------------------------------------------------------------------------
interface BipedTag { rig: string }
const bipedOf = (o: SceneObject): BipedTag | undefined => o.geometry?.w3dBiped;
const bipedParts = (rigId: string) => core.objects.filter((o) => bipedOf(o)?.rig === rigId);

/** World positions of every joint of a bone chain (forward kinematics, as the viewport nests them). */
export function chainPoints(o: SceneObject): Vec3[] {
  const m = objectMatrix(o);
  const out: Vec3[] = [];
  for (const j of (o.geometry?.joints || []) as Array<{ pos: Vec3; rot: Vec3 }>) {
    m.multiply(new THREE.Matrix4().makeTranslation(j.pos[0], j.pos[1], j.pos[2])).multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(j.rot[0], j.rot[1], j.rot[2], 'XYZ')));
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    out.push([p.x, p.y, p.z]);
  }
  return out;
}

function skinRadius(name: string, height: number): number {
  const n = name.toLowerCase();
  const k = n.includes('finger') || n.includes('toe') ? 0.006 : n.includes('head') ? 0.055 : n.includes('spine') ? 0.075 : n.includes('pelvis') ? 0.08
    : n.includes('leg') ? 0.045 : n.includes('arm') ? 0.03 : n.includes('hand') || n.includes('foot') ? 0.022 : n.includes('neck') ? 0.03 : 0.02;
  return k * height;
}

function buildChainSkin(chain: SceneObject, thickness: number, height: number, material: any) {
  const pts = chainPoints(chain);
  if (pts.length < 2) return;
  const local = pts.map((p) => [p[0] - chain.position[0], p[1] - chain.position[1], p[2] - chain.position[2]]);
  const r0 = skinRadius(chain.name || '', height) * thickness;
  const radii = local.map((_, i) => r0 * (1 - 0.3 * (i / (local.length - 1))));
  const mesh = buildSkinTube(local, radii, 10, 2, 'round');
  const existing = core.objects.find((o) => o.geometry?.w3dSkinOf === chain.id);
  if (existing) { core.update(existing.id, { geometry: meshBag(mesh, { w3dSkinOf: chain.id, w3dSkin: existing.geometry.w3dSkin }), position: chain.position, rotation: [0, 0, 0], scale: [1, 1, 1] }); return; }
  createMesh(mesh, 'Skin', { name: `${chain.name} Skin`, pos: chain.position, material, parent: chain.id }, 'skin', { w3dSkinOf: chain.id, w3dSkin: { thickness, height } });
}

export class BipedHandle extends Handle {
  bones(): string[] { return bipedParts(this.id).map((o) => o.name || o.id); }
  bone(name: string): Handle {
    const o = bipedParts(this.id).find((p) => p.name === name || (p.name || '').toLowerCase().endsWith(' ' + String(name).toLowerCase()));
    if (!o) throw new W3DError(`osso "${name}" não existe. Ossos: ${this.bones().join(', ')}.`, 'bone');
    return new Handle(o.id);
  }
  /** Add a rotation (degrees) to one joint of a bone chain; the rest of the chain follows (FK). */
  pose(bone: string, jointIndex: number, delta: Vec3) {
    core.ensure();
    const o = this.bone(bone).obj;
    const joints = (o.geometry?.joints || []) as Array<{ pos: Vec3; rot: Vec3 }>;
    num(jointIndex, 'índice da junta', 'pose', { int: true, min: 0, max: joints.length - 1 });
    const d = toRad(vec3(delta, 'rotação', 'pose'));
    const next = joints.map((j, i) => (i === jointIndex ? { ...j, rot: [j.rot[0] + d[0], j.rot[1] + d[1], j.rot[2] + d[2]] as Vec3 } : j));
    const updated = core.update(o.id, { geometry: { ...o.geometry, joints: next } });
    const skin = core.objects.find((s) => s.geometry?.w3dSkinOf === o.id);
    if (skin) buildChainSkin(updated, skin.geometry.w3dSkin?.thickness ?? 1, skin.geometry.w3dSkin?.height ?? 1.8, skin.material);
    return this;
  }
  jointCount(bone: string) { return (this.bone(bone).obj.geometry?.joints || []).length; }
}

command({
  name: 'biped', group: G,
  signature: 'w3d.biped({ height = 1.8, pos, bodyType, spineLinks, neckLinks, legLinks, tailLinks, fingers, fingerLinks, toes, arms, rootName, ... }) → Biped',
  description: 'Cria o Biped do Walt3D (o mesmo de Create → Systems → Biped, com cadeias de ossos Bip01 editáveis). O retorno tem .bones(), .bone(nome), .jointCount(osso) e .pose(osso, índiceDaJunta, [rx, ry, rz]) para girar juntas (FK).',
  example: 'const bip = w3d.biped({ height: 1.8, pos: [2, 0, 0] })\nbip.pose("Bip01 L Arm", 1, [0, 0, 40])\nw3d.skin(bip)', returns: 'Biped (handle da pélvis; os outros ossos são filhos dela)',
}, (opts: any = {}) => {
  const { pos, name, ...params } = opts || {};
  const allowed = Object.keys(normalizeBipedParams({}));
  checkKeys(params, allowed, 'biped');
  const origin = vec3(pos, 'pos', 'biped', [0, 0, 0]);
  const p = normalizeBipedParams({ ...params, ...(name !== undefined ? { rootName: str(name, 'name', 'biped') } : {}) });
  // Unique root name so two bipeds never share bone names.
  let root = p.rootName, n = 1;
  while (core.objects.some((o) => (o.name || '').startsWith(root + ' '))) root = `${p.rootName.replace(/\d+$/, '')}${String(++n).padStart(2, '0')}`;
  const parts = buildBiped({ ...p, rootName: root }, origin);
  if (!parts.length) throw new W3DError('o Biped não gerou ossos com esses parâmetros.', 'biped');
  core.ensure();
  let rigId = '';
  for (const part of parts) {
    const id = core.uid('bone_chain');
    if (!rigId) rigId = id;
    core.add({ id, name: part.name, type: 'bone_chain', position: part.position, rotation: [0, 0, 0], scale: [1, 1, 1], color: '#f2c744', visible: true, locked: false, modifiers: [], geometry: { ...part.geometry, w3dBiped: { rig: rigId, height: p.height } }, ref: { current: null }, parentId: id === rigId ? null : rigId });
  }
  return new BipedHandle(rigId);
});

command({
  name: 'skin', group: G, signature: 'w3d.skin(biped, { thickness = 1, material }) → Handle[]',
  description: 'Skin automático: gera uma malha de pele em volta de cada cadeia de ossos do Biped, na pose atual, ligada ao osso. Girar juntas com biped.pose() refaz a pele da cadeia. (A pele é regenerada por cadeia; não é deformação por pesos em tempo real ao girar ossos com o mouse.)',
  example: 'const bip = w3d.biped()\nw3d.skin(bip, { thickness: 1.2, material: { color: "#d2a07c", roughness: 0.7 } })', returns: 'Handle[] das malhas de pele',
}, (ref: any, opts: any = {}) => {
  checkKeys(opts, ['thickness', 'material'], 'skin');
  const o = core.get(resolveId(ref, 'skin', 'biped'))!;
  const tag = bipedOf(o);
  if (!tag) throw new W3DError(`"${o.name}" não é um Biped criado por w3d.biped.`, 'skin');
  const thickness = num(opts.thickness, 'thickness', 'skin', { def: 1, min: 0.1, max: 10 });
  const material = makeMaterial(opts.material ?? { name: 'Skin', color: '#d2a07c', roughness: 0.75 }, 'skin');
  const height = (o.geometry?.w3dBiped as any)?.height ?? 1.8;
  for (const chain of bipedParts(tag.rig)) buildChainSkin(core.get(chain.id)!, thickness, height, material);
  return core.objects.filter((s) => s.geometry?.w3dSkinOf && bipedOf(core.get(s.geometry.w3dSkinOf) || ({} as any))?.rig === tag.rig).map((s) => new Handle(s.id));
});

export { followers, r4 };
