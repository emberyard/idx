import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConfirmAddProject, ConfirmBypass, ConfirmCustomModel, ConfirmHandoff, ConfirmRemove } from './overlays';

const meta = { title: 'Screens/Confirmations' } satisfies Meta;
export default meta;
type Story = StoryObj;

export const Bypass: Story = { render: () => <ConfirmBypass /> };
export const AddProject: Story = { render: () => <ConfirmAddProject /> };
export const CustomModel: Story = { render: () => <ConfirmCustomModel /> };
export const OpenInTerminal: Story = { render: () => <ConfirmHandoff /> };
export const RemoveProject: Story = { render: () => <ConfirmRemove /> };
