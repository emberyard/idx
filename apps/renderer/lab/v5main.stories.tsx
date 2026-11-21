import type { Meta, StoryObj } from '@storybook/react-vite';
import { V5Main } from './v5Main';

const meta = { title: 'Chat' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** The chat window of design v5: two agents, a hand-over, a table, links, a result chip and one running line, with Details beside it. */
/** `__id` keeps the story at the id the pictures are taken from: Storybook would split the digit (`v-5-main`). */
export const v5Main: Story = { name: 'v5-main', parameters: { __id: 'chat--v5-main' }, render: () => <V5Main /> };

/** The pane area of design v5: groups by kind, tiled by count (one to four), Details as a fixed column. */
export const v5Panes1: Story = { name: 'v5-panes-1', parameters: { __id: 'chat--v5-panes-1' }, render: () => <V5Main groups={['browser']} /> };
export const v5Panes2: Story = { name: 'v5-panes-2', parameters: { __id: 'chat--v5-panes-2' }, render: () => <V5Main groups={['browser', 'terminal']} /> };
export const v5Panes3: Story = { name: 'v5-panes-3', parameters: { __id: 'chat--v5-panes-3' }, render: () => <V5Main groups={['browser', 'terminal', 'diff']} /> };
export const v5Panes4: Story = { name: 'v5-panes-4', parameters: { __id: 'chat--v5-panes-4' }, render: () => <V5Main groups={['browser', 'terminal', 'diff', 'files']} /> };
export const v5DetailsOnly: Story = { name: 'v5-details-only', parameters: { __id: 'chat--v5-details-only' }, render: () => <V5Main /> };
