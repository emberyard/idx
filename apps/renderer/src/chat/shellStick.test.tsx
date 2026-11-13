import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IdxProvider } from '../store/context';
import { renderWithIdx } from '../test/render';
import { ShellRunRow } from './ShellRunRow';
import type { ShellPart } from './timeline';

const part = (output: string): ShellPart => ({
  type: 'shell', command: 'yes', cwd: '/tmp', status: 'running', output, startedAt: 1_000, context: 'pending',
});
const item = (output: string) => ({
  kind: 'shell' as const,
  id: 'sh1',
  part: part(output),
  call: { id: 'c', name: 'Bash', input: { command: 'yes' }, output: null, isError: false },
});

function withScroll(box: { scrollHeight: number; clientHeight: number; scrollTop: number }, run: () => void): void {
  const proto = Element.prototype;
  const prev = {
    scrollHeight: Object.getOwnPropertyDescriptor(proto, 'scrollHeight'),
    clientHeight: Object.getOwnPropertyDescriptor(proto, 'clientHeight'),
    scrollTop: Object.getOwnPropertyDescriptor(proto, 'scrollTop'),
  };
  const live = (el: Element) => el.getAttribute('data-live') !== null;
  Object.defineProperty(proto, 'scrollHeight', { configurable: true, get(this: Element) { return live(this) ? box.scrollHeight : prev.scrollHeight?.get?.call(this) ?? 0; } });
  Object.defineProperty(proto, 'clientHeight', { configurable: true, get(this: Element) { return live(this) ? box.clientHeight : prev.clientHeight?.get?.call(this) ?? 0; } });
  Object.defineProperty(proto, 'scrollTop', {
    configurable: true,
    get(this: Element) { return live(this) ? box.scrollTop : prev.scrollTop?.get?.call(this) ?? 0; },
    set(this: Element, v: number) { if (live(this)) box.scrollTop = v; else prev.scrollTop?.set?.call(this, v); },
  });
  try { run(); } finally {
    if (prev.scrollHeight) Object.defineProperty(proto, 'scrollHeight', prev.scrollHeight);
    if (prev.clientHeight) Object.defineProperty(proto, 'clientHeight', prev.clientHeight);
    if (prev.scrollTop) Object.defineProperty(proto, 'scrollTop', prev.scrollTop);
  }
}

describe('live shell output', () => {
  it('follows the tail only while the reader is already at the bottom', () => {
    const box = { scrollHeight: 80, clientHeight: 40, scrollTop: 0 };
    withScroll(box, () => {
      const view = renderWithIdx(<ShellRunRow sessionId="s1" item={item('one')} />);
      const pre = () => view.container.querySelector('[data-output]') as HTMLElement;
      expect(pre()).toBeTruthy();
      expect(box.scrollTop).toBe(80);
      box.scrollTop = 0;
      fireEvent.scroll(pre());
      box.scrollHeight = 200;
      view.rerender(<IdxProvider store={view.store} client={view.client}><ShellRunRow sessionId="s1" item={item('one\ntwo')} /></IdxProvider>);
      expect(box.scrollTop).toBe(0);
      box.scrollTop = box.scrollHeight - box.clientHeight;
      fireEvent.scroll(pre());
      box.scrollHeight = 500;
      act(() => { view.rerender(<IdxProvider store={view.store} client={view.client}><ShellRunRow sessionId="s1" item={item('one\ntwo\nthree')} /></IdxProvider>); });
      expect(box.scrollTop).toBe(500);
      view.unmount();
    });
  });
});
