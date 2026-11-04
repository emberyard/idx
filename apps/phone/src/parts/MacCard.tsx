import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { useConn } from '../app';
import { usePhone } from '../store';
import { ago } from './ui';
import { Icon } from './icons';

const M = PHONE_WEB.copy.mac;

/** "12:11" today, "Mon 12:11" another day: when the lists on screen were read. */
export function clock(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/**
 * IDX-922: the Mac's state at the top of a tab, told plainly. Connected is one quiet line. Not reachable says since when, offers Try now
 * and, when the lists on screen were kept from earlier, says how old they are. Not paired says what to do. Nothing here ever claims
 * that nothing needs you: only the Mac can say that.
 */
export function MacCard() {
  const conn = useConn();
  const state = usePhone((s) => s.conn);
  const lastOnlineAt = usePhone((s) => s.lastOnlineAt);
  const loadedAt = usePhone((s) => s.loadedAt);
  const fromCache = usePhone((s) => s.fromCache);
  if (state === 'online') {
    return <p className="mac-line" data-testid="mac-card" data-state="online"><span className="mac-dot mac-dot-on" aria-hidden />{M.online}</p>;
  }
  if (state === 'unpaired') {
    return (
      <section className="mac-card mac-card-error" role="alert" data-testid="mac-card" data-state="unpaired">
        <div className="mac-card-head"><Icon name="mac" /><b>{M.unpaired}</b></div>
        <p>{M.unpairedHelp}</p>
        <a className="btn btn-primary" href="/pair" data-testid="pair-again">{PHONE_REMOTE.app.pairAgain}</a>
      </section>
    );
  }
  const offline = state === 'offline';
  const seen = lastOnlineAt ? M.lastSeen(ago(lastOnlineAt)) : null;
  const kept = loadedAt !== null && (fromCache || offline) ? M.asOf(clock(fromCache ? loadedAt : lastOnlineAt ?? loadedAt)) : null;
  return (
    <section className={`mac-card${offline ? ' mac-card-off' : ''}`} role="status" data-testid="mac-card" data-state={state}>
      <div className="mac-card-head">
        <span className={`mac-dot${offline ? ' mac-dot-off' : ' mac-dot-wait'}`} aria-hidden />
        <b>{offline ? M.offline : M.connecting}</b>
        {offline ? <button type="button" className="btn btn-small btn-quiet mac-retry" data-testid="mac-retry" onClick={() => conn.retryNow()}><Icon name="retry" />{M.retry}</button> : null}
      </div>
      {offline ? <p className="muted">{seen ?? M.neverSeen}</p> : null}
      {kept ? <p className="muted" data-testid="lists-as-of">{kept}</p> : null}
    </section>
  );
}
