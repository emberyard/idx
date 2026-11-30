import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToolboxService } from '../src/toolbox/toolbox-service.js';
import { QuietFiles } from '../src/trust/quiet-files.js';

// IDX-1477: a fake vault command (a real child process, a dummy value), the same path a person's `op read {name}` takes.
const vault = fileURLToPath(new URL('./fixtures/fake-vault.mjs', import.meta.url));
const VALUE = 'dummy-vault-value-GITHUB-7f3a9c1e';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function rig(over: Partial<ConstructorParameters<typeof ToolboxService>[0]> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-tbs-')));
  dirs.push(root);
  const home = join(root, 'home');
  const data = join(root, 'data');
  const work = join(root, 'work');
  mkdirSync(home, { recursive: true });
  mkdirSync(work, { recursive: true });
  const sealed = new Map<string, string>();
  const secrets = {
    put: (value: string, hint: string) => { const id = `sec-${sealed.size}-${hint}`; sealed.set(id, value); return id; },
    read: (id: string) => { const value = sealed.get(id); if (value === undefined) throw new Error('missing'); return value; },
    remove: (id: string) => { sealed.delete(id); },
  };
  const quiet = new QuietFiles({ dataDir: data, projects: { get: () => { throw new Error('none'); }, list: () => [] }, now: () => 1, log: () => undefined });
  const logs: string[] = [];
  const box = new ToolboxService({
    dataDir: data, home, projects: { list: () => [] }, secrets, quiet, now: () => 1, log: (m) => { logs.push(m); }, controlOn: () => false,
    sessions: { get: (id) => ({ id, kind: 'claude', projectId: id.startsWith('q') ? 'q' : 'p' }) },
    cwdFor: () => work,
    secretWaitMs: 2000,
    ...over,
  });
  return { box, logs, work };
}

async function withStore(box: ToolboxService): Promise<void> {
  await box.add({ kind: 'server', name: 'Vault', scope: 'user', command: `${process.execPath} ${vault} {name}`, store: true });
  await box.trust(box.status().servers[0]!.id);
}

/** Answer the next consent card for `name` with `decision`. */
async function answer(box: ToolboxService, name: string, decision: 'chat' | 'always' | 'never'): Promise<void> {
  for (let i = 0; i < 50; i++) {
    const ask = box.status().asks?.find((a) => a.secret === name);
    if (ask) { box.secretDecide(ask.id, decision); return; }
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`no ask for ${name}`);
}

// IDX-1551: every test here starts real shell commands. Alone the file takes 7 s; on the busy runner 19 s, and one test or another passed the 5 s default
// (30 Nov, twice, a different test each time). One limit for the file, not one per test.
vi.setConfig({ testTimeout: 20_000 });

