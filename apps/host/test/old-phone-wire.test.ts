import { describe, expect, it } from 'vitest';
import { OLD_PHONE_WIRE, shapeWireForPhone } from '../src/phone/old-phone-wire.js';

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

describe('IDX-1189 old phone wire', () => {
  it('names one entry per Codex value the 0.1.81 phone cannot read', () => {
    expect(OLD_PHONE_WIRE.map((e) => e.id)).toEqual(['profile-provider', 'profile-kind', 'session-kind', 'search-cli', 'search-outside-cli', 'agent']);
    for (const e of OLD_PHONE_WIRE) expect(e.since).toBe('0.1.82');
  });

  for (const entry of OLD_PHONE_WIRE) {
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
});
