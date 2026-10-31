import { WORKFLOW_ROWS } from '@idx/protocol/config';
import type { WorkflowFactsShape } from '@idx/protocol/driver';

/**
 * IDX-237: facts about a Claude `Workflow` run, read only from what Claude Code reports (SDK 0.3.314 types; no live capture yet):
 * the call's input (`meta` literal with `phases`), its result (`runId`, `transcriptDir`, `scriptPath`) and `task_started`.
 * A field that is absent stays absent: nothing is guessed. Pure.
 */
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(ANSI, '').trim();
  if (t === '') return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const QUOTED = String.raw`(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|` + '`([^`]*)`)';
const unescape = (s: string): string => s.replace(/\\(['"`\\])/g, '$1').replace(/\\n/g, ' ');
const quoted = (m: RegExpMatchArray | null, from: number): string | undefined => {
  if (!m) return undefined;
  const v = m[from] ?? m[from + 1] ?? m[from + 2];
  return v === undefined ? undefined : unescape(v);
};

/** The `[...]` text after `phases:` in a pure-literal `meta`, bracket-matched (quotes respected). */
function phasesLiteral(script: string): string | undefined {
  const at = script.search(/\bphases\s*:\s*\[/);
  if (at < 0) return undefined;
  const open = script.indexOf('[', at);
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < script.length; i++) {
    const c = script[i]!;
    if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '[') depth += 1;
    else if (c === ']') { depth -= 1; if (depth === 0) return script.slice(open, i + 1); }
  }
  return undefined;
}

/** `meta.phases` titles (and details) from a Workflow call's `script`. Empty when the script declares none. */
export function parseWorkflowPhases(script: unknown): NonNullable<WorkflowFactsShape['phases']> {
  if (typeof script !== 'string') return [];
  const lit = phasesLiteral(script);
  if (lit === undefined) return [];
  const out: NonNullable<WorkflowFactsShape['phases']> = [];
  // One object literal per phase: { title: '…', detail?: '…' }.
  for (const obj of lit.matchAll(/\{[^{}]*\}/g)) {
    const title = text(quoted(obj[0].match(new RegExp(String.raw`\btitle\s*:\s*` + QUOTED)), 1), WORKFLOW_ROWS.titleMaxChars);
    if (title === undefined) continue;
    const detail = text(quoted(obj[0].match(new RegExp(String.raw`\bdetail\s*:\s*` + QUOTED)), 1), WORKFLOW_ROWS.detailMaxChars);
    out.push({ title, ...(detail === undefined ? {} : { detail }) });
    if (out.length >= WORKFLOW_ROWS.maxPhases) break;
  }
  return out;
}

/** What a Workflow tool call's input tells before it runs: its declared name (the `name` input or `meta.name`) and phases. */
export function workflowFromInput(input: unknown): WorkflowFactsShape {
  if (!isObj(input)) return {};
  const script = typeof input.script === 'string' ? input.script : undefined;
  const metaName = script === undefined ? undefined : quoted(script.match(new RegExp(String.raw`\bname\s*:\s*` + QUOTED)), 1);
  const name = text(input.name, WORKFLOW_ROWS.titleMaxChars) ?? text(metaName, WORKFLOW_ROWS.titleMaxChars);
  const phases = parseWorkflowPhases(script);
  return { ...(name ? { name } : {}), ...(phases.length > 0 ? { phases } : {}) };
}

/** The Workflow tool's structured result (`tool_use_result`), only when it launched a local run. `taskId` links it to the task row. */
export function workflowFromResult(result: unknown): { taskId: string; facts: WorkflowFactsShape } | undefined {
  if (!isObj(result) || typeof result.taskId !== 'string' || result.taskId === '') return undefined;
  if (result.taskType !== undefined && result.taskType !== WORKFLOW_ROWS.taskType) return undefined;
  const runId = text(result.runId, 120);
  const name = text(result.workflowName, WORKFLOW_ROWS.titleMaxChars);
  const transcriptDir = text(result.transcriptDir, 1000);
  const scriptPath = text(result.scriptPath, 1000);
  return { taskId: result.taskId, facts: {
    ...(name ? { name } : {}), ...(runId ? { runId } : {}),
    ...(transcriptDir ? { transcriptDir } : {}), ...(scriptPath ? { scriptPath } : {}),
  } };
}

/** Later facts win; a missing one never erases a known one. */
export function mergeWorkflow(a: WorkflowFactsShape | undefined, b: WorkflowFactsShape | undefined): WorkflowFactsShape | undefined {
  if (!a && !b) return undefined;
  const out: WorkflowFactsShape = { ...a };
  for (const [k, v] of Object.entries(b ?? {})) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
