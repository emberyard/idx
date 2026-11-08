import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { quietModelName } from './models';

const named = (value: string, displayName: string): ModelInfo => ({ value, displayName, provider: 'claude' } as ModelInfo);

describe('quietModelName', () => {
  it('shows a known short name and nothing for the default alias or an unknown label', () => {
    const models = [named('claude-sonnet', 'Sonnet 5.5')];
    expect(quietModelName('claude-sonnet', models)).toBe('Sonnet 5.5');
    expect(quietModelName('default', models)).toBeNull();
    expect(quietModelName(undefined, models)).toBeNull();
  });

  it('shortens a custom id the list does not name', () => {
    expect(quietModelName('opencode/qwen3-coder', [])).toBe('qwen3-coder');
  });
});
