import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { setupSteps, type SetupStep, type SetupStepId } from './phoneSetup';

const CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
const make = (ts: Partial<PhoneRemoteStatus['tailscale']>, devices: PhoneRemoteStatus['devices'] = []): PhoneRemoteStatus => ({
  enabled: true, lan: false, port: 47624, listening: 'loopback', lanUrls: [], devices,
  tailscale: { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(47624), ...ts },
});
const by = (s: PhoneRemoteStatus) => Object.fromEntries(setupSteps(s).map((x) => [x.id, x])) as Record<SetupStepId, SetupStep>;
const RUNNING = { installed: true, running: true, backendState: 'Running', cliPath: CLI, dnsName: 'mac.tail1.ts.net', selfLogin: 'ada@example.com' };

describe('IDX-1684: the Tailscale checklist reads only the probe', () => {
  it('step 1 installed: todo with the download link, then done', () => {
    const a = by(make({}));
    expect(a.installed).toMatchObject({ state: 'todo', link: { url: PHONE_REMOTE.tailscale.downloadUrl } });
    expect((['signedIn', 'https', 'serving', 'known', 'phone'] as const).map((k) => a[k].state)).toEqual(Array(5).fill('waiting'));
    expect(by(make({ installed: true })).installed.state).toBe('done');
  });
  it('step 2 signed in: NeedsLogin copies the login command with the found CLI path; Stopped copies up; Running is done; no answer is unknown', () => {
    expect(by(make({ installed: true, cliPath: CLI, backendState: 'NeedsLogin' })).signedIn).toMatchObject({ state: 'todo', command: `${CLI} login` });
    expect(by(make({ installed: true, cliPath: CLI, backendState: 'Stopped' })).signedIn).toMatchObject({ state: 'todo', command: `${CLI} up` });
    expect(by(make({ installed: true })).signedIn).toMatchObject({ state: 'unknown' });
    expect(by(make(RUNNING)).signedIn.state).toBe('done');
  });
  it('step 3 HTTPS: off = todo with the admin link; certs or a serving Mac = done; unreadable = unknown, never done', () => {
    expect(by(make({ ...RUNNING, httpsCerts: false, serving: false })).https).toMatchObject({ state: 'todo', link: { url: PHONE_REMOTE.tailscale.adminDnsUrl } });
    expect(by(make({ ...RUNNING, httpsCerts: true })).https.state).toBe('done');
    expect(by(make({ ...RUNNING, serving: true })).https.state).toBe('done');
    expect(by(make(RUNNING)).https.state).toBe('unknown');
  });
  it('step 4 serving: the exact command has the real port and CLI path; true is done; unreadable is unknown with the command', () => {
    expect(by(make({ ...RUNNING, serving: false })).serving).toMatchObject({ state: 'todo', command: `${CLI} serve --bg --https=443 http://127.0.0.1:47624` });
    expect(by(make({ ...RUNNING, serving: true })).serving.state).toBe('done');
    expect(by(make(RUNNING)).serving).toMatchObject({ state: 'unknown', command: `${CLI} serve --bg --https=443 http://127.0.0.1:47624` });
    expect(by(make({ installed: true, running: true, serving: false })).serving.command).toBe('tailscale serve --bg --https=443 http://127.0.0.1:47624');
  });
  it('step 4 quotes a CLI path that has a space', () => {
    expect(by(make({ ...RUNNING, cliPath: '/Users/a b/tailscale', serving: false })).serving.command).toBe('"/Users/a b/tailscale" serve --bg --https=443 http://127.0.0.1:47624');
  });
  it('step 5 IDX knows the login: done with the account, unknown while Tailscale did not say', () => {
    expect(by(make(RUNNING)).known).toMatchObject({ state: 'done' });
    expect(by(make(RUNNING)).known.help).toContain('ada@example.com');
    const { selfLogin: _s, ...noLogin } = RUNNING;
    expect(by(make(noLogin)).known.state).toBe('unknown');
  });
  it('step 6 phone: names the account; done only after a phone connected over Tailscale', () => {
    expect(by(make(RUNNING)).phone).toMatchObject({ state: 'yours' });
    expect(by(make(RUNNING)).phone.help).toContain('ada@example.com');
    const paired = [{ id: 'd1', name: 'iPhone', pairedAt: 1, lastSeenAt: 2, lastVia: 'tailscale', connected: 0 }] as PhoneRemoteStatus['devices'];
    expect(by(make(RUNNING, paired)).phone.state).toBe('done');
    expect(by(make({ installed: true, running: false })).phone.state).toBe('waiting');
  });
});
