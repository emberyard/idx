/**
 * A short briefing for a worker, made by rules from the lead chat. No model call.
 * Goal is the first thing the person asked. Decisions are later messages. Files are paths already named in the transcript.
 */
import { LEAD } from './config-lead.js';

export interface BriefTurn {
  role: string;
  text: string;
  paths?: readonly string[] | undefined;
}

export interface BriefInput {
  messages: readonly BriefTurn[];
  instructions?: string | null | undefined;
  memory?: readonly string[] | undefined;
  memoryCount?: number | undefined;
}

const one = (s: string): string => s.replace(/\s+/g, ' ').trim();

function clip(s: string, n: number): string {
  const t = one(s);
  if (t.length <= n) return t;
  return `${t.slice(0, Math.max(0, n - 1)).trimEnd()}…`;
}

export function leadBrief(input: BriefInput): string {
  const users = input.messages.filter((m) => m.role === 'user' && one(m.text) !== '');
  const goal = users[0] ? clip(users[0].text, LEAD.goalChars) : '';
  const decisions = users.slice(1).slice(-LEAD.decisions).map((m) => clip(m.text, LEAD.decisionChars));
  const files: string[] = [];
  for (const m of input.messages) {
    for (const p of m.paths ?? []) {
      const path = one(p);
      if (path && !files.includes(path)) files.push(path);
    }
  }
  const shownFiles = files.slice(-LEAD.files);
  const instructions = one(input.instructions ?? '');
  const notes = (input.memory ?? []).map(one).filter((x) => x !== '').slice(0, LEAD.memoryNotes);
  const count = input.memoryCount ?? notes.length;
  const lines: string[] = [];
  if (goal) lines.push(`Goal: ${goal}`);
  if (decisions.length > 0) {
    lines.push('Decisions:');
    for (const d of decisions) lines.push(`- ${d}`);
  }
  if (shownFiles.length > 0) {
    lines.push('Files:');
    for (const f of shownFiles) lines.push(`- ${f}`);
  }
  lines.push('Instructions:');
  lines.push(instructions ? clip(instructions, LEAD.instructionChars) : LEAD.noInstructions);
  lines.push(LEAD.memoryHead(count));
  for (const n of notes) lines.push(`- ${clip(n, LEAD.memoryLine)}`);
  lines.push(LEAD.memoryPointer);
  let text = lines.join('\n');
  if (text.length > LEAD.totalChars) text = `${text.slice(0, LEAD.totalChars - 1).trimEnd()}…`;
  return text;
}
