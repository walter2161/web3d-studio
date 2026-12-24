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
import { W3DError, num } from './validate';
import { isHandle } from './handle';
import type { RunResult } from './types';

command({
  name: 'material', group: 'Materiais',
  signature: `w3d.material({ ${MATERIAL_KEYS.join(', ')} }) → material`,
  description: `Material PBR reutilizável (o mesmo formato usado pelo Material Editor). texture: nome ou { type, seed, scale, color1, color2, repeat, size, normal } com textura procedural (${TEXTURE_TYPES.join(', ')}) e normal map gerado junto. transmission = vidro; clearcoat = verniz; opacity < 1 = transparência.`,
  example: 'const vidro = w3d.material({ name: "Vidro", color: "#cfe8ff", roughness: 0.05, transmission: 1, ior: 1.5 })\nconst madeira = w3d.material({ texture: { type: "wood", repeat: 2 }, roughness: 0.7 })\nw3d.sphere().material(vidro)\nw3d.box({ pos: [2, 0, 0], material: madeira })',
  returns: 'material (passe em { material } ou em .material())',
}, (spec: any) => makeMaterial(spec ?? {}, 'material'));

command({
  name: 'materialToEditor', group: 'Materiais', signature: 'await w3d.materialToEditor(material | objeto, slot?) → número do slot',
  description: 'Coloca o material em um slot do Material Editor (o primeiro livre, ou o slot 1–24 informado), para editar pela interface. O caminho inverso é o botão "Get from Sel" do editor, que lê o material do objeto selecionado mantendo transmissão, clearcoat e textura procedural.',
  example: 'const ouro = w3d.material({ name: "Ouro", color: "gold", metalness: 1, roughness: 0.25 })\nawait w3d.materialToEditor(ouro)', returns: 'número do slot (1–24)',
}, async (ref: any, slot?: any) => {
  let payload = ref;
  if (isHandle(ref)) payload = ref.obj.material ?? { color: ref.obj.color };
  payload = makeMaterial(payload, 'materialToEditor');
  if (slot !== undefined) num(slot, 'slot', 'materialToEditor', { int: true, min: 1, max: 24 });
  if (typeof localStorage === 'undefined') throw new W3DError('o Material Editor não está disponível fora da interface.', 'materialToEditor');
  const { importMaterialToSlot } = await import('@/components/3ds/r3/MaterialEditorR3');
  return importMaterialToSlot(payload, slot);
});

command({ name: 'textures', group: 'Materiais', signature: 'w3d.textures() → nomes', description: 'Lista as texturas procedurais disponíveis.', example: 'w3d.textures()', returns: 'lista de nomes' },
  () => [...TEXTURE_TYPES]);

command({ name: 'run', group: 'Utilidades', signature: 'await window.w3d.run(codigo) → { ok, result, logs, error, line }', description: 'Executa JavaScript com await no mesmo estado de cena da interface. Uma execução vira um único Undo; falhas revertem as alterações. Para automação externa use window.w3d.run. Não permite execução recursiva.', example: 'await w3d.run("return 1 + 2")', returns: 'Promise<{ ok, result, logs, error, line }>' }, (code: string) => runScript(code, createW3D()));
command({ name: 'stop', group: 'Utilidades', signature: 'window.w3d.stop()', description: 'Solicita interrupção da execução atual no próximo comando w3d ou await. Não interrompe um loop JavaScript puro que não chama w3d nem cede tempo à interface.', example: 'w3d.stop()' }, () => stop());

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
