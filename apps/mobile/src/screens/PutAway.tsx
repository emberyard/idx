import { useState } from 'react';
import { View } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { GLOSSARY, SNOOZE } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Profile, Project, Session, Snooze } from '@idx/protocol/schemas';
import { wakeFromInbox } from '../net';
import { go } from '../store';
import { SPACE } from '../theme';
import { Row, Section, TextButton } from '../kit';
import { macLineOf } from '../macOnly';

/** IDX-698 (as on the web phone): when a chat put off for later comes back, in words. */
export function snoozeWhen(z: Pick<Snooze, 'wakeAt'>, now: number = Date.now()): string {
  if (z.wakeAt === null) return PHONE_WORDS.later.untilReply;
  const d = new Date(z.wakeAt);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const same = d.toDateString() === new Date(now).toDateString();
  return SNOOZE.copy.until(same ? time : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`);
}

/**
 * IDX-1592: the chats put off for later as one quiet fold ("Later · N"), closed until opened, each row saying when it comes back, with Show now (44 pt) when
 * the Mac can do it. It stands at the foot of Chats (ticket 1943) and of a project's page. Never loud: these are not Needs you.
 */
export function LaterFold({ items, conn, online, profiles, projectName, onShow }: {
  items: ReadonlyArray<{ session: Session; project: Project | undefined; snooze: Snooze }>;
  conn?: Connection | undefined; online: boolean; profiles: readonly Profile[];
  projectName: (p: Project | undefined) => string | undefined;
  /** He pressed Show now on this chat. */
  onShow: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (items.length === 0) return null;
  return (
    <Section testID="putaway">
      <Row variant="nav" first title={PHONE_WORDS.later.row(items.length)} testID="putaway-fold" role="button" accessibilityState={{ expanded: open }}
        onPress={() => setOpen((v) => !v)} />
      {open ? items.map((r, i) => {
        const id = r.session.id;
        const mac = macLineOf(r.session, profiles);
        return (
          <View key={id} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Row testID={`away-${id}`} first={i === 0} kind={r.session.kind} eyebrow={projectName(r.project)} detail={snoozeWhen(r.snooze)}
                title={r.session.title || GLOSSARY.newChat} macLine={mac} onPress={() => go({ name: 'chat', id })} />
            </View>
            {conn ? <View style={{ paddingRight: SPACE.md }}><TextButton label={PHONE_WORDS.later.back} disabled={!online} onPress={() => { onShow(id); void wakeFromInbox(conn, id); }} testID={`away-wake-${id}`} accessibilityLabel={`${PHONE_WORDS.later.back}: ${r.session.title || GLOSSARY.newChat}`} /></View> : null}
          </View>
        );
      }) : null}
    </Section>
  );
}
