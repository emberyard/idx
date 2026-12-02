import type { Meta, StoryObj } from '@storybook/react-vite';
import { StepRowsScene } from './stepRows';

const meta = { title: 'Screens/Step rows' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** ticket 1599: step rows of one reply: marks, plain names, What ran / Result / Last lines, a helper's commands folded into one line. */
export const Rows: Story = { name: 'rows', parameters: { __id: 'screens-step-rows--rows' }, render: () => <StepRowsScene scene="rows" /> };
/** ticket 1599: the one status line above the message box, with a helper and two background jobs running. */
export const Line: Story = { name: 'status-line', parameters: { __id: 'screens-step-rows--status-line' }, render: () => <StepRowsScene scene="line" /> };
