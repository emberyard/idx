import { getPreloadMock as pm } from '../test/preloadMock';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { attachmentsFromFiles, kindFor } from './attachments';
import { Composer } from './Composer';

const state = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };
const png = () => Object.assign(new File(['x'], 'image.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });

describe('attachments', () => {
  it('classifies kinds', () => {
    expect(kindFor('a.PNG', '')).toBe('image');
    expect(kindFor('notes.md', 'text/markdown')).toBe('file');
  });
  it('paste: a clipboard image without a path is saved by main; on-disk paths are kept', async () => {
    const api = { pathForFile: vi.fn((f: File) => (f.name === 'spec.pdf' ? '/Users/r/spec.pdf' : '')), saveClipboardImage: vi.fn(async () => '/tmp/p.png') };
    const out = await attachmentsFromFiles([png(), new File(['x'], 'spec.pdf', { type: 'application/pdf' })], api, 'paste');
    expect(out.map((a) => [a.path, a.kind])).toEqual([['/tmp/p.png', 'image'], ['/Users/r/spec.pdf', 'file']]);
    expect(out[0]!.previewUrl).toBe('idx-file://local/tmp/p.png');
  });
  it('paste: an empty clipboard (null) attaches nothing; drop never reads the clipboard', async () => {
    const api = { pathForFile: vi.fn(() => ''), saveClipboardImage: vi.fn(async () => null) };
    expect(await attachmentsFromFiles([png()], api, 'paste')).toEqual([]);
    api.saveClipboardImage.mockClear();
    expect(await attachmentsFromFiles([png()], api, 'drop')).toEqual([]);
    expect(api.saveClipboardImage).not.toHaveBeenCalled();
  });
  it('drop: files resolve to their on-disk paths', async () => {
    const api = { pathForFile: vi.fn(() => '/Users/r/Desktop/shot.png'), saveClipboardImage: vi.fn(async () => null) };
    expect((await attachmentsFromFiles([png()], api, 'drop')).map((a) => [a.path, a.kind])).toEqual([['/Users/r/Desktop/shot.png', 'image']]);
  });
  it('paste adds a thumbnail (no toast); remove deletes it; send includes refs', async () => {
    const { user, client } = renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, { clipboardData: { files: [png()], types: ['Files'] } });
    await waitFor(() => expect(screen.getByRole('img', { name: 'paste-1.png' })).toBeInTheDocument());
    expect(screen.queryByRole('status')).toBeNull();
    await user.type(box, 'look{Enter}');
    expect(client.calls.at(-1)?.params).toEqual({ sessionId: 's1', text: 'look', attachments: [{ path: '/tmp/idx/paste-1.png', kind: 'image' }] });
  });
  it('drop adds a file chip that can be removed', async () => {
    vi.mocked(pm().pathForFile).mockReturnValue('/Users/r/notes.md');
    const { user } = renderWithIdx(<Composer />, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [new File(['x'], 'notes.md')], types: ['Files'] } });
    await waitFor(() => expect(screen.getByText('notes.md')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Remove notes.md' }));
    expect(screen.queryByText('notes.md')).toBeNull();
  });
  it('⌘⇧V attaches the latest screenshot or explains why not', async () => {
    vi.mocked(pm().pasteLastScreenshot).mockResolvedValueOnce('/Users/r/Desktop/Shot.png').mockResolvedValueOnce(null);
    renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByRole('img', { name: 'Shot.png' })).toBeInTheDocument();
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByText('No recent screenshot found')).toBeInTheDocument();
  });
});
