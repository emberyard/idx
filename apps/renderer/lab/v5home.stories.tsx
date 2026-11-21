import type { Meta, StoryObj } from '@storybook/react-vite';
import { V5Home } from './v5Home';

const meta = { title: 'Home' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** New chat (design v5, main area): the strip, the box, the model chip, and Recent in every state. `__id` keeps the ids the pictures are taken from. */
export const home2: Story = { name: 'home2', parameters: { __id: 'home--home2' }, render: () => <V5Home scene="home" /> };
/** A chat with its box at the foot, idle: the recap card and the run-without-asking line. */
export const chat2: Story = { name: 'chat2', parameters: { __id: 'home--chat2' }, render: () => <V5Home scene="chat" /> };
/** The same chat while a turn runs: one running line, the steps folded. */
export const chat2Running: Story = { name: 'chat2-running', parameters: { __id: 'home--chat2-running' }, render: () => <V5Home scene="chat-running" /> };
