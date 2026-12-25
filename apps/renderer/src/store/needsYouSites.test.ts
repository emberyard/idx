import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * IDX-410: "waiting for you" is decided in `store/needsYou.ts` and nowhere else. This reads the renderer source and fails when
 * another file counts on its own: by the urgent attention kinds, or by a chat status of needs_you / error.
 */
const ROOT = join(__dirname, '..');

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

/** Files that may mention the raw statuses for a reason that is not a count (each with why). */
const NOT_A_COUNT: Record<string, string> = {
  'store/needsYou.ts': 'the definition',
  'chat/chatTerminalToggle.ts': 'a disabled-reason for one chat, not a count',
  'chat/liveStatus.ts': 'the status line wording for one chat',
  'chat/TerminalAttention.tsx': 'one terminal chat\'s own attention glyph',
  'palette/CommandPalette.tsx': 'the palette\'s "running" mark, not a Needs-you count',
  'store/actions.ts': 'a mid-turn guard for one chat (midTurn)',
  'compare/TryPage.tsx': 'ticket 1330: the status word and tab dot of one try lane, not a count',
  'compare/tryHide.ts': 'ticket 1330: whether one try has a lane that waits; lanes are hidden from the chat list, and this module must not import the store (import cycle), so it reads the lane status it is given',
  'chat/turnOpen.ts': 'ticket 1959: whether one chat\'s turn is still open, not a count',
  'chat/switchGuard.ts': 'ticket 1954: what one chat has open before it is moved; it reads waitingChats and narrows to that chat, not a count',
  'sidebar/rowDot.ts': 'ticket 885: picks the dot style for one chat row; it does not count chats',
};

const SELF_COUNT = [
  /URGENT_ATTENTION_KINDS/,
  /status\s*===\s*['"]needs_you['"]/,
  /\.(filter|some|reduce)\([^\n]*status\s*===\s*['"]error['"]/,
  /\.kind\s*!==\s*['"]done['"]/,
  /\.(filter|some|reduce)\([^\n]*status\s*===\s*['"]needs_you['"]/,
  /isWaitingOnYou|orderAttention|nextAttention|chatWaiting/,
];

describe('IDX-410: one definition of waiting for you', () => {
  it('no renderer file counts what waits on you on its own', () => {
    const offenders: string[] = [];
    for (const f of files(ROOT)) {
      const rel = relative(ROOT, f);
      if (rel in NOT_A_COUNT || rel === 'config.ts') continue;
      const text = readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const re of SELF_COUNT) if (re.test(text)) offenders.push(`${rel}: ${re}`);
    }
    expect(offenders, 'count through store/needsYou.ts (waitingChats / waitingCount / useWaitingChats), or add the file to NOT_A_COUNT with the reason').toEqual([]);
  });
  it('every allow-listed file still exists (the list cannot rot into a loophole)', () => {
    for (const rel of Object.keys(NOT_A_COUNT)) expect(() => statSync(join(ROOT, rel))).not.toThrow();
  });
  // IDX-1163: the surfaces that SHOW the number or the list read the one hook, never a count of their own.
  it('the sidebar Inbox row and the palette section read useNeedsYouList / useNeedsYouCount only', () => {
    const SHOWS = ['sidebar/Sidebar.tsx', 'palette/CommandPalette.tsx'];
    for (const rel of SHOWS) {
      const text = readFileSync(join(ROOT, rel), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      expect(text, `${rel} must read the one Needs you list`).toMatch(/useNeedsYou(List|Count)/);
      expect(text, `${rel} must not count waiting chats itself`).not.toMatch(/useWaitingChats|waitingChats\(|waitingCount\(|\.attention\.(filter|length)|URGENT_ATTENTION_KINDS/);
    }
  });
});
