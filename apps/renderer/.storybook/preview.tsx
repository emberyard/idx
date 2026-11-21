import type { Decorator, Preview } from '@storybook/react-vite';
import { RENDERER } from '#config';
import type { ReactNode } from 'react';
import '../src/styles.css';
// Design v4 study (lab only): three candidate directions behind the Direction toolbar; the app never loads these files.
import '@idx/tokens/directions.css';
import '../lab/directions.css';

/** The toolbar writes the same attribute and storage key the app uses (`data-theme`, `RENDERER.storage.theme`). */
const theme: Decorator = (Story, ctx) => {
  const name = ctx.globals.theme === 'light' ? 'light' : 'dark';
  const root = document.documentElement;
  root.dataset.theme = name;
  const direction = ctx.globals.direction;
  if (direction === 'a' || direction === 'b' || direction === 'c') root.dataset.direction = direction; else delete root.dataset.direction;
  localStorage.setItem(RENDERER.storage.theme, name);
  const screen = ctx.title.startsWith('Screens');
  return (
    <div style={screen ? { height: '100vh', minHeight: '100vh' } : { padding: 24 }}>
      <Story />
    </div>
  );
};

const preview: Preview = {
  initialGlobals: { theme: 'dark', direction: 'base' },
  globalTypes: {
    theme: {
      description: 'Colour scheme, using the app tokens',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: [
          { value: 'dark', title: 'Dark' },
          { value: 'light', title: 'Light' },
        ],
        dynamicTitle: true,
      },
    },
    direction: {
      description: 'Design v4 study: candidate visual direction (lab only)',
      toolbar: {
        title: 'Direction',
        icon: 'paintbrush',
        items: [
          { value: 'base', title: 'Today' },
          { value: 'a', title: 'A Graphite' },
          { value: 'b', title: 'B Layered' },
          { value: 'c', title: 'C Slate' },
        ],
        dynamicTitle: true,
      },
    },
  },
  decorators: [theme],
  parameters: {
    layout: 'fullscreen',
    backgrounds: { disable: true },
  },
};

export default preview;

export function Frame({ children }: { children: ReactNode }) {
  return <div className="flex flex-col items-start gap-3 bg-background text-foreground">{children}</div>;
}
