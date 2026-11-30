import { describe, expect, it, vi } from 'vitest';
import { installMediaPermission, mediaAllowed, mediaCheckAllowed } from './media-permission';

const dev = { kind: 'url', url: 'http://localhost:5173/' } as const;
const file = { kind: 'file', path: '/Applications/X.app/Contents/Resources/app/renderer/index.html' } as const;

describe('IDX-1268: the microphone permission for dictation', () => {
  it('allows audio for the app page only (dev server and packaged file)', () => {
    expect(mediaAllowed('http://localhost:5173/#/chat', ['audio'], dev)).toBe(true);
    expect(mediaAllowed('file:///Applications/X.app/Contents/Resources/app/renderer/index.html', ['audio'], file)).toBe(true);
  });
  it('refuses the camera, the screen, an empty request and any other page', () => {
    expect(mediaAllowed('http://localhost:5173/', ['video'], dev)).toBe(false);
    expect(mediaAllowed('http://localhost:5173/', ['audio', 'video'], dev)).toBe(false);
    expect(mediaAllowed('http://localhost:5173/', [], dev)).toBe(false);
    expect(mediaAllowed('http://localhost:5173/', undefined, dev)).toBe(false);
    expect(mediaAllowed('https://example.com/', ['audio'], dev)).toBe(false);
    expect(mediaAllowed('file:///tmp/other.html', ['audio'], file)).toBe(false);
    expect(mediaAllowed('', ['audio'], dev)).toBe(false);
  });
  it('the check side follows the same rule', () => {
    expect(mediaCheckAllowed('http://localhost:5173/', 'audio', dev)).toBe(true);
    expect(mediaCheckAllowed('http://localhost:5173/', 'video', dev)).toBe(false);
    expect(mediaCheckAllowed('https://example.com/', 'audio', dev)).toBe(false);
  });
  it('installs once per session and leaves every other permission as Electron allows it', () => {
    let request: ((wc: unknown, p: string, cb: (ok: boolean) => void, d: unknown) => void) | null = null;
    let check: ((wc: unknown, p: string, o: string, d: unknown) => boolean) | null = null;
    const ses = { setPermissionRequestHandler: vi.fn((h) => { request = h; }), setPermissionCheckHandler: vi.fn((h) => { check = h; }) };
    installMediaPermission(ses as never, dev);
    installMediaPermission(ses as never, dev);
    expect(ses.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
    const answers: boolean[] = [];
    request!(null, 'clipboard-sanitized-write', (ok) => answers.push(ok), {});
    request!(null, 'media', (ok) => answers.push(ok), { requestingUrl: 'http://localhost:5173/', mediaTypes: ['audio'] });
    request!(null, 'media', (ok) => answers.push(ok), { requestingUrl: 'http://localhost:5173/', mediaTypes: ['video'] });
    expect(answers).toEqual([true, true, false]);
    expect(check!(null, 'notifications', '', {})).toBe(true);
    expect(check!(null, 'media', '', { requestingUrl: 'https://evil.example/', mediaType: 'audio' })).toBe(false);
  });
});
