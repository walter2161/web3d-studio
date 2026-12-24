// Core: the working copy of the scene during a run, the transaction that makes
// a whole run one Undo step (and rolls everything back on error), and logging.
import { getHost } from './host';
import { W3DAbort, W3DError } from './validate';
import type { SceneObject, AnimationTrack, RunResult } from './types';

type LogEntry = RunResult['logs'][number];

interface Tx {
  objects: SceneObject[];
  tracks: AnimationTrack[];
  selection: string[];
  env: Record<string, any>;
  dirty: boolean;
  implicit: boolean;
}

export const LIMITS = {
  /** A single operation above this many triangles is refused unless allowHeavy is on. */
  maxTrianglesPerOp: 1_500_000,
  /** Warn above this many triangles in one operation. */
  warnTrianglesPerOp: 250_000,
  warnObjects: 1500,
  maxObjects: 20000,
};

class Core {
  objects: SceneObject[] = [];
  tracks: AnimationTrack[] = [];
  selection: string[] = [];
  allowHeavy = false;
  /** Where the last marching-cubes job ran (for diagnostics). */
  lastJob: 'worker' | 'main' | null = null;
  private tx: Tx | null = null;
  private flushQueued = false;
  private tracksDirty = false;
  private selDirty = false;
  private counter = 0;
  private abortFlag = false;
  private sink: ((e: LogEntry) => void) | null = null;
  private warnedObjects = false;

  // ---- logging -----------------------------------------------------------
  setSink(fn: ((e: LogEntry) => void) | null) { this.sink = fn; }
  emit(level: LogEntry['level'], text: string, image?: string) {
    if (this.sink) this.sink({ level, text, image });
    else if (level === 'warn') console.warn('[w3d]', text);
  }
  warn(text: string) { this.emit('warn', text); }

  // ---- abort -------------------------------------------------------------
  abort() { this.abortFlag = true; }
  clearAbort() { this.abortFlag = false; }
  check() { if (this.abortFlag) throw new W3DAbort(); }

  // ---- transaction -------------------------------------------------------
  get inTransaction() { return !!this.tx; }
  sync() {
    const h = getHost();
    this.objects = h.getObjects().slice();
    this.tracks = h.getTracks().slice();
    this.selection = h.getSelection().slice();
  }
  begin(implicit = false) {
    if (this.tx) return;
    const h = getHost();
    this.sync();
    this.tx = { objects: h.getObjects(), tracks: h.getTracks(), selection: h.getSelection(), env: { ...h.getEnv() }, dirty: false, implicit };
    this.warnedObjects = false;
    if (implicit) setTimeout(() => { if (this.tx?.implicit) this.commit(); }, 0);
  }
  /** Called by every command: honours Stop and opens an implicit transaction
   *  when a command is used outside w3d.run (e.g. from the browser console). */
  ensure() {
    this.check();
    if (!this.tx) this.begin(true);
  }
  touch(what: 'objects' | 'tracks' | 'selection' | 'env' = 'objects') {
    if (!this.tx) this.begin(true);
    if (what !== 'selection') this.tx!.dirty = true;
    if (what === 'tracks') this.tracksDirty = true;
    if (what === 'selection') this.selDirty = true;
    if (!this.flushQueued) {
      this.flushQueued = true;
      queueMicrotask(() => this.flush());
    }
    if (what === 'objects' && !this.warnedObjects && this.objects.length > LIMITS.warnObjects) {
      this.warnedObjects = true;
      this.warn(`Cena pesada: ${this.objects.length} objetos. A interface pode ficar lenta — prefira w3d.scatter (instâncias) para repetir objetos.`);
    }
    if (this.objects.length > LIMITS.maxObjects && !this.allowHeavy) {
      throw new W3DError(`limite de ${LIMITS.maxObjects} objetos atingido. Use w3d.scatter para instâncias ou w3d.config({ allowHeavy: true }).`);
    }
  }
  flush() {
    this.flushQueued = false;
    const h = getHost();
    h.setObjects(this.objects.slice());
    if (this.tracksDirty) { h.setTracks(this.tracks.slice()); this.tracksDirty = false; }
    if (this.selDirty) { h.setSelection(this.selection.slice()); this.selDirty = false; }
  }
  commit() {
    const tx = this.tx;
    if (!tx) return;
    this.flush();
    if (tx.dirty) getHost().pushUndo(tx.objects, tx.tracks);
    this.tx = null;
  }
  rollback() {
    const tx = this.tx;
    if (!tx) return;
    const h = getHost();
    h.setObjects(tx.objects);
    h.setTracks(tx.tracks);
    h.setSelection(tx.selection);
    if (tx.dirty) h.setEnv(tx.env);
    this.tx = null;
    this.flushQueued = false;
    this.tracksDirty = false;
    this.selDirty = false;
    this.sync();
  }

