import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { installCapturePreload, setLabBridge } from '../harness/preloadStub';
import { ChatLinksProvider } from '../src/chat/ChatLinks';
import { Markdown } from '../src/chat/Markdown';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';

installCapturePreload();
setLabBridge('.pathInfo', (paths: unknown) => {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [];
  return Promise.resolve(list.map((abs) => ({ abs, kind: 'file' })));
});

const meta = { title: 'Links' } satisfies Meta;
export default meta;
type Story = StoryObj;

const CODE = 'https://github.com/emberyard/idx/blob/dev/apps/renderer/src/links/LinkParts.tsx#L29';
const PR = 'https://github.com/emberyard/idx/pull/1129';
const REST = [
  'Merged https://github.com/emberyard/idx/pull/1129 and closed https://github.com/emberyard/idx/issues/38,',
  'with https://github.com/emberyard/idx/commit/abcdef1234567 on https://github.com/emberyard/idx/tree/dev in https://github.com/emberyard/idx.',
  'Tracked on https://acme.atlassian.net/browse/ACME-12 before the file /tmp/link-actions/src/links/LinkParts.tsx was named.',
].join(' ');

/** The chip under test starts the first line, so its bar sits in the padding and the words after it stay visible. */
const WIDE = `Open ${CODE} once the reply continues past the chip. ${REST}`;
const NARROW = `Read the notes then open ${PR} once the reply continues on the next line of this narrow measure.`;
const WRAPPED = '[the quiet ring stays on the link while the open and copy actions stay above these lines and never sit on the words that follow the label](https://example.com/docs/link-actions) once the paragraph continues.';

function Column({ title, text, width }: { title: string; text: string; width: string }) {
  return (
    <section className="flex flex-col gap-2" data-link-case={title}>
      <h2 className="type-caption text-muted-foreground">{title}</h2>
      <div data-transcript-scroller className={`${width} pt-16`}>
        <Markdown text={text} />
      </div>
    </section>
  );
}

function Scene() {
  const [store] = useState(() => createIdxStore('lab'));
  const [client] = useState(() => createFakeHost());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    document.documentElement.setAttribute('data-focus-kbd', '');
    let live = true;
    const look = () => {
      if (!live) return;
      const file = document.querySelector('[data-file-link]');
      const code = document.querySelector('[data-link-case="Mid line"] [data-smart-link="code"]');
      if (!(file && code instanceof HTMLElement)) {
        window.setTimeout(look, 50);
        return;
      }
      const mark = (name: string, selector: string) => {
        document.querySelector(`[data-link-case="${name}"] ${selector}`)?.closest('[class~="group/link"]')?.setAttribute('data-demo-actions', '');
      };
      mark('Mid line', '[data-smart-link="code"]');
      mark('Line end', '[data-smart-link="pr"]');
      mark('Wrapped', 'a');
      mark('Run result', '[data-smart-link="code"]');
      code.focus({ focusVisible: true });
      setReady(true);
    };
    look();
    return () => { live = false; };
  }, []);
  return (
    <IdxProvider store={store} client={client}>
      <div data-lab-scene="link-actions" data-lab-ready={ready ? '1' : '0'} className="min-h-screen bg-background pb-16 text-foreground">
        <style>{'[data-kit="tooltip"]{display:none}'}</style>
        <ChatLinksProvider projectId="p1" root="/tmp/link-actions">
          <div className="mx-auto flex max-w-chat flex-col gap-16">
            <Column title="Mid line" text={WIDE} width="max-w-chat" />
            <Column title="Line end" text={NARROW} width="w-72" />
            <Column title="Wrapped" text={WRAPPED} width="w-80" />
            <section className="flex flex-col gap-2" data-link-case="Run result" data-run-result>
              <h2 className="type-caption text-muted-foreground">Run result</h2>
              <div data-transcript-scroller className="max-w-chat pt-16">
                <Markdown text={WIDE} />
              </div>
            </section>
          </div>
        </ChatLinksProvider>
      </div>
    </IdxProvider>
  );
}

/** Inline link actions above a chip: mid-line, line end, wrapped, and the same body a run result renders. */
export const InlineActions: Story = { render: () => <Scene /> };
