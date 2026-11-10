// Ticket 1175 (polish P0): a component gallery mounted into a LIVE scratch IDX page, built from the REAL ui components, one row per kind and one cell
// per state. Used by hover-shift.mjs (geometry + token assertions) and for screenshots (2560x1440 at device scale 2, light and dark).
//   const { mountGallery, forceState, unmountGallery, KINDS, STATES } = await import('./lib-gallery.mjs');
// C is the CDP renderer client from lib.mjs (`rendererFor`). Everything resolves from IDX_WT (default: this repo), so a base worktree works too.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.env.IDX_WT ?? fileURLToPath(new URL('../..', import.meta.url)));
const SRC = join(ROOT, 'apps/renderer/src');

export const STATES = ['rest', 'hover', 'pressed', 'focus', 'selected', 'disabled', 'loading'];
const FORCE = { hover: ['hover'], pressed: ['hover', 'active'], focus: ['focus', 'focus-visible'] };
const G = (k, s) => `[data-gallery-kind="${k}"][data-gallery-state="${s}"]`;

/**
 * One entry per kind. `states`: the cells this kind has. Selectors are relative to the cell wrapper:
 *  hover/press = the element that takes :hover / :active, focus = the element that takes focus, ring = the element that DRAWS the focus ring,
 *  fill = the element whose background is asserted (null = none), fillless = it has no fill at rest so hover/pressed/selected must equal the overlay tokens.
 */
const btn = 'button[data-g]';
const buttonKinds = {};
for (const v of ['primary', 'outline', 'ghost', 'ghost-muted', 'secondary', 'destructive']) {
  for (const s of ['md', 'sm']) {
    buttonKinds[`Button ${v} ${s}`] = { states: STATES, hover: btn, focus: btn, ring: btn, fill: btn, fillless: v === 'ghost' || v === 'ghost-muted', layered: v === 'outline' || v === 'secondary' };
  }
}
export const KINDS = {
  ...buttonKinds,
  'IconButton md': { states: STATES, hover: btn, focus: btn, ring: btn, fill: btn, fillless: true },
  'IconButton sm': { states: STATES, hover: btn, focus: btn, ring: btn, fill: btn, fillless: true },
  'IconButton xs': { states: STATES, hover: btn, focus: btn, ring: btn, fill: btn, fillless: true },
  'IconButton round': { states: STATES, hover: btn, focus: btn, ring: btn, fill: btn, fillless: true },
  'Input md': { states: ['rest', 'hover', 'focus', 'disabled'], hover: 'input', focus: 'input', ring: 'input' },
  'Input sm': { states: ['rest', 'hover', 'focus', 'disabled'], hover: 'input', focus: 'input', ring: 'input' },
  Check: { states: ['rest', 'hover', 'focus', 'selected', 'disabled'], hover: '[data-check]', focus: 'input', ring: '[data-check]' },
  Switch: { states: ['rest', 'hover', 'focus', 'selected', 'disabled'], hover: '[data-switch]', focus: 'input', ring: '[data-switch] > span:first-of-type' },
  Segmented: { states: ['rest', 'hover', 'focus', 'selected'], hover: '[role=radio]:nth-of-type(2)', hoverSelected: '[role=radio][aria-checked=true]', focus: '[role=radio]:nth-of-type(1)', ring: '[role=radio]:nth-of-type(1)', fill: '[role=radio]:nth-of-type(2)', fillSelected: '[role=radio][aria-checked=true]', fillless: true },
  'List row': { states: ['rest', 'hover', 'focus', 'disabled'], hover: '[data-fold-head] button', focus: '[data-fold-head] button', ring: '[data-fold-head] button' },
  'Listbox option': { states: ['rest', 'hover', 'selected', 'disabled'], hover: '[role=option]:nth-of-type(1)', fillSelected: '[role=option][aria-selected=true]', noRing: true },
  'Kbd md': { states: ['rest'] },
  'Kbd sm': { states: ['rest'] },
  EmptyState: { states: ['rest'] },
  DialogFooter: { states: ['rest'] },
  Loader: { states: ['rest'] },
};
/** The CSS selector of a kind's piece in one state's cell. */
export const cellSel = (kind, state, rel = '') => `${G(kind, state)}${rel ? ` ${rel}` : ''}`;

