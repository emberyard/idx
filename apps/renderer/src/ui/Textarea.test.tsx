import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { Textarea } from './Textarea';

it('Enter inserts a newline (send keys belong to the message box)', async () => {
  const user = userEvent.setup();
  render(<Textarea aria-label="Notes" />);
  await user.type(screen.getByLabelText('Notes'), 'a{Enter}b');
  expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('a\nb');
});
it('starts two lines high, grows with its text, and has the ring, the disabled opacity and an invalid edge', () => {
  render(<Textarea aria-label="Notes" />);
  const t = screen.getByLabelText('Notes');
  expect(t).toHaveAttribute('rows', '2');
  expect(t.className).toMatch(/\bmin-h-14\b/);
  expect(t.className).toMatch(/field-sizing:content/);
  expect(t.className).toMatch(/\bfocus-ring\b/);
  expect(t.className).toMatch(/disabled:opacity-\(--idx-effect-disabled-opacity\)/);
  expect(t.className).toMatch(/aria-invalid:border-danger-text/);
});
it('code is mono on the well', () => {
  render(<Textarea variant="code" aria-label="Code" />);
  expect(screen.getByLabelText('Code').className).toMatch(/\bbg-well\b.*\btype-code\b|\btype-code\b.*\bbg-well\b/);
});
