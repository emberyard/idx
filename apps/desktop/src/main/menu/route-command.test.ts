import { describe, expect, it, vi } from 'vitest';
import { routeMenuCommand } from './route-command';

function deps(o: { focused?: string; first?: string }) {
  const loaded: (() => void)[] = [];
  return {
    loaded,
    d: {
      focused: () => o.focused,
      first: () => o.first,
      focus: vi.fn(),
      openNew: vi.fn(() => 'w-new'),
      whenLoaded: vi.fn((_id: string, run: () => void) => { loaded.push(run); }),
      send: vi.fn(),
    },
  };
}

describe('routeMenuCommand (IDX-41)', () => {
  it('goes to the focused window', () => {
    const { d } = deps({ focused: 'w1', first: 'w0' });
    routeMenuCommand('open-settings', d);
    expect(d.send).toHaveBeenCalledExactlyOnceWith('w1', 'open-settings');
    expect(d.focus).not.toHaveBeenCalled();
  });

  it('with no focused window, brings an existing one forward and sends there', () => {
    const { d } = deps({ first: 'w0' });
    routeMenuCommand('open-about', d);
    expect(d.focus).toHaveBeenCalledWith('w0');
    expect(d.send).toHaveBeenCalledExactlyOnceWith('w0', 'open-about');
    expect(d.openNew).not.toHaveBeenCalled();
  });

  it('with no window at all, opens one and sends only after it has loaded', () => {
    const { d, loaded } = deps({});
    routeMenuCommand('new-chat', d);
    expect(d.openNew).toHaveBeenCalledOnce();
    expect(d.send).not.toHaveBeenCalled();
    loaded.forEach((run) => run());
    expect(d.send).toHaveBeenCalledExactlyOnceWith('w-new', 'new-chat');
  });
});
