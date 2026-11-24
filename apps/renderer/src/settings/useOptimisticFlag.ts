import { useEffect, useRef, useState } from 'react';
import { plainError } from '../lib/plainError';
import { toast } from '../ui';

/** A switch that follows the click at once. A slower save must not paint over a newer click, and the prop must not either while a save is still out. */
export function useOptimisticFlag(saved: boolean, apply: (want: boolean) => Promise<unknown>, onChanged: () => void, failTitle: string): [boolean, (want: boolean) => void] {
  const [on, setOn] = useState(saved);
  const ticket = useRef(0);
  const pending = useRef(0);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  useEffect(() => { if (pending.current === 0) setOn(saved); }, [saved]);
  const set = (want: boolean) => {
    const mine = ++ticket.current;
    pending.current += 1;
    setOn(want);
    void apply(want).then(
      () => { if (mine === ticket.current) onChanged(); },
      (e: unknown) => {
        if (mine !== ticket.current) return;
        setOn(savedRef.current);
        toast({ title: failTitle, description: plainError(e), tone: 'error' });
      },
    ).finally(() => { pending.current = Math.max(0, pending.current - 1); });
  };
  return [on, set];
}
