import type { Meta, StoryObj } from '@storybook/react-vite';
import { LabScreen, type LabScene } from './screen';

const meta = { title: 'Screens' } satisfies Meta;
export default meta;
type Story = StoryObj;

const scene = (name: LabScene): Story => ({ render: () => <LabScreen scene={name} /> });

export const NewChat: Story = scene('new-chat');
export const ChatWithAnswer: Story = scene('answer');
export const WorkSteps: Story = scene('work');
export const ApprovalSafe: Story = scene('approval-safe');
export const ApprovalCaution: Story = scene('approval-caution');
export const ApprovalSerious: Story = scene('approval-serious');
export const Settings: Story = scene('settings');
export const Appearance: Story = scene('appearance');
export const Sidebar: Story = scene('sidebar');
export const ModelMenu: Story = scene('model');
export const UsagePopover: Story = scene('usage');
export const BypassNotice: Story = scene('bypass');
export const NoCli: Story = scene('no-cli');
export const SignIn: Story = scene('sign-in');
export const CliCrashed: Story = scene('cli-crashed');
export const Reconnecting: Story = scene('reconnecting');
export const UpdateAvailable: Story = scene('update-available');
export const UpdateDownloading: Story = scene('update-downloading');
export const UpdateFailed: Story = scene('update-failed');
export const PermissionsDrift: Story = scene('permissions-drift');
export const RateLimit: Story = scene('rate-limit');
export const Offline: Story = scene('offline');
export const Recovered: Story = scene('recovered');
export const Empty: Story = scene('empty');
