import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { nextWaiting } from '@idx/phone-core';
import { GLOSSARY } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { useApp } from '../store';
import { HAIRLINE, RADIUS, SEMIBOLD, SPACE, TYPE, useTheme } from '../theme';
import { s } from '../ui';
import { Button, T } from '../kit';

const N = PHONE_NATIVE.next;

/**
 * IDX-916: this chat has nothing left to answer but another one waits. One row names it (and how many more wait behind it) with an
 * Open button. It never opens the next request by itself: an answer given in a hurry must not carry into a different chat. Open
 * replaces this screen, so Back still returns to where this chat was opened from.
 */
export function NextWaiting({ sessionId }: { sessionId: string }) {
  const { c } = useTheme();
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const projects = useApp((x) => x.projects);
  const snoozes = useApp((x) => x.snoozes);
  const next = useMemo(() => nextWaiting({ sessions, attention, projects, snoozes }, sessionId), [sessions, attention, projects, snoozes, sessionId]);
  if (!next) return null;
  const { row, others } = next;
  const title = row.session.title || GLOSSARY.newChat;
  const open = () => useApp.setState({ route: { name: 'chat', id: row.session.id } });
  return (
    <View style={[st.row, { backgroundColor: c.raised, borderColor: c.separator }]} testID="next-waiting">
      <View style={s.grow}>
        <T style={[TYPE.footnote, SEMIBOLD, { color: c['muted-foreground'] }]}>{N.title}</T>
        <T style={[TYPE.subhead, { color: c['foreground-strong'] }]} numberOfLines={2}>{title}</T>
        {others > 0 ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID="next-waiting-more">{N.more(others)}</T> : null}
      </View>
      <Button variant="primary" label={N.open} accessibilityLabel={`${N.open}: ${title}`} onPress={open} testID="next-waiting-open" />
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, padding: SPACE.md, borderRadius: RADIUS.card, borderWidth: HAIRLINE * 2, marginHorizontal: SPACE.lg, marginBottom: SPACE.sm },
});
