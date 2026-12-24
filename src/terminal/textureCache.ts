// Turns a procedural texture recipe (stored on a material) into a GPU texture
// for the viewport. Cached per recipe so identical materials share one texture.
import * as THREE from 'three';
import { normalPixels, recipeKey, texturePixels, type TextureRecipe } from './textures';

const cache = new Map<string, THREE.DataTexture>();
const urlCache = new Map<string, string>();

export interface ProceduralMapPayload {
  procedural: TextureRecipe;
  kind: 'color' | 'normal';
  strength?: number;
  repeat?: [number, number];
}

export const isProceduralMap = (p: any): p is ProceduralMapPayload => !!p && typeof p === 'object' && !!p.procedural?.type;

export function getProceduralTexture(p: ProceduralMapPayload): THREE.Texture {
  const key = recipeKey(p.procedural, p.kind + (p.kind === 'normal' ? p.strength ?? 1 : '')) + `|${p.repeat?.[0] ?? 1}x${p.repeat?.[1] ?? 1}`;
  let tex = cache.get(key);
  if (!tex) {
    const data = p.kind === 'normal' ? normalPixels(p.procedural, p.strength ?? 1) : texturePixels(p.procedural);
    tex = new THREE.DataTexture(new Uint8Array(data.buffer), p.procedural.size, p.procedural.size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(p.repeat?.[0] ?? 1, p.repeat?.[1] ?? 1);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    if (p.kind === 'color') tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    cache.set(key, tex);
  }
  return tex;
}

/** PNG data URL of a procedural map (used to hand it to the Material Editor). */
export function proceduralDataUrl(p: ProceduralMapPayload): string | null {
  const key = recipeKey(p.procedural, p.kind + (p.strength ?? 1));
  const hit = urlCache.get(key);
  if (hit) return hit;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = p.procedural.size;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  const data = p.kind === 'normal' ? normalPixels(p.procedural, p.strength ?? 1) : texturePixels(p.procedural);
  ctx.putImageData(new ImageData(data as any, p.procedural.size, p.procedural.size), 0, 0);
  const url = canvas.toDataURL('image/png');
  urlCache.set(key, url);
  return url;
}
