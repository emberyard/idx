import { expect, it } from 'vitest';
import { nextTabIndex, rovingTab } from './tablist';

it('moves and jumps without wrapping past Home and End', () => {
  expect(nextTabIndex(3, 0, 'ArrowLeft')).toBe(2);
  expect(nextTabIndex(3, 2, 'ArrowRight')).toBe(0);
  expect(nextTabIndex(3, 1, 'Home')).toBe(0);
  expect(nextTabIndex(3, 1, 'End')).toBe(2);
  expect(nextTabIndex(3, 1, 'ArrowDown')).toBeNull();
  expect(nextTabIndex(3, 0, 'ArrowUp', 'vertical')).toBe(2);
  expect(nextTabIndex(3, 1, 'ArrowLeft', 'vertical')).toBeNull();
});

it('roving tabindex follows the focused tab', () => {
  const host = document.createElement('div');
  host.setAttribute('role', 'tablist');
  host.innerHTML = '<button role="tab" id="a"></button><button role="tab" id="b"></button><button role="tab" id="c"></button>';
  document.body.append(host);
  const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role=tab]')];
  tabs[0]!.focus();
  let moved: HTMLElement | null = null;
  host.addEventListener('keydown', (e) => { moved = rovingTab(e); });
  tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  expect(moved).toBe(tabs[2]);
  tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, metaKey: true }));
  expect(moved).toBeNull();
  host.setAttribute('aria-orientation', 'vertical');
  tabs[2]!.focus();
  tabs[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  expect(moved).toBe(tabs[1]);
  host.remove();
});
