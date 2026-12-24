// Parameter validation with clear, command-scoped messages.
import type { Vec3 } from './types';

export class W3DError extends Error {
  command?: string;
  constructor(message: string, command?: string) {
    super(command ? `w3d.${command}: ${message}` : message);
    this.name = 'W3DError';
    this.command = command;
  }
}
export class W3DAbort extends Error {
  constructor() { super('Execução interrompida (Stop).'); this.name = 'W3DAbort'; }
}

const show = (v: any) => {
  try { const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v); return s && s.length > 60 ? s.slice(0, 57) + '...' : String(s); }
  catch { return String(v); }
};

export interface NumOpts { min?: number; max?: number; int?: boolean; def?: number }

export function num(v: any, name: string, cmd: string, o: NumOpts = {}): number {
  if (v === undefined || v === null) {
    if (o.def !== undefined) return o.def;
    throw new W3DError(`parâmetro "${name}" é obrigatório (número).`, cmd);
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new W3DError(`"${name}" deve ser um número, recebeu ${show(v)}.`, cmd);
  if (o.int && !Number.isInteger(v)) throw new W3DError(`"${name}" deve ser um número inteiro, recebeu ${v}.`, cmd);
  if (o.min !== undefined && v < o.min) throw new W3DError(`"${name}" deve ser ≥ ${o.min}, recebeu ${v}.`, cmd);
  if (o.max !== undefined && v > o.max) throw new W3DError(`"${name}" deve ser ≤ ${o.max}, recebeu ${v}.`, cmd);
  return v;
}

export function vec3(v: any, name: string, cmd: string, def?: Vec3, allowScalar = false): Vec3 {
  if (v === undefined || v === null) {
    if (def) return [def[0], def[1], def[2]];
    throw new W3DError(`parâmetro "${name}" é obrigatório ([x, y, z]).`, cmd);
  }
  if (allowScalar && typeof v === 'number' && Number.isFinite(v)) return [v, v, v];
  if (v && typeof v === 'object' && !Array.isArray(v) && 'x' in v && 'y' in v && 'z' in v) v = [v.x, v.y, v.z];
  if (!Array.isArray(v) || v.length !== 3 || v.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new W3DError(`"${name}" deve ser [x, y, z]${allowScalar ? ' ou um número' : ''}, recebeu ${show(v)}.`, cmd);
  }
  return [v[0], v[1], v[2]];
}

export function oneOf<T extends string>(v: any, name: string, cmd: string, options: readonly T[], def?: T): T {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    throw new W3DError(`parâmetro "${name}" é obrigatório (${options.join(', ')}).`, cmd);
  }
  if (!options.includes(v)) throw new W3DError(`"${name}" deve ser um de: ${options.join(', ')} — recebeu ${show(v)}.`, cmd);
  return v;
}

export function str(v: any, name: string, cmd: string, def?: string): string {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    throw new W3DError(`parâmetro "${name}" é obrigatório (texto).`, cmd);
  }
  if (typeof v !== 'string') throw new W3DError(`"${name}" deve ser texto, recebeu ${show(v)}.`, cmd);
  return v;
}

export function bool(v: any, name: string, cmd: string, def: boolean): boolean {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'boolean') throw new W3DError(`"${name}" deve ser true ou false, recebeu ${show(v)}.`, cmd);
  return v;
}

export function color(v: any, name: string, cmd: string, def?: string): string {
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    throw new W3DError(`parâmetro "${name}" é obrigatório (cor "#rrggbb").`, cmd);
  }
  if (typeof v === 'number' && Number.isFinite(v)) return '#' + (v & 0xffffff).toString(16).padStart(6, '0');
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    const named = NAMED_COLORS[s];
    if (named) return named;
  }
  if (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1)) {
    return '#' + v.map((n) => Math.round(n * 255).toString(16).padStart(2, '0')).join('');
  }
  throw new W3DError(`"${name}" deve ser uma cor ("#rrggbb", nome como "red" ou [r,g,b] de 0 a 1), recebeu ${show(v)}.`, cmd);
}

const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#e53935', green: '#43a047', blue: '#1e88e5', yellow: '#fdd835',
  orange: '#fb8c00', purple: '#8e24aa', pink: '#ec407a', cyan: '#00acc1', gray: '#9e9e9e', grey: '#9e9e9e',
  brown: '#795548', gold: '#d4af37', silver: '#c0c0c0', teal: '#00897b', lime: '#c0ca33', navy: '#1a237e',
  beige: '#e8dcc0', skin: '#e0ac8a', magenta: '#d81b60',
};

/** Reject unknown keys so typos surface immediately instead of being ignored. */
export function checkKeys(o: any, allowed: readonly string[], cmd: string): void {
  if (o === undefined || o === null) return;
  if (typeof o !== 'object' || Array.isArray(o)) throw new W3DError(`esperava um objeto de opções { ... }, recebeu ${show(o)}.`, cmd);
  for (const k of Object.keys(o)) {
    if (allowed.includes(k)) continue;
    const near = allowed.map((a) => [a, lev(a.toLowerCase(), k.toLowerCase())] as const).sort((a, b) => a[1] - b[1])[0];
    const hint = near && near[1] <= 2 ? ` Você quis dizer "${near[0]}"?` : '';
    throw new W3DError(`parâmetro desconhecido "${k}".${hint} Aceitos: ${allowed.join(', ')}.`, cmd);
  }
}

function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

export const DEG = Math.PI / 180;
/** Radians keep 9 decimals so degrees round-trip exactly (90° stays 90°). */
export const r9 = (n: number) => Math.round(n * 1e9) / 1e9 || 0;
export const toRad = (v: Vec3): Vec3 => [r9(v[0] * DEG), r9(v[1] * DEG), r9(v[2] * DEG)];
export const toDeg = (v: Vec3): Vec3 => [r4(v[0] / DEG), r4(v[1] / DEG), r4(v[2] / DEG)];
export const r4 = (n: number) => Math.round(n * 1e4) / 1e4 || 0;
export const r5 = (n: number) => Math.round(n * 1e5) / 1e5 || 0;
