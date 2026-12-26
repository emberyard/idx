import { getPreloadMock as pm } from '../test/preloadMock';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { COMPOSER } from '#config';
import { makeProject, makeSession } from '../test/fixtures';
import { fakeDrop } from '../test/fakeDrop';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { fromPrepared, kindFor, pathsFromFiles } from './attachments';
import { Composer } from './Composer';

const state = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };
const png = () => Object.assign(new File(['x'], 'image.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });
const textPaste = (text: string) => ({ clipboardData: { files: [], types: ['text/plain'], getData: (t: string) => (t === 'text/plain' ? text : '') } });
const longCode = Array.from({ length: COMPOSER.pasteInlineMaxLines + 5 }, (_, i) => `    line ${i}  // keep   spacing`).join('\n');

describe('attachments', () => {
  it('classifies kinds (HEIC counts as an image; main converts it)', () => {
    expect(kindFor('a.PNG', '')).toBe('image');
    expect(kindFor('b.heic', '')).toBe('image');
    expect(kindFor('notes.md', 'text/markdown')).toBe('file');
  });
  it('paste: a clipboard image without a path is saved by main; on-disk paths are kept', async () => {
    const api = { pathForFile: vi.fn((f: File) => (f.name === 'spec.pdf' ? '/Users/r/spec.pdf' : '')), saveClipboardImage: vi.fn(async () => '/tmp/p.png') };
    expect(await pathsFromFiles([png(), new File(['x'], 'spec.pdf', { type: 'application/pdf' })], api, 'paste')).toEqual({ paths: ['/tmp/p.png', '/Users/r/spec.pdf'], skipped: 0 });
  });
  it('paste: an empty clipboard attaches nothing and is not an error; drop never reads the clipboard and counts pathless items', async () => {
    const api = { pathForFile: vi.fn(() => ''), saveClipboardImage: vi.fn(async () => null) };
    expect(await pathsFromFiles([png()], api, 'paste')).toEqual({ paths: [], skipped: 0 });
    api.saveClipboardImage.mockClear();
    expect(await pathsFromFiles([png()], api, 'drop')).toEqual({ paths: [], skipped: 1 });
    expect(api.saveClipboardImage).not.toHaveBeenCalled();
  });
  it('prepared results: re-encoded images keep their original name; refusals carry a reason', () => {
    const r = fromPrepared([
      { path: '/s/Shot.heic', ok: true, kind: 'image', sendPath: '/data/screenshots/u.png', size: 9 },
      { path: '/x/gone.txt', ok: false, reason: 'missing' },
      { path: '/x/huge.zip', ok: false, reason: 'too-large' },
    ]);
    expect(r.ok.map((a) => [a.name, a.path, a.kind])).toEqual([['Shot.heic', '/data/screenshots/u.png', 'image']]);
    expect(r.refused).toEqual(['gone.txt: not found (moved or deleted)', `huge.zip: over ${COMPOSER.maxFileLabel}`]);
    const clip = fromPrepared([{ path: '/d/screenshots/0b5c6f3e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png', ok: true, kind: 'image', sendPath: '/d/screenshots/0b5c6f3e-1d2a-4c3b-9e8f-7a6b5c4d3e2f.png', size: 1 }]);
    expect(clip.ok[0]?.name).toBe('Pasted image');
  });
  it('paste adds a thumbnail (no toast); remove deletes it; send includes refs', async () => {
    const { user, client } = renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, { clipboardData: { files: [png()], types: ['Files'] } });
    await waitFor(() => expect(screen.getByRole('img', { name: 'paste-1.png' })).toBeInTheDocument());
    expect(screen.queryByRole('status')).toBeNull();
    expect(pm().prepareAttachments).toHaveBeenCalledWith(['/tmp/idx/paste-1.png']);
    await user.type(box, 'look{Enter}');
    expect(client.calls.at(-1)?.params).toEqual({ sessionId: 's1', text: 'look', clientId: expect.any(String), attachments: [{ path: '/tmp/idx/paste-1.png', kind: 'image' }] });
  });
  it('drop adds a file chip that can be removed; several files at once', async () => {
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/Users/r/${f.name}`);
    const { user } = renderWithIdx(<Composer />, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [new File(['x'], 'notes.md'), new File(['x'], 'shot.png', { type: 'image/png' })], types: ['Files'] } });
    await waitFor(() => expect(screen.getByText('notes.md')).toBeInTheDocument());
    expect(screen.getByRole('img', { name: 'shot.png' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove notes.md' }));
    expect(screen.queryByText('notes.md')).toBeNull();
  });
  it('IDX-390: a folder dropped on the message box still attaches as context, and the toast offers Open as project', async () => {
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/Users/r/${f.name}`);
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/Users/r/site', ok: true, kind: 'dir', sendPath: '/Users/r/site', size: 0 }]);
    const { client, user } = renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: fakeDrop([{ name: 'site', dir: true }]) });
    await waitFor(() => expect(pm().prepareAttachments).toHaveBeenCalledWith(['/Users/r/site']));
    expect(await screen.findByText('Attached site')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open as project' }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'project.create' && (c.params as { path: string }).path === '/Users/r/site')).toBe(true));
  });
  it('drag over the slab shows the drop zone', () => {
    renderWithIdx(<Composer />, { state });
    const form = screen.getByRole('form', { name: 'Composer' });
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(screen.getByText('Drop to attach')).toBeInTheDocument();
  });
  it('ticket 1857: the drop zone clears when the drag ends elsewhere, and never shows for the model panel (a portal child)', async () => {
    renderWithIdx(<Composer />, { state });
    const form = screen.getByRole('form', { name: 'Composer' });
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(screen.getByText('Drop to attach')).toBeInTheDocument();
    fireEvent.dragEnd(window); // the drag ended outside the form: no dragleave ever reached it
    await waitFor(() => expect(screen.queryByText('Drop to attach')).toBeNull());
    fireEvent.dragOver(form, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(screen.getByText('Drop to attach')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Drop to attach')).toBeNull(), { timeout: 1500 }); // dragover stopped: it clears itself
  });
  it('refused drops are labelled in one toast (missing, too large, not on disk)', async () => {
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => (f.name === 'web.png' ? '' : `/Users/r/${f.name}`));
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/Users/r/huge.mov', ok: false, reason: 'too-large' }]);
    renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [new File(['x'], 'huge.mov'), new File(['x'], 'web.png', { type: 'image/png' })], types: ['Files'] } });
    expect(await screen.findByText("Couldn't attach 2 items")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`huge.mov: over ${COMPOSER.maxFileLabel}.*1 item without a file on disk`))).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
  });
  it('⌘⇧V attaches the latest screenshot (through prepare) or explains why not', async () => {
    vi.mocked(pm().pasteLastScreenshot).mockResolvedValueOnce('/Users/r/Desktop/Shot.png').mockResolvedValueOnce(null);
    renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByRole('img', { name: 'Shot.png' })).toBeInTheDocument();
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByText('No recent screenshot found')).toBeInTheDocument();
  });
});

