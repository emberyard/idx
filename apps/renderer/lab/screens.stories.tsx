import type { Meta, StoryObj } from '@storybook/react-vite';
import { LabScreen, type LabScene } from './screen';

const meta = { title: 'Screens' } satisfies Meta;
export default meta;
type Story = StoryObj;

const scene = (name: LabScene): Story => ({ render: () => <LabScreen scene={name} /> });

export const NewChat: Story = scene('new-chat');
export const ChatWithAnswer: Story = scene('answer');
export const WorkSteps: Story = scene('work');
export const Thread: Story = scene('thread');
export const ThreadRunning: Story = scene('thread-running');
export const ApprovalSafe: Story = scene('approval-safe');
export const ApprovalCaution: Story = scene('approval-caution');
export const ApprovalSerious: Story = scene('approval-serious');
export const ApprovalLong: Story = scene('approval-long');
export const InboxApproval: Story = scene('inbox-approval');
export const Settings: Story = scene('settings');
export const Appearance: Story = scene('appearance');
export const Sidebar: Story = scene('sidebar');
export const ModelMenu: Story = scene('model');
export const UsagePopover: Story = scene('usage');
export const BypassNotice: Story = scene('bypass');
export const HoldLong: Story = scene('hold-long');
export const HoldShort: Story = scene('hold-short');
export const LabsLimited: Story = scene('labs');
/** A running turn: round Stop (primary), square mark, the word on hover or focus. Send stays quiet. */
export const TurnEmpty: Story = scene('turn-empty');
export const QuietRow: Story = scene('quiet');
export const RemoveDialog: Story = scene('remove');
export const ChatOptions: Story = scene('chat-options');
export const ChatAge: Story = scene('age');
export const SnoozeTime: Story = scene('snooze');
export const QuestionChoices: Story = scene('question');
export const McpFields: Story = scene('mcp');
export const InboxLanding: Story = scene('inbox');
export const AllChats: Story = scene('all-chats');
export const AllChatsSaved: Story = scene('all-chats-saved');
export const SidebarHidden: Story = scene('sidebar-hidden');
export const ClaudeMissing: Story = scene('claude-missing');
export const PanelChanges: Story = scene('changes');
export const PanelChangesOneFile: Story = scene('changes-one');
export const PanelReports: Story = scene('reports');
export const PanelReportsEmpty: Story = scene('reports-empty');
export const PanelFilesCode: Story = scene('files-code');
export const PanelFilesNoPreview: Story = scene('files-binary');
