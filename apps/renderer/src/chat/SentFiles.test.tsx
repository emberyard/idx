import { getPreloadMock as pm } from '../test/preloadMock';
import { fireEvent, screen, within } from '@testing-library/react';
import { FILE_OPEN } from '#config';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { createFakeHost } from '../test/fakeHost';
import { clearExistsCache } from './ChatLinks';
import { ChatLinksProvider } from './ChatLinks';
import { sentCalls } from './SentFiles';
import type { TimelineItem, ToolCall } from './timeline';
import { WorkRow } from './WorkRow';

const ROOT = '/Users/r/fit';
/** The CLI's SendUserFile tool_use input and its tool_result text, as a real transcript records them. */
const send = (id: string, input: unknown, over: Partial<ToolCall> = {}): ToolCall => ({
  id, name: 'SendUserFile', input, output: '1 file delivered to user.\n  /x → file_uuid: e8590a95', isError: false, ...over,
});
const work = (calls: ToolCall[]): Extract<TimelineItem, { kind: 'work' }> => ({
  kind: 'work', id: 'w1', durationMs: 4000, startedAt: 0, live: false, entries: calls.map((call) => ({ kind: 'tool' as const, call })),
});
/** A project that holds card-top.png (245 KB), out/report.csv and design/fitness-screens-v0.html (12 KB); nothing else. */
const host = () => createFakeHost({
  'files.tree': ({ dir }) => {
    const files: Record<string, Array<[string, number]>> = { '': [['card-top.png', 250880]], out: [['report.csv', 2048]], design: [['fitness-screens-v0.html', 12288]] };
    return (files[dir ?? ''] ?? []).map(([name, size]) => ({ name, path: dir ? `${dir}/${name}` : name, kind: 'file' as const, size }));
  },
});
const renderRow = (calls: ToolCall[]) => {
  clearExistsCache();
  return renderWithIdx(<ChatLinksProvider projectId="p1" root={ROOT}><WorkRow item={work(calls)} now={0} /></ChatLinksProvider>, { client: host() });
};

