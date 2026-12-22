import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const made: EventEmitter[] = [];
vi.mock('electron', () => {
  class WebContentsView {
    webContents = Object.assign(new EventEmitter(), { id: 1, ipc: new EventEmitter(), setWindowOpenHandler: () => undefined });
    constructor() { made.push(this.webContents); }
  }
  return { WebContentsView, BrowserWindow: { getAllWindows: () => [] }, nativeImage: {}, session: { fromPartition: () => ({ setPermissionRequestHandler: () => undefined }) } };
});
vi.mock('./page-protocol', async (original) => ({ ...(await original<object>()), installPageProtocol: () => undefined }));

// Ticket 1863: the page view tells the manager when its process dies.
describe('a page view whose process is gone', () => {
  it('reports a crash, not a clean exit', async () => {
    const { createElectronView } = await import('./electron-views');
    const onCrashed = vi.fn();
    createElectronView('persist:t', { onCrashed, onChange: () => undefined } as never);
    made[0]!.emit('render-process-gone', {}, { reason: 'clean-exit' });
    expect(onCrashed).not.toHaveBeenCalled();
    made[0]!.emit('render-process-gone', {}, { reason: 'oom' });
    expect(onCrashed).toHaveBeenCalledOnce();
  });
});
