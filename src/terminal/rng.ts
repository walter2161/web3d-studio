// Deterministic randomness: every generator takes a seed, never Math.random.

/** mulberry32 — small, fast, good-enough PRNG. Returns floats in [0, 1). */
export function makeRng(seed = 1) {
  let a = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)],
    chance: (p: number) => next() < p,
  };
}
export type Rng = ReturnType<typeof makeRng>;

const hash3 = (x: number, y: number, z: number, seed: number) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
};
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * 3D value noise in [0, 1]. A period > 0 makes it tile seamlessly along X/Y
 * every that many lattice units (used by the procedural textures).
 */
export function noise3(x: number, y: number, z: number, seed = 0, periodX = 0, periodY = periodX): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = fade(x - xi), yf = fade(y - yi), zf = fade(z - zi);
  const wx = (i: number) => (periodX > 0 ? mod(i, periodX) : i);
  const wy = (i: number) => (periodY > 0 ? mod(i, periodY) : i);
  const x0 = wx(xi), x1 = wx(xi + 1), y0 = wy(yi), y1 = wy(yi + 1), z0 = zi, z1 = zi + 1;
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(hash3(x0, y0, z0, seed), hash3(x1, y0, z0, seed), xf), l(hash3(x0, y1, z0, seed), hash3(x1, y1, z0, seed), xf), yf),
    l(l(hash3(x0, y0, z1, seed), hash3(x1, y0, z1, seed), xf), l(hash3(x0, y1, z1, seed), hash3(x1, y1, z1, seed), xf), yf),
    zf,
  );
}

/** Fractal Brownian motion over noise3, normalised to [0, 1]. */
export function fbm(x: number, y: number, z: number, seed = 0, octaves = 4, periodX = 0, gain = 0.5, lacunarity = 2, periodY = periodX): number {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x * freq, y * freq, z * freq, seed + o * 101, periodX > 0 ? Math.round(periodX * freq) : 0, periodY > 0 ? Math.round(periodY * freq) : 0);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}
