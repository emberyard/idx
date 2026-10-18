/** ticket 266: a read-only reading of an .ipynb (nbformat 4). Cells in order; text and image outputs only; nothing runs. Pure. */
export type NbOutput =
  | { kind: 'text'; text: string; stream?: 'stdout' | 'stderr' }
  | { kind: 'image'; mime: string; data: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'error'; text: string }
  /** An output type that is not shown (HTML, widgets…); said plainly instead of hidden. */
  | { kind: 'skipped'; mime: string };
export interface NbCell { type: 'markdown' | 'code' | 'raw'; source: string; count: number | null; outputs: NbOutput[] }
export interface Notebook { cells: NbCell[]; language: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const joined = (v: unknown): string => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').join('') : typeof v === 'string' ? v : '');
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
export const stripAnsi = (s: string): string => s.replace(ANSI, '');
const IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'];

function output(o: unknown): NbOutput | null {
  if (!isObj(o)) return null;
  const type = o.output_type;
  if (type === 'stream') return { kind: 'text', text: stripAnsi(joined(o.text)), stream: o.name === 'stderr' ? 'stderr' : 'stdout' };
  if (type === 'error') {
    const tb = Array.isArray(o.traceback) ? o.traceback.map((l) => stripAnsi(String(l))).join('\n') : '';
    return { kind: 'error', text: tb || `${String(o.ename ?? 'Error')}: ${String(o.evalue ?? '')}` };
  }
  if (type === 'execute_result' || type === 'display_data') {
    const data = isObj(o.data) ? o.data : {};
    for (const mime of IMAGES) {
      const d = joined(data[mime]);
      if (d) return { kind: 'image', mime, data: mime === 'image/svg+xml' ? d : d.replace(/\s+/g, '') };
    }
    if (typeof data['text/markdown'] !== 'undefined' || Array.isArray(data['text/markdown'])) return { kind: 'markdown', text: joined(data['text/markdown']) };
    if (typeof data['text/plain'] !== 'undefined') return { kind: 'text', text: stripAnsi(joined(data['text/plain'])) };
    const first = Object.keys(data)[0];
    return first ? { kind: 'skipped', mime: first } : null;
  }
  return null;
}

export function parseNotebook(raw: string): Notebook | null {
  let nb: unknown;
  try { nb = JSON.parse(raw); } catch { return null; }
  if (!isObj(nb) || !Array.isArray(nb.cells)) return null;
  const meta = isObj(nb.metadata) ? nb.metadata : {};
  const info = isObj(meta.language_info) ? meta.language_info : {};
  const kernel = isObj(meta.kernelspec) ? meta.kernelspec : {};
  const language = typeof info.name === 'string' ? info.name : typeof kernel.language === 'string' ? kernel.language : 'python';
  const cells: NbCell[] = [];
  for (const c of nb.cells) {
    if (!isObj(c)) continue;
    const type = c.cell_type === 'markdown' ? 'markdown' : c.cell_type === 'code' ? 'code' : 'raw';
    const outs = Array.isArray(c.outputs) ? c.outputs.map(output).filter((x): x is NbOutput => x !== null) : [];
    cells.push({ type, source: joined(c.source), count: typeof c.execution_count === 'number' ? c.execution_count : null, outputs: outs });
  }
  return { cells, language };
}
