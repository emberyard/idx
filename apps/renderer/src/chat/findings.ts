import { FINDINGS } from '@idx/protocol/config-findings';

export type Severity = keyof typeof FINDINGS.copy.severity;
export type Outcome = keyof typeof FINDINGS.copy.outcome;
export interface Finding { file: string; line?: number | undefined; title: string; failure: string; severity?: Severity | undefined; outcome?: Outcome | undefined }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The `ReportFindings` call's input (SDK `ReportFindingsInput`), or null when it is not that shape (it is then an ordinary step). */
export function readFindings(input: unknown): Finding[] | null {
  const rows = typeof input === 'object' && input !== null ? (input as { findings?: unknown }).findings : undefined;
  if (!Array.isArray(rows)) return null;
  return rows.flatMap((r: unknown) => {
    if (typeof r !== 'object' || r === null) return [];
    const f = r as Record<string, unknown>;
    const file = text(f.file);
    const title = text(f.short_summary) || text(f.summary);
    if (!file || !title) return [];
    return [{
      file, title, failure: text(f.failure_scenario),
      ...(typeof f.line === 'number' && f.line > 0 ? { line: f.line } : {}),
      ...(Object.hasOwn(FINDINGS.copy.severity, text(f.severity)) ? { severity: f.severity as Severity } : {}),
      ...(Object.hasOwn(FINDINGS.copy.outcome, text(f.outcome)) ? { outcome: f.outcome as Outcome } : {}),
    }];
  });
}

export const findingPlace = (f: Finding): string => (f.line === undefined ? f.file : `${f.file}:${f.line}`);

export function findingsHead(findings: readonly Finding[]): string {
  const C = FINDINGS.copy;
  if (findings.length === 0) return C.none;
  const by = FINDINGS.severities.flatMap((s) => { const n = findings.filter((f) => f.severity === s).length; return n > 0 ? [C.severity[s](n)] : []; });
  return by.length > 0 ? `${C.head(findings.length)}: ${by.join(', ')}` : C.head(findings.length);
}

/** What goes into the message box: one line per chosen finding, the person sends it. */
export const fixRequest = (chosen: readonly Finding[]): string => FINDINGS.copy.request(chosen.map((f) => `${findingPlace(f)}: ${f.title}`));
