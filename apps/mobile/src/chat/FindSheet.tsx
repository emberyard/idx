import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { findInChat } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import type { Message } from '@idx/protocol/schemas';
import type { ChatLoad } from '../chatLoad';
import { useApp } from '../store';
import { SPACE, TYPE, useTheme } from '../theme';
import { elapsedText } from '../ui';
import { Grouped, Input, Loader, Row, Sheet, T, TextButton } from '../kit';
import { jumpTo } from './jump';

const W = PHONE_CHAT.copy.find;
const NO_MESSAGES: readonly Message[] = [];
/** Rows listed; more words narrow them. */
const MAX = 40;

/** Find in this chat, over the messages the phone holds. With nothing typed: your own messages. A tap goes to the message. */
export function FindSheet({ id, visible, onClose, load, online }: { id: string; visible: boolean; onClose: () => void; load: ChatLoad; online: boolean }) {
  return visible ? <Find id={id} onClose={onClose} load={load} online={online} /> : null;
}

/** Mounted only while open: a streaming answer draws nothing here otherwise. */
function Find({ id, onClose, load, online }: { id: string; onClose: () => void; load: ChatLoad; online: boolean }) {
  const { c } = useTheme();
  const messages = useApp((x) => x.chats[id]?.messages ?? NO_MESSAGES);
  const earlier = useApp((x) => x.chats[id]?.earlier === true);
  const [query, setQuery] = useState('');
  const found = useMemo(() => findInChat(messages, query, MAX), [messages, query]);
  const [now] = useState(() => Date.now());
  // Said whenever something was not searched: a saved copy, or older pages the Mac still holds.
  const unsearched = load.state !== 'ready' || !online ? W.olderOnMac : earlier ? W.olderNotLoaded : null;
  return (
    <Sheet visible onClose={onClose} detent="large" title={W.title} testID="find-sheet">
      <View style={st.root}>
        <Input testID="find-input" accessibilityLabel={W.placeholder} placeholder={W.placeholder} value={query} onChangeText={setQuery} autoCorrect={false} autoCapitalize="none" returnKeyType="search" clearButtonMode="while-editing" />
        {unsearched ? (
          <View testID="find-older">
            <T style={[TYPE.meta, { color: c['ink-3'] }]}>{unsearched}</T>
            {load.loadingEarlier ? <Loader size="small" /> : load.hasEarlier && online ? <TextButton inline label={W.loadOlder} onPress={() => void load.loadEarlier()} testID="find-load" /> : null}
          </View>
        ) : null}
        {query.trim() === '' && found.length > 0 ? <T style={[TYPE.meta, { color: c['ink-2'] }]}>{W.yours}</T> : null}
        {found.length === 0 ? <T style={[TYPE.secondary, { color: c['ink-2'] }]} testID="find-none">{query.trim() === '' ? W.noneYet : W.none}</T> : (
          <Grouped testID="find-results">
            {found.map((m, i) => (
              <Row key={m.id} first={i === 0} variant="nav" testID={`find-${m.id}`} onPress={() => { onClose(); jumpTo(id, m.id, m.ts); }}>
                <T style={[TYPE.secondary, { color: c.foreground }]} numberOfLines={2} cutOk>{m.text}</T>
                <T style={[TYPE.meta, { color: c['ink-3'] }]}>{`${m.mine ? W.you : W.agent} \u00b7 ${elapsedText(now - m.ts)}`}</T>
              </Row>
            ))}
          </Grouped>
        )}
      </View>
    </Sheet>
  );
}

const st = StyleSheet.create({ root: { gap: SPACE.sm } });
