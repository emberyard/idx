// IDX-674: Expo configures Metro for the pnpm workspace by itself (SDK 52+, docs.expo.dev/guides/monorepos, read 31 Oct 2026).
// Two additions for IDX's own packages: the `@idx/source` export condition (their TypeScript sources, like Vite and Vitest
// use), and NodeNext-style `./x.js` imports inside them resolving to the `.ts` file next to it.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const workspace = path.resolve(__dirname, '../..');
config.resolver.unstable_conditionNames = ['@idx/source', ...(config.resolver.unstable_conditionNames ?? ['require', 'default'])];

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  const fromIdx = context.originModulePath.startsWith(path.join(workspace, 'packages') + path.sep);
  if (fromIdx && moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    try {
      return resolve(context, `${moduleName.slice(0, -3)}.ts`, platform);
    } catch {
      /* a real .js file: fall through */
    }
  }
  return resolve(context, moduleName, platform);
};

// ticket 1904: a module runs when its first use is reached, not all of them before the first frame (Expo's default is off). Not part of the native fingerprint.
const transformOptions = config.transformer.getTransformOptions;
config.transformer.getTransformOptions = async (...args) => {
  const o = await transformOptions(...args);
  return { ...o, transform: { ...o.transform, inlineRequires: true } };
};

module.exports = config;
