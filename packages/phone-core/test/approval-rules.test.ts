import { describe, expect, it } from 'vitest';
import { PERMISSION_ANSWER, PHONE_USAGE } from '@idx/protocol/config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { alwaysLabel, alwaysScope } from '@idx/protocol/command-steps';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import {
  APPROVAL_TEST_IDS,
  allowStep,
  fitsInView,
  titleInPlace,
  alwaysAllowOffered,
  unbrokenWords,
  bypassAskNeeded,
  bypassFlag,
  forgetBypassConfirms,
  rememberBypass,
  allowingRow,
  answerQuestion,
  approvalButtons,
  denyNoteMessage,
  commandClippedOnCard,
  commandCutByLayout,
  lowRiskBatch,
  needsYouCount,
  usageResetLine,
  usageUsedLine,
} from '../src/index.ts';
import { allowPath } from '../src/chatv2.ts';

const layout = (kind: 'low' | 'medium' | 'high' | 'plan') => approvalButtons(kind).map(({ side, emphasis }) => ({ side, emphasis }));

describe('approval buttons (IDX-1185 PH-03, PH-18)', () => {
  it('is the same placement for low, medium and high: secondary left, primary right', () => {
    const low = layout('low');
    expect(layout('medium')).toEqual(low);
    expect(layout('high')).toEqual(low);
    expect(low).toEqual([{ side: 'left', emphasis: 'secondary' }, { side: 'right', emphasis: 'primary' }]);
    expect(approvalButtons('low')[0].action).toBe('deny');
    expect(approvalButtons('low')[1].action).toBe('allow');
    expect(approvalButtons('medium')[1].action).toBe('allow');
    expect(approvalButtons('high')[1].action).toBe('review');
  });

  it('puts Approve plan on the right', () => {
    expect(approvalButtons('plan')).toEqual([
      { side: 'left', emphasis: 'secondary', action: 'keepPlanning' },
      { side: 'right', emphasis: 'primary', action: 'approvePlan' },
    ]);
  });
});

describe('one-tap tiers (IDX-1343, owner 23 Nov)', () => {
  it('medium is one tap when the whole command is on the card, Review when it is cut off', () => {
    expect(allowStep('medium', true)).toBe('send');
    expect(allowStep('medium', false)).toBe('review');
    expect(allowPath({ risk: { level: 'caution', reason: 'r' } })).toBe('confirm');
  });
  it('low keeps the Undo; high always opens Review first', () => {
    expect(allowStep('low', true)).toBe('undo');
    expect(allowStep('low', false)).toBe('review');
    expect(allowStep('high', true)).toBe('review');
    expect(allowStep('high', false)).toBe('review');
  });
  it('Always allow only where the Mac offers it, never for high', () => {
    expect(alwaysAllowOffered({ allowAlways: true }, 'medium')).toBe(true);
    expect(alwaysAllowOffered({ allowAlways: true }, 'low')).toBe(true);
    expect(alwaysAllowOffered({ allowAlways: true }, 'high')).toBe(false);
    expect(alwaysAllowOffered({}, 'low')).toBe(false);
  });
});

describe('Run without asking once per project (IDX-1343)', () => {
  const facts = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null };
  it('asks until confirmed here or on the Mac, then never for that project', () => {
    forgetBypassConfirms();
    expect(bypassAskNeeded(facts, 'p1')).toBe(true);
    rememberBypass('p1');
    expect(bypassAskNeeded(facts, 'p1')).toBe(false);
    expect(bypassAskNeeded(facts, 'p2')).toBe(true);
    expect(bypassAskNeeded({ ...facts, bypassConfirmed: { p2: true } }, 'p2')).toBe(false);
    expect(bypassAskNeeded({ ...facts, trustByProject: { p3: 'full' } }, 'p3')).toBe(false);
    expect(bypassAskNeeded({ ...facts, alwaysBypass: true }, null)).toBe(false);
    expect(bypassAskNeeded(facts, null)).toBe(true);
    forgetBypassConfirms();
    expect(bypassAskNeeded(facts, 'p1')).toBe(true);
  });
  it('every Bypass call carries the flag; other modes carry nothing', () => {
    expect(bypassFlag('bypass')).toEqual({ confirmBypass: true });
    expect(bypassFlag('ask')).toEqual({});
    expect(bypassFlag(null)).toEqual({});
  });
});

describe('undo copy (IDX-1185 PH-21)', () => {
  it('says Allowing in N s, with Undo and Run now', () => {
    expect(allowingRow(4)).toEqual({ line: 'Allowing in 4 s', undo: 'Undo', runNow: 'Run now' });
    expect(allowingRow(4).line).toBe(APPROVAL_FLOW.copy.allowing(4));
    expect(PHONE_V2.copy.undoAllow).toBe(APPROVAL_FLOW.copy.allowing(5));
    expect(PHONE_V2.copy.runNow).toBe(APPROVAL_FLOW.copy.sendNow);
  });
});

