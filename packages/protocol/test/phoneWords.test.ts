import { describe, expect, it } from 'vitest';
import { PHONE_WORDS } from '../src/config-phone-words.js';
import { PHONE_V2 } from '../src/config-phone-v2.js';
import { ATTENTION_STATE, BACKGROUND_WORK, CHAT_PILL } from '../src/config.js';

// ticket 1164 (wave 3 kit, lane K0): the shared phone vocabulary. Every key resolves to a real word, the dropped words stay dropped, and the words are the ones
// the desktop and the phones already show (this file adds no text of its own).
const leaves = (o: unknown, path = 'PHONE_WORDS'): Array<[string, unknown]> =>
  Array.isArray(o) ? [[path, o]] : o !== null && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => leaves(v, `${path}.${k}`)) : [[path, o]];

describe('PHONE_WORDS', () => {
  const words = leaves({ state: PHONE_WORDS.state, groups: PHONE_WORDS.groups, risk: PHONE_WORDS.risk, buttons: PHONE_WORDS.buttons });
  it('has a non-empty string behind every key', () => {
    expect(words.length).toBeGreaterThan(25);
    for (const [path, v] of words) {
      expect(typeof v, path).toBe('string');
      expect((v as string).trim().length, path).toBeGreaterThan(0);
    }
  });
  it('uses none of the dropped words, and the drop list is what the phone vocabulary says', () => {
    expect([...PHONE_WORDS.drop]).toEqual(expect.arrayContaining(['Not now', 'Running', 'Stopped with an error']));
    const values = new Set(words.map(([, v]) => v as string));
    for (const d of PHONE_WORDS.drop) expect(values.has(d), `"${d}" is a dropped word`).toBe(false);
  });
  it('reads the same words as the desktop: states, risk levels and the Needs you / Working / Failed / Done set', () => {
    expect(PHONE_WORDS.state).toEqual({ needs_you: 'Needs you', running: 'Working', failed: 'Failed', done: 'Done', snoozed: 'Snoozed', new_reply: 'New reply' });
    expect(CHAT_PILL.label.error).toBe('Failed');
    expect(BACKGROUND_WORK.stopped).toBe('Stopped');
    expect(CHAT_PILL.label.error).not.toBe(BACKGROUND_WORK.stopped);
    expect(PHONE_WORDS.state.failed).toBe('Failed');
    expect(PHONE_WORDS.state.needs_you).toBe(ATTENTION_STATE.states.needs_you.word);
    expect(PHONE_WORDS.state.failed).toBe(CHAT_PILL.label.error);
    expect(PHONE_WORDS.risk).toEqual({ safe: 'Low risk', caution: 'Medium risk', serious: 'High risk', question: 'Question', plan: 'Plan', unrated: 'Checking…' });
    expect(PHONE_WORDS.risk.serious).toBe(PHONE_V2.copy.risk.high);
    expect(PHONE_WORDS.groups).toEqual({ needs: 'Needs you', working: 'Working', doneToday: 'Done today' });
  });
  it('the approval buttons are the ones the cards show: Allow, Deny, Hold to allow, Undo, Later', () => {
    expect(PHONE_WORDS.buttons).toMatchObject({ allow: 'Allow', deny: 'Deny', hold: 'Hold to allow', undo: 'Undo', later: 'Later', review: 'Review', answer: 'Answer', start: 'Start', stop: 'Stop', send: 'Send' });
  });
});
