import type { ILink, Terminal } from '@xterm/xterm';
import { describe, expect, it, vi } from 'vitest';
import { fileLinkProvider } from './file-links';

const ctx = { id: 't1', projectId: 'p1', cwd: '/w' };
const term = (line: string) => ({ cols: 200, buffer: { active: { getLine: (y: number) => (y === 0 ? { isWrapped: false, translateToString: () => line } : undefined) } } }) as unknown as Terminal;
const links = (open: (...a: unknown[]) => void): Promise<ILink[]> => new Promise((resolve) => {
  fileLinkProvider(term('error at src/a.ts:12:5 here'), { ctx: () => ctx, resolve: (_c, p) => `/w/${p}`, exists: async () => true, open }).provideLinks(1, (l) => resolve(l ?? []));
});

describe('ticket 365: terminal file links', () => {
  it('only the primary button opens (a right-click is for the menu); ⌘ is passed on; line and column come along', async () => {
    const open = vi.fn<(...a: unknown[]) => void>();
    const [link] = await links(open);
    expect(link!.text).toBe('src/a.ts:12:5');
    link!.activate({ button: 2 } as MouseEvent, link!.text);
    expect(open).not.toHaveBeenCalled();
    link!.activate({ button: 0, metaKey: false } as MouseEvent, link!.text);
    expect(open).toHaveBeenLastCalledWith(ctx, '/w/src/a.ts', 12, 5, false);
    link!.activate({ button: 0, metaKey: true } as MouseEvent, link!.text);
    expect(open).toHaveBeenLastCalledWith(ctx, '/w/src/a.ts', 12, 5, true);
  });

  it('IDX-1196: a newer provideLinks drops the older callback', async () => {
    let first: (v: boolean) => void = () => {};
    let second: (v: boolean) => void = () => {};
    let n = 0;
    const exists = () => new Promise<boolean>((resolve) => { if (n++ === 0) first = resolve; else second = resolve; });
    const provider = fileLinkProvider(term('error at src/a.ts:12:5 here'), { ctx: () => ctx, resolve: (_c, p) => `/w/${p}`, exists, open: () => {} });
    const calls: Array<ILink[] | undefined> = [];
    provider.provideLinks(1, (l) => calls.push(l));
    provider.provideLinks(1, (l) => calls.push(l));
    first(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([]);
    second(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.[0]?.text).toBe('src/a.ts:12:5');
  });

  it('IDX-1196: a throwing resolve reports no links and does not reject', async () => {
    const reasons: unknown[] = [];
    const onRej = (reason: unknown) => { reasons.push(reason); };
    process.on('unhandledRejection', onRej);
    try {
      const provider = fileLinkProvider(term('error at src/a.ts:12:5 here'), {
        ctx: () => ctx, resolve: () => { throw new Error('bad path'); }, exists: async () => true, open: () => {},
      });
      const links = await new Promise<ILink[] | undefined>((resolve, reject) => {
        provider.provideLinks(1, (l) => resolve(l));
        setTimeout(() => reject(new Error('callback never ran')), 500);
      });
      expect(links).toBeUndefined();
      await new Promise((r) => setTimeout(r, 0));
      expect(reasons).toEqual([]);
    } finally { process.off('unhandledRejection', onRej); }
  });
});
