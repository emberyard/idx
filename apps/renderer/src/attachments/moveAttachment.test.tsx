import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BubbleAttachments } from '../chat/BubbleAttachments';
import { ChatLinksProvider, clearExistsCache } from '../chat/ChatLinks';
import type { TimelineItem, ToolCall } from '../chat/timeline';
import { WorkRow } from '../chat/WorkRow';
import { AttachmentStrip } from '../composer/AttachmentStrip';
import { Composer } from '../composer/Composer';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { resetRestoreMemoryForTests, draftMemory } from '../store/restoreMemory';
import { ToastViewport } from '../ui';
import { AttachDeliveryEngine } from './AttachDeliveryEngine';
import { AttachTargetDialog } from './AttachTargetDialog';
import { closeAttachPicker } from './attachPicker';
import { addToDraft } from './draftInsert';

/*
 * ticket 1764: a picture or file pasted in the wrong chat can be copied, or sent to another chat's message box (never sent), or moved there.
 * The menu is on a sent picture, a sent file card and a composer chip; the picker lands a chip in the other chat's draft.
 */
const C = ATTACH_MOVE.copy;
const state = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'Alpha' }), p2: makeProject({ id: 'p2', name: 'Beta' }) },
  sessions: {
    s1: makeSession({ id: 's1', projectId: 'p1', title: 'Wrong chat', lastEventAt: 30 }),
    s2: makeSession({ id: 's2', projectId: 'p1', title: 'Right chat', lastEventAt: 20 }),
    s3: makeSession({ id: 's3', projectId: 'p2', title: 'Beta chat', lastEventAt: 10 }),
  },
};
const image = { id: 'i1', kind: 'image' as const, name: 'shot.png', path: '/d/screenshots/h1/shot.png', previewUrl: null };
const file = { id: 'f1', kind: 'file' as const, name: 'Spec.pdf', path: '/Users/x/Spec.pdf', previewUrl: null, size: 5000 };

const strip = (items: Array<typeof image | typeof file>, onRemove = vi.fn()) => {
  const r = renderWithIdx(<><AttachmentStrip items={items} onRemove={onRemove} /><AttachTargetDialog /><ToastViewport /></>, { state });
  return { ...r, onRemove };
};
const menuNames = () => screen.getAllByRole('menuitem').map((e) => e.textContent);

beforeEach(() => { resetRestoreMemoryForTests(); closeAttachPicker(); });

