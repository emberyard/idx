import { RUN_SHELL } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';
import { usePrefs, DEFAULT_PREFS } from '../theme/prefs';
import type { ChatLinks } from './ChatLinks';
import { ChatLinksContext } from './ChatLinks';
import { forgetConfirmed } from './shellRun';
import { runLastShell, useRunState } from './RunShell';
import { registerLinks } from './activeLinks';
import { useToasts } from '../ui';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('./Markdown');

const C = RUN_SHELL.copy;
const ROOT = '/Users/r/proj';

function links(over: Partial<ChatLinks> = {}) {
  const sendToTerminal = vi.fn(async (_text: string, run: boolean) => ({ ok: true as const, terminalId: 't1', name: 'Terminal 2', drawer: false, run }));
  const showTerminal = vi.fn();
  const value = { projectId: 'p1', root: ROOT, sendToTerminal, showTerminal, openInPanel: vi.fn(), openFile: vi.fn(), fileMenu: () => [], exists: async () => false, info: async () => ({ exists: false }), ...over } as ChatLinks;
  return { value, sendToTerminal, showTerminal };
}
const renderMd = (text: string, l: ChatLinks | null) =>
  renderWithIdx(<ChatLinksContext.Provider value={l}><Markdown text={text} /></ChatLinksContext.Provider>);

beforeEach(() => {
  forgetConfirmed();
  usePrefs.setState({ ...DEFAULT_PREFS });
  useRunState.setState({ sent: {}, confirmFor: null });
  useToasts.setState({ items: [] });
});

describe('IDX-541 Run on a shell block', () => {
  it('a bash block has Run; Run sends the text with Return and the block says where it went', async () => {
    const { value, sendToTerminal, showTerminal } = links();
    const { user } = renderMd('```bash\necho ok\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    expect(sendToTerminal).toHaveBeenCalledWith('echo ok', true);
    expect(await screen.findByText(C.sentRun('Terminal 2'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.showAria('Terminal 2') }));
    expect(showTerminal).toHaveBeenCalledWith('t1');
  });
  it('Paste without running sends the text without Return and says Pasted', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```sh\nnpm test\n```', value);
    await user.click(screen.getByRole('button', { name: C.more }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(C.pasteOnly) }));
    expect(sendToTerminal).toHaveBeenCalledWith('npm test', false);
    expect(await screen.findByText(C.sentPaste('Terminal 2'))).toBeInTheDocument();
  });
  it('a $ prompt is stripped and output lines are not sent', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```console\n$ git status\nOn branch main\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    expect(sendToTerminal).toHaveBeenCalledWith('git status', true);
  });
  it('other languages and plain prose never get Run', () => {
    const { value } = links();
    renderMd('```ts\nnpm install\n```\n\n```json\n{"a":1}\n```\n\n```\nplain output\n```', value);
    expect(screen.queryByRole('button', { name: C.runAria })).toBeNull();
  });
  it('a block with no language and a known command gets Run', () => {
    const { value } = links();
    renderMd('```\npnpm install\n```', value);
    expect(screen.getByRole('button', { name: C.runAria })).toBeInTheDocument();
  });
  it('there is no Run where no terminal is reachable (a file preview), or when Settings turns it off', () => {
    renderMd('```bash\necho ok\n```', null);
    expect(screen.queryByRole('button', { name: C.runAria })).toBeNull();
  });
  it('Run off in Settings: no buttons', () => {
    usePrefs.setState({ runShellEnabled: false });
    const { value } = links();
    renderMd('```bash\necho ok\n```', value);
    expect(screen.queryByRole('button', { name: C.runAria })).toBeNull();
  });
  it('a failure is a toast, not a note', async () => {
    const { value } = links({ sendToTerminal: vi.fn(async () => ({ ok: false as const, message: C.noShell })) });
    const { user } = renderMd('```bash\necho ok\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === C.noShell)).toBe(true));
    expect(screen.queryByText(C.sentRun('Terminal 2'))).toBeNull();
  });
});

