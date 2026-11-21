import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState, type ReactNode } from 'react';
import { ThreadMarker } from '../src/chat/ThreadMarker';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { Button } from '../src/ui';

const meta = { title: 'Thread' } satisfies Meta;
export default meta;
type Story = StoryObj;

function Column({ children }: { children: ReactNode }) {
  const [store] = useState(() => createIdxStore('lab'));
  const [client] = useState(() => createFakeHost());
  return (
    <IdxProvider store={store} client={client}>
      <div data-lab-scene="markers" className="min-h-screen bg-background px-6 py-10 text-foreground">
        <div className="mx-auto flex w-full max-w-chat flex-col gap-8">{children}</div>
      </div>
    </IdxProvider>
  );
}

const Prose = ({ children }: { children: ReactNode }) => <p className="text-read text-foreground">{children}</p>;

/** Every event a thread can show, from the one marker component: they must all look alike. */
export const Markers: Story = {
  render: () => (
    <Column>
      <Prose>The upload retry now waits for the server's answer before it tries again, and the test that timed out passes in 1.2 s.</Prose>
      <ThreadMarker kind="handoff" label="Continued in" from={{ agent: 'claude', label: 'Opus' }} to={{ agent: 'codex', label: 'Codex' }} foldId="lab-handoff">
        <p>Carried over: the last 40 messages, the open files and the plan. Left out: pictures and the terminal output.</p>
      </ThreadMarker>
      <div className="ml-auto max-w-bubble-max rounded-xl bg-message px-3.5 py-2.5 text-read">Check the retry against a slow network as well.</div>
      <ThreadMarker kind="model" size="sm" label="Model changed" from={{ label: 'Sonnet' }} to={{ label: 'Opus' }} />
      <ThreadMarker kind="compacted" label="Context compacted" detail="91k → 12k tokens" foldId="lab-compact">
        <p className="whitespace-pre-line text-center">{'You ran /compact.\nBefore: 91k tokens\nAfter: 12k tokens'}</p>
      </ThreadMarker>
      <ThreadMarker kind="limit" tone="attention" label="Usage limit reached" detail="resets 15:45" />
      <ThreadMarker kind="resumed" label="Usage available again" />
      <ThreadMarker kind="synced" label="Updated from terminal · 3 new messages" />
      <ThreadMarker kind="self" label="Continued on its own" detail="a background helper finished" />
      <ThreadMarker kind="repaired" label="Replayed rows hidden: 6" action={<Button size="sm" variant="quiet">Show raw transcript</Button>} />
      <Prose>Under a slow network the retry waits 4 s, then 8 s, then gives up with a clear message.</Prose>
    </Column>
  ),
};
