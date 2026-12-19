import { CURSOR_CLI } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { ModelInfo } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
import { modelPickOf } from '../src/model-pick.ts';

const C = PHONE_NATIVE.chat.modelPick;
const m = (value: string, description?: string): ModelInfo => ({ value, displayName: value.toUpperCase(), ...(description ? { description } : {}) });
const chat = { kind: 'claude' as const, profileId: 'p', model: 'opus', handoff: undefined };
const list = { models: [m('opus'), m('sonnet')], loading: false };
const profiles = [{ id: 'p', metered: false }, { id: 'api', metered: true }, { id: 'agy', kind: 'antigravity-default' as const }];

describe('IDX-1689: modelPickOf (the phone offers only what the Mac would accept)', () => {
  it('offers the CLI\'s own list with the chat\'s model selected', () => {
    expect(modelPickOf(chat, profiles, list, true)).toEqual({ kind: 'menu', rows: [{ id: 'opus', label: 'OPUS', selected: true }, { id: 'sonnet', label: 'SONNET', selected: false }] });
  });
  it('an older Mac, a terminal chat, a billed account and Antigravity show the model as text', () => {
    expect(modelPickOf(chat, profiles, list, false)).toEqual({ kind: 'text', reason: C.oldMac });
    expect(modelPickOf({ ...chat, handoff: { since: 1 } }, profiles, list, true)).toEqual({ kind: 'text', reason: C.onMac });
    expect(modelPickOf({ ...chat, profileId: 'api' }, profiles, list, true)).toEqual({ kind: 'text', reason: C.onMac });
    expect(modelPickOf({ ...chat, profileId: 'agy' }, profiles, list, true)).toEqual({ kind: 'text', reason: C.onMac });
    expect(modelPickOf({ ...chat, kind: 'shell' as never }, profiles, list, true)).toEqual({ kind: 'text', reason: C.onMac });
  });
  it('waits for the list, says so when there is none, and never lists a billed Cursor model', () => {
    expect(modelPickOf(chat, profiles, undefined, true)).toEqual({ kind: 'loading' });
    expect(modelPickOf(chat, profiles, { models: [], loading: false }, true)).toEqual({ kind: 'text', reason: C.none });
    const cur = { models: [m('a', CURSOR_CLI.copy.includedBadge), m('b', CURSOR_CLI.copy.meteredBadge)], loading: false };
    expect(modelPickOf({ ...chat, kind: 'cursor', profileId: 'p', model: 'a' }, profiles, cur, true)).toEqual({ kind: 'menu', rows: [{ id: 'a', label: 'A', selected: true }] });
  });
});
