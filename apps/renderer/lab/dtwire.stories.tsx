import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState, type ReactNode } from 'react';
import { ElicitationCard } from '../src/chat/ElicitationCard';
import { SnoozePicker } from '../src/chat/SnoozePicker';
import type { Permission } from '../src/host/rpc';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { useSnoozePicker } from '../src/store/useSnooze';
import { createFakeHost } from '../src/test/fakeHost';
import { makePermission } from '../src/test/fixtures';

/**
 * The wired date fields: snooze, and an MCP form's date, date-time and number.
 * Hover and focus are real pointer and keyboard states (`data-force` on the page, because the dialog is portaled).
 */
const DAY = '2026-11-13';
const WHEN = '2026-11-13T14:41';

function Shell({ children }: { children: ReactNode }) {
  const [boot] = useState(() => ({ store: createIdxStore('w1'), client: createFakeHost() }));
  return <IdxProvider store={boot.store} client={boot.client}>{children}</IdxProvider>;
}

function mark(mode: 'default' | 'hover' | 'focus') {
  const root = document.documentElement;
  if (mode === 'hover') root.setAttribute('data-force', 'hover');
  else if (mode === 'focus') {
    root.setAttribute('data-force', 'focus-visible');
    root.setAttribute('data-focus-kbd', '');
  } else root.removeAttribute('data-force');
}

function setInput(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!input || !set) return false;
  set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

function SnoozeStory({ mode, quick, invalid, empty }: { mode: 'default' | 'hover' | 'focus'; quick?: boolean; invalid?: boolean; empty?: boolean }) {
  useEffect(() => {
    useSnoozePicker.getState().open('s1');
    mark(mode);
    const id = window.setInterval(() => {
      if (!document.querySelector('[data-snooze-time]')) return;
      window.clearInterval(id);
      if (empty) setInput('[data-snooze-time]', '');
      if (invalid) {
        setInput('[data-snooze-time]', '2020-01-01T09:00');
        window.setTimeout(() => document.querySelector<HTMLButtonElement>('[data-snooze-confirm]')?.click(), 40);
      }
      if (quick) document.querySelector<HTMLButtonElement>('[aria-label="Choose a date and time"]')?.click();
    }, 40);
    return () => {
      window.clearInterval(id);
      useSnoozePicker.getState().close();
      document.documentElement.removeAttribute('data-force');
    };
  }, [mode, quick, invalid, empty]);
  return <Shell><SnoozePicker /></Shell>;
}

function form(which: 'all' | 'date' | 'when', filled: boolean): Permission {
  const properties: Record<string, unknown> = {};
  if (which === 'all' || which === 'date') properties.day = { type: 'string', format: 'date', title: 'Day', ...(filled ? { default: DAY } : {}) };
  if (which === 'all' || which === 'when') properties.when = { type: 'string', format: 'date-time', title: 'When', ...(filled ? { default: WHEN } : {}) };
  if (which === 'all') properties.count = { type: 'integer', title: 'How many', minimum: 1, maximum: 9, default: 2 };
  return makePermission({
    id: 'permm', sessionId: 's1', tool: 'mcp-elicitation',
    elicitation: {
      serverName: 'calendar', message: 'When should this run?', mode: 'form',
      requestedSchema: { type: 'object', required: filled ? [] : ['day'], properties },
    },
  });
}

function McpStory({ which, filled, open, invalid, mode = 'default' }: {
  which: 'all' | 'date' | 'when'; filled: boolean; open?: 'date' | 'when'; invalid?: boolean; mode?: 'default' | 'hover' | 'focus';
}) {
  const [permission] = useState(() => form(which, filled && !invalid));
  useEffect(() => {
    mark(mode);
    const id = window.setInterval(() => {
      const card = document.querySelector('[data-permission-card]');
      if (!card) return;
      window.clearInterval(id);
      if (open === 'date') card.querySelector<HTMLButtonElement>('button[aria-label="Choose a date"]')?.click();
      if (open === 'when') card.querySelector<HTMLButtonElement>('button[aria-label="Choose a date and time"]')?.click();
      if (invalid) [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Submit')?.click();
    }, 40);
    return () => {
      window.clearInterval(id);
      document.documentElement.removeAttribute('data-force');
    };
  }, [open, invalid, mode]);
  return (
    <Shell>
      <div className="w-[28rem] bg-background text-foreground">
        <ElicitationCard permission={permission} active={false} enter={false} />
      </div>
    </Shell>
  );
}

const meta = { title: 'Wire/Datetime' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const SnoozeClosed: Story = { render: () => <SnoozeStory mode="default" /> };
export const SnoozeHover: Story = { render: () => <SnoozeStory mode="hover" /> };
export const SnoozeFocus: Story = { render: () => <SnoozeStory mode="focus" /> };
export const SnoozeQuick: Story = { render: () => <SnoozeStory mode="default" quick /> };
export const SnoozeInvalid: Story = { render: () => <SnoozeStory mode="default" invalid /> };
export const SnoozeEmpty: Story = { render: () => <SnoozeStory mode="default" empty /> };
export const McpFields: Story = { render: () => <McpStory which="all" filled /> };
export const McpHover: Story = { render: () => <McpStory which="all" filled mode="hover" /> };
export const McpFocus: Story = { render: () => <McpStory which="all" filled mode="focus" /> };
export const McpDateOpen: Story = { render: () => <McpStory which="date" filled open="date" /> };
export const McpWhenOpen: Story = { render: () => <McpStory which="when" filled open="when" /> };
export const McpEmpty: Story = { render: () => <McpStory which="all" filled={false} /> };
export const McpInvalid: Story = { render: () => <McpStory which="date" filled={false} invalid /> };
