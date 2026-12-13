import { describe, expect, it } from 'vitest';
import { CHANGELOG, changelogProblems, renderReleaseNotes, switchLine, type ChangelogEntry } from '../src/changelog.js';
import { FINISHED_LAB_NAMES, LABS, finishedLab, ROLLBACK } from '../src/config.js';
import { labAllows, labCap, labRow } from '../src/labs.js';
import { LabRow, LabsSetParams, methods } from '../src/schemas/index.js';

const row = (over: Partial<LabRow> = {}): LabRow => ({
  id: 'x.y', name: 'X', what: 'w', writes: 'w', since: '0.1.56', ships: 'off', limited: { kind: 'projects' }, state: 'off', projects: [], cap: null, ...over,
});

describe('Labs (IDX-708)', () => {
  it('labAllows: unknown = no; off never; on always; limited by project and by cap; retired never', () => {
    expect(labAllows(undefined, { projectId: 'p' })).toBe(false);
    expect(labAllows(row({ state: 'on' }))).toBe(true);
    expect(labAllows(row({ state: 'limited', projects: ['p'] }), { projectId: 'p' })).toBe(true);
    expect(labAllows(row({ state: 'limited', projects: ['p'] }), { projectId: 'q' })).toBe(false);
    expect(labAllows(row({ state: 'limited', projects: ['p'] }))).toBe(false);
    const cap = row({ state: 'limited', limited: { kind: 'cap', unit: 'children', default: 2, min: 1, max: 4 } });
    expect([labAllows(cap, { count: 1 }), labAllows(cap, { count: 2 })]).toEqual([true, false]);
    expect(labCap({ ...cap, cap: 0 })).toBe(1);
    expect(labAllows(row({ state: 'on', retired: true }))).toBe(false);
    expect(labRow({ features: [row()] }, 'x.y')?.name).toBe('X');
  });

  it('the wire shapes refuse an unknown state, a bad id and stray keys', () => {
    expect(LabsSetParams.safeParse({ id: 'x.y', state: 'always' }).success).toBe(false);
    expect(LabsSetParams.safeParse({ id: 'X Y', state: 'on' }).success).toBe(false);
    expect(LabsSetParams.safeParse({ id: 'x.y', state: 'on', extra: 1 }).success).toBe(false);
    expect(LabsSetParams.safeParse({ id: 'x.y', cap: null }).success).toBe(true);
    expect(Object.keys(methods)).toEqual(expect.arrayContaining(['labs.get', 'labs.set', 'rollback.losses']));
  });

  it('IDX-785 S5: finished features are always on and are not Labs rows', () => {
    const gone = ['supervisor', 'chats.next-step-chips', 'usage.spend-alerts', 'chats.try-n-ways', 'agents.background', 'projects.found-folders', 'approvals.away-answer', 'chats.gemini-terminal', 'run.watch', 'phone.voice-notes', 'chats.memory-vectors', 'chats.worktree-per-task', 'help.guide', 'files.turn-snapshots', 'chats.memory-record', 'chats.context-review', 'chats.context-changes', 'chats.started-agents'];
    // Auto-archive moves chats out of the lists on its own, so it ships off: the person turns it on.
    const stayOff = ['desktop.browser', 'chats.auto-park'];
    for (const id of gone) {
      expect(finishedLab(id)).toBe(true);
      expect(LABS.features.find((f) => f.id === id)).toBeUndefined();
    }
    // Ticket 1383: Codex ran against a real Codex (#1200), so it ships on like the other graduated agents. A stored Off is still read (IDX-1680 keeps its switch).
    const graduatedOn = ['agents.codex'];
    for (const id of stayOff) {
      expect(finishedLab(id)).toBe(false);
      expect(LABS.features.find((f) => f.id === id)?.ships).toBe('off');
    }
    for (const id of graduatedOn) {
      expect(finishedLab(id)).toBe(false);
      expect(LABS.features.find((f) => f.id === id)?.ships).toBe('on');
    }
    for (const f of LABS.features) expect(f.what).not.toMatch(/Diagnostics > Supervisor|Trust & permissions|Settings ▸ Labs ▸/);
  });

  it('every switch a changelog entry names is a registered Labs feature', () => {
    const names = new Set(LABS.features.map((f) => f.name));
    const gone = new Set<string>(FINISHED_LAB_NAMES);
    for (const e of CHANGELOG) for (const n of e.switches ?? []) expect(names.has(n) || gone.has(n), `${e.version} names "${n}"`).toBe(true);
  });

  it('the release notes name the switch', () => {
    const e: ChangelogEntry = { version: '9.9.9', date: '2026-10-31', headlines: ['Auto-archive.'], new: ['A thing.'], switches: ['Auto-archive'] };
    expect(renderReleaseNotes(e)).toContain(`\n${switchLine(['Auto-archive'])}\n`);
    expect(switchLine(['A', 'B'])).toBe('Switch: Settings ▸ Labs ▸ A, B');
    expect(changelogProblems([{ ...e, switches: [' x'] }])).toEqual(['entry 9.9.9: a switch name is empty or has stray spaces']);
    const { switches: _s, ...plain } = e;
    expect(renderReleaseNotes(plain)).not.toContain('Switch:');
  });

  it('the rollback schema table starts at the minimum target and covers 0.1.56 (IDX-733: it shipped before the host recorded its own schema)', () => {
    const versions = Object.keys(ROLLBACK.knownSchemas);
    expect(versions[0]).toBe(ROLLBACK.minTarget);
    expect(ROLLBACK.knownSchemas['0.1.56']).toBe(30);
    expect(Object.values(ROLLBACK.knownSchemas).every((n) => Number.isInteger(n) && n > 0)).toBe(true);
  });
});
