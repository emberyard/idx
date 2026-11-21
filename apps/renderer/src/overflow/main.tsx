import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { GitPullRequest } from 'lucide-react';
import { LINK_CHIP_AFTER, OVERFLOW_REPLY, OWNER_TABLE, WIDE_IMAGE } from '@idx/protocol/config-overflow';
import { Markdown } from '../chat/Markdown';
import { CodeWell } from '../chat/CommandSteps';
import { LinkHoverButtons } from '../links/LinkParts';
import { Row as SettingsRow } from '../settings/parts';
import { Row } from '../ui/Row';
import { Table, Td, Th, Tr } from '../ui/Table';
import { Tabs } from '../ui/Tabs';
import { ToastViewport, toast } from '../ui/Toast';
import '../styles.css';

const CHIP = 'type-ui inline-flex items-center rounded-sm bg-overlay-hover px-2 py-px align-baseline text-foreground no-underline';
const LONG = 'https://example.com/docs/overflow/this-address-has-no-spaces-and-must-stay-inside-its-own-cell-or-its-own-scroller/index.html';
const PATH = '/Users/you/Library/Application Support/Example/sessions/overflow/this-file-name-has-no-break-and-must-not-cover-the-next-column.ts';

class Fence extends Component<{ name: string; children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(err: unknown): { err: string } {
    return { err: err instanceof Error ? err.message : String(err) };
  }
  render(): ReactNode {
    if (this.state.err) return <p data-fixture-error={this.props.name}>{this.props.name}: {this.state.err}</p>;
    return this.props.children;
  }
}

function Section({ name, owned, children }: { name: string; owned?: string; children: ReactNode }) {
  return (
    <section data-fixture={name} data-audit-owned={owned} className="mb-6">
      <Fence name={name}>{children}</Fence>
    </section>
  );
}

function ScreenBits() {
  const [tab, setTab] = useState('one');
  const [seg, setSeg] = useState('alpha');
  useEffect(() => {
    toast({
      title: `Saved ${LONG}`,
      description: 'The notice stays inside its own card.',
      tone: 'neutral',
      durationMs: 600_000,
    });
  }, []);
  return (
    <>
      <Section name="link-chip" owned="linkicons">
        <p className="prose-idx text-foreground">
          See the notes in{' '}
          <span className="group/link relative">
            <a href="https://example.com/pr/1286" className={CHIP} data-smart-link="pr">
              <GitPullRequest aria-hidden data-smart-mark className="mr-1.5 size-icon-sm shrink-0 text-subtle-foreground" />
              PR #1286
            </a>
            <LinkHoverButtons url="https://example.com/pr/1286" openInPanel={() => {}} />
          </span>
          {' '}{LINK_CHIP_AFTER}
        </p>
      </Section>
      <Section name="kit-table">
        <Table label="Capabilities">
          <thead><Tr><Th>Name</Th><Th>Detail</Th></Tr></thead>
          <tbody>
            <Tr><Td>{LONG}</Td><Td>Ready</Td></Tr>
            <Tr><Td>Short</Td><Td>Ok</Td></Tr>
          </tbody>
        </Table>
      </Section>
      <Section name="sidebar">
        <div className="max-w-full">
          <Row variant="nav" size="md" title={PATH} description="Last line of a long chat that must stay in the row" meta="2h" onClick={() => {}} />
        </div>
      </Section>
      <Section name="subagent">
        <Row variant="list" size="lg" title="Review the migration" description="Reads the schema and writes a note" meta="2m" onClick={() => {}}>
          <span data-sub-last className="block truncate pl-8 type-meta text-muted-foreground">{PATH}</span>
        </Row>
      </Section>
      <Section name="tool">
        <Row variant="list" title={`Read ${PATH}`} description="Tool finished" meta="40ms" onClick={() => {}} />
      </Section>
      <Section name="settings">
        <SettingsRow label="Where long names are kept" description={PATH}>
          <span className="type-ui">On</span>
        </SettingsRow>
      </Section>
      <Section name="tabs">
        <Tabs label="Panes" variant="underline" value={tab} onValueChange={setTab} items={[
          { value: 'one', label: 'Overview' },
          { value: 'two', label: 'A very long tab label that must scroll inside the strip' },
          { value: 'three', label: PATH },
        ]} />
        <div className="mt-3">
          <Tabs label="Mode" variant="segmented" value={seg} onValueChange={setSeg} items={[
            { value: 'alpha', label: 'Ask' },
            { value: 'beta', label: 'A segmented label long enough to leave the pane' },
            { value: 'gamma', label: 'Run without asking' },
          ]} />
        </div>
      </Section>
      <Section name="composer">
        <div className="composer-surface" data-in-chat>
          <textarea readOnly aria-label="Message" value={`Please look at ${LONG} and ${PATH}`} className="field-sizing-content min-h-[calc(var(--idx-size-spacing)*12.5)] w-full resize-none bg-transparent px-4 pt-5 text-read text-foreground outline-none" />
        </div>
      </Section>
      <Section name="approval">
        <CodeWell text={`pnpm exec vitest run --reporter=verbose ${PATH}`} />
      </Section>
      <Section name="toast">
        <ToastViewport />
      </Section>
    </>
  );
}

function Page() {
  useEffect(() => {
    document.documentElement.dataset.overflowReady = '';
  }, []);
  return (
    <div data-overflow-root>
      <div data-transcript-scroller data-overflow-pane className="px-4 py-4 text-foreground">
        <Section name="owner-table">
          <Markdown text={OWNER_TABLE} />
        </Section>
        <Section name="details">
          <div style={{ width: 'min(100%, 22rem)' }}>
            <h2 className="type-ui mb-2 font-medium">Details</h2>
            <Markdown text={OWNER_TABLE} />
          </div>
        </Section>
        <Section name="reply">
          <Markdown text={OVERFLOW_REPLY} />
        </Section>
        <Section name="image">
          <div className="prose-idx">
            <img alt="wide reply" src={WIDE_IMAGE} />
          </div>
        </Section>
        <ScreenBits />
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Page /></StrictMode>);
