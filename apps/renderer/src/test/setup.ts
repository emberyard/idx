import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { installPreloadMock } from './preloadMock';
import { resetRestoreMemoryForTests } from '../store/restoreMemory';
import { resetFoldMemoryForTests } from '../store/foldMemory';
import { resetDetailsMemoryForTests } from '../details/detailsMemory';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { useInstalledEditors } from '../lib/editor';
import { useClaudeDefaults } from '../store/claudeDefaults';

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

beforeEach(() => {
  localStorage.clear();
  resetRestoreMemoryForTests();
  resetFoldMemoryForTests();
  resetDetailsMemoryForTests();
  installPreloadMock();
});
afterEach(() => {
  cleanup();
  usePrefs.setState(DEFAULT_PREFS);
  useInstalledEditors.setState({ list: null, loading: false });
  useClaudeDefaults.setState({ defaults: null });
  document.documentElement.removeAttribute('data-theme');
});
