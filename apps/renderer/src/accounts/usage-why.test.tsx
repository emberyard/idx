import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACP_USAGE } from '@idx/protocol/config-acp-agents';
import { renderWithIdx } from '../test/render';
import { UsageArea } from './capabilities';

describe('usage line when the agent has no plan window', () => {
  it('Gemini says why, and the plan meter is not mounted', () => {
    renderWithIdx(<UsageArea account={{ id: 'g', kind: 'gemini-default', provider: 'gemini', env: {} }} meter={<p data-testid="meter">meter</p>} />);
    expect(screen.getByTestId('usage-style-note')).toHaveTextContent(ACP_USAGE.gemini);
    expect(screen.queryByTestId('meter')).toBeNull();
  });

  it('OpenCode and DeepSeek Harness say why; Kimi still shows the meter', () => {
    const { unmount } = renderWithIdx(<UsageArea account={{ id: 'o', kind: 'opencode-default', provider: 'opencode', env: {} }} meter={<p data-testid="meter">meter</p>} />);
    expect(screen.getByTestId('usage-style-note')).toHaveTextContent(ACP_USAGE.opencode);
    unmount();
    const dsh = renderWithIdx(<UsageArea account={{ id: 'd', kind: 'dsh-default', provider: 'dsh', env: {} }} meter={<p data-testid="meter">meter</p>} />);
    expect(screen.getByTestId('usage-style-note')).toHaveTextContent(ACP_USAGE.dsh);
    dsh.unmount();
    renderWithIdx(<UsageArea account={{ id: 'k', kind: 'kimi-default', provider: 'kimi', env: {} }} meter={<p data-testid="meter">meter</p>} />);
    expect(screen.getByTestId('meter')).toBeInTheDocument();
    expect(screen.queryByTestId('usage-style-note')).toBeNull();
  });

  it('an added agent says why there is no plan window', () => {
    renderWithIdx(<UsageArea account={{ id: 'a', kind: 'acp-home', provider: 'acp', env: {} }} meter={<p data-testid="meter">meter</p>} />);
    expect(screen.getByTestId('usage-style-note')).toHaveTextContent(ACP_USAGE.acp);
    expect(screen.queryByTestId('meter')).toBeNull();
  });
});