describe('IDX-1477: a secret value never reaches tool text', () => {
  it('tb_secret (allowed in this chat) returns the name and status, never the value', async () => {
    const { box, logs } = rig();
    await withStore(box);
    const pending = box.handle(TOOLBOX_COMPAT.secretTool, { name: 'GITHUB' }, 'chat-1');
    await answer(box, 'GITHUB', 'chat');
    const result = await pending;
    expect(result.isError).toBe(false);
    expect(result.text).not.toContain(VALUE);
    expect(result.text).not.toContain('7f3a9c1e');
    expect(result.text).toContain('GITHUB');
    expect(logs.join('\n')).not.toContain(VALUE);
  });

  it('tb_secret says plainly when the store has no value for a name', async () => {
    const { box } = rig();
    await withStore(box);
    const pending = box.handle(TOOLBOX_COMPAT.secretTool, { name: 'MISSING' }, 'chat-1');
    await answer(box, 'MISSING', 'chat');
    expect(await pending).toEqual({ text: TOOLBOX_COMPAT.copy.secretEmpty, isError: true });
  });

  it('tb_run_with_secret puts the value in the command env only and masks it in the output', async () => {
    const { box, work } = rig();
    await withStore(box);
    const cmd = `${process.execPath} -e "console.log('len=' + process.env.GITHUB.length); console.log('echo=' + process.env.GITHUB); console.error('err=' + process.env.GITHUB); console.log('cwd=' + process.cwd())"`;
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: cmd, names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'chat');
    const result = await pending;
    expect(result.isError).toBe(false);
    expect(result.text).toContain(`len=${VALUE.length}`);
    expect(result.text).toContain('echo=');
    expect(result.text).toContain(`cwd=${work}`);
    expect(result.text).not.toContain(VALUE);
    expect(result.text).not.toContain('7f3a9c1e');
  });

  it('tb_run_with_secret refuses without consent and runs nothing', async () => {
    const { box, work } = rig();
    await withStore(box);
    const marker = join(work, 'ran');
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: `touch ${marker}`, names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'never');
    expect(await pending).toEqual({ text: TOOLBOX_COMPAT.copy.secretRefused, isError: true });
    expect(() => realpathSync(marker)).toThrow();
  });

  it('tb_run_with_secret refuses a bad name list and a missing command', async () => {
    const { box } = rig();
    await withStore(box);
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: [] }, 'chat-1')).isError).toBe(true);
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['bad name'] }, 'chat-1')).isError).toBe(true);
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { names: ['GITHUB'] }, 'chat-1')).isError).toBe(true);
  });

  it('the value comes back as text only after the person turns on "Let agents read secret values" (off by default)', async () => {
    const { box } = rig();
    await withStore(box);
    expect(box.status().servers[0]?.secretValues).toBe(false);
    await box.set({ id: box.status().servers[0]!.id, secretValues: true });
    expect(box.status().servers[0]?.secretValues).toBe(true);
    const pending = box.handle(TOOLBOX_COMPAT.secretTool, { name: 'GITHUB' }, 'chat-1');
    await answer(box, 'GITHUB', 'chat');
    expect(await pending).toEqual({ text: VALUE, isError: false });
  });

  it('masks a base64 or URL-encoded copy of the value too', async () => {
    const { box } = rig();
    await withStore(box);
    const cmd = `${process.execPath} -e "const v = process.env.GITHUB; console.log(Buffer.from(v).toString('base64')); console.log(encodeURIComponent(v + '/x'))"`;
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: cmd, names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'always');
    const result = await pending;
    expect(result.text).not.toContain(Buffer.from(VALUE).toString('base64'));
    expect(result.text).not.toContain('7f3a9c1e');
    expect(result.text).toContain(TOOLBOX_COMPAT.copy.runMasked);
  });

  it('the gateway offers both tools with their own input shapes', async () => {
    const { box } = rig();
    await withStore(box);
    const { tools } = await box.bridge({ caller: 'chat-1' });
    expect(tools.find((t) => t.name === TOOLBOX_COMPAT.secretTool)).toMatchObject({ args: 'secret', readOnly: true });
    expect(tools.find((t) => t.name === TOOLBOX_COMPAT.runSecretTool)).toMatchObject({ args: 'runSecret', readOnly: false });
  });

  it('one card for every name of a run, with the exact command; a check grant never allows a run', async () => {
    const { box } = rig();
    await withStore(box);
    const check = box.handle(TOOLBOX_COMPAT.secretTool, { name: 'GITHUB' }, 'chat-1');
    await answer(box, 'GITHUB', 'always');
    expect((await check).isError).toBe(false);
    const run = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'echo hi', names: ['GITHUB', 'OTHER'] }, 'chat-1');
    await answer(box, 'GITHUB, OTHER', 'chat');
    const asks = box.status().asks ?? [];
    expect(asks).toHaveLength(0);
    expect((await run).text).toContain('hi');
    // The card that was shown: exactly one, both names, the command as typed.
    const again = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'echo two', names: ['GITHUB', 'THIRD'] }, 'chat-1');
    let shown: NonNullable<ReturnType<ToolboxService['status']>['asks']> = [];
    for (let i = 0; i < 50 && shown.length === 0; i++) { shown = box.status().asks ?? []; await new Promise((r) => setTimeout(r, 10)); }
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ kind: 'run', names: ['GITHUB', 'THIRD'], command: 'echo two' });
    box.secretDecide(shown[0]!.id, 'never');
    expect(await again).toEqual({ text: TOOLBOX_COMPAT.copy.secretRefused, isError: true });
  });

  it('a run allowed Always in one project is asked again in another', async () => {
    const { box } = rig();
    await withStore(box);
    const first = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'always');
    expect((await first).isError).toBe(false);
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['GITHUB'] }, 'chat-2')).isError).toBe(false);
    const other = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['GITHUB'] }, 'q-chat');
    await answer(box, 'GITHUB', 'never');
    expect((await other).isError).toBe(true);
  });

  it('a command the person chose to hold in Bypass shows the card even with Always; with nothing held nothing extra is asked', async () => {
    const judged: string[] = [];
    const { box } = rig({ judgeCommand: (command) => { judged.push(command); return command.includes('deploy') ? { held: true, reason: 'Publishes or deploys' } : { held: false, reason: '' }; } });
    await withStore(box);
    const first = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'echo ok', names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'always');
    await first;
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'echo ok', names: ['GITHUB'] }, 'chat-1')).isError).toBe(false);
    const held = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'npm run deploy', names: ['GITHUB'] }, 'chat-1');
    let asks: NonNullable<ReturnType<ToolboxService['status']>['asks']> = [];
    for (let i = 0; i < 50 && asks.length === 0; i++) { asks = box.status().asks ?? []; await new Promise((r) => setTimeout(r, 10)); }
    expect(asks[0]).toMatchObject({ kind: 'run', held: 'Publishes or deploys' });
    box.secretDecide(asks[0]!.id, 'never');
    expect((await held).isError).toBe(true);
    expect(judged).toContain('npm run deploy');
  });

  it('an Allow given after the card timed out finds no card and runs nothing', async () => {
    const { box, work } = rig({ secretWaitMs: 50 });
    await withStore(box);
    const marker = join(work, 'late');
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: `touch ${marker}`, names: ['GITHUB'] }, 'chat-1');
    const id = box.status().asks?.[0]?.id;
    expect(await pending).toEqual({ text: TOOLBOX_COMPAT.copy.secretRefused, isError: true });
    expect(() => box.secretDecide(id ?? 'none', 'chat')).toThrow();
    expect(existsSync(marker)).toBe(false);
  });

  it('a time-out kills the whole process group, and a child left running after the command ends is killed too', async () => {
    const { box } = rig({ runTimeoutMs: 600 });
    await withStore(box);
    const slow = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'sleep 30 & echo pid=$!; sleep 30', names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'always');
    const timed = await slow;
    expect(timed.isError).toBe(true);
    expect(timed.text).toContain(TOOLBOX_COMPAT.copy.runTimedOut(1));
    const left = await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'sleep 30 & echo pid=$!', names: ['GITHUB'] }, 'chat-1');
    expect(left.isError).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    for (const r of [timed, left]) {
      const pid = Number(/pid=(\d+)/.exec(r.text)?.[1]);
      expect(pid).toBeGreaterThan(0);
      expect(() => process.kill(pid, 0)).toThrow();
    }
  });

  it('masks first, then cuts: a value across the cut is not half shown', async () => {
    const { box } = rig();
    await withStore(box);
    const pad = TOOLBOX_COMPAT.runSecret.outputChars - 10;
    const cmd = `${process.execPath} -e "process.stdout.write('x'.repeat(${pad}) + process.env.GITHUB + 'y'.repeat(100))"`;
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: cmd, names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'chat');
    const result = await pending;
    expect(result.text).not.toContain(VALUE.slice(0, 10));
    expect(result.text).toContain(TOOLBOX_COMPAT.copy.runCut(TOOLBOX_COMPAT.runSecret.outputChars));
  });

  it('too much output says so in its own words', async () => {
    const { box } = rig();
    await withStore(box);
    const cmd = `${process.execPath} -e "process.stdout.write('a'.repeat(${TOOLBOX_COMPAT.runSecret.maxBuffer + 50_000}) + process.env.GITHUB)"`;
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: cmd, names: ['GITHUB'] }, 'chat-1');
    await answer(box, 'GITHUB', 'chat');
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.text).toContain(TOOLBOX_COMPAT.copy.runTooMuch(TOOLBOX_COMPAT.runSecret.maxBuffer));
    expect(result.text).not.toContain(TOOLBOX_COMPAT.copy.runTimedOut(60));
  });

  it('refuses a name that would replace a system variable, and says when a value is too short to hide', async () => {
    const { box } = rig();
    await withStore(box);
    expect(await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['path'] }, 'chat-1')).toEqual({ text: TOOLBOX_COMPAT.copy.runReserved('path'), isError: true });
    expect((await box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['ld_preload'] }, 'chat-1')).text).toBe(TOOLBOX_COMPAT.copy.runReserved('ld_preload'));
    const pending = box.handle(TOOLBOX_COMPAT.runSecretTool, { command: 'true', names: ['SHORT'] }, 'chat-1');
    await answer(box, 'SHORT', 'chat');
    expect((await pending).text).toContain(TOOLBOX_COMPAT.copy.runShort('SHORT'));
  });
});
