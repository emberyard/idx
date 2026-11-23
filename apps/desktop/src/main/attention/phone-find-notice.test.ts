import { describe, expect, it, vi } from 'vitest';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { toPhoneFindAsk } from '../host/host-api';
import { PhoneFindNotice } from './phone-find-notice';

function setup(focused = false) {
  const state = { focused, t: 1_000 };
  const closes: string[] = [];
  const notify = vi.fn((copy: { title: string; body: string }, _onClick: () => void) => ({ close: () => { closes.push(copy.title); } }));
  const bringForward = vi.fn();
  const n = new PhoneFindNotice({ focused: () => state.focused, notify, bringForward, now: () => state.t });
  return { n, notify, bringForward, closes, state };
}
const ask = (id = 'r1', name = "Ana's iPhone", expiresAt = 10_000_000) => ({ id, name, expiresAt });

describe('ticket 1356: the system notification for a phone waiting on the find prompt', () => {
  it('posts one notification while no window is in front, with the copy and no numbers', () => {
    const { n, notify } = setup();
    n.update(ask());
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toEqual({ title: PHONE_FIND.copy.notifyTitle, body: PHONE_FIND.copy.notifyBody });
    expect(JSON.stringify(notify.mock.calls[0]![0])).not.toMatch(/\d{3}/);
    // R4-10: fixed wording: the phone's (attacker-chosen) name never reaches a system notification.
    expect(JSON.stringify(notify.mock.calls[0]![0])).not.toContain('Ana');
  });

  it('never posts twice for the same request: repeated status, blur, focus and blur again', () => {
    const { n, notify, state } = setup();
    n.update(ask()); n.update(ask()); n.blurred();
    state.focused = true; n.update(ask());
    state.focused = false; n.blurred();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('posts none while a window is in front; one when the owner then leaves the app', () => {
    const { n, notify, state } = setup(true);
    n.update(ask());
    expect(notify).not.toHaveBeenCalled();
    state.focused = false; n.blurred();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('a click brings the window forward', () => {
    const { n, notify, bringForward } = setup();
    n.update(ask());
    notify.mock.calls[0]![1]();
    expect(bringForward).toHaveBeenCalledTimes(1);
  });

  it('is withdrawn once the request is answered or gone, and a new request gets its own', () => {
    const { n, notify, closes, state } = setup();
    n.update(ask('r1', 'One'));
    n.update(null);
    expect(closes).toHaveLength(1);
    state.t += 61_000;
    n.update(ask('r2', 'Two'));
    state.t += 61_000;
    n.update(ask('r3', 'Three'));
    expect(closes).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('an expired request posts nothing', () => {
    const { n, notify, state } = setup();
    state.t = 70_000;
    n.update(ask('r1', 'A', 61_000));
    expect(notify).not.toHaveBeenCalled();
  });

  it('reads the request out of a phone status payload (and nothing out of a status without one)', () => {
    expect(toPhoneFindAsk({ enabled: true, findRequest: { id: 'r1', name: 'A', choices: ['111111', '222222', '333333'], expiresAt: 5 } })).toEqual({ id: 'r1', name: 'A', expiresAt: 5 });
    expect(toPhoneFindAsk({ enabled: true })).toBeNull();
    expect(toPhoneFindAsk(null)).toBeNull();
  });

  it('R4-10: at most one a minute and three in 10 minutes overall, however many requests come', () => {
    const { n, notify, state } = setup();
    for (let i = 0; i < 40; i += 1) { n.update(ask(`r${i}`)); state.t += 15_000; }
    expect(notify).toHaveBeenCalledTimes(PHONE_FIND.notify.per10Min);
    const times = notify.mock.invocationCallOrder.length;
    expect(times).toBe(3);
  });
});
