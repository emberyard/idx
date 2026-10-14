import { PERMISSIONS } from '#config';
import { describe, expect, it } from 'vitest';
import { canGrant, defsIn, fixFor, reconcile, setupSteps, type States } from './permissionsModel';

const def = (id: string) => PERMISSIONS.defs.find((d) => d.id === id)!;
const all = (status: 'granted' | 'denied' | 'not-asked' | 'unknown'): States => Object.fromEntries(PERMISSIONS.defs.map((d) => [d.id, { status }]));

describe('IDX-209 permissions model', () => {
  it('has the three groups, never-rows are pane-only, and recommended comes first with Full Disk Access', () => {
    expect(defsIn('recommended')[0]!.id).toBe('fullDisk');
    expect(defsIn('never').map((d) => d.id)).toEqual(expect.arrayContaining(['screenRecording', 'inputMonitoring', 'contacts', 'calendars', 'photos', 'location']));
    expect(defsIn('never').every((d) => !canGrant(d, 'not-asked'))).toBe(true);
    expect(canGrant(def('notifications'), 'not-asked')).toBe(true);
    expect(canGrant(def('notifications'), 'granted')).toBe(false);
    expect(canGrant(def('fullDisk'), 'denied')).toBe(false);
  });

  it('setup walks only recommended steps that are not granted yet, in catalog order', () => {
    expect(setupSteps(all('not-asked')).map((d) => d.id)).toEqual(['fullDisk', 'notifications', 'files.desktop', 'files.documents', 'files.downloads']);
    expect(setupSteps({ ...all('not-asked'), fullDisk: { status: 'granted' }, 'files.desktop': { status: 'granted' } }).map((d) => d.id)).toEqual(['notifications', 'files.documents', 'files.downloads']);
    expect(setupSteps(all('granted'))).toEqual([]);
    expect(setupSteps(all('unknown'))).toEqual([]);
  });

  it('drift: a live permission seen granted and now off is drift; never-seen and unreadable ones are not', () => {
    const first = reconcile({ ...all('not-asked'), accessibility: { status: 'granted' }, fullDisk: { status: 'granted' } }, {}, {});
    expect(first.drift).toEqual([]);
    expect(Object.keys(first.seen).sort()).toEqual(['accessibility', 'fullDisk']);
    // macOS update resets Full Disk Access
    const later = reconcile({ ...all('not-asked'), accessibility: { status: 'granted' }, fullDisk: { status: 'denied' } }, first.seen, first.hidden);
    expect(later.drift.map((d) => d.id)).toEqual(['fullDisk']);
    // dismissed: quiet until it is granted again
    const quiet = reconcile({ ...all('not-asked'), fullDisk: { status: 'denied' } }, { fullDisk: true }, { fullDisk: true });
    expect(quiet.drift).toEqual([]);
    const back = reconcile({ ...all('not-asked'), fullDisk: { status: 'granted' } }, { fullDisk: true }, { fullDisk: true });
    expect(back.hidden).toEqual({});
    // remembered rows (Automation, Files) can never be seen to change, so they never drift
    const mem = reconcile({ ...all('denied') }, { 'automation.finder': true, 'files.desktop': true }, {});
    expect(mem.drift.map((d) => d.id)).not.toContain('automation.finder');
    expect(mem.drift.map((d) => d.id)).not.toContain('files.desktop');
  });

  it('the one-click fix asks again only when macOS would ask, else opens the page', () => {
    expect(fixFor(def('camera'), 'not-asked')).toBe('grant');
    expect(fixFor(def('camera'), 'denied')).toBe('pane');
    expect(fixFor(def('fullDisk'), 'denied')).toBe('pane');
  });
});
