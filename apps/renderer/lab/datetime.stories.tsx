import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { DateTime, Field } from '../src/ui';

/**
 * The date-time field. Hover and focus are real pointer and keyboard states: the node is marked
 * `data-force` and the picture script hovers or focuses the text field (it is the first input).
 */
const NOW = new Date(2026, 10, 13, 14, 41);
const VALUE = '2026-11-13T14:41';

function Hold({ mode, children }: { mode: 'default' | 'hover' | 'focus'; children: ReactNode }) {
  const force = mode === 'hover' ? 'hover' : mode === 'focus' ? 'focus-visible' : undefined;
  if (mode === 'focus') document.documentElement.setAttribute('data-focus-kbd', '');
  return <div data-force={force} className="flex w-72 flex-col items-start gap-3 bg-background p-6 text-foreground">{children}</div>;
}

function Closed({ hold, ...props }: { hold: 'default' | 'hover' | 'focus' } & Partial<Parameters<typeof DateTime>[0]>) {
  return (
    <Hold mode={hold}>
      <span className="type-ui text-foreground">When</span>
      <DateTime label="When" locale="en-GB" now={NOW} value={VALUE} onValueChange={() => {}} {...props} />
    </Hold>
  );
}

function InField(props: Partial<Parameters<typeof DateTime>[0]> & { error?: string }) {
  const { error, ...rest } = props;
  return (
    <Hold mode="default">
      <Field label="When" {...(error ? { error } : {})}>
        {(c) => <DateTime {...c} label="When" locale="en-GB" now={NOW} value={VALUE} onValueChange={() => {}} {...rest} />}
      </Field>
    </Hold>
  );
}

const meta = { title: 'Kit/DateTime' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const ClosedField: Story = { render: () => <InField /> };
export const Hover: Story = { render: () => <Closed hold="hover" /> };
export const Focus: Story = { render: () => <Closed hold="focus" /> };
export const Open: Story = { render: () => <InField defaultOpen /> };
export const Quick: Story = { render: () => <InField quick defaultOpen /> };
export const DateOnly: Story = { render: () => <InField mode="date" value="2026-11-13" defaultOpen /> };
export const Bounds: Story = { render: () => <InField value="2026-11-14T09:00" min="2026-11-13T18:00" max="2026-11-20T09:00" defaultOpen /> };
export const Disabled: Story = { render: () => <InField disabled /> };
export const Invalid: Story = { render: () => <InField invalid error="Choose a time inside the range." /> };
export const Empty: Story = { render: () => <InField value="" placeholder="Date and time" /> };
