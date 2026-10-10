import { expect, it, vi } from 'vitest';
import { createFakeHost } from './fakeHost';
import { makeProject } from './fixtures';

it('records calls, returns defaults and emits events', async () => {
  const p = makeProject({ id: 'p1' });
  const host = createFakeHost({ 'project.list': () => [p] });
  expect(await host.call('project.list', {})).toEqual([p]);
  expect(await host.call('attention.list', {})).toEqual([]);
  const cb = vi.fn();
  host.on('attention.changed', cb);
  host.emit('attention.changed', { items: [] });
  expect(cb).toHaveBeenCalledWith({ items: [] });
  expect(host.calls.map((c) => c.method)).toEqual(['project.list', 'attention.list']);
});
