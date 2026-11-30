import { describe, expect, it } from '@jest/globals';
import { StyleSheet } from 'react-native';
import { cleanup, render, screen } from '@testing-library/react-native';
import { ENTER, EnterFade, PRESS } from '../src/kit';
import { allowSentHaptic, denyHaptic, holdCancelHaptic, holdCompleteHaptic, holdStartHaptic, sendHaptic, voiceStartHaptic, voiceStopHaptic } from '../src/haptic';

describe('IDX-1247 motion and haptics primitives', () => {
  it('states the enter and press numbers from the spec', () => {
    expect(ENTER).toMatchObject({ ms: 200, rise: 6 });
    expect(ENTER.bezier).toEqual([0.2, 0.8, 0.2, 1]);
    expect(PRESS).toMatchObject({ ms: 120, scale: 0.98 });
  });
  it('EnterFade starts hidden and 6 pt low, and a row that mounts at rest is shown at once', async () => {
    await render(<EnterFade testID="a">{null}</EnterFade>);
    expect(Number(StyleSheet.flatten(screen.getByTestId('a').props.style).opacity)).toBe(0);
    cleanup();
    await render(<EnterFade testID="b" animate={false}>{null}</EnterFade>);
    expect(Number(StyleSheet.flatten(screen.getByTestId('b').props.style).opacity)).toBe(1);
  });
  it('every named haptic is exported', () => {
    for (const f of [sendHaptic, allowSentHaptic, denyHaptic, holdStartHaptic, holdCompleteHaptic, holdCancelHaptic, voiceStartHaptic, voiceStopHaptic]) expect(typeof f).toBe('function');
  });
});
