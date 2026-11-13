import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, mergeConfig } from 'vite';

/**
 * Screen lab for the desktop renderer. Dev-only: the app build never loads this folder.
 * Port 6016 keeps the owner's preview on 5733 alone.
 * Aliases match apps/renderer/vite.config.ts. This file does not import that config:
 * Storybook evaluates main.ts from a sandbox that drops relative parent imports.
 */
function protocolAliases(): { find: RegExp; replacement: string }[] {
  const root = new URL('../../../packages/protocol/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as { exports: Record<string, { '@idx/source'?: string }> };
  return Object.entries(pkg.exports).flatMap(([key, exp]) => {
    const target = exp['@idx/source'];
    if (!target) return [];
    const replacement = fileURLToPath(new URL(target, root));
    const find = key === '.' ? /^@idx\/protocol$/ : new RegExp(`^@idx/protocol/${key.slice(2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    return [{ find, replacement }];
  });
}

const config: StorybookConfig = {
  stories: ['../lab/**/*.stories.tsx'],
  staticDirs: ['../lab/public'],
  addons: [{ name: '@storybook/addon-mcp', options: {} }],
  framework: { name: '@storybook/react-vite', options: {} },
  features: { componentsManifest: true },
  core: { disableTelemetry: true },
  viteFinal: async (storybook) => mergeConfig(storybook, {
    plugins: [tailwindcss()],
    resolve: {
      conditions: ['@idx/source', ...defaultClientConditions],
      alias: protocolAliases(),
    },
    server: { port: 6016, strictPort: true },
  }),
};

export default config;
