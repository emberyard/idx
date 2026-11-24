import { describe, expect, it } from 'vitest';
import { ACP_ON_THE_PHONE_SINCE, CLAUDE_KEYCHAIN_ON_THE_PHONE_SINCE, CODEX_ON_THE_PHONE_SINCE, OLD_PHONE_WIRE, shapeWireForPhone } from '../src/phone/old-phone-wire.js';

const account = { id: 'p1', provider: 'codex', kind: 'codex-default', label: 'Codex' };
const session = { id: 's1', kind: 'codex', title: 'Ship the notes', status: 'needs_you' };
const search = { sessionId: 's1', cli: 'codex', snippet: 'notes', outside: undefined };
const outsideHit = { sessionId: 'o1', cli: 'claude', snippet: 'notes', outside: { cli: 'codex', nativeId: 'n1', title: 'Elsewhere' } };
const info = { id: 'p1', agent: 'codex' };

const samples: Record<string, unknown> = {
  'profile-provider': [account, { id: 'p2', provider: 'claude', kind: 'claude-default', label: 'Claude' }],
  'profile-kind': [{ id: 'p1', provider: 'claude', kind: 'codex-default', label: 'Codex' }],
  'session-kind': [session],
  'search-cli': [search],
  'search-outside-cli': [outsideHit],
  agent: info,
};

const CODEX_IDS = ['profile-provider', 'profile-kind', 'session-kind', 'search-cli', 'search-outside-cli', 'agent'];

const addedSamples: Record<string, unknown> = {
  'acp-profile-provider': [{ id: 'p1', provider: 'acp', kind: 'acp', label: 'Probe' }, { id: 'p2', provider: 'claude', kind: 'claude-default', label: 'Claude' }],
  'acp-profile-kind': [{ id: 'p1', provider: 'kimi', kind: 'acp', label: 'Probe' }],
  'profile-kind-acp-home': [{ id: 'p1', provider: 'acp', kind: 'acp-home', label: 'Other' }],
  'profile-kind-codex-home': [{ id: 'p1', provider: 'codex', kind: 'codex-home', label: 'Codex' }],
  'profile-kind-kimi-home': [{ id: 'p1', provider: 'kimi', kind: 'kimi-home', label: 'Kimi' }],
  'profile-kind-grok-home': [{ id: 'p1', provider: 'grok', kind: 'grok-home', label: 'Grok' }],
  'profile-kind-cursor-home': [{ id: 'p1', provider: 'cursor', kind: 'cursor-home', label: 'Cursor' }],
  'profile-kind-opencode-config': [{ id: 'p1', provider: 'opencode', kind: 'opencode-config', label: 'OpenCode' }],
  'session-kind-acp': [{ id: 's1', kind: 'acp', title: 'Ship the notes', status: 'needs_you' }],
  'search-cli-acp': [{ sessionId: 's1', cli: 'acp', snippet: 'notes' }],
  'search-cli-antigravity': [{ sessionId: 's2', cli: 'antigravity', snippet: 'notes' }],
  'agent-acp': { id: 'p1', agent: 'acp' },
};

