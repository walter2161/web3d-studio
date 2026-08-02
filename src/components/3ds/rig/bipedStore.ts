/**
 * bipedStore — module-level Create Biped parameters, shared between the
 * Create panel UI and the viewport creation controller (which runs outside
 * the panel's React tree).
 */

import { BIPED_DEFAULTS, BipedParams, normalizeBipedParams } from './biped';

let params: BipedParams = { ...BIPED_DEFAULTS };
const listeners = new Set<(p: BipedParams) => void>();

export const getBipedParams = (): BipedParams => params;

export const setBipedParams = (patch: Partial<BipedParams>) => {
  params = normalizeBipedParams({ ...params, ...patch });
  listeners.forEach((l) => l(params));
};

export const resetBipedParams = () => {
  params = { ...BIPED_DEFAULTS };
  listeners.forEach((l) => l(params));
};

export const subscribeBipedParams = (fn: (p: BipedParams) => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
