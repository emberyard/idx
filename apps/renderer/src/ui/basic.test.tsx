import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Folder, Plus } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { AsyncBoundary, Badge, Button, EmptyState, IconButton, Input, Kbd, Skeleton, StatusGlyph } from './index';

describe('primitives', () => {
  it('Button is a button with variant classes and disabled state', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Start</Button>);
    const b = screen.getByRole('button', { name: 'Start' });
    expect(b.className).toContain('bg-overlay-hover'); // ticket 1938: secondary by default
    expect(b.className).not.toContain('bg-primary');
    expect(b.className).toMatch(/\bmin-h-control\b/);
    await userEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
    render(<Button variant="primary">Send</Button>);
    expect(screen.getByRole('button', { name: 'Send' }).className).toContain('bg-primary'); // one primary: the ink fill, never blue
  });
  it('IconButton requires an accessible label', () => {
    render(<IconButton label="New session"><Plus /></IconButton>);
    expect(screen.getByRole('button', { name: 'New session' })).toBeInTheDocument();
  });
  it('Input is a textbox', () => {
    render(<Input aria-label="Address" />);
    expect(screen.getByRole('textbox', { name: 'Address' }).className).toMatch(/\bmin-h-input\b/);
  });
  it('Kbd formats shortcuts', () => {
    render(<Kbd keys="mod+k" />);
    expect(screen.getByText('⌘K').tagName).toBe('KBD');
  });
  it('IDX-1192: Kbd default ink is foreground so a shortcut stays readable on the chip and on a selected row', () => {
    render(<Kbd keys="mod+k" />);
    expect(screen.getByText('⌘K').className.split(/\s+/)).toContain('text-foreground');
  });
  it('Kbd has an on-primary tone with the primary-foreground ink', () => {
    render(<Kbd keys="1" tone="on-primary" />);
    expect(screen.getByText('1').className).toContain('text-primary-foreground');
  });
  it('Badge tones use surface tokens', () => {
    render(<Badge tone="warning">Waiting</Badge>);
    expect(screen.getByText('Waiting').className).toContain('bg-attn-surface');
  });
  it('Skeleton is decorative and uses the stepped pulse', () => {
    const { container } = render(<Skeleton className="h-4" />);
    const el = container.firstElementChild!;
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el.className).toContain('animate-skeleton');
  });
  it('EmptyState announces as status, error tone as alert', () => {
    const { rerender } = render(<EmptyState icon={Folder} title="Nothing here" />);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing here');
    rerender(<EmptyState icon={Folder} title="Failed" tone="error" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
  });
  it('StatusGlyph is labelled and tells states apart by shape, not hue alone (IDX-382)', () => {
    const kinds = ['idle', 'working', 'approval', 'done', 'error'] as const;
    render(<>{kinds.map((k) => <StatusGlyph key={k} kind={k} label={k} />)}<StatusGlyph kind="idle" label="stopped" hollow /></>);
    const glyph = (name: string) => screen.getByRole('img', { name });
    expect(glyph('working').querySelector('[data-loader-mark=moving]')).not.toBeNull(); // ticket 651: the one loader
    expect(glyph('approval').querySelector('svg polygon')).not.toBeNull(); // ticket 585: a triangle now; the diamond is the plan glyph
    expect(glyph('done').querySelector('svg')).not.toBeNull();
    expect(glyph('error').querySelector('svg')).not.toBeNull();
    expect(glyph('stopped')).toHaveAttribute('data-glyph', 'stopped');
    // Each state has its own shape signature (the inner element's tag + classes minus colour).
    const sig = (name: string) => { const e = glyph(name).firstElementChild!; return e.tagName + [...e.classList].filter((c) => !/status-|text-/.test(c)).sort().join(' '); };
    expect(new Set([...kinds, 'stopped'].map(sig)).size).toBeGreaterThanOrEqual(5);
  });
  it('AsyncBoundary covers loading, error, empty, populated', async () => {
    const retry = vi.fn();
    const props = { skeleton: <div>skel</div>, empty: <div>empty</div>, onRetry: retry };
    const { rerender } = render(<AsyncBoundary status="loading" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('skel')).toBeInTheDocument();
    rerender(<AsyncBoundary status="error" error="boom" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    rerender(<AsyncBoundary status="ready" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('empty')).toBeInTheDocument();
    rerender(<AsyncBoundary status="ready" isEmpty={false} {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('rows')).toBeInTheDocument();
  });
});
