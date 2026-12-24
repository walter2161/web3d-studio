// The host is the bridge to the interface's own scene state. Studio3D
// registers the real one; without it (unit tests, headless use) an in-memory
// host with the same contract is used, so the API behaves identically.
import type { SceneObject, AnimationTrack } from './types';

export interface TerminalHost {
  getObjects(): SceneObject[];
  setObjects(objects: SceneObject[]): void;
  getTracks(): AnimationTrack[];
  setTracks(tracks: AnimationTrack[]): void;
  getSelection(): string[];
  setSelection(ids: string[]): void;
  /** Record one undo step whose "before" state is the given snapshot. */
  pushUndo(objects: SceneObject[], tracks: AnimationTrack[]): void;
  undo(): void;
  redo(): void;
  getFrame(): number;
  setFrame(frame: number): void;
  getEnv(): Record<string, any>;
  setEnv(patch: Record<string, any>): void;
  setActiveViewport(view: string): void;
  getActiveViewport(): string;
  setViewportCamera(view: string, cameraId: string | null): void;
  /** Resolves once the interface has rendered the current state. */
  afterRender(): Promise<void>;
  /** True when a real viewport exists (false in the in-memory host). */
  readonly live: boolean;
}

export function createMemoryHost(): TerminalHost {
  let objects: SceneObject[] = [];
  let tracks: AnimationTrack[] = [];
  let selection: string[] = [];
  let frame = 0;
  let env: Record<string, any> = { backgroundColor: '#0f1419', ambient: '#333333', fogEnabled: false, fogColor: '#808080', fogNear: 10, fogFar: 50, level: 5 };
  let view = 'perspective';
  const undoStack: Array<{ o: SceneObject[]; t: AnimationTrack[] }> = [];
  const redoStack: Array<{ o: SceneObject[]; t: AnimationTrack[] }> = [];
  return {
    live: false,
    getObjects: () => objects,
    setObjects: (o) => { objects = o; },
    getTracks: () => tracks,
    setTracks: (t) => { tracks = t; },
    getSelection: () => selection,
    setSelection: (ids) => { selection = ids; },
    pushUndo: (o, t) => { undoStack.push({ o, t }); redoStack.length = 0; },
    undo: () => { const s = undoStack.pop(); if (!s) return; redoStack.push({ o: objects, t: tracks }); objects = s.o; tracks = s.t; },
    redo: () => { const s = redoStack.pop(); if (!s) return; undoStack.push({ o: objects, t: tracks }); objects = s.o; tracks = s.t; },
    getFrame: () => frame,
    setFrame: (f) => { frame = f; },
    getEnv: () => env,
    setEnv: (p) => { env = { ...env, ...p }; },
    setActiveViewport: (v) => { view = v; },
    getActiveViewport: () => view,
    setViewportCamera: () => {},
    afterRender: () => Promise.resolve(),
  };
}

let current: TerminalHost = createMemoryHost();
const listeners = new Set<() => void>();

export const getHost = (): TerminalHost => current;
export function setHost(host: TerminalHost | null): void {
  current = host ?? createMemoryHost();
  listeners.forEach((fn) => fn());
}
export const onHostChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
