import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MODELS } from '#config';
import { makeProfile } from '../test/fixtures';
import { CustomModelDialog } from './CustomModelDialog';
import { clipEverything, tipOf } from '../test/tooltip';

const account = makeProfile({ id: 'gk', label: 'Key', provider: 'gemini', kind: 'gemini-api-key' });

describe('CustomModelDialog', () => {
  it('stays open and shows why when the save rejects, and the typed id is still there', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onSave = vi.fn(async () => { throw new Error('disk full'); });
    render(<CustomModelDialog open account={account} saved={[]} listed={[]} onClose={onClose} onSave={onSave} />);
    await user.type(screen.getByTestId('custom-model-input'), 'my-new-model-x');
    await user.click(screen.getByTestId('custom-model-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('disk full');
    expect(screen.getByRole('dialog', { name: MODELS.custom.dialogTitle })).toBeInTheDocument();
    expect(screen.getByTestId('custom-model-input')).toHaveValue('my-new-model-x');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a saved id that the row clips keeps the full id on hover', () => {
    const id = 'custom-model-with-a-very-long-identifier';
    const undo = clipEverything();
    try {
      render(<CustomModelDialog open account={account} saved={[id]} listed={[]} onClose={() => undefined} onSave={async () => undefined} />);
      expect(screen.getByText(id)).not.toHaveAttribute('title');
      expect(tipOf(screen.getByText(id))).toBe(id);
    } finally { undo(); }
  });
});
