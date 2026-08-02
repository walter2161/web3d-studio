/**
 * Biped — full 3ds Max Character Studio "Create Biped" implementation.
 *
 * Mirrors the real Create Biped rollout: Body Type, Height, Angle, Triangle
 * Pelvis / Triangle Neck, Arms, Neck / Spine / Leg / Tail / Ponytail links,
 * Fingers + Finger Links, Toes + Toe Links, Forearm Twist links, Props and
 * Ankle Attach. Every limb is emitted as its own `bone_chain` Object3DData so
 * the existing FK/IK renderer (BoneChainGizmo) can pose each joint.
 *
 * Naming follows the Bip01 convention so imported/BIP-style workflows and the
 * Track View hierarchy read like Max: `Bip01 Spine1`, `Bip01 L UpperArm`,
 * `Bip01 R Finger02`, etc.
 */

import { buildBoneChainFromPoints } from './bones';

export type BipedBodyType = 'skeleton' | 'male' | 'female' | 'classic';

export interface BipedParams {
  /** Root name — every bone is prefixed with it (Max default "Bip01"). */
  rootName: string;
  bodyType: BipedBodyType;
  /** Total height in scene units (metres). */
  height: number;
  /** Rotation of the whole biped around the vertical axis, in degrees. */
  angle: number;
  /** Splits the pelvis into two links reaching each thigh (Max Triangle Pelvis). */
  trianglePelvis: boolean;
  /** Clavicles attach to the top spine link instead of the neck. */
  triangleNeck: boolean;
  /** Generate arms/clavicles/hands at all. */
  arms: boolean;
  /** Neck links: 1..25 */
  neckLinks: number;
  /** Spine links: 1..10 */
  spineLinks: number;
  /** Leg links: 3 (thigh/calf/foot) or 4 (adds a horse-like extra link) */
  legLinks: 3 | 4;
  /** Tail links: 0..25 (0 = no tail) */
  tailLinks: number;
  /** Ponytail chains: 0..25 links each */
  ponytail1Links: number;
  ponytail2Links: number;
  /** Fingers per hand: 0..5, each with 1..3 links */
  fingers: number;
  fingerLinks: number;
  /** Toes per foot: 1..5, each with 1..3 links */
  toes: number;
  toeLinks: number;
  /** Forearm twist links: 0..10 (extra roll bones between elbow and wrist) */
  forearmTwistLinks: number;
  /** Prop chains (weapons/accessories placeholders): 0..3 */
  props: number;
  /** 0 = ankle at heel, 1 = ankle at toe. */
  ankleAttach: number;
}

export const BIPED_DEFAULTS: BipedParams = {
  rootName: 'Bip01',
  bodyType: 'skeleton',
  height: 1.8,
  angle: 0,
  trianglePelvis: false,
  triangleNeck: true,
  arms: true,
  neckLinks: 1,
  spineLinks: 4,
  legLinks: 3,
  tailLinks: 0,
  ponytail1Links: 0,
  ponytail2Links: 0,
  fingers: 5,
  fingerLinks: 3,
  toes: 1,
  toeLinks: 3,
  forearmTwistLinks: 0,
  props: 0,
  ankleAttach: 0.2,
};

export interface BipedPart {
  name: string;
  position: [number, number, number];
  geometry: any;
}

/** Body-type proportion tweaks (shoulder width, hip width, limb thickness). */
const BODY_PROFILES: Record<BipedBodyType, { shoulder: number; hip: number; thick: number; legRatio: number }> = {
  skeleton: { shoulder: 0.11, hip: 0.06, thick: 0.030, legRatio: 1.0 },
  male:     { shoulder: 0.125, hip: 0.062, thick: 0.038, legRatio: 1.0 },
  female:   { shoulder: 0.100, hip: 0.072, thick: 0.030, legRatio: 1.02 },
  classic:  { shoulder: 0.115, hip: 0.065, thick: 0.034, legRatio: 1.0 },
};

const clampInt = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));

/** Normalize any partial params object into a complete, in-range BipedParams. */
export function normalizeBipedParams(p?: Partial<BipedParams>): BipedParams {
  const m = { ...BIPED_DEFAULTS, ...(p || {}) };
  return {
    rootName: (m.rootName || 'Bip01').trim() || 'Bip01',
    bodyType: (BODY_PROFILES as any)[m.bodyType] ? m.bodyType : 'skeleton',
    height: Math.max(0.1, Number(m.height) || BIPED_DEFAULTS.height),
    angle: Number(m.angle) || 0,
    trianglePelvis: !!m.trianglePelvis,
    triangleNeck: !!m.triangleNeck,
    arms: !!m.arms,
    neckLinks: clampInt(m.neckLinks, 1, 25),
    spineLinks: clampInt(m.spineLinks, 1, 10),
    legLinks: (clampInt(m.legLinks, 3, 4) as 3 | 4),
    tailLinks: clampInt(m.tailLinks, 0, 25),
    ponytail1Links: clampInt(m.ponytail1Links, 0, 25),
    ponytail2Links: clampInt(m.ponytail2Links, 0, 25),
    fingers: clampInt(m.fingers, 0, 5),
    fingerLinks: clampInt(m.fingerLinks, 1, 3),
    toes: clampInt(m.toes, 1, 5),
    toeLinks: clampInt(m.toeLinks, 1, 3),
    forearmTwistLinks: clampInt(m.forearmTwistLinks, 0, 10),
    props: clampInt(m.props, 0, 3),
    ankleAttach: Math.max(0, Math.min(1, Number(m.ankleAttach) ?? BIPED_DEFAULTS.ankleAttach)),
  };
}