describe('IDX-541 the confirm', () => {
  it('a risky text asks first, shows the exact text, sends nothing until Run anyway', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```bash\nsudo rm -rf build\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    const box = await screen.findByRole('group', { name: C.confirmTitle });
    expect(within(box).getByText('sudo rm -rf build')).toBeInTheDocument();
    expect(box).toHaveTextContent(/administrator/i);
    expect(sendToTerminal).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(box).getByRole('button', { name: C.confirmCancel }));
    await user.click(within(box).getByRole('button', { name: C.confirmRun }));
    expect(sendToTerminal).toHaveBeenCalledWith('sudo rm -rf build', true);
    expect(screen.queryByRole('group', { name: C.confirmTitle })).toBeNull();
  });
  it('Cancel and Esc send nothing', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```bash\nsudo ls\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    await user.click(await screen.findByRole('button', { name: C.confirmCancel }));
    expect(screen.queryByRole('group', { name: C.confirmTitle })).toBeNull();
    await user.click(screen.getByRole('button', { name: C.runAria }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: C.confirmTitle })).toBeNull();
    expect(sendToTerminal).not.toHaveBeenCalled();
  });
  it('it is asked once per kind in a session: a second sudo block runs at once, rm -rf still asks', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```bash\nsudo ls\n```\n\n```bash\nsudo whoami\n```\n\n```bash\nrm -rf x\n```', value);
    const runs = screen.getAllByRole('button', { name: C.runAria });
    await user.click(runs[0]!);
    await user.click(await screen.findByRole('button', { name: C.confirmRun }));
    expect(sendToTerminal).toHaveBeenCalledTimes(1);
    await user.click(runs[1]!);
    expect(sendToTerminal).toHaveBeenCalledTimes(2);
    expect(sendToTerminal).toHaveBeenLastCalledWith('sudo whoami', true);
    await user.click(runs[2]!);
    expect(await screen.findByRole('group', { name: C.confirmTitle })).toBeInTheDocument();
    expect(sendToTerminal).toHaveBeenCalledTimes(2);
  });
  it('Ask before every Run asks even for a harmless command, every time', async () => {
    usePrefs.setState({ runShellConfirmAll: true });
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```bash\necho ok\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    const box = await screen.findByRole('group', { name: C.confirmTitle });
    expect(box).toHaveTextContent(C.confirmAll);
    await user.click(within(box).getByRole('button', { name: C.confirmRun }));
    expect(sendToTerminal).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    expect(await screen.findByRole('group', { name: C.confirmTitle })).toBeInTheDocument();
  });
  it('Paste never asks (it never presses Return)', async () => {
    const { value, sendToTerminal } = links();
    const { user } = renderMd('```bash\nsudo rm -rf /\n```', value);
    await user.click(screen.getByRole('button', { name: C.more }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(C.pasteOnly) }));
    expect(sendToTerminal).toHaveBeenCalledWith('sudo rm -rf /', false);
  });
  it('your own words ask', async () => {
    usePrefs.setState({ runShellCustom: ['terraform destroy'] });
    const { value } = links();
    const { user } = renderMd('```bash\nterraform destroy\n```', value);
    await user.click(screen.getByRole('button', { name: C.runAria }));
    expect(await screen.findByRole('group', { name: C.confirmTitle })).toHaveTextContent('terraform destroy');
  });
});

describe('IDX-541 the key for the last shell block', () => {
  it('sends the last shell block of the answer at once when it is harmless', async () => {
    const { value, sendToTerminal } = links();
    registerLinks('p1', value);
    runLastShell('p1', 'a\n\n```bash\nnpm i\n```\n\n```ts\nx\n```\n\n```zsh\npnpm test\n```');
    await waitFor(() => expect(sendToTerminal).toHaveBeenCalledWith('pnpm test', true));
  });
  it('a risky one sends nothing and opens the confirm on its block', async () => {
    const { value, sendToTerminal } = links();
    registerLinks('p1', value);
    const md = '```bash\nsudo ls\n```';
    renderMd(md, value);
    act(() => runLastShell('p1', md));
    expect(await screen.findByRole('group', { name: C.confirmTitle })).toBeInTheDocument();
    expect(sendToTerminal).not.toHaveBeenCalled();
  });
  it('no shell block in the answer: says so', () => {
    const { value, sendToTerminal } = links();
    registerLinks('p1', value);
    runLastShell('p1', '```ts\nconst a = 1\n```');
    expect(sendToTerminal).not.toHaveBeenCalled();
    expect(useToasts.getState().items.some((t) => t.title === C.nothingToRun)).toBe(true);
  });
});
