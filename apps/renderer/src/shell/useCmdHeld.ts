import { useEffect, useState } from 'react';

/**
 * ticket 638 (panels audit F8): true while ⌘ alone has been held for `holdMs`. A chord (⌘ with another key) is a shortcut, not a look at the
 * numbers: it cancels, except a digit (⌘1…⌘9 keeps the numbers up while ⌘ stays down). Release, another modifier or the window losing focus hides them.
 */
export function useCmdHeld(holdMs: number): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      setHeld(false);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Meta') {
        if (e.repeat) return;
        stop();
        if (e.altKey || e.ctrlKey || e.shiftKey) return;
        timer = setTimeout(() => { timer = null; setHeld(true); }, holdMs);
        return;
      }
      if (e.metaKey && /^[1-9]$/.test(e.key)) { if (timer) { clearTimeout(timer); timer = null; } return; }
      stop();
    };
    const up = (e: KeyboardEvent) => { if (e.key === 'Meta' || !e.metaKey) stop(); };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', stop);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', stop);
    };
  }, [holdMs]);
  return held;
}
