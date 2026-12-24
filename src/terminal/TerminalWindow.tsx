// Walt3D Terminal window: dockable (bottom) or floating, resizable, with a
// multi-line editor, output log, examples and searchable command help.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Play, Square, Eraser, FolderOpen, Save, PanelBottom, AppWindow } from 'lucide-react';
import { createW3D } from './index';
import { onLog, stop as stopRun } from './runner';
import { allDocs } from './registry';
import { safeJson } from './scene';
import { EXAMPLES } from './examples';
import type { RunResult } from './types';

type Entry = { kind: 'input' | 'result' | 'log' | 'info' | 'warn' | 'error'; text: string; image?: string; line?: number };
type Dock = 'bottom' | 'float';
type Tab = 'terminal' | 'examples' | 'help';

const LS = 'walt3d:terminal:v1';
const WELCOME: Entry[] = [
  { kind: 'info', text: 'Walt3D Terminal — JavaScript com await e o objeto global w3d.' },
  { kind: 'info', text: 'Ctrl+Enter executa · ↑/↓ na primeira/última linha percorre o histórico · w3d.help() lista os comandos.' },
];
const STARTER = `// Ctrl+Enter para executar
const caixa = w3d.box({ width: 2, height: 1, depth: 1, pos: [0, 0.5, 0], material: { color: "orange", roughness: 0.4 } })
w3d.sphere({ radius: 0.5, pos: [0, 1.5, 0], material: { color: "#4fc3f7", metalness: 0.8, roughness: 0.2 }, parent: caixa })
await w3d.frameAll()
return w3d.inspect().totals`;

interface Saved { dock: Dock; height: number; rect: { x: number; y: number; w: number; h: number }; code: string; history: string[] }
function load(): Saved {
  const def: Saved = { dock: 'bottom', height: 260, rect: { x: 80, y: 90, w: 640, h: 420 }, code: STARTER, history: [] };
  try { const raw = localStorage.getItem(LS); if (raw) return { ...def, ...JSON.parse(raw) }; } catch { /* ignore */ }
  return def;
}

const COLORS: Record<Entry['kind'], string> = { input: '#8fb6ff', result: '#b5f5b0', log: '#e6e6e6', info: '#9aa5b1', warn: '#ffd166', error: '#ff7b7b' };

export interface TerminalWindowProps {
  open: boolean;
  onClose: () => void;
  /** Script delivered from outside (URL): shown for review, never auto-run. */
  pendingScript?: { code: string; source: string } | null;
  onPendingHandled?: () => void;
  /** Where docked terminals render; floating ones ignore it. */
  mode: 'docked' | 'floating';
  onDockChange?: (dock: Dock) => void;
}

export function useTerminalDock(): [Dock, (d: Dock) => void] {
  const [dock, setDock] = useState<Dock>(() => load().dock);
  const set = useCallback((d: Dock) => {
    setDock(d);
    try { localStorage.setItem(LS, JSON.stringify({ ...load(), dock: d })); } catch { /* ignore */ }
  }, []);
  return [dock, set];
}