describe('questions and deny notes (IDX-1185 PH-17, PH-20)', () => {
  it('builds a multi-select answer and a free-text answer, and refuses an empty one', () => {
    expect(answerQuestion([
      { question: 'Which crop?', multi: true, picked: ['Centre'], other: 'Top third' },
    ])).toEqual({ ok: true, decision: 'allow', answers: { 'Which crop?': ['Centre', 'Top third'] } });
    expect(answerQuestion([
      { question: 'Ship it?', multi: false, picked: [], other: 'Tomorrow' },
    ])).toEqual({ ok: true, decision: 'allow', answers: { 'Ship it?': 'Tomorrow' } });
    expect(answerQuestion([{ question: 'Ship it?', multi: false, picked: [], other: '  ' }]).ok).toBe(false);
  });

  it('prefixes a deny note and keeps an empty note as the default deny', () => {
    expect(denyNoteMessage('  ')).toBe(PERMISSION_ANSWER.denyDefault);
    expect(denyNoteMessage('use the other file')).toContain('use the other file');
    expect(denyNoteMessage('use the other file').startsWith(PERMISSION_ANSWER.denyReasonPrefix)).toBe(true);
  });
});

describe('batch, plural, usage (IDX-1185 PH-19, PH-34, PH-54)', () => {
  it('keeps only low risk in Allow all', () => {
    expect(lowRiskBatch([
      { requestId: 'a', sessionId: 's', risk: 'low' },
      { requestId: 'b', sessionId: 's', risk: 'medium' },
      { requestId: 'c', sessionId: 's', risk: 'high' },
    ])).toEqual([{ requestId: 'a', sessionId: 's' }]);
  });

  it('says 1 needs you and 2 need you', () => {
    expect(needsYouCount(1)).toBe('1 needs you');
    expect(needsYouCount(2)).toBe('2 need you');
    expect(PHONE_V2.copy.projects.needs(2)).toBe('2 need you');
  });

  it('formats percent used and a reset clock', () => {
    expect(usageUsedLine(63)).toBe('37% left');
    expect(usageUsedLine(null)).toBe('Unknown');
    // IDX-1529: the desktop's one reset form (limit-view): a duration within 3 hours, else the day and clock.
    const now = new Date(2026, 0, 2, 10, 0, 0).getTime();
    expect(usageResetLine(new Date(2026, 0, 2, 14, 20, 0).getTime(), now)).toBe('Resets Today 14:20');
    expect(usageResetLine(null)).toBeNull();
    expect(usageResetLine(now + 45 * 60_000, now)).toBe('Resets in 45 min');
    expect(usageResetLine(new Date(2026, 0, 5, 2, 51, 0).getTime(), now)).toBe('Resets Mon 02:51');
    expect(usageResetLine(now - 1, now)).toBeNull();
  });
});

describe('inbox command preview', () => {
  it('a command that wraps past three lines is clipped, so the card must not offer Allow', () => {
    expect(commandClippedOnCard('pnpm test')).toBe(false);
    expect(commandClippedOnCard('x'.repeat(36 * 2 + 1), 36, 2)).toBe(true);
    expect(commandClippedOnCard('x'.repeat(36 * 2), 36, 2)).toBe(false);
    const long = `node scripts/resize.mjs --all --out public/img --quality 82 ${'x'.repeat(80)}`;
    expect(commandClippedOnCard(long)).toBe(true);
  });
});

describe('approval test ids (IDX-1185 PH-69)', () => {
  it('uses one hold id for both apps', () => {
    expect(APPROVAL_TEST_IDS.hold).toBe('allow-confirm-send');
    expect(APPROVAL_TEST_IDS.undo).toBe('allow-undo');
    expect(new Set(Object.values(APPROVAL_TEST_IDS)).size).toBe(Object.values(APPROVAL_TEST_IDS).length);
  });
});

describe('commandCutByLayout (the card measures its own text)', () => {
  it('is cut until measured, so an unmeasured card never offers one-tap Allow', () => {
    expect(commandCutByLayout(null, 3)).toBe(true);
    expect(commandCutByLayout(Number.NaN, 3)).toBe(true);
  });
  it('is not cut when the lines the command needs fit the lines shown', () => {
    expect(commandCutByLayout(1, 3)).toBe(false);
    expect(commandCutByLayout(3, 3)).toBe(false);
  });
  it('is cut when word wrap or large text needs more lines than are shown, whatever the character count', () => {
    expect(commandCutByLayout(4, 3)).toBe(true);
    // 65 characters in three 21-character words: the character estimate says 2 lines, a narrow card needs 3 or more.
    expect(commandClippedOnCard(['a'.repeat(21), 'b'.repeat(21), 'c'.repeat(21)].join(' '), 36, 2)).toBe(false);
    expect(commandCutByLayout(3, 2)).toBe(true);
  });
});

