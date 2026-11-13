import { toast } from '../src/ui/Toast';
import type { LabScene } from './scenes';

const TOAST_MS = 120_000;
const GIVE_UP_MS = 8_000;

function click(sel: string): boolean {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return false;
  el.click();
  return true;
}

function context(sel: string): boolean {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.top + 8 }));
  return true;
}

const menu = (): boolean => document.querySelector('[role="menu"]') !== null;
const dialog = (): boolean => document.querySelector('[role="dialog"]') !== null;

/** A menu row whose text contains `needle`. Mode rows are checkboxes, so both roles count. */
function clickText(needle: string): boolean {
  const el = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].find((n) => n.getAttribute('aria-disabled') !== 'true' && (n.textContent ?? '').includes(needle));
  if (!el) return false;
  el.click();
  return true;
}

/** Click a toggle once. A later poll clicks again only after it has closed, so a remount does not leave it shut. */
function clickClosed(sel: string): void {
  const el = document.querySelector<HTMLElement>(sel);
  if (el && el.getAttribute('aria-expanded') !== 'true') el.click();
}

interface Step { phase: number }

/**
 * One poll. Returns true when the picture is ready.
 * `phase` remembers a click so a second poll does not toggle the menu shut.
 */
function advance(scene: LabScene, step: Step): boolean {
  if (document.body.innerText.includes('Starting')) return false;
  switch (scene) {
    case 'model':
      if (menu()) return true;
      if (step.phase === 0 && click('[data-picker="model"]')) step.phase = 1;
      return false;
    case 'usage':
      // The footer figure is the Usage bar while that lab is on (the strip returns null). Either panel counts.
      if (document.querySelector('[data-testid="usage-bar-panel"], [data-testid="usage-strip-panel"], [data-testid="plan-usage-panel"]')) return true;
      clickClosed('[data-testid="thin-usage-bar"] button, [data-testid="usage-strip"] button, [data-testid="plan-usage"]');
      return false;
    case 'changes-few':
    case 'changes-many':
    case 'changes-renamed':
      return document.querySelector('[data-testid="file-header"]') !== null;
    case 'changes-binary':
      return document.querySelector('[data-testid="note-binary"]') !== null;
    case 'changes-conflict':
      if (document.querySelector('[data-testid="revert-refused"]')) return true;
      if (step.phase === 0 && click('[data-testid="hunk-revert"]')) step.phase = 1;
      return false;
    case 'file-viewer':
      if (document.querySelector('[data-testid="file-view"]')) return true;
      if (step.phase === 0 && click('[data-path="README.md"]')) step.phase = 1;
      return false;
    case 'file-menu':
      if (menu()) return true;
      if (step.phase === 0 && context('[data-path="README.md"]')) step.phase = 1;
      return false;
    case 'terminal-tabs':
      return document.querySelector('[aria-label="Terminals"] [role="tab"]') !== null;
    case 'terminal-menu':
      if (menu()) return true;
      if (step.phase === 0 && context('[aria-label="Terminals"] [role="tab"]')) step.phase = 1;
      return false;
    case 'terminal-confirm':
      if (dialog()) return true;
      if (step.phase === 0 && click('[aria-label="Close Repo"]')) step.phase = 1;
      return false;
    case 'browser-tabs':
      return document.querySelector('[data-browser-tab]') !== null;
    case 'browser-dns':
    case 'browser-refused':
    case 'browser-timeout':
    case 'browser-offline':
    case 'browser-cert':
    case 'browser-not-found':
    case 'browser-blocked':
    case 'browser-unsupported':
    case 'browser-blank':
    case 'browser-other':
      return document.querySelector('[data-testid="browser-error"]') !== null;
    case 'browser-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[aria-label="More browser actions"]')) step.phase = 1;
      return false;
    case 'browser-tab-menu':
      if (menu()) return true;
      if (step.phase === 0 && context('[data-browser-tab]')) step.phase = 1;
      return false;
    case 'browser-address-menu':
      if (menu()) return true;
      if (step.phase === 0 && context('[aria-label="Address"]')) step.phase = 1;
      return false;
    case 'browser-dev-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[aria-label="Developer tools"], [aria-label^="Developer tools"]')) step.phase = 1;
      return false;
    case 'permissions':
      if (menu()) return true;
      if (step.phase === 0 && click('[data-picker="mode"]')) step.phase = 1;
      return false;
    case 'bypass-ask':
      if (document.querySelector('[data-bypass-mark]')) return true;
      if (step.phase === 0) {
        if (click('[data-picker="mode"]')) step.phase = 1;
      } else if (step.phase === 1 && clickText('Bypass')) step.phase = 2;
      return false;
    case 'panel-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[data-panel-menu]')) step.phase = 1;
      return false;
    case 'chat-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[aria-label="More chat actions"]')) step.phase = 1;
      return false;
    case 'session-menu':
      if (menu()) return true;
      if (step.phase === 0 && context('[data-roving="chat"]')) step.phase = 1;
      return false;
    case 'project-menu':
      // The project in front has no right-click target. Its menu is the row's Project actions button.
      if (menu()) return true;
      if (step.phase === 0 && click('[aria-label="Project actions"]')) step.phase = 1;
      return false;
    case 'section-menu':
      // "This project" draws a header only when a second project is open. Other projects always has a fold head.
      if (menu()) return true;
      if (step.phase === 0 && context('[data-sidebar-section="other-projects"] [data-fold-head]')) step.phase = 1;
      return false;
    case 'answer-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[aria-label="More answer actions"]')) step.phase = 1;
      return false;
    case 'message-menu':
      if (menu()) return true;
      if (step.phase === 0 && click('[data-testid="prompt-menu"]')) step.phase = 1;
      return false;
    case 'toasts':
    case 'toasts-warn':
      if (step.phase === 0) {
        step.phase = 1;
        if (scene === 'toasts') {
          toast({ title: 'Saved the note', tone: 'success', durationMs: TOAST_MS });
          toast({ title: 'Could not save the note', tone: 'error', durationMs: TOAST_MS });
          toast({ title: 'Closed the tab', tone: 'neutral', undo: true, durationMs: TOAST_MS, action: { label: 'Undo', onClick: () => undefined } });
        } else {
          toast({ title: 'The server is still running', tone: 'warning', durationMs: TOAST_MS });
          toast({ title: 'This chat needs a decision', tone: 'attn', durationMs: TOAST_MS });
        }
      }
      return document.querySelector('[data-kit="toast"]') !== null;
    case 'tooltips':
      return document.querySelector('[aria-label="Close panel"]') !== null;
    case 'palette':
      return document.querySelector('[data-testid="palette-list"]') !== null;
    default:
      return true;
  }
}

/** Poll until the overlay is open. Gives up so a shot is still taken. */
export function startOpener(scene: LabScene, onReady: () => void): () => void {
  const step: Step = { phase: 0 };
  const started = Date.now();
  let timer = 0;
  let stop = false;
  const tick = () => {
    if (stop) return;
    if (advance(scene, step) || Date.now() - started > GIVE_UP_MS) { onReady(); return; }
    timer = window.setTimeout(tick, 200);
  };
  timer = window.setTimeout(tick, 200);
  return () => { stop = true; window.clearTimeout(timer); };
}
