import type { PermissionDef, PermissionStatus } from '@idx/protocol/config';
import { PERMISSIONS } from '@idx/protocol/config';
import type { PermissionState } from '../../shared/bridge';
import type { PermissionApi } from './fake';

/**
 * IDX-209: the one place that talks to macOS about permissions. Everything it needs from the system comes in through
 * `PermissionProbes`, so tests (and the live check) run it with fakes and no real macOS question can ever appear.
 *
 * Rules: `list()` only READS (no prompt, ever). A prompt happens only inside `grant()`, which the Settings page calls
 * from a button the user pressed.
 */
export interface PermissionProbes {
  platform: string;
  /** Electron `systemPreferences.getMediaAccessStatus` (never prompts). */
  mediaStatus(type: 'camera' | 'microphone' | 'screen'): string;
  /** Electron `systemPreferences.askForMediaAccess` (prompts when undecided). */
  askMedia(type: 'camera' | 'microphone'): Promise<boolean>;
  /** Electron `systemPreferences.isTrustedAccessibilityClient(prompt)`. */
  accessibility(prompt: boolean): boolean;
  /** A path only a process with Full Disk Access can list: 'ok' | 'denied' | 'missing'. Never prompts. */
  readProbe(path: string): 'ok' | 'denied' | 'missing';
  /** Lists a folder, which makes macOS ask when undecided (only called from grant). */
  listFolder(path: string): Promise<'ok' | 'denied'>;
  home: string;
  /** Shows one quiet notification, which makes macOS ask when undecided (only called from grant). */
  notify(title: string, body: string): void;
  /** `osascript` against one app (only called from grant). */
  osascript(app: string): Promise<{ code: number; stderr: string }>;
  isRunning(processName: string): Promise<boolean>;
  /** One short connection to a private-range address, which makes macOS ask when undecided (only called from grant). */
  touchLocalNetwork(): Promise<void>;
  /** `socketfilterfw --getglobalstate` text, or null. */
  firewallState(): Promise<string | null>;
  loginItem(): boolean;
  setLoginItem(on: boolean): void;
  openUrl(url: string): Promise<void>;
  /** What IDX itself saw when it asked (macOS does not let it read these). */
  memory: { get(id: string): PermissionStatus | undefined; set(id: string, s: PermissionStatus): void };
}

const mediaToStatus = (s: string): PermissionStatus =>
  s === 'granted' ? 'granted' : s === 'not-determined' ? 'not-asked' : s === 'denied' || s === 'restricted' ? 'denied' : 'unknown';

export class PermissionBackend implements PermissionApi {
  readonly #p: PermissionProbes;
  constructor(probes: PermissionProbes) { this.#p = probes; }

  #def(id: string): PermissionDef {
    const d = PERMISSIONS.defs.find((x) => x.id === id);
    if (!d) throw new Error(`unknown permission ${id}`);
    return d;
  }

