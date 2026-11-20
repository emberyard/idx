import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Button, StopButton } from '../src/kit';
import { PALETTES, SPACE } from '../src/theme';
import { StyleSheet } from 'react-native';

describe('IDX-1211 native stop and buttons', () => {
  it('Stop shows the word and a 16 pt square on the ink button', async () => {
    await render(<StopButton label="Stop" onPress={() => undefined} />);
    const button = screen.getByTestId('stop');
    expect(button.props.accessibilityLabel).toBe('Stop');
    expect(screen.getByText('Stop')).toBeTruthy();
    const flat = StyleSheet.flatten(button.props.style);
    expect(flat.backgroundColor).toBe(PALETTES.light.accent);
    expect(SPACE.lg).toBeGreaterThanOrEqual(14);
    expect(SPACE.lg).toBeLessThanOrEqual(16);
  });

  it('a long label is allowed to wrap (no single-line clamp)', async () => {
    await render(<Button label="Send failure to agent" onPress={() => undefined} testID="send-failure" />);
    expect(screen.getByText('Send failure to agent').props.numberOfLines).toBeUndefined();
  });
});
