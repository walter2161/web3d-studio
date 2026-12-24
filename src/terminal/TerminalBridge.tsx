// Small React pieces that connect the terminal to app state living in
// context providers (the environment), which Studio3D itself cannot read.
import { useEffect, useRef } from 'react';
import { useEnvironment } from '@/components/3ds/r3/EnvironmentContext';

export const envBridge: { get: () => Record<string, any>; set: (patch: Record<string, any>) => void } = {
  get: () => ({}),
  set: () => {},
};

/** Mount inside <EnvironmentProvider> so w3d.sky / w3d.fog drive the real environment. */
export function TerminalEnvBridge() {
  const { env, setEnv } = useEnvironment();
  const ref = useRef(env);
  ref.current = env;
  useEffect(() => {
    envBridge.get = () => ref.current as any;
    envBridge.set = (patch) => { ref.current = { ...ref.current, ...patch } as any; setEnv(patch as any); };
    return () => { envBridge.get = () => ({}); envBridge.set = () => {}; };
  }, [setEnv]);
  return null;
}

/** Resolves after the browser has painted (with a fallback for hidden tabs). */
export function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, 0)));
    setTimeout(finish, 400);
  });
}
