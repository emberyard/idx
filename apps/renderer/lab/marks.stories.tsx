import type { Meta, StoryObj } from '@storybook/react-vite';
import { Segmented } from '../src/ui';

const meta = { title: 'Marks' } satisfies Meta;
export default meta;
type Story = StoryObj;

/** The selected segment, where a border replaced an inset bar. */
export const SelectedMarks: Story = {
  render: () => (
    <div className="flex items-start gap-8 bg-background p-8 text-foreground">
      <Segmented label="Theme" value="dark" onValueChange={() => undefined} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
    </div>
  ),
};