export function TerminalWindow({ open, onClose, pendingScript, onPendingHandled, mode, onDockChange }: TerminalWindowProps) {
  const saved = useMemo(load, []);
  const [height, setHeight] = useState(saved.height);
  const [rect, setRect] = useState(saved.rect);
  const [code, setCode] = useState(saved.code);
  const [history, setHistory] = useState<string[]>(saved.history);
  const [histIdx, setHistIdx] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [entries, setEntries] = useState<Entry[]>(WELCOME);
  const [running, setRunning] = useState(false);
  const [tab, setTab] = useState<Tab>('terminal');
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState<{ code: string; source: string } | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const outRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const liveRef = useRef(false);
  const w3d = useMemo(() => createW3D(), []);

  // Persist layout, code and history.
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(LS, JSON.stringify({ ...load(), height, rect, code, history: history.slice(-50) })); } catch { /* ignore */ }
    }, 300);
    return () => clearTimeout(t);
  }, [height, rect, code, history]);

  // Live log lines while a script runs from this window.
  useEffect(() => onLog((e) => { if (liveRef.current) setEntries((p) => [...p, { kind: e.level, text: e.text, image: e.image }]); }), []);
  useEffect(() => { const el = outRef.current; if (el) el.scrollTop = el.scrollHeight; }, [entries, tab]);

  // A script that arrived from a URL is only shown for review.
  useEffect(() => {
    if (!pendingScript) return;
    setConfirm(pendingScript);
    setCode(pendingScript.code);
    setTab('terminal');
    onPendingHandled?.();
  }, [pendingScript, onPendingHandled]);

  const execute = useCallback(async (src: string, label?: string) => {
    if (!src.trim() || running) return;
    setRunning(true);
    setTab('terminal');
    setHistory((h) => (h[h.length - 1] === src ? h : [...h, src]));
    setHistIdx(null);
    const firstLine = src.trim().split('\n')[0];
    setEntries((p) => [...p, { kind: 'input', text: `> ${label ?? (src.trim().includes('\n') ? firstLine + ' …' : firstLine)}` }]);
    liveRef.current = true;
    let res: RunResult;
    try { res = await w3d.run(src); }
    catch (e: any) { res = { ok: false, logs: [], error: e?.message || String(e) }; }
    liveRef.current = false;
    setRunning(false);
    if (res.ok) {
      const isImage = res.result && typeof res.result === 'object' && typeof res.result.dataUrl === 'string';
      const text = res.result === undefined ? 'ok' : typeof res.result === 'string' ? res.result : safeJson(res.result);
      setEntries((p) => [...p, { kind: 'result', text, image: isImage && !p.some((x) => x.image === res.result.dataUrl) ? res.result.dataUrl : undefined }]);
    } else {
      setEntries((p) => [...p, { kind: 'error', text: `${res.line ? `Erro na linha ${res.line}: ` : 'Erro: '}${res.error}`, line: res.line }]);
    }
  }, [running, w3d]);

  const gotoLine = (line?: number) => {
    const el = editorRef.current;
    if (!el || !line) return;
    const lines = el.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Keep the app's global shortcuts from reacting to typing in the editor.
    e.nativeEvent.stopPropagation();
    const el = e.currentTarget;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); execute(code); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = el.selectionStart, en = el.selectionEnd;
      const next = code.slice(0, s) + '  ' + code.slice(en);
      setCode(next);
      requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && el.selectionStart === el.selectionEnd && history.length) {
      const before = code.slice(0, el.selectionStart), after = code.slice(el.selectionStart);
      const up = e.key === 'ArrowUp';
      if ((up && before.includes('\n')) || (!up && after.includes('\n'))) return;
      if (up) {
        const idx = histIdx === null ? history.length - 1 : Math.max(0, histIdx - 1);
        if (histIdx === null) setDraft(code);
        e.preventDefault(); setHistIdx(idx); setCode(history[idx]);
      } else if (histIdx !== null) {
        e.preventDefault();
        if (histIdx >= history.length - 1) { setHistIdx(null); setCode(draft); } else { setHistIdx(histIdx + 1); setCode(history[histIdx + 1]); }
      }
    }
  };

  const openFile = async (f?: File | null) => {
    if (!f) return;
    const text = await f.text();
    setCode(text);
    setTab('terminal');
    setEntries((p) => [...p, { kind: 'info', text: `Script "${f.name}" aberto no editor (${text.split('\n').length} linhas). Revise e use Run para executar.` }]);
  };
  const saveFile = () => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'walt3d-script.js'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Drag (floating) and resize.
  const drag = useRef<null | { kind: 'move' | 'size' | 'height'; x: number; y: number; start: any }>(null);
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = drag.current; if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (d.kind === 'move') setRect({ ...d.start, x: Math.max(-d.start.w + 120, Math.min(window.innerWidth - 80, d.start.x + dx)), y: Math.max(24, Math.min(window.innerHeight - 30, d.start.y + dy)) });
      else if (d.kind === 'size') setRect({ ...d.start, w: Math.max(360, d.start.w + dx), h: Math.max(220, d.start.h + dy) });
      else setHeight(Math.max(140, Math.min(window.innerHeight - 200, d.start - dy)));
    };
    const up = () => { drag.current = null; document.body.style.userSelect = ''; };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
  }, []);
  const begin = (kind: 'move' | 'size' | 'height', e: React.MouseEvent) => {
    drag.current = { kind, x: e.clientX, y: e.clientY, start: kind === 'height' ? height : rect };
    document.body.style.userSelect = 'none';
    e.preventDefault();
  };

  const docs = useMemo(() => allDocs(), []);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? docs.filter((d) => d.name.toLowerCase().includes(q) || d.group.toLowerCase().includes(q) || d.description.toLowerCase().includes(q)) : docs;
  }, [docs, query]);

  const dock: Dock = mode === 'docked' ? 'bottom' : 'float';
  if (!open) return null;

  const lineCount = code.split('\n').length;
  const btn = 'bevel-raised bg-win-face text-win-text text-[11px] h-[20px] px-2 inline-flex items-center gap-1 hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed';
  const tabBtn = (t: Tab, label: string) => (
    <button key={t} type="button" onClick={() => setTab(t)} className={`text-[11px] px-2 h-[18px] ${tab === t ? 'bevel-inset bg-white text-black font-bold' : 'bevel-raised bg-win-face text-win-text'}`}>{label}</button>
  );

  const body = (
    <div className="flex flex-col h-full min-h-0 bg-win-face text-win-text" data-testid="w3d-terminal" data-no-translate="true">
      {/* Title bar */}
      <div
        className="h-[18px] flex items-center justify-between px-1 select-none shrink-0"
        style={{ background: 'linear-gradient(to right, #000080, #1084d0)', cursor: dock === 'float' ? 'move' : 'default' }}
        onMouseDown={(e) => { if (dock === 'float' && (e.target as HTMLElement).tagName !== 'BUTTON') begin('move', e); }}
      >
        <span className="text-white text-[11px] font-bold px-1">Walt3D Terminal</span>
        <div className="flex items-center gap-[2px]">
          <button type="button" title={dock === 'float' ? 'Acoplar embaixo' : 'Janela flutuante'} aria-label={dock === 'float' ? 'Acoplar embaixo' : 'Janela flutuante'}
            className="w-4 h-4 bevel-raised bg-win-face flex items-center justify-center" onClick={() => { try { localStorage.setItem(LS, JSON.stringify({ ...load(), code, history, rect, height })); } catch {} onDockChange?.(dock === 'float' ? 'bottom' : 'float'); }}>
            {dock === 'float' ? <PanelBottom size={10} /> : <AppWindow size={10} />}
          </button>
          <button type="button" title="Fechar" aria-label="Fechar terminal" className="w-4 h-4 bevel-raised bg-win-face flex items-center justify-center" onClick={onClose}><X size={10} strokeWidth={3} /></button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-1 px-1 py-[3px] shrink-0 flex-wrap">
        <button type="button" className={btn} onClick={() => execute(code)} disabled={running} title="Executar (Ctrl+Enter)"><Play size={11} /> Run</button>
        <button type="button" className={btn} onClick={() => stopRun()} disabled={!running} title="Interromper: o script para no próximo comando w3d e tudo é desfeito"><Square size={10} /> Stop</button>
        <button type="button" className={btn} onClick={() => setEntries([])} title="Limpar a saída"><Eraser size={11} /> Clear</button>
        <button type="button" className={btn} onClick={() => fileRef.current?.click()} title="Abrir um script no editor (não executa)"><FolderOpen size={11} /> Open</button>
        <button type="button" className={btn} onClick={saveFile} title="Salvar o script do editor em arquivo"><Save size={11} /> Save Script</button>
        <input ref={fileRef} type="file" accept=".js,.mjs,.txt,.w3d,text/javascript,text/plain" className="hidden" onChange={(e) => { openFile(e.target.files?.[0]); e.target.value = ''; }} />
        <div className="ml-auto flex items-center gap-[2px]">
          {tabBtn('terminal', 'Terminal')}
          {tabBtn('examples', 'Exemplos')}
          {tabBtn('help', 'Ajuda')}
        </div>
      </div>

      {confirm && (
        <div className="mx-1 mb-1 p-2 bevel-inset bg-[#fff8d6] text-black text-[11px] shrink-0" role="alertdialog" aria-label="Confirmar script externo">
          <div className="font-bold">Script recebido de {confirm.source}</div>
          <div>Ele foi colocado no editor para você revisar e NÃO foi executado. Scripts podem apagar ou alterar a cena inteira. Execute só se confiar na origem.</div>
          <div className="mt-1 flex gap-1">
            <button type="button" className={btn} onClick={() => { const c = confirm.code; setConfirm(null); execute(c); }}>Executar agora</button>
            <button type="button" className={btn} onClick={() => setConfirm(null)}>Só revisar</button>
          </div>
        </div>
      )}

      {tab === 'terminal' && (
        <div className="flex-1 min-h-0 flex flex-col px-1 pb-1 gap-1">
          <div ref={outRef} className="flex-1 min-h-[40px] overflow-auto bevel-inset font-mono text-[11px] leading-[15px] p-1 select-text" style={{ background: '#0c0f14' }} data-testid="w3d-output" aria-label="Saída do terminal">
            {entries.map((e, i) => (
              <div key={i} style={{ color: COLORS[e.kind], whiteSpace: 'pre-wrap', wordBreak: 'break-word', cursor: e.line ? 'pointer' : undefined }} onClick={() => gotoLine(e.line)} title={e.line ? 'Ir para a linha no editor' : undefined}>
                {e.kind === 'warn' ? '⚠ ' : ''}{e.text}
                {e.image && <div><img src={e.image} alt="snapshot da viewport" style={{ maxWidth: 320, maxHeight: 200, border: '1px solid #333', marginTop: 2 }} /></div>}
              </div>
            ))}
            {running && <div style={{ color: '#9aa5b1' }}>executando…</div>}
          </div>
          <div className="flex bevel-inset bg-white shrink-0" style={{ height: '45%', minHeight: 70 }}>
            <div ref={gutterRef} className="font-mono text-[11px] leading-[15px] py-1 px-1 text-right select-none overflow-hidden" style={{ background: '#e4e4e4', color: '#777', minWidth: 30 }} aria-hidden="true">
              {Array.from({ length: lineCount }, (_, i) => <div key={i}>{i + 1}</div>)}
            </div>
            <textarea
              ref={editorRef}
              value={code}
              onChange={(e) => { setCode(e.target.value); setHistIdx(null); }}
              onKeyDown={onKeyDown}
              onScroll={(e) => { if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop; }}
              spellCheck={false}
              wrap="off"
              aria-label="Editor de script"
              data-testid="w3d-editor"
              className="flex-1 font-mono text-[11px] leading-[15px] p-1 outline-none resize-none text-black bg-white select-text"
              style={{ tabSize: 2, whiteSpace: 'pre' }}
            />
          </div>
        </div>
      )}

      {tab === 'examples' && (
        <div className="flex-1 min-h-0 overflow-auto px-1 pb-1">
          <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))' }}>
            {EXAMPLES.map((ex) => (
              <div key={ex.id} className="bevel-inset bg-white text-black p-2 text-[11px] flex flex-col gap-1">
                <div className="font-bold">{ex.title}</div>
                <div className="flex-1">{ex.description}</div>
                <div className="flex gap-1">
                  <button type="button" className={btn} disabled={running} onClick={() => { setCode(ex.code); execute(ex.code, `exemplo: ${ex.title}`); }} data-testid={`w3d-example-${ex.id}`}><Play size={11} /> Executar</button>
                  <button type="button" className={btn} onClick={() => { setCode(ex.code); setTab('terminal'); }}>Ver código</button>
                </div>
              </div>
            ))}
          </div>
          <div className="text-[11px] mt-2 px-1">Cada exemplo começa com w3d.clear() e vira um único passo de Undo (Ctrl+Z traz a cena anterior de volta).</div>
        </div>
      )}

      {tab === 'help' && (
        <div className="flex-1 min-h-0 flex flex-col px-1 pb-1 gap-1">
          <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.nativeEvent.stopPropagation()} placeholder="Buscar comando (ex.: terrain, material, sculpt)…" aria-label="Buscar comando" className="bevel-inset bg-white text-black text-[11px] px-1 h-[20px] outline-none shrink-0" />
          <div className="flex-1 min-h-0 overflow-auto bevel-inset bg-white text-black p-1 text-[11px] select-text">
            {filtered.length === 0 && <div>Nenhum comando encontrado.</div>}
            {filtered.map((d) => (
              <div key={d.name} className="mb-2 pb-1 border-b border-[#ddd]">
                <div><span className="font-bold font-mono">{d.name.startsWith('.') ? 'handle' + d.name : 'w3d.' + d.name}</span> <span className="text-[#666]">— {d.group}</span></div>
                <div className="font-mono text-[10px] text-[#1a3c8a] break-words">{d.signature}</div>
                <div>{d.description}</div>
                <pre className="font-mono text-[10px] bg-[#f3f3f3] p-1 mt-[2px] whitespace-pre-wrap break-words">{d.example}</pre>
                <button type="button" className="text-[10px] underline text-[#1a3c8a]" onClick={() => { setCode((c) => (c.trim() ? c.replace(/\s*$/, '\n') : '') + d.example + '\n'); setTab('terminal'); }}>Inserir exemplo no editor</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  if (dock === 'bottom') {
    return (
      <div className="shrink-0 relative border-t border-win-shadow" style={{ height }}>
        <div className="absolute left-0 right-0 -top-[3px] h-[6px] z-10" style={{ cursor: 'ns-resize' }} onMouseDown={(e) => begin('height', e)} title="Arraste para redimensionar" />
        {body}
      </div>
    );
  }
  return (
    <div className="fixed z-50 bevel-raised shadow-lg" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}>
      {body}
      <div className="absolute right-0 bottom-0 w-[14px] h-[14px]" style={{ cursor: 'nwse-resize', background: 'linear-gradient(135deg, transparent 50%, #808080 50%)' }} onMouseDown={(e) => begin('size', e)} title="Arraste para redimensionar" />
    </div>
  );
}
