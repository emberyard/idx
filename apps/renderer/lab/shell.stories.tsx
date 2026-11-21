import type { Meta, StoryObj } from '@storybook/react-vite';
import { V5Left as Window } from './v5Left';

const meta = { title: 'Shell' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** The left side of the window: sidebar, footer, the bell open with two requests, and the status strip. */
export const v5Left: Story = { name: 'v5-left', render: () => <Window /> };
/** The same window with the bell closed. */
export const v5LeftClosed: Story = { name: 'v5-left-closed', render: () => <Window bell={false} /> };