describe('smart paste', () => {
  it('short text stays inline (default paste, no chip)', () => {
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    const notPrevented = fireEvent.paste(box, textPaste('a short note'));
    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
  });
  it('long code becomes a removable chip with an expandable preview, sent verbatim in a fence', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(fireEvent.paste(box, textPaste(longCode))).toBe(false);
    const chip = await screen.findByRole('button', { name: /Pasted text, \d+ lines: show preview/ });
    expect(box).toHaveValue('');
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Pasted text preview' }).textContent).toContain('    line 0  // keep   spacing');
    await user.type(box, 'why does this fail?{Enter}');
    const sent = client.calls.at(-1)?.params as { text: string; attachments: unknown[] };
    expect(sent.attachments).toEqual([]);
    expect(sent.text).toBe(`why does this fail?\n\nPasted text:\n\`\`\`\n${longCode}\n\`\`\``);
  });
  it('a paste-only message (no typed text) can be sent', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state });
    fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), textPaste(longCode));
    await screen.findByRole('button', { name: /Pasted text, \d+ lines/ });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect((client.calls.at(-1)?.params as { text: string }).text.startsWith('Pasted text:\n```')).toBe(true);
  });
  it('"Paste as text instead" puts it back in the box and drops the chip', async () => {
    const { user } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste(longCode));
    await user.click(await screen.findByRole('button', { name: /Pasted text, \d+ lines/ }));
    await user.click(screen.getByRole('button', { name: 'Paste as text instead' }));
    expect(box).toHaveValue(longCode);
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
  });
  it('pasted absolute paths / file URLs that exist become file attachments', async () => {
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste('/Users/r/spec.pdf\nfile:///Users/r/My%20Shot.png'));
    expect(await screen.findByText('spec.pdf')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'My Shot.png' })).toBeInTheDocument();
    expect(box).toHaveValue('');
  });
  it('a path paste that finishes after the chat changes does not replace the other chat’s draft', async () => {
    let release: (rows: { path: string; ok: false; reason: 'missing' }[]) => void = () => undefined;
    vi.mocked(pm().prepareAttachments).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const { store } = renderWithIdx(<Composer />, {
      state: {
        activeProjectId: 'p1',
        projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
        activeSessionByProject: { p1: 's2' },
        sessions: {
          s1: makeSession({ id: 's1', projectId: 'p1', title: 'One' }),
          s2: makeSession({ id: 's2', projectId: 'p1', title: 'Two' }),
        },
      },
    });
    const box = () => screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box(), { target: { value: 'keep this' } });
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(box()).toHaveValue('');
    fireEvent.paste(box(), textPaste('/usr/bin/nothing-here'));
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(box()).toHaveValue('keep this');
    await act(async () => { release([{ path: '/usr/bin/nothing-here', ok: false, reason: 'missing' }]); });
    expect(box()).toHaveValue('keep this');
  });
  it('typing while a missing path paste is still resolving keeps what was typed', async () => {
    let release: (rows: { path: string; ok: false; reason: 'missing' }[]) => void = () => undefined;
    vi.mocked(pm().prepareAttachments).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste('/usr/bin/nothing-here'));
    fireEvent.change(box, { target: { value: 'typed now' } });
    await act(async () => { release([{ path: '/usr/bin/nothing-here', ok: false, reason: 'missing' }]); });
    expect(box).toHaveValue('typed now');
  });
  it('a pasted path that does not exist is just text', async () => {
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/usr/bin/nothing-here', ok: false, reason: 'missing' }]);
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste('/usr/bin/nothing-here'));
    await waitFor(() => expect(box).toHaveValue('/usr/bin/nothing-here'));
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
  });
  it('a rich copy (text + a rendered image, e.g. spreadsheet cells) pastes the text, not the picture', async () => {
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    const notPrevented = fireEvent.paste(box, { clipboardData: { files: [png()], types: ['text/plain', 'Files'], getData: (t: string) => (t === 'text/plain' ? 'name\tqty\napples\t3' : '') } });
    expect(notPrevented).toBe(true);
    expect(pm().saveClipboardImage).not.toHaveBeenCalled();
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
  });
  it('a pasted /command opens the / menu like typing it', async () => {
    vi.mocked(pm().prepareAttachments).mockResolvedValueOnce([{ path: '/rev', ok: false, reason: 'missing' }]);
    renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste('/rev'));
    await waitFor(() => expect(box).toHaveValue('/rev'));
    // The / menu is open (no matches here: the fake host has no commands).
    expect(await screen.findByText('No matching commands')).toBeInTheDocument();
  });
  it(`dropping more than ${COMPOSER.maxAttachments} files says how many were left out`, async () => {
    vi.mocked(pm().pathForFile).mockImplementation((f: File) => `/Users/r/${f.name}`);
    renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    const files = Array.from({ length: COMPOSER.maxAttachments + 5 }, (_, i) => new File(['x'], `f${i}.md`));
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files, types: ['Files'] } });
    expect(await screen.findByText(`Up to ${COMPOSER.maxAttachments} attachments per message`)).toBeInTheDocument();
    expect(screen.getByText('5 not added.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Remove f/ })).toHaveLength(COMPOSER.maxAttachments));
  });
});