  #fullDisk(): PermissionStatus {
    const r = this.#p.readProbe(`${this.#p.home}/${'Library/Safari'}`);
    return r === 'ok' ? 'granted' : r === 'denied' ? 'denied' : 'unknown';
  }

  async #state(d: PermissionDef): Promise<PermissionState> {
    if (this.#p.platform !== 'darwin') return this.#offMac(d);
    const p = this.#p;
    switch (d.id) {
      case 'fullDisk': return { id: d.id, status: this.#fullDisk() };
      case 'accessibility': return { id: d.id, status: p.accessibility(false) ? 'granted' : 'denied' };
      case 'camera': return { id: d.id, status: mediaToStatus(p.mediaStatus('camera')) };
      case 'microphone': return { id: d.id, status: mediaToStatus(p.mediaStatus('microphone')) };
      case 'screenRecording': return { id: d.id, status: mediaToStatus(p.mediaStatus('screen')) };
      case 'loginItem': return { id: d.id, status: p.loginItem() ? 'granted' : 'not-asked' };
      case 'firewall': {
        const t = await p.firewallState();
        const on = t === null ? undefined : /enabled/i.test(t) && !/disabled/i.test(t);
        return { id: d.id, status: 'unknown', detail: on === undefined ? 'Could not read the firewall.' : on ? 'The firewall is on, so macOS may ask about dev servers.' : 'The firewall is off, so macOS will not ask.' };
      }
      default: {
        if (d.id in PERMISSIONS.folders && this.#fullDisk() === 'granted') return { id: d.id, status: 'granted', detail: 'Covered by Full Disk Access.' };
        const seen = p.memory.get(d.id);
        if (d.detect === 'remembered') return { id: d.id, status: seen ?? 'not-asked', ...(seen === undefined ? { detail: 'IDX cannot read this until it asks once.' } : {}) };
        return { id: d.id, status: seen ?? 'unknown', ...(d.detect === 'none' ? { detail: 'macOS does not let apps read this one.' } : {}) };
      }
    }
  }

  /**
   * Off macOS, rows the OS cannot answer are omitted (Full Disk, Accessibility, TCC panes).
   * Camera, microphone, and the login item are real Electron questions on Linux and Windows.
   */
  #offMac(d: PermissionDef): PermissionState {
    const p = this.#p;
    if (d.id === 'camera' || d.id === 'microphone') return { id: d.id, status: mediaToStatus(p.mediaStatus(d.id)) };
    if (d.id === 'loginItem') return { id: d.id, status: p.loginItem() ? 'granted' : 'not-asked' };
    return { id: d.id, status: 'unknown', detail: 'This check is only on macOS.' };
  }

  /** Every row's status. Reads only; never shows a macOS question. */
  async list(): Promise<PermissionState[]> {
    const defs = this.#p.platform === 'darwin'
      ? PERMISSIONS.defs
      : PERMISSIONS.defs.filter((d) => d.id === 'camera' || d.id === 'microphone' || d.id === 'loginItem');
    return Promise.all(defs.map((d) => this.#state(d)));
  }

  /** The user pressed "Grant now" for `id`: this is the one place a macOS question may appear. */
  async grant(id: string): Promise<PermissionState> {
    const d = this.#def(id);
    const p = this.#p;
    if (p.platform !== 'darwin') {
      if (id === 'camera' || id === 'microphone') await p.askMedia(id);
      else if (id === 'loginItem') p.setLoginItem(true);
      return this.#state(d);
    }
    if (d.how !== 'prompt') return this.#state(d);
    if (id === 'notifications') {
      p.notify('Notifications are on', 'IDX will tell you when a chat needs you.');
      p.memory.set(id, 'unknown');
    } else if (id in PERMISSIONS.folders) {
      const r = await p.listFolder(`${p.home}/${PERMISSIONS.folders[id]}`);
      p.memory.set(id, r === 'ok' ? 'granted' : 'denied');
    } else if (id in PERMISSIONS.automationApps) {
      const t = PERMISSIONS.automationApps[id]!;
      if (!(await p.isRunning(t.process)) && t.app !== 'System Events') {
        return { id, status: p.memory.get(id) ?? 'not-asked', detail: `Open ${t.app} first, then press Grant now. IDX never launches it for you.` };
      }
      const r = await p.osascript(t.app);
      if (r.code === 0) p.memory.set(id, 'granted');
      else if (r.stderr.includes(PERMISSIONS.osascript.denied)) p.memory.set(id, 'denied');
      else return { id, status: p.memory.get(id) ?? 'not-asked', detail: 'macOS did not answer. Try again.' };
    } else if (id === 'accessibility') {
      p.accessibility(true);
    } else if (id === 'camera' || id === 'microphone') {
      await p.askMedia(id);
    } else if (id === 'localNetwork') {
      await p.touchLocalNetwork();
      p.memory.set(id, 'unknown');
    } else if (id === 'loginItem') {
      p.setLoginItem(true);
    }
    return this.#state(d);
  }

  /** Opens the fixed System Settings pane of `id`. The renderer never supplies a URL. */
  async openPane(id: string): Promise<boolean> {
    const d = this.#def(id);
    if (this.#p.platform !== 'darwin' || d.pane === null) return false;
    const url = PERMISSIONS.panes[d.pane];
    if (!url) return false;
    await this.#p.openUrl(url);
    return true;
  }
}
