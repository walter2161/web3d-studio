// Command registry: the single source of truth for w3d.help() and
// w3d.schema(). A command only exists in the help if it is registered here
// together with its implementation, so the docs can never list a fake command.
import { core } from './core';

export interface CommandDoc {
  /** Name as called: "box", "shape.circle", or ".move" for handle methods. */
  name: string;
  group: string;
  signature: string;
  description: string;
  example: string;
  params?: Record<string, string>;
  returns?: string;
}

const docs = new Map<string, CommandDoc>();
const impls = new Map<string, (...args: any[]) => any>();

/** Register a w3d.* command (documentation + implementation together). */
export function command<T extends (...args: any[]) => any>(doc: CommandDoc, fn: T): T {
  docs.set(doc.name, doc);
  // Outside a run the working copy is refreshed first, so commands always see
  // edits made in the interface since the last call.
  const wrapped = ((...args: any[]) => { core.check(); if (!core.inTransaction) core.sync(); return fn(...args); }) as T;
  impls.set(doc.name, wrapped);
  return wrapped;
}

/** Register documentation for a handle method (implemented on the class). */
export function method(doc: CommandDoc): void {
  docs.set(doc.name, doc);
}

export const allDocs = (): CommandDoc[] => Array.from(docs.values());
export const allImpls = (): Map<string, (...args: any[]) => any> => impls;

export function findDoc(query: string): CommandDoc[] {
  const q = query.trim().replace(/^w3d\./, '').replace(/\(.*$/, '').toLowerCase();
  const all = allDocs();
  const exact = all.filter((d) => d.name.toLowerCase() === q || d.name.toLowerCase() === '.' + q);
  if (exact.length) return exact;
  return all.filter((d) => d.name.toLowerCase().includes(q) || d.group.toLowerCase() === q);
}

export function formatDoc(d: CommandDoc): string {
  const lines = [`${d.name.startsWith('.') ? 'handle' + d.name : 'w3d.' + d.name}  —  ${d.group}`, `  ${d.signature}`, `  ${d.description}`];
  if (d.params) for (const [k, v] of Object.entries(d.params)) lines.push(`    ${k}: ${v}`);
  if (d.returns) lines.push(`  Retorna: ${d.returns}`);
  lines.push('  Exemplo:');
  for (const l of d.example.split('\n')) lines.push('    ' + l);
  return lines.join('\n');
}

export function helpText(query?: string): string {
  if (query) {
    const found = findDoc(String(query));
    if (!found.length) return `Nenhum comando encontrado para "${query}". Use w3d.help() para ver a lista.`;
    return found.map(formatDoc).join('\n\n');
  }
  const groups = new Map<string, CommandDoc[]>();
  for (const d of allDocs()) { if (!groups.has(d.group)) groups.set(d.group, []); groups.get(d.group)!.push(d); }
  const out = ['WALT3D TERMINAL — JavaScript com await e o objeto global w3d.', 'Eixo Y para cima, ângulos em graus, unidades iguais às da interface.', 'Use w3d.help("comando") para assinatura e exemplo. Ctrl+Enter executa.', ''];
  for (const [g, list] of groups) {
    out.push(g + ':');
    out.push('  ' + list.map((d) => (d.name.startsWith('.') ? d.name : d.name)).join(', '));
  }
  return out.join('\n');
}

export function schema() {
  return {
    name: 'w3d',
    version: 1,
    conventions: { upAxis: 'Y', angles: 'degrees', units: 'scene units (same as the interface)', language: 'JavaScript (async/await)' },
    commands: allDocs().map((d) => ({
      name: d.name.startsWith('.') ? 'handle' + d.name : 'w3d.' + d.name,
      group: d.group,
      signature: d.signature,
      description: d.description,
      params: d.params || {},
      returns: d.returns || null,
      example: d.example,
    })),
  };
}
