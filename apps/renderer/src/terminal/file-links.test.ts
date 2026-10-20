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
});
