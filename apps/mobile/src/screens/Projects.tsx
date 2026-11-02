import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { projectRows, matches, type Connection, type ProjectRow } from '@idx/phone-core';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { loadCards } from '../net';
import { go, useApp } from '../store';
import { SPACE, TYPE, MAX_SCALE, useTheme } from '../theme';
import { EmptyState, Group, LargeHeader, Row, Screen, SectionTitle, ago, useCompactHeader } from '../ui';

const P = PHONE_V2.copy.projects;

/** The status words of a project row: what needs you, what runs, the branch. Calm ("Quiet") when nothing does. */
export function statusLine(r: ProjectRow, branch: string | null | undefined): string {
  const parts = [r.needs > 0 ? P.needs(r.needs) : null, r.running > 0 ? P.running(r.running) : null].filter(Boolean) as string[];
  if (parts.length === 0) parts.push(P.quiet);
  if (branch) parts.push(branch);
  return parts.join(' · ');
}

/** IDX-746 P5 (lab screen 3, variant A): the project list with live status, a filter, pinned first. */
export function ProjectsScreen({ conn }: { conn?: Connection | undefined }) {
  const { c } = useTheme();
  const compact = useCompactHeader();
  const projects = useApp((x) => x.projects);
  const sessions = useApp((x) => x.sessions);
  const attention = useApp((x) => x.attention);
  const cards = useApp((x) => x.cards);
  const [q, setQ] = useState('');
  useEffect(() => { if (conn) void loadCards(conn); }, [conn]);
  const { pinned, rest } = useMemo(() => projectRows({ projects, sessions, attention }), [projects, sessions, attention]);
  const keep = (r: ProjectRow) => !q.trim() || matches(r.project.name, q);
  const pin = pinned.filter(keep);
  const all = rest.filter(keep);
  const group = (rows: ProjectRow[]) => (
    <Group>
      {rows.map((r, i) => (
        <Row key={r.project.id} testID={`project-${r.project.id}`} first={i === 0} title={r.project.name} age={ago(r.lastAt)} detail={statusLine(r, cards[r.project.id]?.branch)}
          detailTone={r.needs > 0 ? 'needs' : undefined} onPress={() => go({ name: 'project', id: r.project.id })} />
      ))}
    </Group>
  );
  return (
    <Screen testID="screen-projects" edges={['top', 'left', 'right']}>
      <LargeHeader compact={compact.compact} title={P.title} />
      <View style={st.filter}>
        <TextInput style={[st.field, TYPE.body, { color: c.foreground, backgroundColor: c.card, borderColor: c.separator }]} value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false}
          maxFontSizeMultiplier={MAX_SCALE} placeholder={P.filterPlaceholder} placeholderTextColor={c['subtle-foreground']} accessibilityLabel={P.filterPlaceholder} testID="projects-filter" />
      </View>
      <ScrollView testID="projects-list" contentContainerStyle={st.list} keyboardShouldPersistTaps="handled" onScroll={compact.onScroll} scrollEventThrottle={compact.scrollEventThrottle}>
        {pin.length + all.length === 0 ? <EmptyState title={q.trim() ? P.noMatch : P.empty} testID="projects-empty" /> : (
          <>
            {pin.length > 0 ? <><SectionTitle title={P.pinned} />{group(pin)}</> : null}
            {all.length > 0 ? <><SectionTitle title={P.all} />{group(all)}</> : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  filter: { paddingHorizontal: SPACE.lg, paddingBottom: SPACE.sm },
  field: { borderWidth: 1, borderRadius: SPACE.sm, paddingHorizontal: SPACE.md, minHeight: SPACE.xxl + SPACE.sm },
  list: { flexGrow: 1, paddingBottom: SPACE.xl },
});
