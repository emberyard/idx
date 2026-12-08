import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render, screen } from '@testing-library/react-native';
import { PROVIDER_MARK } from '@idx/protocol/provider-marks';
import { ProviderMark, providerMarkFor } from '../src/ProviderMark';
import { BRAND_PNG } from '../src/brandPng';
import { MenuRow } from '../src/kit';

/** IDX-1677: the native app names the company behind a model on the agents that offer other companies' models (same resolver as desktop and the phone site). Invented model names. */
afterEach(cleanup);

describe('providerMarkFor', () => {
  it('names the company of an OpenCode or Cursor model', () => {
    expect(providerMarkFor('opencode', 'openrouter/anthropic/claude-x')).toEqual({ id: 'anthropic', label: 'Anthropic · openrouter/anthropic/claude-x', known: true });
    expect(providerMarkFor('cursor', 'gpt-9')?.id).toBe('openai');
  });
  it('draws the neutral mark, with no company, for a model nobody can name', () => {
    expect(providerMarkFor('opencode', 'orchid-7b')).toEqual({ id: 'generic', label: 'orchid-7b', known: false });
  });
  it('leaves other agents and chats with no model alone', () => {
    expect(providerMarkFor('claude', 'claude-x')).toBeNull();
    expect(providerMarkFor('opencode', '')).toBeNull();
    expect(providerMarkFor('opencode', undefined)).toBeNull();
  });
  it('has a bundled picture for every company mark and the neutral one', () => {
    for (const d of PROVIDER_MARK) expect(BRAND_PNG[d.mark]).toMatch(/^data:image\/png;base64,/);
    expect(BRAND_PNG.generic).toMatch(/^data:image\/png;base64,/);
  });
});

describe('ProviderMark', () => {
  it('is an image named for the company and the model', async () => {
    await render(<ProviderMark kind="opencode" model="gpt-9" />);
    expect(screen.getByLabelText('OpenAI · gpt-9')).toBeTruthy();
  });
  it('draws nothing on a chat whose own mark names the company', async () => {
    await render(<ProviderMark kind="claude" model="claude-x" />);
    expect(screen.queryByRole('image')).toBeNull();
  });
  it('shows in a model picker row', async () => {
    await render(<MenuRow first item={{ id: 'm', title: 'gpt-9', mark: 'openai', markLabel: 'OpenAI · gpt-9', onPress: () => undefined }} onPick={() => undefined} />);
    expect(screen.getByLabelText('OpenAI · gpt-9', { exact: false })).toBeTruthy();
  });
});
