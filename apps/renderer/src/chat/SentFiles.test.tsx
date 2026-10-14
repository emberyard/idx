import { getPreloadMock as pm } from '../test/preloadMock';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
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
const renderRow = (calls: ToolCall[]) => renderWithIdx(
  <ChatLinksProvider projectId="p1" root={ROOT}><WorkRow item={work(calls)} now={0} /></ChatLinksProvider>,
);

describe('IDX-152 files Claude sent (SendUserFile)', () => {
  it('only finished, successful SendUserFile calls count', () => {
    const ok = send('a', { files: ['a.png'] });
    expect(sentCalls(work([ok, send('b', { files: ['b.png'] }, { output: null }), send('c', { files: ['c.png'] }, { isError: true }),
      { ...ok, id: 'd', name: 'Read' }]).entries).map((c) => c.id)).toEqual(['a']);
  });

  it('shows under the closed work row: caption, an image thumbnail that enlarges, an HTML card that opens in the panel', async () => {
    const { user, store } = renderRow([
      send('t1', { files: ['card-top.png', `${ROOT}/design/fitness-screens-v0.html`], status: 'normal', display: 'render', caption: 'Two screens' }),
    ]);
    const card = screen.getByLabelText('Files sent to you');
    expect(screen.getByText('Two screens')).toBeInTheDocument();
    const thumb = within(card).getByRole('button', { name: 'Preview card-top.png' });
    expect(thumb.querySelector('img')).toHaveAttribute('src', 'idx-file://local/Users/r/fit/card-top.png');
    await user.click(thumb);
    expect(await screen.findByRole('dialog', { name: 'card-top.png' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    await user.click(within(card).getByTitle(`${ROOT}/design/fitness-screens-v0.html`));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///Users/r/fit/design/fitness-screens-v0.html');
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'browser' });
  });

  it("display 'attach' is a file card; a project file opens in the Files viewer", async () => {
    const { user, store } = renderRow([send('t2', { files: ['out/report.csv', 'shot.png'], status: 'normal', display: 'attach' })]);
    expect(screen.queryByRole('button', { name: /^Preview/ })).toBeNull();
    await user.click(screen.getByTitle(`${ROOT}/out/report.csv`));
    expect(store.getState().fileTarget).toMatchObject({ projectId: 'p1', path: 'out/report.csv' });
  });

  it('an image the app cannot read (outside every project) falls back to a card that opens in the panel', async () => {
    const { user } = renderRow([send('t3', { files: ['/private/tmp/s/mock.png'], status: 'normal' })]);
    fireEvent.error(screen.getByRole('img'));
    await user.click(await screen.findByTitle('/private/tmp/s/mock.png'));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1', 'file:///private/tmp/s/mock.png');
  });
});
