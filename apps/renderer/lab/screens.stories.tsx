import type { Meta, StoryObj } from '@storybook/react-vite';
import { LabScreen, type LabScene } from './screen';

const meta = { title: 'Screens' } satisfies Meta;
export default meta;
type Story = StoryObj;

const scene = (name: LabScene): Story => ({ render: () => <LabScreen scene={name} /> });

export const NewChat: Story = scene('new-chat');
export const HomeNew: Story = scene('home-new');
export const DraftInProject: Story = scene('draft-project');
export const ChatWithAnswer: Story = scene('answer');
export const WorkSteps: Story = scene('work');
export const ApprovalSafe: Story = scene('approval-safe');
export const ApprovalCaution: Story = scene('approval-caution');
export const ApprovalSerious: Story = scene('approval-serious');
export const Inbox: Story = scene('inbox');
export const ProjectsRows: Story = scene('projects-rows');
export const ProjectsTiles: Story = scene('projects-tiles');
export const ProjectsEmpty: Story = scene('projects-empty');
export const ProjectsMany: Story = scene('projects-many');
export const Archived: Story = scene('archived');
export const ActivityToday: Story = scene('activity-today');
export const ActivityWeek: Story = scene('activity-week');
export const ActivityMonth: Story = scene('activity-month');
export const ActivityCustom: Story = scene('activity-custom');
export const ActivityEmpty: Story = scene('activity-empty');
export const ActivityHeavy: Story = scene('activity-heavy');
export const SearchResults: Story = scene('search');
export const CommandPalette: Story = scene('palette');
export const Guide: Story = scene('guide');
export const WhatsNew: Story = scene('whats-new');
export const Settings: Story = scene('settings');
export const Appearance: Story = scene('appearance');
export const Sidebar: Story = scene('sidebar');
export const ModelMenu: Story = scene('model');
export const UsagePopover: Story = scene('usage');
export const BypassNotice: Story = scene('bypass');
