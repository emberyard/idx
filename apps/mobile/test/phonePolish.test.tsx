import { afterEach, describe, expect, it } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CliMark, Row } from '../src/kit';

// IDX-1164 (wave 3, lane K5), ticket IDX-1185: three of the phone web polish items (IDX-1180) the native app did not have: Working shows the loader glyph
// (no grey dot), an unread reply is a dot at the row's right edge (not beside the detail line). IDX-1193: the CLI mark keeps its brand colour.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const noop = () => undefined;
/** Every rendered node of a host type (the tree is plain JSON). */
const nodes = (type: string): Array<{ props: Record<string, unknown> }> => {
  const out: Array<{ type: string; props: Record<string, unknown> }> = [];
  const walk = (n: unknown): void => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { const o = n as { type?: string; props: Record<string, unknown>; children?: unknown }; if (o.type === type) out.push(o as never); walk(o.children); } };
  walk(screen.toJSON());
  return out;
};

describe('phone polish mirrored on the iPhone app', () => {
  afterEach(async () => { await cleanup(); });
  it('a Working row draws the loader glyph beside its detail', async () => {
    await render(wrap(<Row testID="r1" title="Chat" detail="Working" detailTone="running" onPress={noop} />));
    expect(nodes('ActivityIndicator')).toHaveLength(1);
  });
  it('a row that is not Working draws no loader', async () => {
    await render(wrap(<Row testID="r2" title="Chat" detail="Done" onPress={noop} />));
    expect(nodes('ActivityIndicator')).toHaveLength(0);
  });
  it('an unread reply is a dot at the right edge of the title line, and says nothing to VoiceOver', async () => {
    await render(wrap(<Row testID="r3" title="Chat" detail="New reply" detailTone="new" onPress={noop} />));
    const dot = screen.getByTestId('r3-unread', { hidden: true });
    expect(dot.props.accessibilityElementsHidden).toBe(true);
  });
  it('the CLI mark keeps the company colour (no mono tint)', async () => {
    await render(wrap(<CliMark kind="claude" />));
    const img = nodes('Image')[0]!;
    const style = StyleSheet.flatten(img.props.style as never) as { tintColor?: string };
    expect(style.tintColor).toBeFalsy();
    expect(img.props.accessibilityLabel).toBeTruthy();
  });
});
