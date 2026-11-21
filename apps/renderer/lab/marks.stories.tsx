import type { Meta, StoryObj } from '@storybook/react-vite';
import type { BrowserTab } from '../src/host/preload';
import { BrowserSideTabs } from '../src/panel/BrowserSideTabs';
import { Segmented } from '../src/ui';

const meta = { title: 'Marks' } satisfies Meta;
export default meta;
type Story = StoryObj;

const tab = (over: Partial<BrowserTab>): BrowserTab => ({
  id: 't1', url: 'http://localhost:3000/', title: 'Dev', active: false, isLoading: false, canGoBack: false, canGoForward: false,
  favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null, errors: 0, warnings: 0, find: null, poppedWindowId: null, error: null, loadedAt: null,
  ...over,
});

/** Selected segment and the selected browser tab, the two places a border replaced an inset bar. */
export const SelectedMarks: Story = {
  render: () => (
    <div className="flex items-start gap-8 bg-background p-8 text-foreground">
      <Segmented label="Theme" value="dark" onValueChange={() => undefined} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
      <BrowserSideTabs
        tabs={[tab({ id: 'notes', title: 'Notes', url: 'http://localhost:3000/notes', active: false }), tab({ id: 'app', title: 'App', url: 'http://localhost:5173/', active: true })]}
        onSelect={() => undefined} onClose={() => undefined} onMenu={() => undefined} onNew={() => undefined}
      />
    </div>
  ),
};
