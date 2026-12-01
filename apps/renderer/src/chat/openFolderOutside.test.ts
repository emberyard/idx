import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_LINKS } from '#config';
import { setPreloadForTests } from '../host/preload';
import { createPreloadMock } from '../test/preloadMock';
import { useToasts } from '../ui/Toast';
import { openFolder } from './ChatLinks';

/** ticket 1569: a plain click on a folder outside the project leaves nothing open elsewhere; the note offers Show in Finder. */
afterEach(() => { useToasts.setState({ items: [] }); });

describe('ticket 1569: a folder outside the project', () => {
  it('a plain click shows a note with Show in Finder and reveals nothing by itself', () => {
    const pre = createPreloadMock();
    setPreloadForTests(pre);
    const actions = { showFolderInPanel: vi.fn() };
    openFolder(actions, 'p1', '/work/proj', '/elsewhere/dir', false);
    expect(pre.revealInFinder).not.toHaveBeenCalled();
    expect(actions.showFolderInPanel).not.toHaveBeenCalled();
    const t = useToasts.getState().items[0]!;
    expect(t.title).toBe(CHAT_LINKS.folderOutsideProject);
    expect(t.action?.label).toBe(CHAT_LINKS.revealInFinder);
    t.action!.onClick();
    expect(pre.revealInFinder).toHaveBeenCalledWith('/elsewhere/dir');
  });

  it('asking for Finder (⌘-click, the menu) reveals at once', () => {
    const pre = createPreloadMock();
    setPreloadForTests(pre);
    openFolder({ showFolderInPanel: vi.fn() }, 'p1', '/work/proj', '/elsewhere/dir', true);
    expect(pre.revealInFinder).toHaveBeenCalledWith('/elsewhere/dir');
  });

  it('a folder inside the project opens in the Files panel', () => {
    const pre = createPreloadMock();
    setPreloadForTests(pre);
    const actions = { showFolderInPanel: vi.fn() };
    expect(openFolder(actions, 'p1', '/work/proj', '/work/proj/src', false)).toBe('files');
    expect(actions.showFolderInPanel).toHaveBeenCalledWith('p1', 'src');
    expect(pre.revealInFinder).not.toHaveBeenCalled();
  });
});
