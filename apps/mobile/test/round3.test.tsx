import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { APPROVAL_CARD, APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { requestTier } from '@idx/protocol/approval-tier';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import type { Permission } from '@idx/protocol/schemas';
import { Approval, cardTitle, kindInk, tierOf } from '../src/chat/Approval';
import { MenuSheet } from '../src/kit';
import { PairScreen } from '../src/screens/Pair';
import { useApp } from '../src/store';
import { dropMac, liveMac } from './liveMac';
import { PALETTES } from '../src/theme';

// Round 3 of the iPhone polish: the request card says what the Mac card says, menus are one sheet, rows answer VoiceOver.
const frame = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };
const wrap = (el: React.ReactElement) => <SafeAreaProvider initialMetrics={frame}>{el}</SafeAreaProvider>;
const bash = (command: string, level?: 'safe' | 'caution' | 'serious', extra: Record<string, unknown> = {}): Permission =>
  ({ id: 'p1', tool: 'Bash', input: { command }, ...(level ? { risk: { level, reason: 'r' } } : {}), ...extra } as unknown as Permission);
const conn = { call: jest.fn(async () => ({})) } as unknown as Connection;
const dark = PALETTES.dark;
afterEach(() => { cleanup(); dropMac(); });

describe('request card, same rating and words as the desktop', () => {
  it('the tier is the shared one: the Mac level is a floor, a delete with no verdict and a held request are High', () => {
    for (const [cmd, level] of [['pnpm test', 'safe'], ['pnpm test', 'caution'], ['rm -rf dist', undefined], ['frobnicate --x', 'safe']] as const) {
      expect(tierOf(bash(cmd, level))).toBe(requestTier(bash(cmd, level)));
    }
    expect(tierOf(bash('pnpm test', 'safe'))).toBe('low');
    expect(tierOf(bash('rm -rf dist'))).toBe('high');
    expect(tierOf(bash('ls', 'safe', { held: { key: 'k', reason: 'r', label: 'L' } }))).toBe('high');
    expect(tierOf(bash('frobnicate --x', 'safe'))).toBe('medium');
  });

  it('titles come from the shared title code', () => {
    expect(cardTitle(bash('pnpm test', 'safe'))).toBe(APPROVAL_CARD.copy.titles.tests);
    expect(cardTitle({ id: 'q', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which?', options: [] }] } } as unknown as Permission)).toBe(APPROVAL_CARD.copy.titles.question(1));
    expect(cardTitle({ id: 'p', tool: 'ExitPlanMode', input: { plan: 'x' } } as unknown as Permission)).toBe(APPROVAL_CARD.copy.titles.plan);
  });

  it('Low is quiet ink (never green or blue); questions and plans are amber; High is red', () => {
    expect(kindInk(dark, 'low').stripe).toBe(dark['muted-foreground']);
    expect(kindInk(dark, 'low').stripe).not.toBe(dark.ok);
    expect(kindInk(dark, 'low').stripe).not.toBe(dark.link);
    expect(kindInk(dark, 'question').stripe).toBe(dark.attn);
    expect(kindInk(dark, 'plan').stripe).toBe(dark.attn);
    expect(kindInk(dark, 'medium').stripe).toBe(dark.attn);
    expect(kindInk(dark, 'high').stripe).toBe(dark.danger);
  });

  it('the card shows the risk in words, the plain title, and the command; a raised tier is answered as medium (one tap with the whole command shown, never the Undo)', async () => {
    useApp.setState({ conn: 'online' });
    // An answer goes through the app's one queue: the Mac is in reach, and still says the request waits.
    (conn.call as jest.Mock).mockClear();
    (conn.call as jest.Mock).mockImplementationOnce(async () => ({ messages: [], pendingPermissions: [bash('frobnicate --x', 'safe')] }));
    liveMac(conn);
    await render(wrap(<Approval p={bash('frobnicate --x', 'safe')} sessionId="s" conn={conn} />));
    expect(screen.getByTestId('risk-pill')).toHaveProp('accessibilityLabel', APPROVAL_FLOW.copy.risk.medium);
    expect(screen.getByText(APPROVAL_CARD.copy.titles.command)).toBeTruthy();
    await act(async () => { await fireEvent.press(screen.getByTestId('allow')); });
    expect(screen.queryByTestId('allow-undo')).toBeNull();
    expect(conn.call).toHaveBeenCalledWith('session.answerPermission', expect.objectContaining({ decision: 'allow' }));
  });

  it('a plan card is amber with the shared title', async () => {
    useApp.setState({ conn: 'online' });
    await render(wrap(<Approval p={{ id: 'p', tool: 'ExitPlanMode', input: { plan: 'Step one' } } as unknown as Permission} sessionId="s" conn={conn} />));
    // IDX-1113 look pass: no side stripe; the risk is the amber words on the card's first line.
    expect(screen.queryByTestId('risk-stripe', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText(APPROVAL_CARD.copy.titles.plan)).toBeTruthy();
    expect(screen.getByTestId('risk-pill')).toHaveProp('accessibilityLabel', PHONE_WORDS.risk.plan);
  });
});

describe('one menu sheet', () => {
  it('rows are buttons with selected state, and picking one closes then runs it', async () => {
    const onClose = jest.fn();
    const onPress = jest.fn();
    await render(wrap(<MenuSheet visible onClose={onClose} title="Mode" testID="m" items={[{ id: 'a', title: 'Ask first', selected: true, onPress: () => undefined }, { id: 'b', title: 'Plan', onPress }]} />));
    expect(screen.getByTestId('menu-a')).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
    await act(async () => { await fireEvent.press(screen.getByTestId('menu-b')); });
    expect(onClose).toHaveBeenCalled();
    expect(onPress).toHaveBeenCalled();
  });

  it('closed, it mounts nothing', async () => {
    await render(wrap(<MenuSheet visible={false} onClose={() => undefined} title="Mode" testID="m" items={[{ id: 'a', title: 'A', onPress: () => undefined }]} />));
    expect(screen.queryByTestId('menu-a')).toBeNull();
  });
});

describe('pairing, one job', () => {
  it('shows the three steps and keeps Scan pinned at the bottom', async () => {
    await render(wrap(<PairScreen />));
    for (const step of PHONE_REMOTE.native.copy.pairSteps) expect(screen.getByText(step)).toBeTruthy();
    expect(screen.getByTestId('pair-actions')).toContainElement(screen.getByTestId('pair-scan'));
  });
});
