import { DETAILS } from '#config';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { ToolStep } from '../chat/ToolStep';
import { Transcript } from '../chat/Transcript';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { detailsMemory } from './detailsMemory';

const ROOT = '/Users/r/site';
const SHOT = '/Users/r/Library/Application Support/IDX/screenshots/abc123.png';
const use = (id: string, name: string, input: Record<string, unknown>): Part => ({ type: 'tool_use', id, name, input });
const turn = (images: boolean): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('look at the screen')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [use('t_read', 'Read', { file_path: `${ROOT}/shots/home.png` })], ts: 2 }),
  makeMessage({ id: 'r1', role: 'tool', parts: [{ type: 'tool_result', id: 't_read', output: '[image]', isError: false, ...(images ? { images: [{ path: SHOT, mime: 'image/png' }] } : {}) }], ts: 3 }),
];
const state = (messages: Message[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: ROOT }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: false, tab: 'files' as const },
});

describe('ticket 271: pictures a tool returned', () => {
  it('a Read of a PNG shows its picture under the step even while the step is closed, from the saved file, with no "[image]" text', () => {
    usePrefs.getState().update({ detailLevel: 'summary' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn(true)) });
    const img = document.querySelector('[data-tool-images] img') as HTMLImageElement;
    expect(img).toHaveAttribute('src', 'idx-file://local/Users/r/Library/Application%20Support/IDX/screenshots/abc123.png');
    expect(img).toHaveAttribute('alt', 'shots/home.png');
    expect(document.body.textContent).not.toContain('[image]');
  });
  it('a click opens it in Details at full size (fit, zoom) without moving focus; a second click does not close it (ticket 365)', async () => {
    const { user, store } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: state(turn(true)) });
    const thumb = document.querySelector('[data-tool-images] [data-detail-chip]') as HTMLElement;
    expect(thumb).toHaveAttribute('data-detail-chip', `file:${SHOT}`);
    await user.click(thumb);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    const v = await screen.findByTestId('file-view');
    expect(v).toHaveAttribute('data-kind', 'image');
    expect(within(v).getByTestId('image-stage').querySelector('img')).toHaveAttribute('src', expect.stringContaining('abc123.png'));
    expect(within(v).getByRole('button', { name: DETAILS.file.copy.zoomIn })).toBeInTheDocument();
    expect(document.activeElement).toBe(thumb);
    await user.click(thumb);
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'file', id: SHOT });
    expect(screen.getByTestId('file-view')).toBeInTheDocument();
  });
  it('a result without saved pictures is the same as before: the "[image]" text, no thumbnail', () => {
    usePrefs.getState().update({ detailLevel: 'everything' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn(false)) });
    expect(document.querySelector('[data-tool-images]')).toBeNull();
    expect(document.body.textContent).toContain('[image]');
  });
  it('on its own, outside a chat, the picture is a plain image (nothing to open into)', () => {
    renderWithIdx(<ToolStep call={{ id: 't', name: 'Read', input: { file_path: '/p/a.png' }, output: '[image]', isError: false, images: [{ path: SHOT, mime: 'image/png' }] }} live={false} now={0} />);
    expect(document.querySelector('[data-tool-images] img')).not.toBeNull();
    expect(document.querySelector('[data-tool-images] button')).toBeNull();
  });
});

describe('IDX-1247: a step picture never spills over the rows around it', () => {
  it('the thumbnail is a fixed tile inside a chip with no control height, reserved before the file loads', () => {
    usePrefs.getState().update({ detailLevel: 'summary' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn(true)) });
    const chip = document.querySelector('[data-tool-images] [data-detail-chip]') as HTMLElement;
    expect(chip.className).toMatch(/\bh-auto\b/);
    expect(chip.className).toMatch(/\bp-0\b/);
    expect(chip.className).not.toMatch(/\bh-control-sm\b/);
    const img = chip.querySelector('img') as HTMLImageElement;
    expect(img.className).toMatch(/aspect-\[3\/2\]/);
    expect(img.className).toMatch(/object-cover/);
  });
  it('a picture that cannot load is a quiet tile with its name, the same size, never a broken icon', () => {
    usePrefs.getState().update({ detailLevel: 'summary' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn(true)) });
    fireEvent.error(document.querySelector('[data-tool-images] img') as HTMLImageElement);
    const tile = document.querySelector('[data-tool-images] [data-image-missing]') as HTMLElement;
    expect(tile).toHaveTextContent('home.png');
    expect(tile.className).toMatch(/aspect-\[3\/2\]/);
    expect(document.querySelector('[data-tool-images] img')).toBeNull();
  });
});
