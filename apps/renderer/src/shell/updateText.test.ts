import { describe, expect, it } from 'vitest';
import { checkFailure, describeUpdate, footerShows, whatsNewGroups } from './updateText';
import { USER_NOTES, USER_NOTE_BANNED } from '@idx/protocol/whats-new-notes';
import { changelogEntry } from '#config';

describe('describeUpdate (IDX-226)', () => {
  it('has a sentence for every state', () => {
    expect(describeUpdate({ state: 'checking' })).toEqual({ tone: 'busy', text: 'Checking for updates…' });
    expect(describeUpdate({ state: 'disabled' }).text).toMatch(/development builds/);
    expect(describeUpdate({ state: 'none', version: '0.1.22', checkedAt: Date.UTC(2026, 9, 14, 12, 0) }).text).toMatch(/^You're up to date \(version 0\.1\.22\), checked .+\.$/);
    expect(describeUpdate({ state: 'downloading', version: '0.1.24', percent: 41 }).text).toBe('Downloading 0.1.24 · 41%');
    expect(describeUpdate({ state: 'downloading', version: '0.1.24', percent: 41, replaces: '0.1.23' }).text).toBe('Newer version 0.1.24 found; downloading · 41%, replacing 0.1.23');
    expect(describeUpdate({ state: 'ready', version: '0.1.24' })).toEqual({ tone: 'ready', text: 'Version 0.1.24 is ready.' });
    expect(describeUpdate({ state: 'ready', version: '0.1.23', skipped: true }).tone).toBe('quiet');
    expect(describeUpdate({ state: 'ready', version: '0.1.23', checking: true }).text).toMatch(/Checking for a newer one/);
    // IDX-395: a failed check is never an error tone and never a sentence of its own; a failed download is quiet too.
    expect(describeUpdate({ state: 'ready', version: '0.1.23', error: 'Offline' })).toEqual({ tone: 'ready', text: 'Version 0.1.23 is ready.' });
    expect(describeUpdate({ state: 'error', message: 'HTTP 503', version: '0.1.24' })).toEqual({ tone: 'quiet', text: "Couldn't download 0.1.24: HTTP 503" });
    expect(describeUpdate({ state: 'error', message: 'Offline' }).tone).toBe('quiet');
  });

  it('IDX-395: a failed check is a note for About only, keyed by the failure; the footer never shows it', () => {
    const f = checkFailure({ state: 'error', message: 'Offline', failedAt: 5 });
    expect(f?.text).toBe("Couldn't check for updates just now. Retrying in the background.");
    expect(f?.at).toMatch(/^Last tried .+\.$/);
    expect(checkFailure({ state: 'error', message: 'Offline', failedAt: 6 })?.key).not.toBe(f?.key);
    expect(checkFailure({ state: 'ready', version: '0.1.23', error: 'Offline' })).toBeDefined();
    expect(checkFailure({ state: 'error', message: 'x', version: '0.1.24' })).toBeUndefined();
    expect(checkFailure({ state: 'none' })).toBeUndefined();
    expect(footerShows({ state: 'error', message: 'Offline' })).toBe(false);
    expect(footerShows({ state: 'error', message: 'x', version: '0.1.24' })).toBe(true);
    expect(footerShows({ state: 'ready', version: '0.1.23', error: 'Offline' })).toBe(true); // the ready update, without any error text
  });
});

describe('whatsNewGroups (IDX-752)', () => {
  it('untagged lines stay visible and a leading mark joins the behind list', () => {
    const g = whatsNewGroups({
      version: '0.1.67', date: '2026-11-02', headlines: ['A headline'],
      new: ['Shown.', '[behind] The runner waits.'],
      behind: ['The release check reads the mark.'],
    });
    expect(g.seeHeadlines).toEqual(['A headline']);
    expect(g.seeSections.map((s) => s.label)).toEqual(['New']);
    expect(g.seeSections[0]!.lines).toEqual(['Shown.']);
    expect(g.behind).toEqual(['The release check reads the mark.', 'The runner waits.']);
  });
  it('keeps engineering words out of the notes a person reads', () => {
    const g = whatsNewGroups({
      version: '0.1.1', date: '2026-11-01', headlines: ['The display check matches the cards.'],
      new: ['A relay socket stayed open.', 'Chats reopen where you left them.'],
    });
    expect(g.seeHeadlines).toEqual([]);
    expect(g.seeSections[0]!.lines).toEqual(['Chats reopen where you left them.']);
    expect(g.behind).toEqual(['The display check matches the cards.', 'A relay socket stayed open.']);
  });
});

describe('hand-written user notes (separate from the changelog)', () => {
  it('a version with a note shows the note and moves the changelog lines behind the scenes', () => {
    const v = Object.keys(USER_NOTES)[0]!;
    const note = USER_NOTES[v]!;
    const g = whatsNewGroups({ version: v, date: '2026-11-01', headlines: ['The display check matches the cards.'], new: ['Chats reopen where you left them.'], behind: ['The runner waits.'] });
    expect(g.seeHeadlines).toEqual([note.summary, ...(note.lines ?? [])]);
    expect(g.seeSections).toEqual([]);
    expect(g.behind).toEqual(['The runner waits.', 'The display check matches the cards.', 'Chats reopen where you left them.']);
  });
  it('every note belongs to a real version and is plain words', () => {
    for (const [version, note] of Object.entries(USER_NOTES)) {
      expect(changelogEntry(version), version).toBeDefined();
      for (const line of [note.summary, ...(note.lines ?? [])]) expect(line, `${version}: ${line}`).not.toMatch(USER_NOTE_BANNED);
    }
  });
  it('a version with no note keeps the filtered changelog lines', () => {
    const g = whatsNewGroups({ version: '9.9.9', date: '2026-11-01', headlines: ['Chats reopen.'], new: ['One more.'] });
    expect(g.seeHeadlines).toEqual(['Chats reopen.']);
    expect(g.seeSections[0]!.lines).toEqual(['One more.']);
  });
});
