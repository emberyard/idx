import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Button, StopButton } from '../src/kit';
import { PALETTES, SPACE } from '../src/theme';
import { StyleSheet } from 'react-native';

describe('IDX-1211 native stop and buttons', () => {
  it('Stop is a round neutral button with a square in the Send place, named Stop for VoiceOver (phone v2, as the desktop Stop)', async () => {
    await render(<StopButton label="Stop" onPress={() => undefined} />);
    const button = screen.getByTestId('stop');
    expect(button.props.accessibilityLabel).toBe('Stop');
    expect(button.props.accessibilityRole).toBe('button');
    const flat = StyleSheet.flatten(button.props.style);
    // Neutral ink, never the accent (the accent is Send) and never red.
    expect(flat.backgroundColor).toBe(PALETTES.light['foreground-strong']);
    expect(flat.backgroundColor).not.toBe(PALETTES.light.accent);
    expect(flat.borderRadius).toBeGreaterThanOrEqual(flat.width / 2);
    expect(SPACE.md).toBe(12);
  });

  it('a long label is allowed to wrap (no single-line clamp)', async () => {
    await render(<Button label="Send failure to agent" onPress={() => undefined} testID="send-failure" />);
    expect(screen.getByText('Send failure to agent').props.numberOfLines).toBeUndefined();
  });
});