describe('IDX-152 files Claude sent (SendUserFile)', () => {
  it('only finished, successful SendUserFile calls count', () => {
    const ok = send('a', { files: ['a.png'] });
    expect(sentCalls(work([ok, send('b', { files: ['b.png'] }, { output: null }), send('c', { files: ['c.png'] }, { isError: true }),
      { ...ok, id: 'd', name: 'Read' }]).entries).map((c) => c.id)).toEqual(['a']);
  });

  it('shows under the closed work row: caption, a picture and an HTML card; each is ONE control that opens the file in Details (no pop-up window, no second Preview button)', async () => {
    const { user, store } = renderRow([
      send('t1', { files: ['card-top.png', `${ROOT}/design/fitness-screens-v0.html`], status: 'normal', display: 'render', caption: 'Two screens' }),
    ]);
    const card = screen.getByLabelText('Files sent to you');
    expect(screen.getByText('Two screens')).toBeInTheDocument();
    // ticket 1764: each file also has its own ⋯ menu button (Copy, Send to another chat…); it opens a menu, never the file.
    expect(within(card).getAllByRole('button').filter((b) => !/^More for /.test(b.getAttribute('aria-label') ?? ''))).toHaveLength(2);
    expect(within(card).queryByRole('button', { name: /^Preview/ })).toBeNull();
    const thumb = within(card).getByRole('button', { name: 'Open card-top.png' });
    expect(thumb.querySelector('img')).toHaveAttribute('src', 'idx-file://local/Users/r/fit/card-top.png');
    await user.click(thumb);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' });
    expect(store.getState().fileTarget).toMatchObject({ projectId: 'p1', path: 'card-top.png' });
    await user.click(within(card).getByRole('button', { name: FILE_OPEN.copy.chipTitle('fitness-screens-v0.html') }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/r/fit/design/fitness-screens-v0.html');
  });

  it('⌘-click opens the editor instead (the other way); right-click offers the file menu', async () => {
    const { user } = renderRow([send('t4', { files: ['out/report.csv'], status: 'normal', display: 'attach' })]);
    const chip = screen.getByRole('button', { name: FILE_OPEN.copy.chipTitle('report.csv') });
    await user.keyboard('{Meta>}');
    await user.click(chip);
    await user.keyboard('{/Meta}');
    expect(pm().openInEditor).toHaveBeenCalledWith(`${ROOT}/out/report.csv`, expect.anything());
    await user.pointer({ keys: '[MouseRight]', target: chip });
    for (const n of [/^Open in IDX/, /^Open in /, /Reveal in Finder/, /^Copy path$/]) expect((await screen.findAllByRole('menuitem', { name: n })).length).toBeGreaterThan(0);
  });

  it("display 'attach' is a file card; a project file opens in the Files viewer (no chat in front: the Files panel)", async () => {
    const { user, store } = renderRow([send('t2', { files: ['out/report.csv', 'shot.png'], status: 'normal', display: 'attach' })]);
    expect(screen.queryByRole('button', { name: /^Preview/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: FILE_OPEN.copy.chipTitle('report.csv') }));
    expect(store.getState().fileTarget).toMatchObject({ projectId: 'p1', path: 'out/report.csv' });
  });

  it('an image the app cannot read (outside every project) falls back to a card that opens in the panel', async () => {
    const { user } = renderRow([send('t3', { files: ['/private/tmp/s/mock.png'], status: 'normal' })]);
    fireEvent.error(screen.getByRole('img'));
    await user.click(await screen.findByRole('button', { name: FILE_OPEN.copy.chipTitle('mock.png') }));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///private/tmp/s/mock.png');
  });

  it('ticket 380: a picture shows its name, kind and size under a readable thumbnail; an HTML file is a card with kind and size', async () => {
    renderRow([send('t5', { files: ['card-top.png', 'design/fitness-screens-v0.html'], status: 'normal', display: 'render' })]);
    const thumb = await screen.findByRole('button', { name: 'Open card-top.png' });
    expect(await within(thumb).findByText(/Image \u00b7 245 KB/)).toBeInTheDocument();
    expect(within(thumb).getByText('card-top.png')).toBeInTheDocument();
    const html = screen.getByRole('button', { name: 'Open fitness-screens-v0.html' });
    expect(await within(html).findByText('HTML page \u00b7 12 KB')).toBeInTheDocument();
    expect(html).toHaveClass('h-result-chip');
  });

  it('ticket 380: a tall picture is cropped to its top at the configured size, a small one is never enlarged', () => {
    renderRow([send('t6', { files: ['card-top.png'], status: 'normal' })]);
    const img = screen.getByRole('img');
    Object.defineProperty(img, 'naturalWidth', { value: 1170, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 2532, configurable: true });
    fireEvent.load(img);
    expect(img).toHaveStyle({ width: '320px', height: '240px' });
    expect(img.className).toContain('object-cover');
    expect(screen.getByText(/1170\u00d72532/)).toBeInTheDocument();
    Object.defineProperty(img, 'naturalWidth', { value: 100, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 80, configurable: true });
    fireEvent.load(img);
    expect(img).toHaveStyle({ width: '100px', height: '80px' });
  });

  it('ticket 380: a file that is gone is a calm card that says so and still opens the calm missing view', async () => {
    const { user, store } = renderRow([send('t7', { files: ['out/gone.csv', 'gone.png'], status: 'normal' })]);
    const csvHint = `${FILE_OPEN.copy.missingTitle}: ${ROOT}/out/gone.csv`;
    const csv = await screen.findByRole('button', { name: FILE_OPEN.copy.chipTitle('gone.csv') });
    expect(csv).toHaveAttribute('aria-description', csvHint);
    expect(csv).not.toHaveAttribute('title');
    expect(within(csv).getByText('No longer there')).toBeInTheDocument();
    const png = screen.getByRole('button', { name: FILE_OPEN.copy.chipTitle('gone.png') });
    expect(png).toHaveAttribute('aria-description', `${FILE_OPEN.copy.missingTitle}: ${ROOT}/gone.png`);
    expect(png).not.toHaveAttribute('title');
    expect(screen.queryByRole('img')).toBeNull();
    await user.click(csv);
    expect(store.getState().fileTarget).toMatchObject({ path: 'out/gone.csv' });
  });
});
