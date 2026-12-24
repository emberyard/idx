import { useContext, useEffect, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';

/**
 * ticket 1904: false while a page slides in, true once it stands. Heavy work (older rows, calls that change nothing on the first screen) waits for it, so the
 * slide keeps its frames. Outside the navigator (pictures, a part on its own) it is true at once.
 */
export function useSlidIn(): boolean {
  const nav = useContext(NavigationContext) as { addListener: (type: 'transitionEnd', cb: (e: { data?: { closing?: boolean } }) => void) => () => void } | undefined;
  const [done, setDone] = useState(nav === undefined);
  useEffect(() => {
    if (done || !nav) return undefined;
    const off = nav.addListener('transitionEnd', (e) => { if (!e.data?.closing) setDone(true); });
    const t = setTimeout(() => setDone(true), PHONE_CHAT.slideMaxMs);
    return () => { off(); clearTimeout(t); };
  }, [done, nav]);
  return done;
}
