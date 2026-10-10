import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from './PermissionCard';

const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf dist' } });
const decisions = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { decision: string }).decision);

it('shows the tool and command and answers by click', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
  const card = screen.getByRole('group', { name: 'Permission request' });
  expect(card).toHaveTextContent('Bash');
  expect(card).toHaveTextContent('rm -rf dist');
  await user.click(screen.getByRole('button', { name: /Allow once/ }));
  expect(decisions(client.calls)).toEqual(['allow']);
});
it('answers with keys 2 and 3 but not while typing', () => {
  const { client } = renderWithIdx(<><input aria-label="other" /><PermissionCard permission={perm} active /></>);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'other' }), { key: '3' });
  expect(decisions(client.calls)).toEqual([]);
  fireEvent.keyDown(window, { key: '2' });
  fireEvent.keyDown(window, { key: '3' });
  expect(decisions(client.calls)).toEqual(['always', 'deny']);
});
it('inactive cards ignore keys', () => {
  const { client } = renderWithIdx(<PermissionCard permission={perm} active={false} />);
  fireEvent.keyDown(window, { key: '1' });
  expect(decisions(client.calls)).toEqual([]);
});

it('uses the driver title and hides Always when the tool does not allow it', () => {
  const p2 = makePermission({ id: 'q', sessionId: 's1', title: 'Run the migration?', allowAlways: false });
  const { client } = renderWithIdx(<PermissionCard permission={p2} active />);
  expect(screen.getByText('Run the migration?')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
  fireEvent.keyDown(window, { key: '2' });
  expect(client.calls).toHaveLength(0);
});
