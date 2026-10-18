/** ticket 265: a small CSV / TSV reader (quotes, doubled quotes, CRLF) and a numeric-aware sort. Pure. */
const BOM = '\ufeff';
const DELIMS = [',', ';', '\t', '|'] as const;

export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  let best: string = DELIMS[0];
  let most = -1;
  for (const d of DELIMS) {
    let n = 0;
    let quoted = false;
    for (const ch of first) { if (ch === '"') quoted = !quoted; else if (ch === d && !quoted) n++; }
    if (n > most) { most = n; best = d; }
  }
  return best;
}

export function parseCsv(text: string, delimiter: string = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"') { if (body[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

const num = (s: string): number | null => {
  const t = s.trim().replace(/,(?=\d{3}\b)/g, '');
  if (t === '' || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?$/i.test(t)) return null;
  const n = Number(t.replace(/%$/, ''));
  return Number.isFinite(n) ? n : null;
};

/** Sort body rows by one column; numbers compare as numbers, everything else with natural text order. Stable. */
export function sortRows(rows: readonly string[][], col: number, dir: 'asc' | 'desc'): string[][] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = a.r[col] ?? '';
      const y = b.r[col] ?? '';
      const nx = num(x);
      const ny = num(y);
      const c = nx !== null && ny !== null ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
      return c !== 0 ? c * sign : a.i - b.i;
    })
    .map((e) => e.r);
}

/** The delimiter a file name implies: a .tsv is tab-separated; anything else is detected from its header. */
export const csvKey = (name: string): string | undefined => (/\.tsv$/i.test(name) ? '\t' : undefined);