// ---- the bundle -------------------------------------------------------------------------------------------------------------------------
function hashDir(h, dir) {
  if (!existsSync(dir)) return;
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== 'node_modules' && n !== 'dist') hashDir(h, p); } else if (/\.(tsx?|css)$/.test(n) && !/\.test\./.test(n)) h.update(p.slice(ROOT.length)).update(readFileSync(p));
  }
}

function entrySource() {
  const has = (n) => existsSync(join(SRC, 'ui', `${n}.tsx`));
  const ui = (n) => join(SRC, 'ui', n);
  return `
import { createElement as h, Fragment, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Plus, Inbox, ChevronRight } from 'lucide-react';
import { Button, IconButton } from ${JSON.stringify(ui('Button'))};
import { Input } from ${JSON.stringify(ui('Input'))};
import { Check } from ${JSON.stringify(ui('Check'))};
import { Switch } from ${JSON.stringify(ui('Switch'))};
import { Segmented } from ${JSON.stringify(ui('Segmented'))};
import { Kbd } from ${JSON.stringify(ui('Kbd'))};
import { Listbox } from ${JSON.stringify(ui('Listbox'))};
import { EmptyState } from ${JSON.stringify(ui('EmptyState'))};
import { Fold } from ${JSON.stringify(ui('Fold'))};
import { Loader } from ${JSON.stringify(ui('Loader'))};
${has('DialogFooter') ? `import { DialogFooter } from ${JSON.stringify(ui('DialogFooter'))};` : 'const DialogFooter = null;'}
const STATES = ${JSON.stringify(STATES)};
const KINDS = ${JSON.stringify(Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.states])))};
const none = () => {};
const sel = (s) => s === 'selected';
const dis = (s) => s === 'disabled';
const nb = () => h('span', { 'data-g': 'nb', style: { display: 'inline-block', width: 12, height: 12, borderRadius: 2, background: 'currentColor', opacity: 0.25 } });

function control(kind, state) {
  let m;
  if ((m = /^Button (\\S+) (md|sm)$/.exec(kind))) {
    return h(Button, { 'data-g': 1, variant: m[1], size: m[2], disabled: dis(state), loading: state === 'loading', 'aria-pressed': sel(state) ? true : undefined }, h(Plus, { 'aria-hidden': true }), 'Button');
  }
  if ((m = /^IconButton (\\S+)$/.exec(kind))) {
    const round = m[1] === 'round';
    return h(IconButton, { 'data-g': 1, label: 'Add', size: round ? 'md' : m[1], shape: round ? 'round' : 'square', disabled: dis(state), loading: state === 'loading', 'aria-pressed': sel(state) ? true : undefined }, h(Plus, { 'aria-hidden': true }));
  }
  if (kind === 'Input md' || kind === 'Input sm') return h('span', { style: { width: 150, display: 'inline-flex' } }, h(Input, { 'data-g': 1, 'aria-label': 'Search', placeholder: 'Search', size: kind.endsWith('sm') ? 'sm' : 'md', disabled: dis(state) }));
  if (kind === 'Check') return h(Check, { 'data-g': 1, 'aria-label': 'Check', defaultChecked: sel(state), disabled: dis(state) });
  if (kind === 'Switch') return h(Switch, { 'data-g': 1, 'aria-label': 'Switch', defaultChecked: sel(state), disabled: dis(state) });
  if (kind === 'Segmented') return h(Segmented, { label: 'Mode', options: [{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }, { value: 'c', label: 'Three' }], value: sel(state) ? 'a' : null, onValueChange: none });
  if (kind === 'List row') return h('span', { style: { width: 170, display: 'inline-flex' } }, h(Fold, { id: 'g-' + state, label: 'Worked for 1m 34s', disabled: dis(state) }, 'x'));
  if (kind === 'Listbox option') return h('span', { style: { width: 170, display: 'inline-flex' } }, h(Listbox, { id: 'g-lb-' + state, label: 'Files', className: 'w-full', activeId: sel(state) ? 'a' : null, onActiveChange: none, onSelect: none, emptyText: 'none', options: [{ id: 'a', label: 'Alpha', disabled: dis(state) }, { id: 'b', label: 'Beta' }] }));
  if (kind === 'Kbd md') return h(Kbd, { keys: 'mod+k' });
  if (kind === 'Kbd sm') return h(Kbd, { keys: 'mod+k', size: 'sm' });
  if (kind === 'EmptyState') return h('span', { style: { width: 260, display: 'inline-flex' } }, h(EmptyState, { icon: Inbox, title: 'Nothing here yet', description: 'New items show up as they arrive.', compact: true }));
  if (kind === 'DialogFooter') return DialogFooter ? h('span', { style: { width: 260, display: 'inline-flex' } }, h(DialogFooter, { className: 'w-full' }, h(Button, { variant: 'outline', size: 'sm' }, 'Cancel'), h(Button, { size: 'sm' }, 'Save'))) : h('span', { style: { opacity: 0.5 } }, 'DialogFooter not in this tree');
  if (kind === 'Loader') return h('span', { style: { display: 'inline-flex', gap: 12 } }, h(Loader), h(Loader, { still: true }), h(Loader, { quiet: true }));
  return null;
}

function Gallery() {
  const th = { position: 'sticky', top: 0, zIndex: 1, background: 'var(--idx-background)', padding: '6px 12px', textAlign: 'left', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--idx-muted-foreground)', borderBottom: '1px solid var(--idx-border)' };
  const td = { padding: '4px 12px', borderBottom: '1px solid var(--idx-border)', verticalAlign: 'middle' };
  return h('table', { style: { borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' } },
    h('thead', null, h('tr', null, h('th', { style: { ...th, width: 190 } }, 'kind'), STATES.map((s) => h('th', { key: s, style: th }, s)))),
    h('tbody', null, Object.keys(KINDS).map((k) => h('tr', { key: k },
      h('th', { scope: 'row', style: { ...td, textAlign: 'left', fontWeight: 500, fontSize: 12, color: 'var(--idx-foreground)' } }, k),
      STATES.map((s) => KINDS[k].includes(s)
        ? h('td', { key: s, style: td, 'data-gallery-kind': k, 'data-gallery-state': s }, h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } }, control(k, s), nb()))
        : h('td', { key: s, style: { ...td, color: 'var(--idx-subtle-foreground)', fontSize: 11 } }, '-'))))));
}

let root = null; let host = null;
window.__idxGallery = {
  mount() {
    host = document.createElement('div');
    host.id = 'idx-gallery';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:auto;background:var(--idx-background);color:var(--idx-foreground);font:inherit;padding:8px 16px;box-sizing:border-box';
    document.body.appendChild(host);
    root = createRoot(host);
    root.render(h(Gallery));
  },
  unmount() { root?.unmount(); host?.remove(); root = null; host = null; },
};
`;
}

