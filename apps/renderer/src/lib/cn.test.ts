import { expect, it } from 'vitest';
import { cn } from './cn';

it('a later colour wins: the grey class is dropped, not left to CSS order', () => {
  expect(cn('text-muted-foreground', 'text-error-foreground')).toBe('text-error-foreground');
  expect(cn('text-sidebar-foreground/90', false, 'text-error-foreground')).toBe('text-error-foreground');
  expect(cn('bg-hover', 'bg-sidebar-row-active')).toBe('bg-sidebar-row-active');
});
it('size and colour on the same prefix both stay (text-sm + text-<colour>)', () => {
  expect(cn('text-sm', 'text-error-foreground')).toBe('text-sm text-error-foreground');
  expect(cn('text-2xs text-muted-foreground', 'text-xs')).toBe('text-muted-foreground text-xs');
});
it('knows the token scales: sizes, radii, shadows from @idx/tokens', () => {
  expect(cn('h-control-sm', 'h-full')).toBe('h-full');
  expect(cn('size-icon', 'size-icon-sm')).toBe('size-icon-sm');
  expect(cn('rounded-md', 'rounded-full')).toBe('rounded-full');
  expect(cn('shadow-menu', 'shadow-dialog')).toBe('shadow-dialog');
  expect(cn('w-menu-min', 'max-w-sidebar')).toBe('w-menu-min max-w-sidebar');
});
it('same signature: skips falsy parts', () => {
  expect(cn('a', null, undefined, false, 'b')).toBe('a b');
});
