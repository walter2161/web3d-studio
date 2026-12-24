import { describe, it, expect, beforeEach } from 'vitest';
import { fresh, host } from './helpers';
import { allDocs } from '../registry';

let w3d: any;
beforeEach(() => { w3d = fresh(); });

describe('w3d.run', () => {
  it('returns { ok, result, logs } and captures console output', async () => {
    const r = await w3d.run('console.log("oi", { a: 1 }); console.warn("cuidado"); return 1 + 2');
    expect(r.ok).toBe(true);
    expect(r.result).toBe(3);
    expect(r.logs.map((l: any) => l.level)).toEqual(['log', 'warn']);
    expect(r.logs[0].text).toContain('oi');
  });

  it('evaluates a single expression without "return"', async () => {
    const r = await w3d.run('2 * 21');
    expect(r).toMatchObject({ ok: true, result: 42 });
  });

  it('supports await', async () => {
    const r = await w3d.run('await w3d.sleep(5); const v = await Promise.resolve(7); return v');
    expect(r).toMatchObject({ ok: true, result: 7 });
  });

  it('a whole run is exactly one undo step', async () => {
    const r = await w3d.run('w3d.box(); w3d.sphere(); w3d.cone(); return w3d.list().length');
    expect(r.result).toBe(3);
    expect(host().getObjects()).toHaveLength(3);
    host().undo();
    expect(host().getObjects()).toHaveLength(0);
    host().redo();
    expect(host().getObjects()).toHaveLength(3);
  });

  it('a failing run undoes everything it did and reports the line', async () => {
    await w3d.run('w3d.box({ name: "Fica" })');
    const r = await w3d.run('w3d.sphere()\nw3d.cone()\nw3d.box({ largura: 2 })\nw3d.torus()');
    expect(r.ok).toBe(false);
    expect(r.line).toBe(3);
    expect(r.error).toContain('largura');
    expect(host().getObjects().map((o) => o.name)).toEqual(['Fica']);
    // The failed run left no undo step behind: one undo removes "Fica".
    host().undo();
    expect(host().getObjects()).toHaveLength(0);
  });

  it('reports the line of a plain JavaScript error', async () => {
    const r = await w3d.run('const a = 1\nconst b = 2\nnaoExiste()\n');
    expect(r.ok).toBe(false);
    expect(r.line).toBe(3);
    expect(r.error).toContain('naoExiste');
  });

  it('reports syntax errors with a line', async () => {
    const r = await w3d.run('const a = 1\nconst b = = 2\nreturn a');
    expect(r.ok).toBe(false);
    expect(r.error).toContain('sintaxe');
    expect(r.line).toBe(2);
  });

  it('undoes keyframes too when the run fails', async () => {
    const r = await w3d.run('const b = w3d.box(); b.key(0); b.key(10, { pos: [1, 0, 0] }); throw new Error("falhou")');
    expect(r.ok).toBe(false);
    expect(host().getTracks()).toHaveLength(0);
    expect(host().getObjects()).toHaveLength(0);
  });

  it('Stop interrupts at the next command and rolls back', async () => {
    const p = w3d.run('for (let i = 0; i < 1000; i++) { w3d.box(); await w3d.sleep(1) }');
    await new Promise((r) => setTimeout(r, 30));
    expect(w3d.running).toBe(true);
    w3d.stop();
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.error).toContain('interrompida');
    expect(host().getObjects()).toHaveLength(0);
    expect(w3d.running).toBe(false);
    // The terminal is usable again afterwards.
    expect((await w3d.run('w3d.box(); return w3d.list().length')).result).toBe(1);
  });

  it('refuses a second run while one is in progress', async () => {
    const p = w3d.run('await w3d.sleep(30); return 1');
    const second = await w3d.run('return 2');
    expect(second.ok).toBe(false);
    expect((await p).result).toBe(1);
  });

  it('rejects non-string code', async () => {
    const r = await w3d.run(123 as any);
    expect(r.ok).toBe(false);
  });

  it('commands used outside run() still become one undo step', async () => {
    w3d.box();
    w3d.sphere();
    await new Promise((r) => setTimeout(r, 10));
    expect(host().getObjects()).toHaveLength(2);
    host().undo();
    expect(host().getObjects()).toHaveLength(0);
  });
});

describe('help and schema', () => {
  const resolve = (w: any, name: string) => name.split('.').reduce((o, k) => o?.[k], w);

  it('every documented command exists, and every command is documented', () => {
    const docs = allDocs().filter((d) => !d.name.startsWith('.'));
    for (const d of docs) expect(typeof resolve(w3d, d.name), `w3d.${d.name}`).toBe('function');
    const documented = new Set(docs.map((d) => d.name));
    const walk = (o: any, prefix = ''): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'function' ? [prefix + k] : v && typeof v === 'object' ? walk(v, prefix + k + '.') : []));
    for (const name of walk(w3d)) {
      if (name === 'run' || name === 'stop') continue;
      expect(documented.has(name), `w3d.${name} sem documentação`).toBe(true);
    }
  });

  it('every documented handle method exists on the returned objects', async () => {
    const samples = [w3d.box(), w3d.character(), w3d.biped()];
    for (const d of allDocs().filter((x) => x.name.startsWith('.'))) {
      const m = d.name.slice(1);
      expect(samples.some((s) => typeof (s as any)[m] === 'function'), `handle${d.name}`).toBe(true);
    }
  });

  it('help() lists commands and help(name) shows signature and example', () => {
    const all = w3d.help();
    for (const name of ['box', 'terrain', 'character', 'inspect', 'snapshot', 'schema']) expect(all).toContain(name);
    const one = w3d.help('box');
    expect(one).toContain('w3d.box(');
    expect(one).toContain('Exemplo');
    expect(w3d.help('naoexiste')).toContain('Nenhum comando');
  });

  it('schema() is JSON with every command', () => {
    const s = w3d.schema();
    expect(JSON.parse(JSON.stringify(s)).commands.length).toBe(allDocs().length);
    for (const c of s.commands) { expect(c.signature).toBeTruthy(); expect(c.example).toBeTruthy(); expect(c.description).toBeTruthy(); }
  });

  // Commands that need the real viewport or browser storage are exercised in the app, not here.
  const NEEDS_APP = new Set(['snapshot', 'materialToEditor', 'run', 'stop']);
  for (const d of allDocs()) {
    if (NEEDS_APP.has(d.name)) continue;
    it(`documented example runs: ${d.name}`, async () => {
      const w = fresh();
      const r = await w.run(d.example);
      expect(r.error, d.example).toBeUndefined();
    });
  }
});
