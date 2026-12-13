import { useEffect, useState } from 'react';
import { keyboardOpen } from '@idx/phone-core';

/** The visible height while the on-screen keyboard is up (IDX-1592), else null. Reads visualViewport; a browser without it is never "keyboard open". */
export function useKeyboardHeight(): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const read = () => {
      const a = document.activeElement;
      const editing = a instanceof HTMLTextAreaElement || (a instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit'].includes(a.type)) || (a instanceof HTMLElement && a.isContentEditable);
      const open = keyboardOpen({ innerHeight: window.innerHeight, visibleHeight: vv.height, scale: vv.scale, editing });
      setHeight((prev) => { const next = open ? Math.round(vv.height) : null; return prev === next ? prev : next; });
    };
    read();
    vv.addEventListener('resize', read);
    document.addEventListener('focusin', read);
    document.addEventListener('focusout', read);
    return () => { vv.removeEventListener('resize', read); document.removeEventListener('focusin', read); document.removeEventListener('focusout', read); };
  }, []);
  return height;
}
