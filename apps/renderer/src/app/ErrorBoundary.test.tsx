import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

function Boom({ msg }: { msg: string }): never { throw new TypeError(msg); }

describe('ErrorBoundary and a stale lazy piece (ticket 1859)', () => {
  afterEach(() => { vi.restoreAllMocks(); sessionStorage.clear(); });
  it('reloads the window for a chunk error and the button reloads for real', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as unknown as Location);
    render(<ErrorBoundary label="This panel"><Boom msg="Failed to fetch dynamically imported module: idx-app://app/assets/BrowserView-x.js" /></ErrorBoundary>);
    expect(reload).toHaveBeenCalled(); // the automatic one
    reload.mockClear();
    fireEvent.click(screen.getByTestId('boundary-reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('an ordinary error keeps the in-place retry and never reloads the window', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as unknown as Location);
    render(<ErrorBoundary label="This panel"><Boom msg="plain bug" /></ErrorBoundary>);
    fireEvent.click(screen.getByTestId('boundary-reload'));
    expect(reload).not.toHaveBeenCalled();
  });
});