describe('IDX-346 chips: names, keys, copy', () => {
  it('the pasted chip reads "Pasted text · N lines"; its preview has Copy full text', async () => {
    const { user } = renderWithIdx(<Composer />, { state });
    fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), textPaste(longCode));
    const chip = await screen.findByRole('button', { name: /Pasted text, \d+ lines: show preview/ });
    expect(chip.textContent).toContain(`Pasted text · ${COMPOSER.pasteInlineMaxLines + 5} lines`);
    await user.click(chip);
    await user.click(screen.getByRole('button', { name: 'Copy full text' }));
    expect(await navigator.clipboard.readText()).toBe(longCode);
  });
  it('Enter on a focused chip opens its preview; Backspace removes it and focus goes back to the message box', async () => {
    const { user } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste(longCode));
    const chip = await screen.findByRole('button', { name: /Pasted text, \d+ lines/ });
    chip.focus();
    await user.keyboard('{Enter}');
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Backspace}');
    expect(screen.queryByRole('list', { name: 'Attachments' })).toBeNull();
    await waitFor(() => expect(box).toHaveFocus());
  });
  it('Backspace on a chip removes only that chip and focus lands on its neighbour', async () => {
    const { user } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, textPaste(longCode));
    fireEvent.paste(box, textPaste(`${longCode}\nmore`));
    const chips = await screen.findAllByRole('button', { name: /Pasted text, \d+ lines/ });
    expect(chips).toHaveLength(2);
    chips[0]!.focus();
    await user.keyboard('{Backspace}');
    expect(screen.getAllByRole('button', { name: /Pasted text, \d+ lines/ })).toHaveLength(1);
    await waitFor(() => expect(screen.getByRole('button', { name: /Pasted text, \d+ lines/ })).toHaveFocus());
  });
  it('a file chip says its size and type, and shows it in Finder', async () => {
    const { user } = renderWithIdx(<Composer />, { state });
    vi.mocked(pm().prepareAttachments).mockResolvedValue([{ path: '/Users/r/spec.pdf', ok: true, kind: 'file', sendPath: '/Users/r/spec.pdf', size: 4300 }]);
    fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), textPaste('/Users/r/spec.pdf'));
    const chip = await screen.findByRole('button', { name: /^spec\.pdf, 4\.2 KB · PDF/ });
    await user.click(chip);
    expect(pm().revealInFinder).toHaveBeenCalledWith('/Users/r/spec.pdf');
  });
});

describe('IDX-1183 UX-34: one chip', () => {
  it('a pasted image chip has its remove button inside the chip frame, like a file chip', async () => {
    const { AttachmentStrip } = await import('./AttachmentStrip');
    const { renderWithIdx } = await import('../test/render');
    renderWithIdx(<AttachmentStrip items={[{ id: 'i1', kind: 'image', name: 'shot.png', path: '/tmp/shot.png', source: '/tmp/shot.png' } as never]} onRemove={() => undefined} />);
    const frame = document.querySelector('[data-image-chip-frame="removable"]');
    expect(frame).not.toBeNull();
    expect(frame!.querySelector('button[aria-label="Remove shot.png"]')).not.toBeNull();
    expect(frame!.querySelector('button[aria-label="Preview shot.png"]')).not.toBeNull();
  });
});
