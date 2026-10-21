import { describe, expect, it, vi } from 'vitest';
import { createFolderOpener } from './open-folders';

const flush = () => new Promise((r) => setTimeout(r, 0));
function make(folders: string[] = ['/code/site']) {
  const opened: string[] = [];
  const logs: string[] = [];
  const create = vi.fn(async (p: string) => ({ id: `id:${p}` }));
  const opener = createFolderOpener({ isFolder: async (p) => folders.includes(p), create, open: (id) => opened.push(id), log: (_l, m) => logs.push(m) });
  return { opener, opened, logs, create };
}

describe('IDX-390: folders macOS hands to the app (Dock drop, open -a)', () => {
  it('waits for the windows, then opens each folder through the open rule', async () => {
    const { opener, opened, create } = make(['/code/a', '/code/b']);
    opener.request('/code/a');
    opener.request('/code/b');
    await flush();
    expect(opened).toEqual([]);
    opener.ready();
    await flush();
    expect(create).toHaveBeenCalledTimes(2);
    expect(opened.sort()).toEqual(['id:/code/a', 'id:/code/b']);
  });

  it('once up, a request opens at once; a file or a host refusal opens nothing', async () => {
    const { opener, opened, logs, create } = make();
    opener.ready();
    opener.request('/code/site');
    await flush();
    expect(opened).toEqual(['id:/code/site']);
    opener.request('/Desktop/shot.png');
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
    expect(logs.join()).toMatch(/not a folder/);
    create.mockResolvedValueOnce(null as never);
    opener.request('/code/site');
    await flush();
    expect(opened).toEqual(['id:/code/site']);
    expect(logs.join()).toMatch(/would not add/);
  });

  it('a throwing host is logged, never thrown into the main process', async () => {
    const { opener, logs, create } = make();
    create.mockRejectedValueOnce(new Error('host down'));
    opener.ready();
    opener.request('/code/site');
    await flush();
    expect(logs.join()).toMatch(/host down/);
  });
});