/** Find esbuild the way vite does: from the renderer's own dependency tree, so no new dependency is needed. */
async function loadEsbuild() {
  const req = createRequire(join(ROOT, 'apps/renderer/package.json'));
  const fromVite = createRequire(req.resolve('vite'));
  return import(fromVite.resolve('esbuild'));
}

export async function bundle() {
  const h = createHash('sha256');
  hashDir(h, join(SRC, 'ui')); hashDir(h, join(SRC, 'lib')); hashDir(h, join(SRC, 'store')); hashDir(h, join(ROOT, 'packages/tokens/src'));
  const source = entrySource();
  h.update(source).update('opts-v2'); // bump when the esbuild options below change
  const dir = join(tmpdir(), 'idx-gallery-cache');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${h.digest('hex').slice(0, 20)}.js`);
  if (existsSync(out)) return { file: out, cached: true };
  const esbuild = await loadEsbuild();
  const res = await esbuild.build({
    stdin: { contents: source, resolveDir: join(SRC, 'ui'), loader: 'tsx', sourcefile: 'gallery-entry.tsx' },
    bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', jsx: 'automatic', minify: false, logLevel: 'error',
    conditions: ['@idx/source', 'browser', 'import'], define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': '__idxNoGlob' }, // vite-only globs (changelog fragments) are not part of a component
    banner: { js: 'var __idxNoGlob = () => ({});' },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  });
  writeFileSync(out, res.outputFiles[0].text);
  return { file: out, cached: false };
}

// ---- CDP --------------------------------------------------------------------------------------------------------------------------------
/** Force :hover / :active / :focus / :focus-visible on the first element matching `selector`. `[]` clears. */
export async function forceState(C, selector, states) {
  const ok = new Set(['hover', 'active', 'focus', 'focus-visible']);
  for (const s of states) if (!ok.has(s)) throw new Error(`forceState: unknown state ${s}`);
  await C.send('DOM.enable'); await C.send('CSS.enable');
  const { root } = await C.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await C.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`forceState: nothing matches ${selector}`);
  await C.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states });
  return nodeId;
}

/** Cell states forced by name: hover -> hover, pressed -> hover+active, focus -> focus+focus-visible. */
export const statesFor = (state) => FORCE[state] ?? [];

/**
 * Build (once, cached by content hash), inject and render the gallery. opts.apply (default true): hold hover / pressed / focus on the cells that name them,
 * so a screenshot shows every state at once. opts.transitions (default false): leave CSS transitions on (off, a forced state is final at once).
 * Returns { bundle, rows, cells }.
 */
export async function mountGallery(C, opts = {}) {
  const b = await bundle();
  await C.eval(`document.getElementById('idx-gallery')?.remove(); 0`);
  if (!opts.transitions) await C.eval(`(() => { if (!document.getElementById('idx-gallery-style')) { const s = document.createElement('style'); s.id = 'idx-gallery-style'; s.textContent = '#idx-gallery *, #idx-gallery *::before, #idx-gallery *::after { transition: none !important; animation-play-state: paused !important; }'; document.head.appendChild(s); } return 0; })()`);
  await C.eval(readFileSync(b.file, 'utf8'));
  await C.eval('window.__idxGallery.mount(); 0');
  await C.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const cells = await C.eval(`document.querySelectorAll('#idx-gallery [data-gallery-kind]').length`);
  if (!cells) throw new Error('gallery mounted no cells');
  if (opts.apply !== false) {
    // one DOM.getDocument for all cells: a second getDocument drops the pseudo-states forced before it
    await C.send('DOM.enable'); await C.send('CSS.enable');
    const { root } = await C.send('DOM.getDocument', { depth: 0 });
    for (const [kind, k] of Object.entries(KINDS)) {
      for (const state of k.states) {
        if (state !== 'hover' && state !== 'pressed' && state !== 'focus') continue;
        const rel = state === 'focus' ? k.focus : k.hover;
        if (!rel) continue;
        const { nodeId } = await C.send('DOM.querySelector', { nodeId: root.nodeId, selector: cellSel(kind, state, rel) });
        if (nodeId) await C.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: FORCE[state] });
      }
    }
  }
  return { bundle: b, rows: Object.keys(KINDS).length, cells };
}

export async function unmountGallery(C) {
  await C.eval(`window.__idxGallery?.unmount(); document.getElementById('idx-gallery-style')?.remove(); 0`).catch(() => {});
}
