import { describe, expect, it } from 'vitest';
import { ACCOUNT_DIAGNOSE, ACCOUNT_KINDS } from '../src/config.js';
import { diagnoseFindings, type DiagnoseFacts } from '../src/account-diagnose.js';

/** IDX-289: the rules behind Diagnose: one plain next step per problem, a Repair only where it is small and local. */
const base: DiagnoseFacts = { cls: 'subscription', cliName: 'Claude', folder: '/d/a', folderState: 'ok', links: [], cli: { found: true, signedIn: true }, outranking: [] };
const ids = (f: Partial<DiagnoseFacts>): string[] => diagnoseFindings({ ...base, ...f }).map((x) => x.id);

describe('diagnoseFindings', () => {
  it('a healthy account has no findings', () => expect(ids({})).toEqual([]));
  it('every finding has a title and one next step', () => {
    const all = diagnoseFindings({ ...base, folderState: 'missing', cli: { found: true, signedIn: false }, outranking: ['ANTHROPIC_API_KEY'], links: [{ id: 'x', label: 'X', source: '/s', target: '/t', state: 'broken', wanted: true, sourceExists: true }] });
    expect(all.map((f) => f.id)).toEqual(["folder-missing", "signed-out", "outranked"]); // links are skipped while the folder is missing
    for (const f of all) { expect(f.title).not.toBe(''); expect(f.next).not.toBe(''); }
  });
  it('only a missing folder and a re-linkable link offer a Repair', () => {
    const r = diagnoseFindings({ ...base, folderState: 'missing' });
    expect(r[0]!.repair?.id).toBe('make-folder');
    expect(diagnoseFindings({ ...base, folderState: 'unreadable' })[0]!.repair).toBeUndefined();
    const l = (sourceExists: boolean) => diagnoseFindings({ ...base, links: [{ id: 'skills', label: 'Skills', source: '/s', target: '/t', state: 'broken', wanted: true, sourceExists }] })[0]!;
    expect(l(true).repair?.id).toBe('relink:skills');
    expect(l(false).repair).toBeUndefined();
  });
  it('a link that is not wanted and not there is fine', () => {
    expect(ids({ links: [{ id: 'skills', label: 'Skills', source: '/s', target: '/t', state: 'not-shared', wanted: false, sourceExists: true }] })).toEqual([]);
  });
  it('a CLI that is missing, timed out or errored is never reported as signed out', () => {
    expect(ids({ cli: { found: false } })).toEqual(['cli-missing']);
    expect(diagnoseFindings({ ...base, cli: { found: false } })[0]!.next).toContain('box above the account list');
    expect(diagnoseFindings({ ...base, cli: { found: false } })[0]!.next).not.toContain('Connections');
    expect(ids({ cli: { found: true, timedOut: true, signedIn: false } })).toEqual(['timed-out']);
    expect(ids({ cli: { found: true, errored: true } })).toEqual(['status-error']);
  });
  it('key accounts report a missing key; cloud and none accounts never claim one', () => {
    expect(ids({ cls: 'api-key', credentialPresent: false })).toEqual(['credential-missing']);
    expect(ids({ cls: 'cloud', credentialPresent: undefined })).toEqual([]);
    expect(ids({ cls: 'api-key', credentialPresent: true })).toEqual([]);
  });
  it('an account signed in outside the app gets the CLI\'s own hint', () => {
    const f = diagnoseFindings({ ...base, cls: 'none', cli: { found: true, signedIn: false }, outsideSignInHint: 'Run `grok` once.' });
    expect(f[0]!.next).toBe('Run `grok` once.');
  });
  it('an unfinished setup hides the sign-in and key findings (they would be guesses)', () => {
    expect(ids({ incomplete: 'Needs a region', cls: 'cloud', cli: { found: true, signedIn: false }, credentialPresent: false })).toEqual(['setup-incomplete']);
  });
  it('every account kind has a class', () => { for (const k of ACCOUNT_KINDS) expect(ACCOUNT_DIAGNOSE.classOf[k]).toBeDefined(); });
});