describe('ticket 1764 menu on a composer chip', () => {
  it('the ⋯ on a picture chip lists Copy, Copy path, Send to another chat… and Move to another chat…', async () => {
    const { user } = strip([image]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    expect(menuNames()).toEqual([C.copy, C.copyPath, C.sendTo, C.moveTo]);
  });

  it('right-click opens the same menu; the ⋯ is a real button the keyboard reaches', async () => {
    const { user } = strip([file]);
    const more = screen.getByRole('button', { name: C.moreLabel('Spec.pdf') });
    more.focus();
    expect(more).toHaveFocus();
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Spec\.pdf/ }));
    expect(menuNames()).toEqual([C.copy, C.copyPath, C.sendTo, C.moveTo]);
    await user.keyboard('{Escape}');
  });

  it('Copy puts a picture on the clipboard as an image and a file as a file reference, through the desktop clipboard', async () => {
    const a = strip([image, file]);
    await a.user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    await a.user.click(screen.getByRole('menuitem', { name: C.copy }));
    expect(pm().copyFileToClipboard).toHaveBeenLastCalledWith('/d/screenshots/h1/shot.png', 'image');
    await a.user.click(screen.getByRole('button', { name: C.moreLabel('Spec.pdf') }));
    await a.user.click(screen.getByRole('menuitem', { name: C.copy }));
    expect(pm().copyFileToClipboard).toHaveBeenLastCalledWith('/Users/x/Spec.pdf', 'file');
    expect(await screen.findByText(C.copied('Spec.pdf'))).toBeInTheDocument();
  });

  it('a Copy the desktop refuses says why instead of pretending', async () => {
    vi.mocked(pm().copyFileToClipboard).mockResolvedValueOnce({ ok: false, reason: 'missing' });
    const { user } = strip([file]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('Spec.pdf') }));
    await user.click(screen.getByRole('menuitem', { name: C.copy }));
    expect(await screen.findByText(C.copyMissing)).toBeInTheDocument();
  });

  it('Copy path copies the stored path', async () => {
    const { user } = strip([image]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    await user.click(screen.getByRole('menuitem', { name: C.copyPath }));
    expect(await navigator.clipboard.readText()).toBe('/d/screenshots/h1/shot.png');
  });

  it('Send to another chat… opens the picker (not this chat), a chat lands the chip in ITS draft, nothing is sent, this box keeps its chip, and Go there is offered', async () => {
    const { user, onRemove, client, store } = strip([image]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    await user.click(screen.getByRole('menuitem', { name: C.sendTo }));
    const picker = await screen.findByTestId(ATTACH_MOVE.testIds.picker);
    const rows = within(picker).getAllByRole('option').map((o) => o.textContent);
    expect(rows.some((t) => t?.includes('Wrong chat'))).toBe(false); // the chat it is in now
    expect(rows[0]).toContain(C.newChat);
    expect(rows.some((t) => t?.includes('Right chat'))).toBe(true);
    const before = client.calls.length;
    await user.click(within(picker).getByRole('option', { name: /Right chat/ }));
    expect(draftMemory.get('s2')?.attachments).toEqual([{ kind: 'image', path: '/d/screenshots/h1/shot.png', name: 'shot.png' }]);
    expect(client.calls.slice(before).filter((c) => /send|create/.test(c.method))).toEqual([]);
    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.queryByTestId(ATTACH_MOVE.testIds.picker)).toBeNull();
    expect(await screen.findByText(C.added('shot.png', 'Right chat'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.goThere }));
    await waitFor(() => expect(store.getState().activeSessionByProject.p1).toBe('s2'));
  });

  it('Move to another chat… lands the chip there AND removes it from this box', async () => {
    const { user, onRemove } = strip([file]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('Spec.pdf') }));
    await user.click(screen.getByRole('menuitem', { name: C.moveTo }));
    const picker = await screen.findByTestId(ATTACH_MOVE.testIds.picker);
    await user.click(within(picker).getByRole('option', { name: /Beta chat/ }));
    expect(draftMemory.get('s3')?.attachments).toEqual([{ kind: 'file', path: '/Users/x/Spec.pdf', name: 'Spec.pdf', size: 5000 }]);
    expect(onRemove).toHaveBeenCalledWith('f1');
  });

  it('the picker is searchable and the keyboard picks a row; a chip already in that box is not added twice', async () => {
    const { user } = strip([image]);
    await user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    await user.click(screen.getByRole('menuitem', { name: C.sendTo }));
    const picker = await screen.findByTestId(ATTACH_MOVE.testIds.picker);
    await user.type(within(picker).getByRole('combobox', { name: C.searchLabel }), 'beta');
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Beta chat')]);
    await user.keyboard('{Enter}');
    expect(draftMemory.get('s3')?.attachments).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: C.moreLabel('shot.png') }));
    await user.click(screen.getByRole('menuitem', { name: C.sendTo }));
    await user.click(within(await screen.findByTestId(ATTACH_MOVE.testIds.picker)).getByRole('option', { name: /Beta chat/ }));
    expect(draftMemory.get('s3')?.attachments).toHaveLength(1);
    expect(await screen.findByText(C.already('shot.png', 'Beta chat'))).toBeInTheDocument();
  });
});

