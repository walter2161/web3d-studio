// Keyframes on the interface's own animation tracks (same data the timeline
// and Track View edit).
import { core } from './core';
import type { AnimationTrack, Keyframe, Vec3 } from './types';

/** Catmull-Rom style tangents so motion through keys is smooth. */
function retangent(keys: Keyframe[]): Keyframe[] {
  return keys.map((k, i) => {
    const prev = keys[i - 1], next = keys[i + 1];
    const d: Vec3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      if (prev && next) d[a] = (next.position[a] - prev.position[a]) / 6;
      else if (next) d[a] = (next.position[a] - k.position[a]) / 3;
      else if (prev) d[a] = (k.position[a] - prev.position[a]) / 3;
    }
    return { ...k, outTangent: [d[0], d[1], d[2]], inTangent: [-d[0] || 0, -d[1] || 0, -d[2] || 0] };
  });
}

export function setKeys(entries: Array<{ objectId: string; frame: number; position: Vec3; rotation: Vec3; scale: Vec3 }>) {
  if (!entries.length) return;
  const tracks = new Map<string, AnimationTrack>(core.tracks.map((t) => [t.objectId, t]));
  const touched = new Set<string>();
  for (const e of entries) {
    const obj = core.get(e.objectId);
    if (!obj) continue;
    let t = tracks.get(e.objectId);
    if (!t) { t = { objectId: e.objectId, objectName: obj.name || obj.type, keyframes: [], showTrajectory: false }; tracks.set(e.objectId, t); }
    else if (!touched.has(e.objectId)) { t = { ...t, keyframes: t.keyframes.slice() }; tracks.set(e.objectId, t); }
    touched.add(e.objectId);
    const kf: Keyframe = {
      id: core.uid('kf'), objectId: e.objectId, frame: e.frame,
      position: [...e.position] as Vec3, rotation: [...e.rotation] as Vec3, scale: [...e.scale] as Vec3,
      inTangent: [0, 0, 0], outTangent: [0, 0, 0],
    };
    const i = t.keyframes.findIndex((k) => k.frame === e.frame);
    if (i >= 0) t.keyframes[i] = kf; else t.keyframes.push(kf);
  }
  for (const id of touched) {
    const t = tracks.get(id)!;
    t.keyframes = retangent(t.keyframes.sort((a, b) => a.frame - b.frame));
  }
  core.setTracks(Array.from(tracks.values()));
}

export function clearKeys(objectIds: string[]) {
  const set = new Set(objectIds);
  core.setTracks(core.tracks.filter((t) => !set.has(t.objectId)));
}
