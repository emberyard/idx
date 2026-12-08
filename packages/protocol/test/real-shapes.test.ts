import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIMIT_SIM_LINES, detectLimitMessage } from '../src/config-limit-continue.js';

// IDX-1635: fakes are checked against what the REAL CLI printed. A fake that prints a shape the real CLI never prints (or a detector that was only
// ever shown fake shapes) is how a model-only cap (IDX-1661) passed every test and failed in the owner's first minutes.
interface Line { id: string; class: 'account-window' | 'model-only'; model?: string; text: string; source: string }
const corpus = JSON.parse(readFileSync(new URL('../fixtures/real-cli/claude-limit-lines.json', import.meta.url), 'utf8')) as { lines: Line[]; notLimits: string[] };
const now = new Date(2026, 11, 5, 4, 23).getTime();

/** A shape: times, dates, counts and the model name collapse, so "resets in 2 seconds" and "resets 3:30pm" are the same kind of ending. */
const shape = (t: string, model?: string): string => {
  let s = t.replace(/\s+/g, ' ').trim().split(/\. (?=[A-Z])/)[0]!; // the refusal sentence; advice after it ("Switch to another model...") is not part of the shape
  if (model) s = s.replace(new RegExp(`\\b${model}\\b`, 'g'), '<model>');
  return s
    .replace(/resets in \d+ seconds?/gi, 'resets <when>')
    .replace(/resets (?:(?:mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? ?(?:\d{1,2})? ?(?:at )?)?\d{1,2}(?::\d{2})?\s?(?:am|pm)(?: \([^)]*\))?/gi, 'resets <when>')
    .replace(/ · resets <when>(?: \([^)]*\))?/g, ''); // the reset clause: its presence is the fake's choice ("soon" lines compress it), never a new kind of sentence
};
const real = new Set(corpus.lines.map((l) => shape(l.text, l.model)));

/** Fakes of OTHER agents with no real capture in the repo. A new entry here needs a capture; this list may only shrink. */
const NO_CAPTURE_YET = ['codex', 'codex soon', 'gemini', 'cursor', 'grok', 'kimi', 'opencode', 'dsh'];

describe('IDX-1635: the real Claude limit sentences', () => {
  it('the corpus covers a whole-account cap and a one-model cap', () => {
    expect(new Set(corpus.lines.map((l) => l.class))).toEqual(new Set(['account-window', 'model-only']));
  });
  it('every real sentence is a plan stop, with the model named only when one model is capped', () => {
    for (const l of corpus.lines) {
      const hit = detectLimitMessage(l.text, now);
      expect(hit?.kind, l.id).toBe('plan');
      expect(hit?.model, l.id).toBe(l.class === 'model-only' ? l.model : undefined);
    }
  });
  it('prose about limits is never read as a refusal', () => {
    for (const t of corpus.notLimits) expect(detectLimitMessage(t, now), t).toBeNull();
  });
  it('every Claude line a fake prints has the shape of a real one', () => {
    const claude = Object.entries(LIMIT_SIM_LINES).filter(([k]) => k === 'claude' || k.startsWith('claude '));
    expect(claude.length).toBeGreaterThan(3);
    for (const [key, line] of claude) {
      const model = /fable/i.test(key) ? 'Fable' : undefined;
      expect(real.has(shape(line.text, model)), `fake "${key}" prints a shape the real CLI never printed: ${line.text}`).toBe(true);
    }
  });
  it('a fake of another agent without a capture is on the ratchet list, so a new invented sentence fails here', () => {
    const others = Object.keys(LIMIT_SIM_LINES).filter((k) => !(k === 'claude' || k.startsWith('claude ')));
    expect(others.sort()).toEqual([...NO_CAPTURE_YET].sort());
  });
});
