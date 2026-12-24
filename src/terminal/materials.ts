// PBR materials for the terminal. The payload is the same object the Material
// Editor assigns to scene objects, extended with physical extras
// (transmission, clearcoat) and procedural texture recipes.
import { W3DError, bool, checkKeys, color, num, oneOf, str } from './validate';
import { TEXTURE_DEFAULTS, TEXTURE_TYPES, type TextureRecipe, type TextureType } from './textures';

export const MATERIAL_KEYS = [
  'name', 'color', 'metalness', 'roughness', 'emissive', 'emissiveIntensity', 'opacity', 'transmission', 'ior', 'thickness',
  'clearcoat', 'clearcoatRoughness', 'twoSided', 'texture', 'vertexColors',
] as const;
const TEXTURE_KEYS = ['type', 'seed', 'scale', 'color1', 'color2', 'repeat', 'size', 'normal'] as const;

export interface MaterialPayload {
  w3d: true;
  type: 'Standard';
  name: string;
  color: string;
  metalness: number;
  roughness: number;
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  transmission: number;
  ior: number;
  thickness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  twoSided: boolean;
  vertexColors?: boolean;
  map?: any;
  normalMap?: any;
  normalScale?: number;
}

const EDITOR_TYPES = ['Standard', 'Blend', 'Composite', 'Double Sided', 'Multi/Sub-Object', 'Raytrace', 'Matte/Shadow', 'Top/Bottom', 'Shellac', 'Morpher'];
let matCounter = 0;

export function textureRecipe(spec: any, cmd: string): { recipe: TextureRecipe; repeat: [number, number]; normal: number } {
  if (typeof spec === 'string') spec = { type: spec };
  checkKeys(spec, TEXTURE_KEYS, cmd + ' (texture)');
  const type = oneOf<TextureType>(spec.type, 'texture.type', cmd, TEXTURE_TYPES);
  const d = TEXTURE_DEFAULTS[type];
  const size = num(spec.size, 'texture.size', cmd, { def: 256, int: true, min: 16, max: 1024 });
  if ((size & (size - 1)) !== 0) throw new W3DError(`"texture.size" deve ser potência de 2 (64, 128, 256, 512...), recebeu ${size}.`, cmd);
  let repeat: [number, number] = [1, 1];
  if (spec.repeat !== undefined) {
    if (typeof spec.repeat === 'number') repeat = [spec.repeat, spec.repeat];
    else if (Array.isArray(spec.repeat) && spec.repeat.length === 2 && spec.repeat.every((n: any) => typeof n === 'number' && n > 0)) repeat = [spec.repeat[0], spec.repeat[1]];
    else throw new W3DError('"texture.repeat" deve ser um número ou [u, v] positivos.', cmd);
  }
  const normal = spec.normal === undefined || spec.normal === true ? 1 : spec.normal === false ? 0 : num(spec.normal, 'texture.normal', cmd, { min: 0, max: 5 });
  return {
    recipe: {
      type,
      seed: num(spec.seed, 'texture.seed', cmd, { def: 1, int: true }),
      scale: num(spec.scale, 'texture.scale', cmd, { def: d.scale, min: 1, max: 64 }),
      color1: color(spec.color1, 'texture.color1', cmd, d.color1),
      color2: color(spec.color2, 'texture.color2', cmd, d.color2),
      size,
    },
    repeat,
    normal,
  };
}

/** Validate a material spec (string colour, options object or existing payload). */
export function makeMaterial(spec: any, cmd = 'material'): MaterialPayload {
  if (spec && typeof spec === 'object' && spec.w3d === true && spec.type) return spec as MaterialPayload;
  // Materials assigned by the Material Editor (or carried over from another object) pass through untouched.
  if (spec && typeof spec === 'object' && EDITOR_TYPES.includes(spec.type)) return spec as MaterialPayload;
  if (typeof spec === 'string' || typeof spec === 'number') spec = { color: spec };
  if (!spec || typeof spec !== 'object') throw new W3DError('material deve ser uma cor ("#rrggbb") ou um objeto { color, metalness, roughness, ... }.', cmd);
  checkKeys(spec, MATERIAL_KEYS, cmd);
  const tex = spec.texture !== undefined && spec.texture !== null ? textureRecipe(spec.texture, cmd) : null;
  const opacity = num(spec.opacity, 'opacity', cmd, { def: 1, min: 0, max: 1 });
  const m: MaterialPayload = {
    w3d: true,
    type: 'Standard',
    name: str(spec.name, 'name', cmd, `Material${String(++matCounter).padStart(2, '0')}`),
    color: color(spec.color, 'color', cmd, tex ? '#ffffff' : '#b0b0b0'),
    metalness: num(spec.metalness, 'metalness', cmd, { def: 0, min: 0, max: 1 }),
    roughness: num(spec.roughness, 'roughness', cmd, { def: 0.6, min: 0, max: 1 }),
    emissive: color(spec.emissive, 'emissive', cmd, '#000000'),
    emissiveIntensity: num(spec.emissiveIntensity, 'emissiveIntensity', cmd, { def: spec.emissive ? 1 : 0, min: 0, max: 100 }),
    opacity,
    transmission: num(spec.transmission, 'transmission', cmd, { def: 0, min: 0, max: 1 }),
    ior: num(spec.ior, 'ior', cmd, { def: 1.5, min: 1, max: 2.333 }),
    thickness: num(spec.thickness, 'thickness', cmd, { def: 0.5, min: 0 }),
    clearcoat: num(spec.clearcoat, 'clearcoat', cmd, { def: 0, min: 0, max: 1 }),
    clearcoatRoughness: num(spec.clearcoatRoughness, 'clearcoatRoughness', cmd, { def: 0.1, min: 0, max: 1 }),
    twoSided: bool(spec.twoSided, 'twoSided', cmd, false),
  };
  if (spec.vertexColors !== undefined) m.vertexColors = bool(spec.vertexColors, 'vertexColors', cmd, false);
  if (tex) {
    const fname = `w3d_${tex.recipe.type}_${tex.recipe.seed}.png`;
    m.map = { procedural: tex.recipe, kind: 'color', filename: fname, repeat: tex.repeat };
    if (tex.normal > 0 && tex.recipe.type !== 'checker' && tex.recipe.type !== 'marble') {
      m.normalMap = { procedural: tex.recipe, kind: 'normal', strength: tex.normal, filename: fname.replace('.png', '_n.png'), repeat: tex.repeat };
      m.normalScale = tex.normal;
    }
  }
  return m;
}
