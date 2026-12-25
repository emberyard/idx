import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { Permission, Session } from '@idx/protocol/schemas';
import { ios } from '@idx/tokens';

// The saved-lists file, in memory (expo-file-system is native).
const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(_dir: unknown, name: string) { this.uri = name; }
    get exists() { return mockFiles.has(this.uri); }
    async write(t: string) { mockFiles.set(this.uri, t); }
    textSync() { return mockFiles.get(this.uri) ?? ''; }
    delete() { mockFiles.delete(this.uri); }
  }
  return { File, Paths: { cache: {} } };
});
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined), deleteItemAsync: jest.fn(async () => undefined), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1 }));

import { COMMAND_FOLD_LINES, commandLines } from '../src/chat/Approval';
import { cardAction } from '../src/screens/Work';
import { CODE_SHOWN, CodeBlock, breakUnbroken, columnWidths } from '../src/screens/ChatParts';
import { fireEvent, render } from '@testing-library/react-native';
import { restoreLists, saveLists } from '../src/cache';
import { resetData, setHome, useApp } from '../src/store';

const perm = (over: Partial<Permission>): Permission => ({ id: 'p', sessionId: 's', tool: 'Bash', input: { command: 'ls' }, ts: 1, ...over } as Permission);
const t = (s: string) => [{ t: 'text' as const, s }];

describe('round 2 type floor', () => {
  it('no iOS text style is under 13 pt', () => {
    const small = Object.entries(ios.text).filter(([, [size]]) => Number.parseFloat(size) < 13).map(([name]) => name);
    expect(small).toEqual([]);
  });
});

describe('needs-you card actions', () => {
  it('offers Allow only for a low or medium tool request; serious and held get Review; questions and plans Answer', () => {
    expect(cardAction(false, perm({ risk: { level: 'safe', reason: 'x' } }))).toEqual({ kind: 'allow' });
    expect(cardAction(false, perm({ risk: { level: 'caution', reason: 'x' } }))).toEqual({ kind: 'allow' });
    expect(cardAction(false, perm({ risk: { level: 'serious', reason: 'x' } }))).toEqual({ kind: 'review' });
    expect(cardAction(false, perm({ risk: { level: 'safe', reason: 'x' }, held: { reason: 'r', label: 'l', key: 'k' } }))).toEqual({ kind: 'review' });
    expect(cardAction(false, perm({ isQuestion: true })).kind).toBe('answer');
    expect(cardAction(false, perm({ tool: 'ExitPlanMode' })).kind).toBe('answer');
    expect(cardAction(false, undefined)).toEqual({ kind: 'checking' });
    expect(cardAction(true, perm({ risk: { level: 'safe', reason: 'x' } }))).toEqual({ kind: 'open' });
  });
});

describe('command well', () => {
  it('counts wrapped lines so a long one-line command folds on the card', () => {
    expect(commandLines('ls')).toBe(1);
    expect(commandLines('a\nb')).toBe(2);
    expect(commandLines('x'.repeat(400))).toBeGreaterThan(COMMAND_FOLD_LINES);
  });
});

describe('markdown table', () => {
  it('sizes columns to their text and shrinks them to fit the screen, never below the minimum', () => {
    const head = [t('Viewport'), t('Width'), t('Crop')];
    const rows = [[t('iPhone SE'), t('375'), t('face box, biased up and to the left a little')]];
    const wide = columnWidths(head, rows)!;
    expect(wide[2]).toBeGreaterThan(wide[1]!);
    const fit = columnWidths(head, rows, 340)!;
    expect(fit.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(340);
    for (const w of fit) expect(w).toBeGreaterThanOrEqual(72);
    // Too many columns for the room: the rows stack instead of being cut.
    expect(columnWidths(Array.from({ length: 8 }, () => t('Column')), [], 340)).toBeNull();
  });
  it('breaks a long unbroken token and leaves a short sentence whole', () => {
    const broken = breakUnbroken('x'.repeat(40));
    expect(broken.includes('\u200b')).toBe(true);
    expect(broken.replaceAll('\u200b', '')).toBe('x'.repeat(40));
    const owner = '15\u201318 Nov follow\u2011up: "I\'d rather be direct" + one proof line (doc accuracy 60%\u219295\u2013100%, months\u2192days)';
    expect(breakUnbroken(owner)).toBe(owner);
  });
});

describe('saved lists', () => {
  beforeEach(() => { mockFiles.clear(); resetData(); });
  it('keeps the last lists from the Mac and shows them, dated, after a relaunch', async () => {
    const at = 1_700_000_000_000;
    const s = { id: 'a', projectId: 'p', kind: 'claude', title: 'Chat a', status: 'idle', archived: false, lastEventAt: 1 } as unknown as Session;
    setHome({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [s] }, at);
    await saveLists('https://mac.example');
    resetData();
    expect(useApp.getState().homeLoaded).toBe(false);
    expect(await restoreLists('https://mac.example')).toBe(true);
    expect(useApp.getState()).toMatchObject({ homeLoaded: true, homeAt: at });
    expect(useApp.getState().sessions.a?.title).toBe('Chat a');
    // Another Mac's lists are never shown.
    resetData();
    expect(await restoreLists('https://other.example')).toBe(false);
  });
  it('never replaces lists the Mac already sent this launch', async () => {
    setHome({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [] }, 1);
    await saveLists('https://mac.example');
    setHome({ projects: [], attention: [], profiles: [], snoozes: [], sessions: [] }, 2);
    expect(await restoreLists('https://mac.example')).toBe(false);
    expect(useApp.getState().homeAt).toBe(2);
  });
});

describe('long code', () => {
  it('a huge block draws its first lines, says how many more, and opens on a tap', async () => {
    const text = Array.from({ length: 400 }, (_, i) => `line ${i}`).join('\n');
    const view = await render(<CodeBlock text={text} />);
    // The drawn lines are one selectable text.
    expect(view.getByTestId('code-text')).toHaveTextContent(new RegExp(`line ${CODE_SHOWN - 1}$`));
    expect(view.getByTestId('code-text')).not.toHaveTextContent(new RegExp(`line ${CODE_SHOWN}\\b`));
    expect(view.getByTestId('code-more')).toHaveTextContent(String(400 - CODE_SHOWN), { exact: false });
    await fireEvent.press(view.getByTestId('code-more'));
    expect(view.getByTestId('code-text')).toHaveTextContent(/line 399$/);
  });
});
