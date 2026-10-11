import { RENDERER } from '#config';
import { useEffect } from 'react';
import { useActions, useClient, useIdxStore } from '../store/context';

/** CSI / OSC escape sequences: colours and hyperlinks split a printed URL into pieces. */
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/[^\s'"<>`)\]]*)?/gi;

/** The last local URL in terminal output (Vite, Next, Rails… print one when they start); 0.0.0.0 opens as localhost. */
export function detectDevServerUrl(text: string): string | null {
  let last: string | null = null;
  for (const m of text.replace(ANSI, '').matchAll(LOCAL_URL)) last = m[0];
  return last === null ? null : last.replace('//0.0.0.0', '//localhost').replace(/[.,;:]+$/, '');
}

/**
 * Dev-server autodetect (audit Later): watches the output of every project terminal this window shows and notes the
 * URL a dev server prints, so the Browser panel can offer it. A short tail per terminal joins URLs split across chunks.
 */
export function useDevServerWatch(): void {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  useEffect(() => {
    const tails = new Map<string, string>();
    return client.on('terminal.data', (p) => {
      const { terminals } = store.getState();
      const projectId = Object.keys(terminals).find((id) => terminals[id]?.some((t) => t.id === p.terminalId));
      if (!projectId) return;
      const text = `${tails.get(p.terminalId) ?? ''}${p.data}`;
      tails.set(p.terminalId, text.slice(-RENDERER.devServerTailChars));
      const url = detectDevServerUrl(text);
      if (url) actions.noteDevServer(projectId, url);
    });
  }, [client, store, actions]);
}