describe('IDX-1189 old phone wire', () => {
  it('names one entry per Codex value the 0.1.81 phone cannot read', () => {
    const codex = OLD_PHONE_WIRE.filter((e) => e.since === CODEX_ON_THE_PHONE_SINCE);
    expect(codex.map((e) => e.id)).toEqual(CODEX_IDS);
    for (const e of codex) expect(e.since).toBe('0.1.82');
  });

  for (const entry of OLD_PHONE_WIRE.filter((e) => e.since === CODEX_ON_THE_PHONE_SINCE)) {
    it(`${entry.id}: a 0.1.81 phone gets the mapped shape and a 0.1.82 phone keeps ${entry.from}`, () => {
      const raw = samples[entry.id];
      const old = shapeWireForPhone(raw, '0.1.81');
      const current = shapeWireForPhone(raw, '0.1.82');
      expect(current).toBe(raw);
      expect(JSON.stringify(old)).not.toContain(`"${entry.from}"`);
      if (entry.omitFromList && Array.isArray(raw)) {
        expect(Array.isArray(old) ? old : []).toHaveLength(entry.id === 'profile-provider' ? 1 : 0);
      } else {
        expect(JSON.stringify(old)).toContain(`"${entry.to}"`);
      }
      if (entry.id === 'session-kind') {
        const row = (old as typeof session[])[0]!;
        expect(row.status).toBe('needs_you');
        expect(row.title).toBe('Ship the notes');
        expect(row.kind).toBe('opencode');
      }
    });
  }

  it('a phone that has not reported a version is shaped, and the desktop value is not a phone call', () => {
    expect(JSON.stringify(shapeWireForPhone(session, undefined))).not.toContain('"codex"');
    expect(shapeWireForPhone(session, 'not a version')).toMatchObject({ kind: 'opencode' });
  });

  it('names one entry per added-agent value a phone through 0.1.89 cannot read', () => {
    const added = OLD_PHONE_WIRE.filter((e) => e.since === ACP_ON_THE_PHONE_SINCE);
    expect(added.map((e) => e.id)).toEqual(Object.keys(addedSamples));
    for (const e of added) expect(e.since).toBe('0.1.90');
  });

  for (const entry of OLD_PHONE_WIRE.filter((e) => e.since === ACP_ON_THE_PHONE_SINCE)) {
    it(`${entry.id}: a 0.1.89 phone gets the mapped shape and a 0.1.90 phone keeps ${entry.from}`, () => {
      const raw = addedSamples[entry.id];
      const old = shapeWireForPhone(raw, '0.1.89');
      const current = shapeWireForPhone(raw, '0.1.90');
      // IDX-1390: phones that report 0.1.85 to 0.1.89 (main builds 0.1.85-0.1.87, stable 0.1.89 = dev 271af0b55) cannot read it either.
      for (const v of ['0.1.85', '0.1.86', '0.1.87', '0.1.88']) expect(JSON.stringify(shapeWireForPhone(raw, v))).not.toContain(`"${entry.from}"`);
      expect(current).toBe(raw);
      expect(JSON.stringify(old)).not.toContain(`"${entry.from}"`);
      if (entry.omitFromList && Array.isArray(raw)) {
        expect(Array.isArray(old) ? old : []).toHaveLength(entry.id === 'acp-profile-provider' ? 1 : 0);
      } else {
        expect(JSON.stringify(old)).toContain(`"${entry.to}"`);
      }
      if (entry.id === 'session-kind-acp') {
        const row = (old as typeof session[])[0]!;
        expect(row.status).toBe('needs_you');
        expect(row.title).toBe('Ship the notes');
        expect(row.kind).toBe('opencode');
      }
    });
  }

  it('a 0.1.82 phone still receives Codex, and still does not receive an added agent', () => {
    expect(shapeWireForPhone(session, '0.1.82')).toBe(session);
    const chat = addedSamples['session-kind-acp'];
    expect(JSON.stringify(shapeWireForPhone(chat, '0.1.82'))).not.toContain('"acp"');
    expect(JSON.stringify(shapeWireForPhone(chat, '0.1.84'))).toContain('"opencode"');
  });

  it('IDX-1340: a phone older than 0.1.89 gets the Keychain-slot Claude account as a Claude subscription, same id and label; 0.1.89 gets the real kind', () => {
    const list = [{ id: 'w', label: 'Work', provider: 'claude', env: {}, kind: 'claude-keychain', config: { secureStorageDir: '/h/.claude-work' } }];
    expect(CLAUDE_KEYCHAIN_ON_THE_PHONE_SINCE).toBe('0.1.89');
    for (const v of [undefined, '0.1.77', '0.1.84', '0.1.88']) expect(shapeWireForPhone(list, v)).toEqual([{ ...list[0], kind: 'claude-subscription' }]);
    expect(shapeWireForPhone(list, '0.1.89')).toBe(list);
    // A session's own kind is never touched by the account row.
    const chat = [{ id: 's', kind: 'claude', title: 'x' }];
    expect(shapeWireForPhone(chat, '0.1.84')).toBe(chat);
  });
});

describe('IDX-1406: the new held kind app-data never reaches an older strict phone', () => {
  const answer = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, defaultMode: null, bypassHeld: ['publish', 'app-data'] };
  it('a phone older than the release that knows it gets the list without app-data; the rest is unchanged', async () => {
    const { shapeWireForPhone: shape, APP_DATA_HELD_ON_THE_PHONE_SINCE: since } = await import('../src/phone/old-phone-wire.js');
    for (const v of ['0.1.82', '0.1.89', undefined]) expect(shape(answer, v)).toEqual({ ...answer, bypassHeld: ['publish'] });
    expect(shape(answer, since)).toBe(answer);
    expect(answer.bypassHeld).toEqual(['publish', 'app-data']);
  });
});
