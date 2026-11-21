import type { Meta, StoryObj } from '@storybook/react-vite';
import { V5Main } from './v5Main';

const meta = { title: 'Chat' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** The chat window of design v5: two agents, a hand-over, a table, links, a result chip and one running line, with Details beside it. */
/** `__id` keeps the story at the id the pictures are taken from: Storybook would split the digit (`v-5-main`). */
export const v5Main: Story = { name: 'v5-main', parameters: { __id: 'chat--v5-main' }, render: () => <V5Main /> };