describe('ticket 1764 menu on a sent picture and a sent file card', () => {
  it('a sent picture has Copy, Copy path and Send to another chat… but no Move (it is already sent)', async () => {
    const { user } = renderWithIdx(<><BubbleAttachments paths={['/d/screenshots/h1/shot.png']} names={['Screenshot 1']} /><AttachTargetDialog /></>, { state });
    await user.click(screen.getByRole('button', { name: C.moreLabel('Screenshot 1') }));
    expect(menuNames()).toEqual([C.copy, C.copyPath, C.sendTo]);
    await user.click(screen.getByRole('menuitem', { name: C.sendTo }));
    await user.click(within(await screen.findByTestId(ATTACH_MOVE.testIds.picker)).getByRole('option', { name: /Right chat/ }));
    expect(draftMemory.get('s2')?.attachments).toEqual([{ kind: 'image', path: '/d/screenshots/h1/shot.png', name: 'Screenshot 1' }]);
  });

  it('a picture that stayed on an unsent message offers no menu', () => {
    renderWithIdx(<BubbleAttachments held paths={['/d/screenshots/h1/shot.png']} />, { state });
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });

  it('a sent file card: the shared file menu gains Copy and Send to another chat…', async () => {
    clearExistsCache();
    const ROOT = '/Users/r/fit';
    const call: ToolCall = { id: 't1', name: 'SendUserFile', input: { files: ['out/report.csv'], status: 'normal', display: 'attach' }, output: '1 file delivered', isError: false };
    const item: Extract<TimelineItem, { kind: 'work' }> = { kind: 'work', id: 'w1', durationMs: 4000, startedAt: 0, live: false, entries: [{ kind: 'tool', call }] };
    const host = createFakeHost({ 'files.tree': ({ dir }) => (dir === 'out' ? [{ name: 'report.csv', path: 'out/report.csv', kind: 'file' as const, size: 2048 }] : []) });
    const { user } = renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><WorkRow item={item} now={0} /><AttachTargetDialog /></ChatLinksProvider>, { client: host, state });
    await user.click(await screen.findByRole('button', { name: C.moreLabel('report.csv') }));
    const names = menuNames();
    expect(names).toContain(C.copy);
    expect(names).toContain(C.sendTo);
    expect(names.filter((n) => n === C.copyPath)).toHaveLength(1); // the shared menu's own row, not a second one
    await user.click(screen.getByRole('menuitem', { name: C.copy }));
    expect(pm().copyFileToClipboard).toHaveBeenLastCalledWith(`${ROOT}/out/report.csv`, 'file');
  });
});

describe('ticket 1764 landing in the message box', () => {
  it('a message box on screen for that chat shows the chip at once and sends nothing', async () => {
    const { client } = renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: { p1: 's2' } } });
    const before = client.calls.length;
    act(() => { addToDraft('s2', [{ kind: 'file', path: '/Users/x/Spec.pdf', name: 'Spec.pdf' }]); });
    expect(await screen.findByRole('list', { name: 'Attachments' })).toBeInTheDocument();
    expect(screen.getByText('Spec.pdf')).toBeInTheDocument();
    expect(client.calls.slice(before).filter((c) => /send|create/.test(c.method))).toEqual([]);
  });

  it('a chat whose box is not on screen finds the chip when it opens', async () => {
    addToDraft('s2', [{ kind: 'file', path: '/Users/x/Spec.pdf', name: 'Spec.pdf' }]);
    renderWithIdx(<Composer />, { state: { ...state, activeSessionByProject: { p1: 's2' } } });
    expect(await screen.findByText('Spec.pdf')).toBeInTheDocument();
  });

  it('the box keeps its limit and never takes the same file twice', () => {
    expect(addToDraft('s2', [{ kind: 'file', path: '/a', name: 'a' }, { kind: 'file', path: '/a', name: 'a' }]).added).toBe(1);
    expect(addToDraft('s2', [{ kind: 'file', path: '/a', name: 'a' }])).toEqual({ added: 0, skipped: 'already' });
  });

  it('a file an agent put there (idx_chat_attach) lands in that chat\'s box; nothing is sent', async () => {
    const { client } = renderWithIdx(<><AttachDeliveryEngine /><ToastViewport /></>, { state });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const before = client.calls.length;
    act(() => { client.emit('ui.chatAttach', { projectId: 'p1', sessionId: 's2', paths: ['/Users/x/Spec.pdf'] }); });
    expect(draftMemory.get('s2')?.attachments).toEqual([{ kind: 'file', path: '/Users/x/Spec.pdf', name: 'Spec.pdf' }]);
    expect(await screen.findByText(C.fromAgent(1, 'Right chat'))).toBeInTheDocument();
    expect(client.calls.slice(before).filter((c) => /send|create/.test(c.method))).toEqual([]);
  });
});
