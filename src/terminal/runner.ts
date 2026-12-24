// Script runner: executes JavaScript (with await) against the w3d object.
// A whole run is one transaction: one Undo step on success, full rollback on
// error or Stop.
import { core } from './core';
import { W3DAbort } from './validate';
import { safeJson } from './scene';
import type { RunResult } from './types';

const AsyncFunction = Object.getPrototypeOf(async function () { /* noop */ }).constructor as new (...args: string[]) => (...a: any[]) => Promise<any>;
const FRAME = /(?:<anonymous>|> (?:Async)?Function|eval[^:\s]*):(\d+):(\d+)/;

let headerLines: number | null = null;
/** Lines the engine puts before the first line of a compiled function body. */
function headerOffset(): number {
  if (headerLines !== null) return headerLines;
  headerLines = 2;
  try { new Function('w3d', 'console', 'throw new Error("probe")')(); }
  catch (e: any) { const m = FRAME.exec(String(e?.stack || '')); if (m) headerLines = parseInt(m[1], 10) - 1; }
  return headerLines;
}

function lineFromStack(err: any, extra: number): number | undefined {
  const stack = String(err?.stack || '');
  for (const l of stack.split('\n')) {
    const m = FRAME.exec(l);
    if (m) { const n = parseInt(m[1], 10) - headerOffset() - extra; return n >= 1 ? n : undefined; }
  }
  return undefined;
}

/** Best-effort line of a syntax error: the shortest prefix that fails the same way. */
function syntaxErrorLine(code: string, message: string): number | undefined {
  const lines = code.split('\n');
  if (lines.length > 3000) return undefined;
  for (let n = 1; n <= lines.length; n++) {
    try { new AsyncFunction('w3d', 'console', lines.slice(0, n).join('\n')); return undefined; }
    catch (e: any) { if (e?.message === message) return n; }
  }
  return undefined;
}

type Listener = (e: RunResult['logs'][number]) => void;
const listeners = new Set<Listener>();
export const onLog = (fn: Listener) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

let running = false;
export const isRunning = () => running;
/** Ask the running script to stop: it ends at its next w3d command or await. */
export function stop() { if (running) core.abort(); }

export async function runScript(code: string, w3d: any): Promise<RunResult> {
  const logs: RunResult['logs'] = [];
  if (typeof code !== 'string') return { ok: false, logs, error: 'w3d.run: o código deve ser um texto (string).' };
  if (running) return { ok: false, logs, error: 'Já existe um script em execução. Use Stop (w3d.stop()) ou aguarde terminar.' };
  running = true;
  const emit = (e: RunResult['logs'][number]) => { logs.push(e); listeners.forEach((fn) => fn(e)); };
  const fmt = (args: any[]) => args.map((a) => (typeof a === 'string' ? a : safeJson(a))).join(' ');
  const consoleProxy = {
    log: (...a: any[]) => emit({ level: 'log', text: fmt(a) }),
    info: (...a: any[]) => emit({ level: 'info', text: fmt(a) }),
    warn: (...a: any[]) => emit({ level: 'warn', text: fmt(a) }),
    error: (...a: any[]) => emit({ level: 'error', text: fmt(a) }),
    debug: (...a: any[]) => emit({ level: 'log', text: fmt(a) }),
    table: (...a: any[]) => emit({ level: 'log', text: fmt(a) }),
  };
  core.setSink(emit);
  core.clearAbort();
  let extra = 0;
  try {
    // A single expression ("w3d.help()") returns its value without "return".
    let fn: (...a: any[]) => Promise<any>;
    try {
      fn = new AsyncFunction('w3d', 'console', `return (\n${code}\n);`);
      extra = 1;
    } catch {
      try { fn = new AsyncFunction('w3d', 'console', code); }
      catch (e: any) {
        const line = syntaxErrorLine(code, e?.message);
        return { ok: false, logs, error: `Erro de sintaxe: ${e?.message || e}`, line };
      }
    }
    core.begin(false);
    try {
      const result = await fn(w3d, consoleProxy);
      core.check();
      core.commit();
      return { ok: true, result, logs };
    } catch (e: any) {
      core.rollback();
      if (e instanceof W3DAbort) return { ok: false, logs, error: 'Execução interrompida. Tudo o que o script tinha feito foi desfeito.' };
      const line = lineFromStack(e, extra);
      return { ok: false, logs, error: `${e?.name && e.name !== 'Error' && e.name !== 'W3DError' ? e.name + ': ' : ''}${e?.message ?? String(e)}`, line };
    }
  } finally {
    core.setSink(null);
    core.clearAbort();
    running = false;
  }
}
