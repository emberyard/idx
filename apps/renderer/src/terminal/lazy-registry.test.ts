import { expect, it, vi } from 'vitest';

const real = { has: vi.fn(() => true), attach: vi.fn(async () => ({ terminalId: 't1', lease: 1 })), detach: vi.fn(), fitAndSync: vi.fn(), applyAppearance: vi.fn(), dispose: vi.fn() };
const createDefaultRegistry = vi.fn(() => real);
vi.mock('./default-registry.js', () => ({ createDefaultRegistry }));

it('loads the xterm-backed registry on the first attach and then delegates', async () => {
  const { createLazyRegistry } = await import('./lazy-registry');
  const client = { call: vi.fn(), on: vi.fn() };
  const lazy = createLazyRegistry(client as never);
  lazy.fitAndSync('t1');
  lazy.detach('t1', 1);
  expect(lazy.has('t1')).toBe(false);
  expect(createDefaultRegistry).not.toHaveBeenCalled();
  const el = document.createElement('div');
  const open = { terminalId: 't1', projectId: 'p', cwd: '/p', cols: 80, rows: 24 };
  expect(await lazy.attach(el, open)).toEqual({ terminalId: 't1', lease: 1 });
  expect(createDefaultRegistry).toHaveBeenCalledWith(client, {});
  expect(real.attach).toHaveBeenCalledWith(el, open);
  await lazy.attach(el, open);
  expect(createDefaultRegistry).toHaveBeenCalledOnce();
  lazy.fitAndSync('t1');
  expect(real.fitAndSync).toHaveBeenCalledWith('t1');
  expect(lazy.has('t1')).toBe(true);
});