type P3 = [number, number, number];

/**
 * Build the whole Bip01 skeleton.
 *
 * Overloads keep backwards compatibility with the old `buildBiped(height, origin)`
 * signature used by the creation controller and MAXScript spawn event.
 */
export function buildBiped(
  heightOrParams: number | Partial<BipedParams>,
  origin: P3 = [0, 0, 0],
  extra?: Partial<BipedParams>,
): BipedPart[] {
  const params = normalizeBipedParams(
    typeof heightOrParams === 'number'
      ? { ...extra, height: heightOrParams }
      : { ...extra, ...heightOrParams },
  );

  const H = params.height;
  const prof = BODY_PROFILES[params.bodyType];
  const [ox, oy, oz] = origin;
  const yaw = (params.angle * Math.PI) / 180;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const boneW = H * prof.thick;

  // Vertical landmarks (Y up, feet at oy).
  const yFloor = oy;
  const yPelvis = oy + H * 0.53;
  const yShoulder = oy + H * 0.82;
  const yNeck = oy + H * 0.855;
  const yHead = oy + H * 0.90;
  const yHeadTop = oy + H * 1.0;
  const yKnee = oy + H * 0.28 * prof.legRatio;
  const yAnkle = oy + H * 0.045;
  const yElbow = oy + H * 0.62;
  const yWrist = oy + H * 0.44;

  const shoulderX = H * prof.shoulder;
  const hipX = H * prof.hip;

  const parts: BipedPart[] = [];
  const N = params.rootName;

  /** Apply the biped Angle (yaw about Y) then translate to the origin. */
  const world = (p: P3): P3 => {
    const x = p[0];
    const z = p[2];
    return [ox + x * cos - z * sin, p[1], oz + x * sin + z * cos];
  };

  const pushChain = (name: string, pts: P3[], width = boneW, taper = 0.5) => {
    if (pts.length < 2) return;
    const { position, geometry } = buildBoneChainFromPoints(pts.map(world));
    parts.push({
      name,
      position,
      geometry: { ...geometry, width, height: width, taper },
    });
  };

  /** Linear interpolation of a vertical column between two heights. */
  const column = (y0: number, y1: number, links: number, x = 0, z = 0): P3[] => {
    const pts: P3[] = [];
    for (let i = 0; i <= links; i++) pts.push([x, y0 + ((y1 - y0) * i) / links, z]);
    return pts;
  };

  // ---------------------------------------------------------------- Pelvis
  if (params.trianglePelvis) {
    // Two links from the spine base down/out to each thigh (Max's triangle).
    for (const s of [-1, 1] as const) {
      pushChain(`${N} ${s < 0 ? 'L' : 'R'} Pelvis`, [
        [0, yPelvis, 0],
        [s * hipX, yPelvis - H * 0.02, 0],
      ], boneW * 1.15, 0.6);
    }
  } else {
    pushChain(`${N} Pelvis`, [
      [-hipX, yPelvis, 0],
      [hipX, yPelvis, 0],
    ], boneW * 1.2, 0.8);
  }

  // ----------------------------------------------------------- Spine chain
  // Spine links from pelvis to shoulder, then neck links, then head.
  const spinePts: P3[] = column(yPelvis, yShoulder, params.spineLinks);
  const neckPts: P3[] = column(yShoulder, yNeck, params.neckLinks).slice(1);
  pushChain(`${N} Spine`, [...spinePts, ...neckPts], boneW * 1.1, 0.6);

  // Head as its own chain so it can be posed independently (boxed head).
  pushChain(`${N} Head`, [
    [0, yNeck, 0],
    [0, yHead, 0],
    [0, yHeadTop, 0],
  ], H * 0.05, 0.9);

  // -------------------------------------------------------------- Ponytails
  const ponytail = (idx: 1 | 2, links: number) => {
    if (links <= 0) return;
    const pts: P3[] = [[0, yHead, -H * 0.02 * idx]];
    for (let i = 1; i <= links; i++) {
      pts.push([0, yHead - (H * 0.05 * i) / links, -H * (0.04 + 0.05 * i / links)]);
    }
    pushChain(`${N} Ponytail${idx}`, pts, boneW * 0.7, 0.4);
  };
  ponytail(1, params.ponytail1Links);
  ponytail(2, params.ponytail2Links);

  // ------------------------------------------------------------------ Arms
  if (params.arms) {
    for (const s of [-1, 1] as const) {
      const side = s < 0 ? 'L' : 'R';
      // Clavicle origin: neck (default) or top spine link (Triangle Neck off).
      const clavY = params.triangleNeck ? yNeck : yShoulder;
      const armPts: P3[] = [
        [0, clavY, 0],
        [s * shoulderX, yShoulder, 0],
        [s * (shoulderX + H * 0.15), yElbow, 0],
      ];
      // Forearm twist links subdivide elbow → wrist.
      const twist = params.forearmTwistLinks;
      const eX = s * (shoulderX + H * 0.15);
      const wX = s * (shoulderX + H * 0.20);
      const seg = Math.max(1, twist + 1);
      for (let i = 1; i <= seg; i++) {
        armPts.push([eX + ((wX - eX) * i) / seg, yElbow + ((yWrist - yElbow) * i) / seg, 0]);
      }
      pushChain(`${N} ${side} Arm`, armPts, boneW, 0.5);

      // Hand + fingers.
      const handRoot: P3 = [wX, yWrist, 0];
      const handTip: P3 = [s * (shoulderX + H * 0.235), yWrist - H * 0.045, 0];
      pushChain(`${N} ${side} Hand`, [handRoot, handTip], boneW * 0.8, 0.7);

      if (params.fingers > 0) {
        const fLen = H * 0.075;
        for (let f = 0; f < params.fingers; f++) {
          const isThumb = params.fingers >= 5 && f === 0;
          const spread = params.fingers > 1 ? (f / (params.fingers - 1) - 0.5) : 0;
          const zOff = spread * H * 0.05;
          const len = isThumb ? fLen * 0.7 : fLen * (1 - Math.abs(spread) * 0.35);
          const pts: P3[] = [handTip];
          const dirX = s * (isThumb ? 0.55 : 1);
          const dirY = isThumb ? -0.4 : -0.9;
          const dirZ = isThumb ? (zOff / H) * 4 : 0;
          for (let l = 1; l <= params.fingerLinks; l++) {
            const t = l / params.fingerLinks;
            pts.push([
              handTip[0] + dirX * len * t,
              handTip[1] + dirY * len * t * 0.6,
              handTip[2] + zOff + dirZ * len * t,
            ]);
          }
          pushChain(`${N} ${side} Finger${String(f).padStart(2, '0')}`, pts, boneW * 0.35, 0.4);
        }
      }
    }
  }

  // ------------------------------------------------------------------ Legs
  for (const s of [-1, 1] as const) {
    const side = s < 0 ? 'L' : 'R';
    const legPts: P3[] = [[s * hipX, yPelvis, 0], [s * hipX, yKnee, 0]];
    if (params.legLinks === 4) {
      // Extra link (digitigrade / horse leg): hock between knee and ankle.
      legPts.push([s * hipX, yFloor + H * 0.14, -H * 0.01]);
    }
    legPts.push([s * hipX, yAnkle, 0]);
    pushChain(`${N} ${side} Leg`, legPts, boneW * 1.1, 0.5);

    // Foot: ankle → ball, with Ankle Attach sliding the ankle along the foot.
    const footLen = H * 0.145;
    const heelZ = -footLen * params.ankleAttach;
    const ballZ = heelZ + footLen * 0.72;
    pushChain(`${N} ${side} Foot`, [
      [s * hipX, yAnkle, heelZ],
      [s * hipX, yFloor + H * 0.012, ballZ],
    ], boneW * 0.9, 0.6);

    // Toes.
    const toeLen = footLen * 0.28;
    for (let t = 0; t < params.toes; t++) {
      const spread = params.toes > 1 ? (t / (params.toes - 1) - 0.5) : 0;
      const xOff = s * hipX + spread * H * 0.035;
      const pts: P3[] = [[xOff, yFloor + H * 0.012, ballZ]];
      for (let l = 1; l <= params.toeLinks; l++) {
        pts.push([xOff, yFloor + H * 0.01, ballZ + (toeLen * l) / params.toeLinks]);
      }
      pushChain(`${N} ${side} Toe${String(t).padStart(2, '0')}`, pts, boneW * 0.3, 0.4);
    }
  }

  // ------------------------------------------------------------------ Tail
  if (params.tailLinks > 0) {
    const pts: P3[] = [[0, yPelvis, 0]];
    const tailLen = H * 0.45;
    for (let i = 1; i <= params.tailLinks; i++) {
      const t = i / params.tailLinks;
      pts.push([0, yPelvis - H * 0.12 * t, -tailLen * t]);
    }
    pushChain(`${N} Tail`, pts, boneW * 0.8, 0.3);
  }

  // ----------------------------------------------------------------- Props
  for (let i = 1; i <= params.props; i++) {
    const s = i === 2 ? -1 : 1;
    const px = s * (shoulderX + H * 0.26);
    pushChain(`${N} Prop${i}`, [
      [px, yWrist, 0],
      [px, yWrist, H * 0.10],
    ], boneW * 0.6, 0.9);
  }

  return parts;
}

/** Rough part count preview for the UI (before committing the biped). */
export function bipedBoneCount(p?: Partial<BipedParams>): number {
  return buildBiped(normalizeBipedParams(p)).length;
}
