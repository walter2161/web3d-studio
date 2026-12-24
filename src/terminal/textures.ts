// Procedural textures. Pure pixel generators (tileable, seeded) so they can be
// unit-tested; the viewport turns them into GPU textures on demand, which
// keeps scene files small (only the recipe is stored, not the pixels).
import { fbm, noise3 } from './rng';

export const TEXTURE_TYPES = ['noise', 'wood', 'marble', 'brick', 'metal', 'skin', 'grass', 'checker'] as const;
export type TextureType = typeof TEXTURE_TYPES[number];

export interface TextureRecipe {
  type: TextureType;
  seed: number;
  /** Feature scale: higher = smaller details. */
  scale: number;
  color1: string;
  color2: string;
  size: number;
}

export const TEXTURE_DEFAULTS: Record<TextureType, { color1: string; color2: string; scale: number }> = {
  noise:   { color1: '#3a3a3a', color2: '#d8d8d8', scale: 6 },
  wood:    { color1: '#6b4423', color2: '#b98a55', scale: 4 },
  marble:  { color1: '#f2f0ea', color2: '#6f7480', scale: 3 },
  brick:   { color1: '#9c4a34', color2: '#cfc8bd', scale: 6 },
  metal:   { color1: '#8f959c', color2: '#d5dade', scale: 8 },
  skin:    { color1: '#d9a284', color2: '#f0c8ae', scale: 12 },
  grass:   { color1: '#2f6b2a', color2: '#7fae45', scale: 10 },
  checker: { color1: '#222222', color2: '#eeeeee', scale: 8 },
};

const hex = (h: string) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * Sample a texture at (u, v) in [0, 1). Returns the colour mix factor t
 * (0 = color1, 1 = color2) and a height in [0, 1] used for normal/displacement.
 */
export function sampleTexture(r: Pick<TextureRecipe, 'type' | 'seed' | 'scale'>, u: number, v: number): { t: number; h: number } {
  const s = Math.max(1, Math.round(r.scale));
  const x = u * s, y = v * s, seed = r.seed;
  switch (r.type) {
    case 'noise': { const n = fbm(x, y, 0.5, seed, 5, s); return { t: n, h: n }; }
    case 'wood': {
      const warp = fbm(x, y, 0.3, seed, 3, s) * 2;
      const rings = (Math.sin((x + warp) * Math.PI * 2) + 1) / 2;
      const grain = noise3(x * 6, y * 40, 0.7, seed + 7, s * 6, s * 40);
      const t = Math.max(0, Math.min(1, rings * 0.8 + grain * 0.2));
      return { t, h: 0.5 + (rings - 0.5) * 0.3 + (grain - 0.5) * 0.15 };
    }
    case 'marble': {
      const turb = fbm(x, y, 0.2, seed, 5, s) * 5;
      const vein = Math.abs(Math.sin((x + y) * Math.PI * 2 + turb));
      const t = 1 - smooth(0.0, 0.35, vein);
      return { t, h: 0.5 };
    }
    case 'brick': {
      const rows = s, cols = Math.max(1, Math.round(s / 2));
      const ry = v * rows, row = Math.floor(ry);
      const rx = u * cols + (row % 2) * 0.5;
      const fx = rx - Math.floor(rx), fy = ry - row;
      const mortar = 0.06;
      const inBrick = fx > mortar * 0.5 && fx < 1 - mortar * 0.5 && fy > mortar && fy < 1 - mortar;
      const tone = noise3((Math.floor(rx) % cols) + 0.5, row + 0.5, 0, seed) * 0.35 + fbm(u * s * 4, v * s * 4, 0, seed + 3, 3, s * 4) * 0.2;
      return inBrick ? { t: Math.min(0.5, tone), h: 0.8 + tone * 0.2 } : { t: 1, h: 0.25 };
    }
    case 'metal': {
      const streak = fbm(x, y * 24, 0.1, seed, 3, s, 0.5, 2, s * 24);
      const blotch = fbm(x, y, 0.9, seed + 11, 3, s);
      const t = Math.max(0, Math.min(1, streak * 0.7 + blotch * 0.3));
      return { t, h: 0.5 + (streak - 0.5) * 0.25 };
    }
    case 'skin': {
      const pores = fbm(x * 3, y * 3, 0.4, seed, 3, s * 3);
      const tone = fbm(x, y, 0.8, seed + 5, 2, s);
      return { t: Math.max(0, Math.min(1, tone * 0.8 + pores * 0.2)), h: 0.5 + (pores - 0.5) * 0.5 };
    }
    case 'grass': {
      const blades = fbm(x * 4, y, 0.2, seed, 4, s * 4, 0.5, 2, s);
      const patch = fbm(x, y, 0.6, seed + 9, 2, s);
      return { t: Math.max(0, Math.min(1, blades * 0.6 + patch * 0.4)), h: blades };
    }
    case 'checker':
    default: {
      const c = (Math.floor(x) + Math.floor(y)) % 2 === 0 ? 0 : 1;
      return { t: c, h: 0.5 };
    }
  }
}

/** RGBA colour pixels for a recipe. */
export function texturePixels(r: TextureRecipe): Uint8ClampedArray {
  const n = r.size, a = hex(r.color1), b = hex(r.color2);
  const out = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const { t } = sampleTexture(r, x / n, y / n);
    const o = (y * n + x) * 4;
    out[o] = a[0] + (b[0] - a[0]) * t;
    out[o + 1] = a[1] + (b[1] - a[1]) * t;
    out[o + 2] = a[2] + (b[2] - a[2]) * t;
    out[o + 3] = 255;
  }
  return out;
}

/** Tangent-space normal map (RGBA) derived from the recipe's height field. */
export function normalPixels(r: TextureRecipe, strength = 1): Uint8ClampedArray {
  const n = r.size;
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) h[y * n + x] = sampleTexture(r, x / n, y / n).h;
  const out = new Uint8ClampedArray(n * n * 4);
  const at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  const k = strength * 4;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k;
    const l = Math.hypot(dx, dy, 1);
    const o = (y * n + x) * 4;
    out[o] = (-dx / l * 0.5 + 0.5) * 255;
    out[o + 1] = (-dy / l * 0.5 + 0.5) * 255;
    out[o + 2] = (1 / l * 0.5 + 0.5) * 255;
    out[o + 3] = 255;
  }
  return out;
}

export const recipeKey = (r: TextureRecipe, kind: string) => `${kind}|${r.type}|${r.seed}|${r.scale}|${r.color1}|${r.color2}|${r.size}`;
