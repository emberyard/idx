import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Composer } from '../composer/Composer';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { ImageChip } from './ImageChip';
import { Transcript } from './Transcript';

/*
 * ticket 224: a picture that does not load is never a blank box. The root cause was a thumbnail pointed at a file outside
 * every folder the app's file scheme serves (a macOS screenshot in /var/folders, Claude's own /private/tmp/.../images/1.png):
 * the request was refused, the <img> stayed empty and nothing said why.
 */
const name = 'Screenshot 2026-10-14 at 8.43.11 PM.png';
const state = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };

describe('ImageChip', () => {
  it('shows the whole picture in its own proportions and enlarges it with the pixel size', async () => {
    const { user } = renderWithIdx(<ImageChip path="/d/screenshots/ab/shot one (2).png" name={name} />);
    const img = screen.getByRole('img', { name }) as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('idx-file://local/d/screenshots/ab/shot%20one%20(2).png');
    expect(img).toHaveClass('h-attachment', 'w-auto', 'object-contain');
    Object.defineProperty(img, 'naturalWidth', { value: 3840 });
    Object.defineProperty(img, 'naturalHeight', { value: 2160 });
    fireEvent.load(img);
    expect(screen.getByRole('button', { name: `Preview ${name}` })).toHaveAttribute('aria-description', `${name} · 3840 × 2160`);
    await user.click(screen.getByRole('button', { name: `Preview ${name}` }));
    expect(within(screen.getByRole('dialog')).getByText('3840 × 2160 px')).toBeInTheDocument();
  });

  it('a picture that stayed on the message says so beside the name, and is not a load error', () => {
    renderWithIdx(<ImageChip path="/d/screenshots/ab/pic.png" name="pic.png" showName mark="Not sent" />);
    const button = screen.getByRole('button', { name: 'Preview pic.png, Not sent' });
    expect(within(button).getByText(/Not sent/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: "Couldn't load pic.png" })).toBeNull();
  });

  it('a picture that fails to load becomes an error row with the name, the reason, Retry and Remove', () => {
    const onRemove = vi.fn();
    renderWithIdx(<ImageChip path="/var/folders/x/T/TemporaryItems/NSIRD_screencaptureui_1/a.png" name={name} onRemove={onRemove} />);
    fireEvent.error(screen.getByRole('img', { name }));
    const row = screen.getByRole('group', { name: `Couldn't load ${name}` });
    expect(within(row).getByText(/8\.43\.11/)).toBeInTheDocument(); // testing-library folds the narrow no-break space
    expect(within(row).getByText("The picture couldn't be loaded")).toBeInTheDocument();
    within(row).getByRole('button', { name: 'Retry' });
    fireEvent.click(within(row).getByRole('button', { name: `Remove ${name}` }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('Retry re-reads the original into the app folder and the picture comes back at the new path', async () => {
    const onRecovered = vi.fn();
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/Users/r/Downloads/a.png', ok: true, kind: 'image', sendPath: '/d/screenshots/h1/a.png', size: 9, width: 2880, height: 1800 }]);
    const { user } = renderWithIdx(<ImageChip path="/Users/r/Downloads/a.png" name="a.png" onRecovered={onRecovered} />);
    fireEvent.error(screen.getByRole('img', { name: 'a.png' }));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'a.png' }).getAttribute('src')).toBe('idx-file://local/d/screenshots/h1/a.png?r=1'));
    expect(pm().prepareAttachments).toHaveBeenCalledWith(['/Users/r/Downloads/a.png']);
    expect(onRecovered).toHaveBeenCalledWith({ path: '/d/screenshots/h1/a.png', width: 2880, height: 1800 });
  });

  it('Retry on a file that is gone says so, with the file name still on screen', async () => {
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/tmp/a.png', ok: false, reason: 'missing' }]);
    const { user } = renderWithIdx(<ImageChip path="/tmp/a.png" name="a.png" />);
    fireEvent.error(screen.getByRole('img', { name: 'a.png' }));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('not found (moved or deleted)')).toBeInTheDocument();
    expect(screen.getByText('a.png')).toBeInTheDocument();
  });
});

describe('pictures in the transcript and the composer', () => {
  it('a sent picture that cannot load shows its name and Retry instead of a blank', () => {
    const msgs = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('look'), { type: 'image', path: '/private/tmp/claude-501/p/s/images/1.png' }], ts: 1 })];
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...state, messages: { s1: msgs }, messagesLoad: { s1: { status: 'ready' as const, error: null } } } });
    fireEvent.error(screen.getByRole('list', { name: 'Attached images' }).querySelector('img') as HTMLElement);
    expect(screen.getByRole('group', { name: "Couldn't load 1.png" })).toBeInTheDocument();
  });

  it('an image that could not be attached stays in the strip as an error chip, blocks Send, and Retry brings it in', async () => {
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/var/folders/x/T/TemporaryItems/${f.name}`);
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: `/var/folders/x/T/TemporaryItems/${name}`, ok: false, reason: 'not-permitted' }]);
    const { user, client } = renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [new File(['x'], name, { type: 'image/png' })], types: ['Files'] } });
    const row = await screen.findByRole('group', { name: `Couldn't load ${name}` });
    expect(within(row).getByText(/macOS did not allow reading it/)).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't attach/)).toBeNull(); // the chip says it; no toast to miss
    const calls = client.calls.length;
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'see{Enter}');
    expect(await screen.findByText(/8\.43\.11.* didn't attach/)).toBeInTheDocument();
    expect(client.calls.length).toBe(calls); // nothing was sent
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: `/var/folders/x/T/TemporaryItems/${name}`, ok: true, kind: 'image', sendPath: '/d/screenshots/h1/shot.png', size: 9, width: 10, height: 10 }]);
    await user.click(within(row).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('img', { name })).toBeInTheDocument());
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '{Enter}');
    await waitFor(() => expect(client.calls.at(-1)?.params).toMatchObject({ attachments: [{ path: '/d/screenshots/h1/shot.png', kind: 'image' }] }));
  });
});
