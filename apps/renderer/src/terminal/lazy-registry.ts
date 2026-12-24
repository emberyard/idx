import type { TerminalRegistry } from './terminal-registry.js';
import type { HostClient } from './transport.js';
import type { DefaultRegistryOptions } from './default-registry.js';

/**
 * Subsystem E's registry (`createDefaultRegistry`) behind a dynamic import, so xterm and its
 * addons load on the first terminal mount instead of in the app's main chunk. It forwards the
 * registry's public contract unchanged; geometry still goes only through the real registry's
 * `fitAndSync` (PTY-resize invariant).
 */
export function createLazyRegistry(client: HostClient, opts: DefaultRegistryOptions = {}): TerminalRegistry {
  let real: TerminalRegistry | null = null;
  let loading: Promise<TerminalRegistry> | null = null;
  const load = (): Promise<TerminalRegistry> => {
    loading ??= import('./default-registry.js').then((m) => (real = m.createDefaultRegistry(client, opts)));
    return loading;
  };
  const lazy: Pick<TerminalRegistry, 'has' | 'attach' | 'detach' | 'fitAndSync' | 'applyAppearance' | 'dispose' | 'rerun' | 'inspect' | 'redraw' | 'redrawVisible' | 'recover' | 'recoverVisible' | 'front' | 'hasSelection' | 'selectAll' | 'readText' | 'mouseCaptured' | 'focus' | 'find' | 'clearFind' | 'onFindResults' | 'onOutput' | 'onExit' | 'onViewport' | 'scrollToBottom' | 'clear' | 'paste' | 'restyle' | 'whenReady' | 'sendShell' | 'onReopen' | 'onGone' | 'invalidate' | 'exited'> = {
    has: (id) => real?.has(id) ?? false,
    exited: (id) => real?.exited(id) ?? false,
    attach: async (container, p) => (await load()).attach(container, p),
    // Before the module loads nothing is mounted, so there is nothing to detach, size or restyle.
    detach: (id, lease) => real?.detach(id, lease),
    fitAndSync: (id) => real?.fitAndSync(id),
    applyAppearance: (a) => real?.applyAppearance(a),
    // A tab closed before any terminal mounted still has a PTY / saved output on the host: load, then close it.
    dispose: (id) => { if (real) real.dispose(id); else void load().then((r) => r.dispose(id)) },
    redraw: (id) => real?.redraw(id) ?? false,
    redrawVisible: () => real?.redrawVisible() ?? 0,
    recover: (id, reason, rebuild) => real?.recover(id, reason, rebuild) ?? false,
    recoverVisible: (reason, rebuild) => real?.recoverVisible(reason, rebuild) ?? 0,
    inspect: (id) => real?.inspect(id) ?? null,
    // ticket 304: copy. Nothing is mounted before the module loads, so there is nothing to read.
    front: () => real?.front() ?? null,
    hasSelection: (id) => real?.hasSelection(id) ?? false,
    mouseCaptured: (id) => real?.mouseCaptured(id) ?? false,
    selectAll: (id) => real?.selectAll(id) ?? false,
    readText: async (id, scope, o) => (real ? real.readText(id, scope, o) : null),
    // ticket 315: find. Nothing is mounted before the module loads, so there is nothing to search.
    focus: (id) => real?.focus(id),
    find: (id, q, o, dir) => real?.find(id, q, o, dir) ?? false,
    clearFind: (id) => real?.clearFind(id),
    onFindResults: (id, cb) => real?.onFindResults(id, cb) ?? (() => {}),
    onOutput: (id, cb) => real?.onOutput(id, cb) ?? (() => {}),
    onExit: (id, cb) => real?.onExit(id, cb) ?? (() => {}),
    // ticket 1862: subscribed after `attach`, so the module is loaded.
    onReopen: (id, cb) => real?.onReopen(id, cb) ?? (() => {}),
    onGone: (id, cb) => real?.onGone(id, cb) ?? (() => {}),
    invalidate: (id) => real?.invalidate(id),
    onViewport: (id, cb) => real?.onViewport(id, cb) ?? (() => {}),
    scrollToBottom: (id) => real?.scrollToBottom(id),
    restyle: () => real?.restyle(),
    paste: (id, t) => real?.paste(id, t),
    // ticket 541: Run / Paste from a chat's shell block. Nothing is mounted before the module loads, so there is nothing to send to.
    whenReady: async (id, ms) => (await load()).whenReady(id, ms),
    sendShell: (id, text, run) => real?.sendShell(id, text, run) ?? 'no-shell',
    clear: (id) => real?.clear(id) ?? false,
    rerun: async (id, again) => { await (await load()).rerun(id, again) },
  };
  return lazy as TerminalRegistry;
}
