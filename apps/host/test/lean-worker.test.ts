import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { leanLaunch } from '../src/sessions/lean-worker.js';

/** ticket 1919: what an app-started worker leaves out. */
describe('leanLaunch', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const home = (instructions: string): string => {
    const h = mkdtempSync(join(tmpdir(), 'idx-lean-'));
    dirs.push(h);
    mkdirSync(join(h, '.claude'));
    mkdirSync(join(h, 'code', 'shop'), { recursive: true });
    writeFileSync(join(h, '.claude.json'), JSON.stringify({ mcpServers: { eyes: {}, design: {}, 'design-bridge': {}, tracker: {} } }));
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true, 'b@m': false } }));
    writeFileSync(join(h, 'CLAUDE.md'), instructions); // above the project folder, as a person's own rules often are
    return h;
  };

  it('leaves out every plugin and personal server, keeping those the instructions or the task name', () => {
    const h = home('Read images with `eyes` only.');
    const got = leanLaunch({ cwd: join(h, 'code', 'shop'), env: { HOME: h }, task: 'Update the tracker ticket' });
    expect(got).toEqual({ plugins: ['a@m', 'b@m'], mcpServers: ['design', 'design-bridge'] });
  });

  it('matches whole names, and reads an added account from its own folder', () => {
    const h = home('Use design-bridge.');
    expect(leanLaunch({ cwd: h, env: { HOME: h }, task: '' }).mcpServers).toEqual(['eyes', 'design', 'tracker']);
    expect(leanLaunch({ cwd: h, env: { HOME: h, CLAUDE_CONFIG_DIR: join(h, 'none') }, task: '' })).toEqual({ plugins: [], mcpServers: [] });
  });
});
