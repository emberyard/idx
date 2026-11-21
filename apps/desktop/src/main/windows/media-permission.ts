import type { Session, WebContents } from 'electron';
import { isTrustedRendererUrl } from '../ipc/trusted';
import type { RendererEntry } from '../paths';

/**
 * IDX-1268: the app's own windows may use the microphone (dictation in the message box) and nothing else of the camera or screen.
 * Electron approves every permission when no handler is set (docs: session.setPermissionRequestHandler / setPermissionCheckHandler,
 * read 21 Nov 2026 for Electron 44), so this keeps that for every other permission and narrows only `media`: audio only, and only
 * for the app's own page. macOS still asks the person once (NSMicrophoneUsageDescription + the audio-input entitlement).
 */
export function mediaAllowed(url: string, mediaTypes: readonly string[] | undefined, entry: RendererEntry): boolean {
  if (!isTrustedRendererUrl(url, entry)) return false;
  const types = mediaTypes ?? [];
  return types.length > 0 && types.every((t) => t === 'audio');
}

/** The check side (enumerating devices, `permissions.query`): audio from the app's page only. */
export function mediaCheckAllowed(url: string, mediaType: string | undefined, entry: RendererEntry): boolean {
  return isTrustedRendererUrl(url, entry) && (mediaType === 'audio' || mediaType === undefined || mediaType === 'unknown');
}

const installed = new WeakSet<Session>();

/** Once per session (Electron keeps one handler per session). */
export function installMediaPermission(ses: Session, entry: RendererEntry): void {
  if (!ses || installed.has(ses)) return;
  installed.add(ses);
  ses.setPermissionRequestHandler((wc: WebContents | null, permission, callback, details) => {
    if (permission !== 'media') { callback(true); return; }
    const d = details as { requestingUrl?: string; mediaTypes?: string[] };
    callback(mediaAllowed(d.requestingUrl ?? wc?.getURL() ?? '', d.mediaTypes, entry));
  });
  ses.setPermissionCheckHandler((wc, permission, _origin, details) => {
    if (permission !== 'media') return true;
    const d = details as { requestingUrl?: string; mediaType?: string };
    return mediaCheckAllowed(d.requestingUrl ?? wc?.getURL() ?? '', d.mediaType, entry);
  });
}
