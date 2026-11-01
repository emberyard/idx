import { describe, expect, it } from 'vitest';
import { CORRECT_COURSE, composeBrief, correctionPlan, correctionState, isCorrection } from '../src/config-correct-course.js';
import { LABS, SEND_MODE, finishedLab } from '../src/config.js';

describe('IDX-507 correct course', () => {
  it('picks the strongest safe method per CLI and never redirects', () => {
    for (const kind of Object.keys(SEND_MODE)) {
      const r = correctionPlan(kind);
      expect(r.ok).toBe(true);
      if (r.ok) expect(['now', 'queue']).toContain(r.plan.method);
    }
    const method = (k: string) => { const r = correctionPlan(k); return r.ok ? r.plan.method : null; };
    expect(method('claude')).toBe('now');
    expect(method('grok')).toBe('queue');
    expect(method('gemini')).toBe('queue');
    expect(method('cursor')).toBe('queue');
  });
  it('names the right CLI only, and refuses Antigravity and terminals', () => {
    const grok = correctionPlan('grok');
    expect(grok.ok && grok.plan.when).toMatch(/Grok/);
    expect(grok.ok && grok.plan.when).not.toMatch(/Gemini|Claude|Cursor/);
    const agy = correctionPlan('agy');
    expect(agy.ok).toBe(false);
    expect(correctionPlan('pty').ok).toBe(false);
  });
  it('composes a short brief from plain text or Stop / Instead lines', () => {
    expect(composeBrief('use pnpm not npm')).toBe(`${CORRECT_COURSE.briefHead}\nInstead: use pnpm not npm`);
    expect(composeBrief('stop: editing the lockfile\ninstead - use pnpm')).toBe(`${CORRECT_COURSE.briefHead}\nStop: editing the lockfile\nInstead: use pnpm`);
    expect(composeBrief('Stop: the refactor')).toContain('Instead: Stop: the refactor');
    expect(composeBrief('x'.repeat(5000)).length).toBeLessThanOrEqual(CORRECT_COURSE.maxBriefChars);
    expect(isCorrection(composeBrief('a'))).toBe(true);
    expect(isCorrection('hello')).toBe(false);
  });
  it('reports queued, seen, applied', () => {
    expect(correctionState({ queued: true, seen: false, agentWorkedAfter: false })).toBe('queued');
    expect(correctionState({ queued: false, seen: true, agentWorkedAfter: false })).toBe('seen');
    expect(correctionState({ queued: false, seen: true, agentWorkedAfter: true })).toBe('applied');
  });
  it('is finished, so it is not a Labs switch', () => {
    expect(finishedLab(CORRECT_COURSE.labId)).toBe(true);
    expect(LABS.features.find((f) => f.id === CORRECT_COURSE.labId)).toBeUndefined();
  });
});
