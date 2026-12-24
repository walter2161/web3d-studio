// Walt3D Terminal — public entry. Importing this module registers every
// command; createW3D() assembles the w3d object from the registry.
import './primitives';
import './handle';
import './scene';
import './solids';
import './sdf';
import './world';
import './character';
import { command, allImpls } from './registry';
import { makeMaterial, MATERIAL_KEYS } from './materials';
import { TEXTURE_TYPES } from './textures';
import { isRunning, runScript, stop } from './runner';
import { W3DError } from './validate';
import type { RunResult } from './types';

command({
  name: 'material', group: 'Materiais',
  signature: `w3d.material({ ${MATERIAL_KEYS.join(', ')} }) → material`,
  description: `Material PBR reutilizável (o mesmo formato usado pelo Material Editor). texture: nome ou { type, seed, scale, color1, color2, repeat, size, normal } com textura procedural (${TEXTURE_TYPES.join(', ')}) e normal map gerado junto. transmission = vidro; clearcoat = verniz; opacity < 1 = transparência.`,
  example: 'const vidro = w3d.material({ name: "Vidro", color: "#cfe8ff", roughness: 0.05, transmission: 1, ior: 1.5 })\nconst madeira = w3d.material({ texture: { type: "wood", repeat: 2 }, roughness: 0.7 })\nw3d.sphere().material(vidro)\nw3d.box({ pos: [2, 0, 0], material: madeira })',
  returns: 'material (passe em { material } ou em .material())',
}, (spec: any) => makeMaterial(spec ?? {}, 'material'));

command({ name: 'textures', group: 'Materiais', signature: 'w3d.textures() → nomes', description: 'Lista as texturas procedurais disponíveis.', example: 'w3d.textures()', returns: 'lista de nomes' },
  () => [...TEXTURE_TYPES]);

export interface W3D {
  run(code: string): Promise<RunResult>;
  stop(): void;
  readonly running: boolean;
  readonly version: string;
  [command: string]: any;
}

let instance: W3D | null = null;

/** The w3d object: every registered command plus run/stop. */
export function createW3D(): W3D {
  if (instance) return instance;
  const w3d: any = {};
  for (const [name, fn] of allImpls()) {
    const path = name.split('.');
    let target = w3d;
    for (let i = 0; i < path.length - 1; i++) target = target[path[i]] ??= {};
    target[path[path.length - 1]] = fn;
  }
  w3d.run = (code: string) => {
    if (isRunning()) return Promise.resolve<RunResult>({ ok: false, logs: [], error: 'Já existe um script em execução: w3d.run não pode ser chamado de dentro de outro script.' });
    return runScript(code, w3d);
  };
  w3d.stop = () => stop();
  Object.defineProperty(w3d, 'running', { get: () => isRunning(), enumerable: true });
  w3d.version = '1.0';
  instance = w3d as W3D;
  return instance;
}

/** Expose window.w3d for external automation. */
export function installGlobal(): W3D {
  const w3d = createW3D();
  if (typeof window !== 'undefined') (window as any).w3d = w3d;
  return w3d;
}

export { W3DError };
export type { RunResult };
