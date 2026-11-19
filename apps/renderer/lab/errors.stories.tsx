import type { Meta, StoryObj } from '@storybook/react-vite';
import { LIVE_STATUS } from '@idx/protocol/config';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeProject, makeSession } from '../src/test/fixtures';
import { StopErrorCard } from '../src/chat/StopErrorCard';

const meta = { title: 'Errors' } satisfies Meta;
export default meta;
type Story = StoryObj;

const KINDS = [
  ['Overloaded', 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'],
  ['Rate limit', 'API Error: 429 too many requests'],
  ['Network', 'Send failed: fetch failed (ECONNRESET)'],
  ['Server down', 'connect ECONNREFUSED 127.0.0.1:11434'],
  ['Model missing', 'model "qwen3-coder" not found, try pulling it first'],
  ['Fallback', ''],
] as const;

function Card({ message }: { message: string }) {
  const store = createIdxStore('w1', {
    projects: { p1: makeProject({ id: 'p1' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'error', lastError: message }) },
    messages: { s1: [{ id: 'u1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'Run the tests' }], ts: 1 }] },
  });
  return (
    <IdxProvider store={store} client={createFakeHost({})}>
      <div className="max-w-xl p-6">
        <StopErrorCard sessionId="s1" message={message} />
        <p className="mt-3 text-sm text-muted-foreground">{LIVE_STATUS.copy.stoppedWaiting}</p>
      </div>
    </IdxProvider>
  );
}

export const Overloaded: Story = { render: () => <Card message={KINDS[0][1]} /> };
export const RateLimit: Story = { render: () => <Card message={KINDS[1][1]} /> };
export const Network: Story = { render: () => <Card message={KINDS[2][1]} /> };
export const ServerDown: Story = { render: () => <Card message={KINDS[3][1]} /> };
export const ModelMissing: Story = { render: () => <Card message={KINDS[4][1]} /> };
export const Fallback: Story = { render: () => <Card message={KINDS[5][1]} /> };
