import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { usageGlance, usageView } from '../src/usage.ts';

const acct = (label: string, windows: Array<{ id: string; percent?: number; status?: 'allowed' | 'allowed_warning' | 'rejected' }>, reportedAt?: number) => ({ label, provider: 'claude', windows, ...(reportedAt !== undefined ? { reportedAt } : {}) });

describe('usageView (IDX-747 P6)', () => {
  it('is empty while the Lab is off or the Mac is older', () => {
    expect(usageView(null)).toEqual([]);
    expect(usageView({ enabled: false, accounts: [acct('A', [{ id: 'seven_day', percent: 50 }])] })).toEqual([]);
  });

  it('never turns a missing figure into 0%: no percent stays null and the account reads unknown', () => {
    const [a] = usageView({ enabled: true, accounts: [acct('Personal', [{ id: 'seven_day' }])] });
    expect(a!.windows[0]).toMatchObject({ percent: null, state: 'unknown' });
    expect(a!.state).toBe('unknown');
    expect(usageView({ enabled: true, accounts: [acct('Work', [])] })[0]).toMatchObject({ state: 'unknown', windows: [], reportedAt: null });
  });

  it('a real 0% is 0%, 80% is near, 100% or a rejected window is limited; worst window sets the account; limited accounts first', () => {
    const v = usageView({ enabled: true, accounts: [
      acct('Calm', [{ id: 'five_hour', percent: 0 }, { id: 'seven_day', percent: 12.4 }], 5),
      acct('Busy', [{ id: 'five_hour', percent: 20 }, { id: 'seven_day', percent: 84 }]),
      acct('Out', [{ id: 'seven_day', status: 'rejected' }, { id: 'five_hour', percent: 30 }]),
    ] });
    expect(v.map((a) => [a.label, a.state])).toEqual([['Out', 'limited'], ['Busy', 'near'], ['Calm', 'ok']]);
    expect(v[2]!.windows.map((w) => [w.id, w.percent, w.state])).toEqual([['seven_day', 12, 'ok'], ['five_hour', 0, 'ok']]);
    expect(v[0]!.windows[0]!.id).toBe('seven_day');
  });

  it('names known windows from the table and still shows an unknown id', () => {
    const [a] = usageView({ enabled: true, accounts: [acct('A', [{ id: 'seven_day', percent: 1 }, { id: 'seven_day_future', percent: 2 }])] });
    expect(a!.windows.map((w) => w.label).sort()).toEqual(['Seven day future', 'Weekly']);
  });

  it('glance names the fullest reported window and stays quiet when nothing was reported', () => {
    expect(usageGlance(null)).toBeNull();
    expect(usageGlance({ enabled: true, accounts: [acct('Grok', [{ id: 'five_hour' }])] })).toBeNull();
    const line = usageGlance({ enabled: true, accounts: [
      acct('Claude', [{ id: 'five_hour', percent: 42 }, { id: 'seven_day', percent: 18 }]),
      acct('Cursor', [{ id: 'month', percent: 63 }]),
    ] });
    expect(line).toBe(PHONE_REMOTE.v2.usage.glance('Cursor · Month', 63));
  });
});
