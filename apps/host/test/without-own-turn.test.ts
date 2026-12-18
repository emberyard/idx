import { describe, expect, it } from 'vitest';
import { withoutOwnTurn } from '../src/sessions/session-service.js';

/** IDX-1825: hand-written records only. The CLI rewrites an old picture in its session file to a placeholder line. */
const PH = '[Binary content omitted from previous turn to conserve memory]';
const user = (id: string, content: unknown) => ({ id, type: 'user', content });
const gem = (id: string) => ({ id, type: 'gemini', content: 'ok' });

describe('withoutOwnTurn with rewritten pictures (IDX-1825)', () => {
  it('a prompt that came back as only the placeholder, or only a picture, is still IDX\'s own turn', () => {
    const records = [user('u1', [{ text: PH }]), gem('a1'), user('u2', [{ inlineData: { mimeType: 'image/png', data: 'x' } }]), gem('a2')];
    const unmatched: string[] = [];
    expect(withoutOwnTurn(records, ['look at this', 'and this'], unmatched)).toEqual([]);
    expect(unmatched).toEqual([]);
  });

  it('a prompt with words plus the placeholder matches by its words; a stranger\'s turn stays', () => {
    const records = [user('u1', [{ text: `fix the header ${PH}` }]), gem('a1'), user('u3', [{ text: 'typed in a terminal' }]), gem('a3')];
    const out = withoutOwnTurn(records, ['fix the header'], []);
    expect(out.map((r) => r.id)).toEqual(['u3', 'a3']);
  });

  it('an empty record takes only a prompt no record with words claims', () => {
    const records = [user('u1', [{ text: PH }]), gem('a1'), user('u2', 'second prompt'), gem('a2')];
    const unmatched: string[] = [];
    expect(withoutOwnTurn(records, ['second prompt', 'first with picture'], unmatched)).toEqual([]);
    expect(unmatched).toEqual([]);
  });
});
