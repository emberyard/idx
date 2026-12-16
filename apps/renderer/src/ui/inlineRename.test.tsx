import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { InlineEdit } from './InlineEdit';
import { Row } from './Row';

// ticket 1799: one calm inline rename field, placed in the row's own title slot.
const TITLE = '⚒ Console CRM Dev Work';

it('the field sits inside the row and the agent mark and meta are still drawn while editing', () => {
  render(
    <Row variant="list" size="md" title={TITLE} onClick={vi.fn()} leading={<span data-testid="agent-mark" />} meta={<span data-testid="row-meta" />}
      trailing={<button type="button" data-testid="row-actions">more</button>}
      editor={<InlineEdit value={TITLE} label="Rename chat" onDone={vi.fn()} />} />,
  );
  const row = document.querySelector('[data-kit="row"]')!;
  const field = screen.getByTestId('inline-edit') as HTMLInputElement;
  expect(row.contains(field)).toBe(true);
  expect(row.querySelector('[data-row-body] [data-row-editor]')?.contains(field)).toBe(true);
  expect(screen.getByTestId('agent-mark')).toBeInTheDocument();
  expect(screen.getByTestId('row-meta')).toBeInTheDocument();
  expect(screen.queryByTestId('row-actions')).toBeNull();
  expect(row.querySelector('[data-row-title]')).toBeNull();
  expect(row.querySelector('button[type="button"][data-row-body]')).toBeNull();
  // the emoji is part of the editable value, and the whole value is selected on open
  expect(field.value).toBe(TITLE);
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, TITLE.length]);
  // calm: no border box
  expect(field.className).not.toMatch(/\bborder\b(?!-0)/);
});

it('a row that is not editing is unchanged', () => {
  render(<Row variant="list" size="md" title="Plain" onClick={vi.fn()} />);
  expect(screen.getByRole('button')).toBeInTheDocument();
  expect(screen.queryByTestId('inline-edit')).toBeNull();
});

it('Enter saves, Esc restores, blur saves, empty cancels', async () => {
  const user = userEvent.setup();
  const enter = vi.fn(); const esc = vi.fn(); const blur = vi.fn(); const empty = vi.fn();
  const { unmount } = render(<InlineEdit value="a" label="r" onDone={enter} />);
  await user.keyboard('b{Enter}');
  expect(enter).toHaveBeenCalledWith('b'); unmount();
  const r2 = render(<InlineEdit value="a" label="r" onDone={esc} />);
  await user.keyboard('zz{Escape}');
  expect(esc).toHaveBeenCalledWith(null); r2.unmount();
  const r3 = render(<><InlineEdit value="a" label="r" onDone={blur} /><button type="button">x</button></>);
  await user.keyboard('c');
  await user.click(screen.getByRole('button', { name: 'x' }));
  expect(blur).toHaveBeenCalledWith('c'); r3.unmount();
  render(<InlineEdit value="a" label="r" onDone={empty} />);
  await user.keyboard('{Backspace}{Enter}');
  expect(empty).toHaveBeenCalledWith(null);
});

it('Enter during IME composition does not save', () => {
  const done = vi.fn();
  render(<InlineEdit value="a" label="r" onDone={done} />);
  const f = screen.getByTestId('inline-edit');
  fireEvent.compositionStart(f);
  fireEvent.keyDown(f, { key: 'Enter', keyCode: 229 });
  expect(done).not.toHaveBeenCalled();
  fireEvent.compositionEnd(f);
  fireEvent.keyDown(f, { key: 'Enter' });
  expect(done).toHaveBeenCalledTimes(1);
});

it('allowEmpty lets a blank save clear a custom name', async () => {
  const user = userEvent.setup();
  const done = vi.fn();
  render(<InlineEdit value="Custom" label="r" allowEmpty onDone={done} />);
  await user.keyboard('{Backspace}{Enter}');
  expect(done).toHaveBeenCalledWith('');
});

it('the sidebar rows, project tab and chat header all use the one shared field', () => {
  for (const f of ['sidebar/SessionRow.tsx', 'sidebar/ChatsList.tsx', 'sidebar/ProjectRow.tsx', 'shell/ProjectStrip.tsx', 'chat/SessionHeader.tsx', 'master/MasterRow.tsx', 'browse/Browser.tsx']) {
    const src = readFileSync(join(process.cwd(), 'src', f), 'utf8');
    expect(src, f).toContain("from '../ui/InlineEdit'");
    expect(src, f).not.toMatch(/<input\b|function TitleEditor/);
  }
  for (const f of ['sidebar/SessionRow.tsx', 'sidebar/ChatsList.tsx', 'sidebar/ProjectRow.tsx']) {
    expect(readFileSync(join(process.cwd(), 'src', f), 'utf8'), f).toContain('editor={renaming');
  }
});
