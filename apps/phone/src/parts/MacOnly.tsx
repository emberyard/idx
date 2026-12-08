import { useMemo } from 'react';
import { macOnlyOf, type MacOnly } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import { usePhone } from '../store';
import { Badge, Notice, RowDetail } from '../kit';

const M = PHONE_REMOTE.app.needsMac;

/** IDX-1592: why this chat cannot take a message from the phone (null = it can). The one answer for the list row and the chat. */
export function useMacOnly(session: Session | undefined): MacOnly | null {
  const profiles = usePhone((s) => s.profiles);
  return useMemo(() => macOnlyOf(session, profiles), [session, profiles]);
}

/** The small "Mac" tag on a list row. */
export function MacTag({ why }: { why: MacOnly | null }) {
  return why ? <Badge status="mode" data-testid="mac-tag" aria-label={M.heading}>{M.tag}</Badge> : null;
}

/** The reason line under a list row: "Needs the Mac · terminal chat". */
export function MacLine({ why }: { why: MacOnly | null }) {
  return why ? <RowDetail data-testid="mac-line" data-kind={why.kind}>{M.line(M.short[why.kind])}</RowDetail> : null;
}

/** Inside the chat: the same reason, plainly, above the dimmed message box. */
export function MacBanner({ why }: { why: MacOnly }) {
  return (
    <Notice className="mac-banner" role="status" data-testid="mac-banner" data-kind={why.kind}>
      <b>{M.heading}</b>
      <span>{why.reason}</span>
    </Notice>
  );
}

/** Chat rows of a session with the tag in its meta line and its reason line; used where a row has a session object. */
export function MacRowParts({ session }: { session: Session }) {
  const why = useMacOnly(session);
  return <MacLine why={why} />;
}
export function MacRowTag({ session }: { session: Session }) {
  return <MacTag why={useMacOnly(session)} />;
}
