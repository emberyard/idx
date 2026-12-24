import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { installPreloadMock } from './preloadMock';
import { resetRestoreMemoryForTests } from '../store/restoreMemory';
import { resetFoldMemoryForTests } from '../store/foldMemory';
import { resetDetailsMemoryForTests } from '../details/detailsMemory';
import { useAgentsMemory, useWorkOpen } from '../agentruns/agentsMemory';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { SETTLE_RULE } from '../sidebar/settled';
import { IDLE_RULE, useIdleRuns } from '../store/idleHide';
import { resetNest } from '../sidebar/nest';
import { useInstalledEditors } from '../lib/editor';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { setCalmForTest } from '../store/calmScreen';
import { setWorkColumnForTest } from '../work/columnOn';
import { resetPending } from '../approval/pending';
import { resetFrontMemoryForTests } from '../panel/reportsModel';

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;
if (typeof CSS === 'undefined' || typeof CSS.escape !== 'function') {
  const css = (typeof CSS === 'undefined' ? {} : CSS) as { escape: (value: string) => string };
  css.escape = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
  Object.assign(globalThis, { CSS: css });
}
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

beforeEach(() => {
  // ticket 1264: fixtures use one fixed old time, so every chat would be settled; the Settled tests switch the rule on themselves.
  SETTLE_RULE.on = false;
  // IDX-1571: fixtures use one fixed old time, so every chat would be idle; the idle and quiet tests switch the rule on themselves.
  IDLE_RULE.on = false;
  useIdleRuns.setState({ busy: null });
  // ticket 1877: most fixtures describe the screen with Calmer screen Off; the tests of the calmer screen switch it On themselves.
  setCalmForTest(false);
  setWorkColumnForTest(false); // ticket 1903: the same for the work column
  localStorage.clear();
  resetFrontMemoryForTests();
  resetRestoreMemoryForTests();
  resetFoldMemoryForTests();
  resetDetailsMemoryForTests();
  useAgentsMemory.setState({ byChat: {} });
  useWorkOpen.setState({ byChat: {} });
  installPreloadMock();
});
afterEach(() => {
  cleanup();
  resetPending();
  resetNest();
  usePrefs.setState(DEFAULT_PREFS);
  useInstalledEditors.setState({ list: null, loading: false });
  useClaudeDefaults.setState({ defaults: null });
  document.documentElement.removeAttribute('data-theme');
});
