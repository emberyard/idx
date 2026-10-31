import { ScrollView, StyleSheet } from 'react-native';
import { HAIRLINE, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { T } from '../ui';

/** Splits a reply into prose and fenced code blocks (```), so code keeps its lines in a monospaced well. */
export function splitFences(text: string): Array<{ code: boolean; text: string }> {
  const out: Array<{ code: boolean; text: string }> = [];
  const re = /```[^\n]*\n?([\s\S]*?)```/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(at, m.index).trim();
    if (before) out.push({ code: false, text: before });
    out.push({ code: true, text: (m[1] ?? '').replace(/\n$/, '') });
    at = m.index + m[0].length;
  }
  const rest = text.slice(at).trim();
  if (rest) out.push({ code: false, text: rest });
  return out;
}

export function Prose({ text, color }: { text: string; color?: string }) {
  const { c } = useTheme();
  return (
    <>
      {splitFences(text).map((b, i) => (b.code ? <CodeBlock key={i} text={b.text} /> : <T key={i} style={[TYPE.body, { color: color ?? c.foreground }]} selectable>{b.text}</T>))}
    </>
  );
}

export function CodeBlock({ text }: { text: string }) {
  const { c } = useTheme();
  return (
    <ScrollView horizontal style={[st.code, { backgroundColor: c.well, borderColor: c['well-border'] }]} contentContainerStyle={st.codeInner} showsHorizontalScrollIndicator={false}>
      <T style={[TYPE.code, { color: c['well-foreground'] }]} selectable>{text}</T>
    </ScrollView>
  );
}

const st = StyleSheet.create({
  code: { borderRadius: RADIUS.control, borderWidth: HAIRLINE, flexGrow: 0 },
  codeInner: { paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm + SPACE.xs / 2 },
});
