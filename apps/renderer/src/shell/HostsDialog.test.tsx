import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { useHostUi } from '../host/hostSession';
import { HostsDialog } from './HostsDialog';

vi.mock('../store/context', () => ({ useActions: () => ({ openTerminal: async () => null }) }));

describe('Hosts dialog', () => {
  it('says sign-in stays on the host and the token is not an agent login', () => {
    useHostUi.setState({ open: true, label: REMOTE_HOST.copy.thisMac, remote: false, hostId: null });
    render(<HostsDialog />);
    expect(screen.getByText(REMOTE_HOST.copy.signIn)).toBeTruthy();
    expect(REMOTE_HOST.copy.signIn).toBe('Sign in to an agent in a terminal on this host. This app never copies or stores a subscription sign-in.');
    expect(REMOTE_HOST.copy.tokenHelp).toBe("The token is in ~/.config/idx-host on that machine. It only lets this app connect. It is not an agent login.");
  });
});
