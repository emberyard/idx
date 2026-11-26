import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import { afterEach, describe, expect, it } from 'vitest';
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
    sessions: { get: (id) => ({ id, kind: 'claude', projectId: 'p' }) },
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
});
