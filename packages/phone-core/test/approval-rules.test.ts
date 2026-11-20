import { describe, expect, it } from 'vitest';
import { PERMISSION_ANSWER, PHONE_USAGE } from '@idx/protocol/config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import {
  APPROVAL_TEST_IDS,
  MEDIUM_APPROVAL,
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

describe('medium friction flag (IDX-1185 PH-16)', () => {
  it('stays two presses until the owner says otherwise, so medium still confirms', () => {
    expect(MEDIUM_APPROVAL).toEqual({ presses: 2, oneTap: false });
    expect(allowPath({ risk: { level: 'caution', reason: 'r' } })).toBe('confirm');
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
    expect(usageUsedLine(63)).toBe(PHONE_USAGE.copy.used(63));
    expect(usageUsedLine(null)).toBe('Unknown');
    const at = new Date(2026, 0, 2, 14, 20, 0).getTime();
    expect(usageResetLine(at)).toBe('Resets 14:20');
    expect(usageResetLine(null)).toBeNull();
    const now = new Date(2026, 0, 2, 10, 0, 0).getTime();
    expect(usageResetLine(at, now)).toBe('Resets 14:20');
    const later = new Date(2026, 0, 5, 2, 51, 0).getTime();
    expect(usageResetLine(later, now)).toBe('Resets Mon 02:51');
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

describe('IDX-1256: usage reset as time left and clock', () => {
  it('says how long first, then when', async () => {
    const { usageResetIn } = await import('../src/approval-rules.ts');
    const now = new Date(2026, 10, 20, 10, 0).getTime(); // Fri 20 Nov 2026 10:00
    expect(usageResetIn(new Date(2026, 10, 20, 13, 20).getTime(), now)).toBe('Resets in 3 h 20 m · today 13:20');
    expect(usageResetIn(new Date(2026, 10, 20, 10, 12).getTime(), now)).toBe('Resets in 12 m · today 10:12');
    expect(usageResetIn(new Date(2026, 10, 22, 14, 0).getTime(), now)).toBe('Resets in 2 d 4 h · Sun 14:00');
    expect(usageResetIn(new Date(2026, 10, 21, 9, 0).getTime(), now)).toBe('Resets in 23 h · Sat 09:00');
    expect(usageResetIn(now - 1, now)).toBeNull();
    expect(usageResetIn(null, now)).toBeNull();
  });
});