  /** Run something outside the transaction (undo/redo): what came before is
   *  committed as its own Undo step, and a run's transaction reopens after. */
  async outside(fn: () => Promise<void>) {
    this.check();
    const explicit = !!this.tx && !this.tx.implicit;
    this.commit();
    await fn();
    if (explicit) this.begin(false); else this.sync();
  }

  /** Refuse/warn on very heavy single operations before doing the work. */
  budget(triangles: number, cmd: string) {
    if (triangles > LIMITS.maxTrianglesPerOp && !this.allowHeavy) {
      throw new W3DError(`operação muito pesada (~${Math.round(triangles / 1000)} mil triângulos; limite ${LIMITS.maxTrianglesPerOp / 1000} mil). Reduza resolução/segmentos ou chame w3d.config({ allowHeavy: true }) antes.`, cmd);
    }
    if (triangles > LIMITS.warnTrianglesPerOp) {
      this.warn(`w3d.${cmd}: operação pesada (~${Math.round(triangles / 1000)} mil triângulos). A cena pode ficar lenta.`);
    }
  }

  // ---- object store ------------------------------------------------------
  uid(prefix: string) {
    this.counter += 1;
    return `${prefix}_${Date.now().toString(36)}_${this.counter.toString(36)}`;
  }
  uniqueName(base: string, explicit?: string) {
    const names = new Set(this.objects.map((o) => o.name));
    if (explicit) {
      if (!names.has(explicit)) return explicit;
      let i = 2;
      while (names.has(`${explicit}_${i}`)) i++;
      return `${explicit}_${i}`;
    }
    let i = 1;
    while (names.has(`${base}${String(i).padStart(3, '0')}`)) i++;
    return `${base}${String(i).padStart(3, '0')}`;
  }
  get(id: string): SceneObject | undefined { return this.objects.find((o) => o.id === id); }
  add(o: SceneObject) { this.ensure(); this.objects.push(o); this.touch(); return o; }
  addFront(o: SceneObject) { this.ensure(); this.objects.unshift(o); this.touch(); return o; }
  update(id: string, patch: Partial<SceneObject> | ((o: SceneObject) => Partial<SceneObject>)) {
    this.ensure();
    const i = this.objects.findIndex((o) => o.id === id);
    if (i < 0) throw new W3DError('este objeto não existe mais na cena (foi apagado).');
    const cur = this.objects[i];
    const p = typeof patch === 'function' ? patch(cur) : patch;
    this.objects[i] = { ...cur, ...p };
    this.touch();
    return this.objects[i];
  }
  remove(ids: Iterable<string>) {
    this.ensure();
    const set = new Set(ids);
    if (!set.size) return;
    this.objects = this.objects.filter((o) => !set.has(o.id)).map((o) => {
      let n = o;
      if (o.parentId && set.has(o.parentId)) n = { ...n, parentId: null };
      if (o.groupId && set.has(o.groupId)) n = { ...n, groupId: undefined };
      return n;
    });
    const before = this.tracks.length;
    this.tracks = this.tracks.filter((t) => !set.has(t.objectId));
    if (this.tracks.length !== before) this.tracksDirty = true;
    const sel = this.selection.filter((id) => !set.has(id));
    if (sel.length !== this.selection.length) { this.selection = sel; this.selDirty = true; }
    this.touch();
  }
  setTracks(tracks: AnimationTrack[]) { this.ensure(); this.tracks = tracks; this.touch('tracks'); }
  setSelection(ids: string[]) { this.ensure(); this.selection = ids; this.touch('selection'); }
  setEnv(patch: Record<string, any>) { this.ensure(); this.touch('env'); getHost().setEnv(patch); }

  /** Make sure React has rendered the current working copy. */
  async rendered() {
    this.check();
    if (this.flushQueued || this.tx) this.flush();
    await getHost().afterRender();
    this.check();
  }
}

export const core = new Core();
export type { Core };
