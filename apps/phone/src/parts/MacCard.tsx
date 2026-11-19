import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf, useConn } from '../app';
import { usePhone } from '../store';
import { Icon } from './icons';
import { Button, ButtonLink, RowMain } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

const M = PHONE_WEB.copy.mac;

/** "1:50 PM today", "1:50 PM yesterday", or a short date. */
export function clock(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((start.getTime() - day.getTime()) / 86_400_000);
  if (diff === 0) return `${time} today`;
  if (diff === 1) return `${time} yesterday`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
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
    return (
      <a className="mac-card mac-card-row" href={hrefOf({ name: 'settings' })} aria-label={`${M.name}, ${M.online}. ${M.openSettings}`} data-testid="mac-card" data-state="online">
        <span className="mac-dot mac-dot-on" aria-hidden />
        <RowMain><b>{M.name}</b><span className="mac-sub">{M.online}</span></RowMain>
        <Icon name="chevron" className="chev" />
      </a>
    );
  }
  if (state === 'unpaired') {
    return (
      <section className="mac-card mac-card-error" role="alert" data-testid="mac-card" data-state="unpaired">
        <div className="mac-card-head"><Icon name="mac" /><RowMain><b>{M.name}</b><span className="mac-sub">{M.unpaired}</span></RowMain></div>
        <p>{M.unpairedHelp}</p>
        <ButtonLink variant="primary" href="/pair" data-testid="pair-again">{PHONE_WORDS.buttons.pairAgain}</ButtonLink>
      </section>
    );
  }
  const offline = state === 'offline';
  const sessions = usePhone((s) => Object.keys(s.sessions).length);
  const projects = usePhone((s) => s.projects.length);
  const hasLists = sessions + projects > 0;
  const seen = lastOnlineAt ? M.lastSeen(clock(lastOnlineAt)) : null;
  const kept = hasLists && loadedAt !== null && (fromCache || offline) ? M.asOf(clock(fromCache ? loadedAt : lastOnlineAt ?? loadedAt)) : null;
  return (
    <section className={`mac-card${offline ? ' mac-card-off' : ''}`} role="status" data-testid="mac-card" data-state={state}>
      <div className="mac-card-head">
        <span className={`mac-dot${offline ? ' mac-dot-off' : ' mac-dot-wait'}`} aria-hidden />
        <RowMain>
          <b>{M.name}</b>
          <span className="mac-sub">{offline ? M.offline : M.connecting}</span>
          {offline ? <span className="mac-sub" data-testid="mac-last-seen">{seen ?? M.neverSeen}</span> : null}
          {kept ? <span className="mac-sub" data-testid="lists-as-of">{kept}</span> : null}
        </RowMain>
      </div>
      {offline ? <p className="mac-hint" data-testid="mac-asleep">{PHONE_NATIVE.mac.asleep}</p> : null}
      {offline ? <Button small variant="secondary" className="mac-retry" data-testid="mac-retry" onClick={() => conn.retryNow()}>{PHONE_WORDS.buttons.tryAgain}</Button> : null}
    </section>
  );
}
