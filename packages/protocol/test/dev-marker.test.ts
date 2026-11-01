import { describe, expect, it } from 'vitest';
import { DEV_MARKER, ENV_DEV_MARKER, devBadgeLabel, devMainAge, devMarkedTitle, devTitleMarker } from '../src/config.js';

describe('dev marker (IDX-773)', () => {
  it('prefixes a dev window title once', () => {
    expect(devMarkedTitle('IDX', true)).toBe(`${DEV_MARKER.word}${DEV_MARKER.titleSep}IDX`);
    expect(devMarkedTitle(`${DEV_MARKER.word}${DEV_MARKER.titleSep}IDX`, true)).toBe(`${DEV_MARKER.word}${DEV_MARKER.titleSep}IDX`);
  });
  it('the live harness turns the prefix off without hiding a prod build', () => {
    expect(devTitleMarker(true, '0')).toBe(false);
    expect(devTitleMarker(true, undefined)).toBe(true);
    expect(devTitleMarker(false, undefined)).toBe(false);
    expect(ENV_DEV_MARKER).toBe('IDX_DEV_MARKER');
  });
  it('leaves a prod title alone', () => {
    expect(devMarkedTitle('IDX', false)).toBe('IDX');
    expect(devMarkedTitle('Sandbox · notes', false)).toBe('Sandbox · notes');
  });
  it('names the short commit and how old main is', () => {
    expect(devBadgeLabel('abcdef1234', 0)).toBe(`abcdef1${DEV_MARKER.titleSep}${DEV_MARKER.branch} ${DEV_MARKER.justNow}`);
    expect(devBadgeLabel('abcdef1', 5 * DEV_MARKER.minuteMs)).toBe(`abcdef1 · ${DEV_MARKER.branch} 5${DEV_MARKER.minute}`);
    expect(devMainAge(3 * DEV_MARKER.hourMs)).toBe(`3${DEV_MARKER.hour}`);
    expect(devMainAge(3 * DEV_MARKER.dayMs)).toBe(`3${DEV_MARKER.day}`);
  });
});
