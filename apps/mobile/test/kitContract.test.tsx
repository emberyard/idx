import { afterEach, describe, expect, it } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { cleanup, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KIT, expectedImpl, kitFor } from '@idx/tokens';
import { Badge, Button, Chip, IconButton, Input, Row, SearchField, SwitchRow, Tabs, Textarea } from '../src/kit';
import { KIT_IMPL, NOT_ON_NATIVE } from '../src/kit';
import { BUTTON_SIZES, BUTTON_VARIANTS } from '../src/kit/Button';

// IDX-1164 (wave 3, lane K5): the native kit meets the shared contract. A variant or size added or changed on one side only fails here.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactNode) => <SafeAreaProvider initialMetrics={frame}>{node}</SafeAreaProvider>;
const flat = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
const noop = () => undefined;

describe('native kit contract', () => {
  afterEach(async () => { await cleanup(); });

  it('KIT_IMPL equals KIT restricted to the native surface (variants and sizes), except the named gaps', () => {
    const want = expectedImpl('native');
    const gaps = kitFor('native').filter((n) => !(n in KIT_IMPL));
    expect(gaps.sort()).toEqual([...NOT_ON_NATIVE].sort());
    for (const [name, entry] of Object.entries(KIT_IMPL)) {
      expect(want[name as keyof typeof want]).toBeDefined();
      expect([...entry!.variants].sort()).toEqual([...want[name as keyof typeof want]!.variants].sort());
      expect(entry!.sizes).toEqual(want[name as keyof typeof want]!.sizes);
    }
  });

  it('every phone target is at least 44 pt: Button, IconButton, Input, SearchField, Tabs', () => {
    for (const n of ['Button', 'IconButton', 'Input', 'SearchField'] as const) expect(KIT[n].sizes.phone?.regular).toBe(44);
    expect(KIT.Tabs.sizes.phone?.regular).toBe(49);
  });

  it('Button: every variant at every size draws the contract height, a button role and its label as the name', async () => {
    for (const variant of BUTTON_VARIANTS) {
      for (const size of Object.keys(BUTTON_SIZES) as Array<keyof typeof BUTTON_SIZES>) {
        const id = `b-${variant}-${size}`;
        await render(wrap(<Button variant={variant} size={size} label={`Go ${variant}`} onPress={noop} testID={id} />));
        const el = screen.getByTestId(id);
        expect(el.props.accessibilityRole).toBe('button');
        expect(el.props.accessibilityLabel).toBe(`Go ${variant}`);
        expect(flat(id).minHeight).toBe(KIT.Button.sizes.phone![size]);
        await cleanup();
      }
    }
  });

  it('Button: disabled says so to VoiceOver; IconButton keeps a label and the contract size', async () => {
    await render(wrap(<><Button label="Allow" disabled onPress={noop} testID="d" /><IconButton name="gear" label="Settings" onPress={noop} testID="i" /></>));
    expect(screen.getByTestId('d').props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByTestId('i').props.accessibilityLabel).toBe('Settings');
    expect(flat('i')).toMatchObject({ width: 44, height: 44 });
  });

  it('fields: Input and SearchField are 44 pt, Textarea is the contract height', async () => {
    await render(wrap(<><Input testID="in" accessibilityLabel="Name" /><SearchField value="" onChange={noop} placeholder="Find" testID="sf" /><Textarea testID="ta" accessibilityLabel="Message" /></>));
    expect(flat('in').minHeight).toBe(KIT.Input.sizes.phone!.regular);
    expect(flat('ta').minHeight).toBe(KIT.Textarea.sizes.phone!.regular);
    expect(screen.getByTestId('sf').props.accessibilityLabel).toBe('Find');
  });

  it('Row, Chip, Badge, Switch and Tabs draw the contract sizes and roles', async () => {
    await render(wrap(<>
      <Row title="Chat" onPress={noop} testID="row" />
      <Chip label="Claude" on={false} onPress={noop} testID="chip" />
      <Badge text="Medium risk" tone="attn" testID="badge" />
      <SwitchRow label="Alerts" value onChange={noop} testID="sw" />
      <Tabs items={[{ id: 'inbox', label: 'Inbox', count: 2 }, { id: 'projects', label: 'Projects' }]} value="inbox" onChange={noop} testID="tabs" />
    </>));
    expect(flat('row').minHeight).toBe(KIT.Row.sizes.phone!.md);
    expect(screen.getByTestId('row').props.accessibilityRole).toBe('button');
    expect(flat('chip').minHeight).toBe(KIT.Chip.sizes.phone!.md);
    expect(flat('badge').minHeight).toBe(KIT.Badge.sizes.phone!.md);
    expect(screen.getByTestId('tabs').props.accessibilityRole).toBe('tablist');
    expect(flat('tab-inbox').minHeight).toBe(KIT.Tabs.sizes.phone!.regular);
    expect(screen.getByTestId('tab-inbox').props.accessibilityLabel).toBe('Inbox, 2');
    expect(screen.getByTestId('tab-inbox').props.accessibilityState).toMatchObject({ selected: true });
  });
});