describe('why an answer failed', () => {
  it('only a reach problem is kept for Try again', async () => {
    const { answerFailure } = await import('../src/approval-rules.ts');
    expect(answerFailure('connection reset by socket')).toBe('unreached');
    expect(answerFailure('Mac not reachable')).toBe('unreached');
    expect(answerFailure('request timed out')).toBe('unreached');
    expect(answerFailure('Permission already answered')).toBe('answered');
    expect(answerFailure('permission not found: p1')).toBe('answered');
    expect(answerFailure('Forbidden')).toBe('refused');
    expect(answerFailure('connection reset')).toBe('unreached');
    expect(answerFailure('unauthorized')).toBe('refused');
  });
});

describe('timeLeftWords (IDX-1259 polish): no zero parts, two units only when the second is not zero', () => {
  it.each([
    [1, '1 m'], [25, '25 m'], [59, '59 m'], [60, '1 h'], [61, '1 h 1 m'], [200, '3 h 20 m'], [23 * 60, '23 h'],
    [24 * 60, '1 d'], [3 * 24 * 60, '3 d'], [3 * 24 * 60 + 59, '3 d'], [3 * 24 * 60 + 60, '3 d 1 h'], [2 * 24 * 60 + 90, '2 d 1 h'], [0.2, '1 m'],
  ])('%s minutes → %s', async (mins, words) => {
    const { timeLeftWords } = await import('../src/approval-rules.ts');
    expect(timeLeftWords(mins)).toBe(words);
  });
});

describe('usageResetIn (IDX-1256, IDX-1529)', () => {
  it('is the one reset form, never a second wording', async () => {
    const { usageResetIn, usageResetLine } = await import('../src/approval-rules.ts');
    const now = new Date(2026, 10, 20, 5, 40).getTime();
    expect(usageResetIn).toBe(usageResetLine);
    expect(usageResetIn(new Date(2026, 10, 20, 7, 0).getTime(), now)).toBe('Resets in 1 h 20 min');
    expect(usageResetIn(null, now)).toBeNull();
    expect(usageResetIn(now - 1, now)).toBeNull();
  });
});

describe('Allow only where the whole request is on screen', () => {
  it('fitsInView: unmeasured or scrolled out is not seen', () => {
    expect(fitsInView(null, 120)).toBe(false);
    expect(fitsInView(120, null)).toBe(false);
    expect(fitsInView(300, 122)).toBe(false);
    expect(fitsInView(122, 122)).toBe(true);
    expect(fitsInView(90, 90.4)).toBe(true);
  });
});

describe('ticket 2020: a command breaks only at spaces', () => {
  it('holds each short word together and leaves the spaces', () => {
    const drawn = unbrokenWords('rm -rf ./build && ls');
    expect(drawn.split(' ').map((w) => w.replaceAll('\u2060', ''))).toEqual(['rm', '-rf', './build', '&&', 'ls']);
    expect(drawn).toContain('.\u2060/\u2060b');
  });
  it('leaves a word longer than a line to break where it must', () => {
    const long = 'x/'.repeat(30);
    expect(unbrokenWords(long, 36)).toBe(long);
  });
});

describe('ticket 2020: the project is named only where the command stays in it', () => {
  it('names it for a command run in the project', () => {
    expect(titleInPlace('Run a script', 'node scripts/resize.mjs --out public/img 2>/dev/null', 'web')).toBe('Run a script in web');
    expect(titleInPlace('Run the codegen script', 'npm run codegen', 'web')).toBe('Run the codegen script in web');
  });
  it('leaves it off for the Mac, the cloud, an account, an outside path, a variable or no command', () => {
    for (const [title, command] of [
      ['Delete folders outside this project', 'rm -rf ~/old'], ['Install a tool on this Mac', 'npm i -g tsx'], ['Change AWS resources', 'aws s3 cp a s3://b'],
      ['Change files', 'echo x > /etc/hosts'], ['Run tests', 'cd .. && npm test'], ['Delete folders', 'rm -rf "$DIR"'], ['Run tests and 1 more step', 'npm test && git push'],
    ] as const) expect(titleInPlace(title, command, 'web')).toBe(title);
    expect(titleInPlace('Edit', null, 'web')).toBe('Edit');
  });
});

describe('ticket 2020: Always allow says no less than it grants', () => {
  const ask = (suggestions: unknown[], input: object = { file_path: 'a.ts' }) => alwaysScope('claude', { tool: 'Edit', input, suggestions });
  it('words a mode switch and a folder, and keeps them beside the rules', () => {
    const mode = ask([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
    expect([alwaysLabel(mode), mode.hint]).toEqual(['For this chat: allow file changes without asking, deletes too', 'For the rest of this chat']);
    const both = ask([{ type: 'addRules', rules: [{ toolName: 'Read', ruleContent: '//tmp/**' }], behavior: 'allow', destination: 'session' }, { type: 'addDirectories', directories: ['/tmp/x'], destination: 'session' }]);
    expect(alwaysLabel(both)).toBe('Always allow //tmp/** · work in the folder /tmp/x');
  });
  it('says request where there is no command', () => {
    expect(alwaysLabel(ask([]))).toBe('For this chat: allow this exact request');
    expect(alwaysLabel(ask([], { command: 'ls' }))).toBe('For this chat: allow this exact command');
  });
});
