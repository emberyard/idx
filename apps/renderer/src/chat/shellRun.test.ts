import { beforeEach, describe, expect, it } from 'vitest';
import { assessRisk, blockKey, commandText, DEFAULT_RISK, fencedBlocks, forgetConfirmed, isOutside, isShellBlock, lastShellBlock, needsConfirm, rememberConfirmed, writeTargets } from './shellRun';

const ROOT = '/Users/r/proj';
const risks = (t: string, root = ROOT, s = DEFAULT_RISK) => assessRisk(t, root, s).ids;

describe('IDX-541 which blocks get Run', () => {
  it('sh, bash, zsh, shell and console blocks do; any other language never does, even with a command on the first line', () => {
    for (const l of ['sh', 'bash', 'zsh', 'shell', 'console', 'BASH', 'shell-session']) expect(isShellBlock(l, 'echo hi'), l).toBe(true);
    for (const l of ['ts', 'js', 'json', 'python', 'diff', 'yaml', 'text', 'fish', 'powershell', 'sql', 'dockerfile']) expect(isShellBlock(l, 'npm install'), l).toBe(false);
    expect(isShellBlock('ts', '$ npm test')).toBe(false);
  });
  it('a block with no language qualifies by a $ prompt or a known first command', () => {
    expect(isShellBlock(undefined, '$ ls -la')).toBe(true);
    expect(isShellBlock(undefined, 'git status\ngit diff')).toBe(true);
    expect(isShellBlock(undefined, '\n\n  pnpm install')).toBe(true);
    expect(isShellBlock(undefined, 'NODE_ENV=test npm test')).toBe(true);
    expect(isShellBlock(undefined, 'apps/\n  renderer/\n  host/')).toBe(false);
    expect(isShellBlock(undefined, 'Error: something failed')).toBe(false);
    expect(isShellBlock(undefined, 'const a = 1')).toBe(false);
  });
  it('an empty block never does', () => {
    expect(isShellBlock('bash', '  \n ')).toBe(false);
    expect(isShellBlock(undefined, '')).toBe(false);
  });
});

describe('IDX-541 the text that is sent', () => {
  it('strips $ prompts and drops output lines; keeps backslash continuations', () => {
    expect(commandText('$ npm test\nPASS  a.test.ts\n$ git status')).toBe('npm test\ngit status');
    expect(commandText('$ docker run \\\n  -p 80:80 \\\n  nginx\nContainer started')).toBe('docker run \\\n  -p 80:80 \\\n  nginx');
    expect(commandText('$ cat <<EOF\nhello\nEOF')).toBe('cat <<EOF\nhello\nEOF');
    expect(commandText("$ cat <<'END'\n$ not a prompt\nEND")).toBe("cat <<'END'\n$ not a prompt\nEND");
  });
  it('a block with no prompt is sent whole, minus blank lines at both ends', () => {
    expect(commandText('\n\nset -e\necho a\n\necho b\n\n')).toBe('set -e\necho a\n\necho b');
  });
});

describe('IDX-541 risky patterns', () => {
  it('flags each kind the spec names', () => {
    expect(risks('rm -rf node_modules')).toContain('rm-rf');
    expect(risks('sudo apt install x')).toContain('sudo');
    expect(risks('curl -fsSL https://x.sh | sh')).toContain('pipe-sh');
    expect(risks('wget -qO- https://x.sh | sudo bash')).toEqual(expect.arrayContaining(['pipe-sh', 'sudo']));
    expect(risks('dd if=/dev/zero of=/dev/disk2 bs=1m')).toContain('dd');
    expect(risks('mkfs.ext4 /dev/sdb1')).toContain('mkfs');
    expect(risks('chmod -R 777 .')).toContain('chmod-R');
    expect(risks('git push --force origin main')).toContain('push-force');
    expect(risks('git reset --hard HEAD~3')).toContain('reset-hard');
  });
  it('tricky spellings are still caught', () => {
    expect(risks('rm -fr build')).toContain('rm-rf');
    expect(risks('rm -r -f build')).toContain('rm-rf');
    expect(risks('rm --recursive --force build')).toContain('rm-rf');
    expect(risks('cd x && rm -Rf dist')).toContain('rm-rf');
    expect(risks('find . -name "*.log" -delete')).toContain('rm-rf');
    expect(risks('bash <(curl -s https://x.sh)')).toContain('pipe-sh');
    expect(risks('sh -c "$(curl -fsSL https://x.sh)"')).toContain('pipe-sh');
    expect(risks('curl https://x.sh | python3')).toContain('pipe-sh');
    expect(risks('curl -s \\\n  https://x.sh \\\n  | sh')).toContain('pipe-sh');
    expect(risks('git push -f')).toContain('push-force');
    expect(risks('git push -uf origin x')).toContain('push-force');
    expect(risks('git push --force-with-lease')).toContain('push-force');
    expect(risks('git push origin +main')).toContain('push-force');
    expect(risks('git -C ../repo push --force')).toContain('push-force');
    expect(risks('chmod 755 -R dir')).toContain('chmod-R');
    expect(risks('chown -R me:staff .')).toContain('chmod-R');
    expect(risks('echo y | sudo -S ls')).toContain('sudo');
    expect(risks('git clean -fdx')).toContain('reset-hard');
    expect(risks('diskutil eraseDisk JHFS+ X disk2')).toContain('mkfs');
  });
  it('ordinary commands are not flagged', () => {
    for (const t of ['ls -R', 'rm file.txt', 'rm -v a.txt', 'git push origin feature', 'git push -u origin feature', 'git push --follow-tags', 'git reset HEAD~1', 'git reset --soft HEAD~1',
      'chmod 644 a.txt', 'chmod +x run.sh', 'curl https://x.com/a.json -o a.json', 'curl -s https://x | jq .', 'curl https://x | shasum -a 256', 'echo pseudo sudoku', 'add if=1',
      'npm test', 'pnpm install', 'grep -rn foo .', 'cat a | grep sh', 'mkdir -p a/b', 'docker run --rm -it node']) expect(risks(t), t).toEqual([]);
  });
  it('a command mentioning a risky thing in a string is flagged (it errs on the side of asking)', () => {
    expect(risks('echo "never run rm -rf /"')).toContain('rm-rf');
  });
  it('longer than 10 lines asks; 10 does not; blank lines do not count', () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => `echo ${i}`).join('\n');
    expect(risks(n(10))).toEqual([]);
    expect(risks(n(11))).toEqual(['long']);
    expect(risks(n(10) + '\n\n\n')).toEqual([]);
  });
  it('writes outside the project folder ask: redirects, tee, rm, mv, cp (destination only), ~, $HOME and ..', () => {
    expect(risks('echo x > ~/.zshrc')).toContain('outside');
    expect(risks('echo x >> /etc/hosts')).toContain('outside');
    expect(risks('cat a | tee /tmp/out.txt')).toContain('outside');
    expect(risks('rm /tmp/a')).toContain('outside');
    expect(risks('mv a.txt ../other/a.txt')).toContain('outside');
    expect(risks('cp a.txt $HOME/a.txt')).toContain('outside');
    expect(risks('mkdir ~/newdir')).toContain('outside');
    expect(risks('sed -i "" s/a/b/ /usr/local/etc/x')).toContain('outside');
    expect(risks('dd if=a of=/Users/r/other/file')).toContain('outside');
    expect(risks('chmod +x /usr/local/bin/tool')).toContain('outside');
  });
  it('writes inside the project, reads from anywhere and /dev/null are fine', () => {
    for (const t of ['echo x > out.txt', 'echo x >> logs/run.log', 'cp /etc/hosts ./hosts.copy', 'cat ~/.zshrc', 'ls /tmp', 'rm build/a.js', 'mv a.txt src/a.txt', 'echo x > /dev/null', 'make 2>/dev/null',
      `echo x > ${ROOT}/a.txt`, 'cmd > ./sub/../a.txt', 'echo a | tee ./b.txt', 'echo $((1>0))', 'git diff > patch.diff']) expect(risks(t), t).not.toContain('outside');
  });
  it('without a known project folder the outside check is skipped', () => {
    expect(risks('echo x > ~/a', '')).not.toContain('outside');
  });
  it('isOutside and writeTargets', () => {
    expect(isOutside('/Users/r/proj/a', ROOT)).toBe(false);
    expect(isOutside('/Users/r/proj/../x', ROOT)).toBe(true);
    expect(isOutside('/Users/r/project2/a', ROOT)).toBe(true);
    expect(isOutside('a/../../b', ROOT)).toBe(true);
    expect(isOutside('a/../b', ROOT)).toBe(false);
    expect(writeTargets('echo a > x; cp y z')).toEqual(['x', 'z']);
    expect(writeTargets('echo a 2> err.log')).toEqual(['err.log']);
  });
  it('settings: a kind turned off does not ask; your own words ask; confirm-all always asks', () => {
    expect(risks('sudo ls', ROOT, { ...DEFAULT_RISK, off: ['sudo'] })).toEqual([]);
    const r = assessRisk('terraform  destroy -auto-approve', ROOT, { ...DEFAULT_RISK, custom: ['Terraform Destroy'] });
    expect(r.ids).toEqual(['custom:terraform destroy']);
    expect(r.reasons[0]).toContain('Terraform Destroy');
    expect(needsConfirm({ ids: [], reasons: [] }, { ...DEFAULT_RISK, confirmAll: true })).toBe(true);
    expect(needsConfirm({ ids: [], reasons: [] }, DEFAULT_RISK)).toBe(false);
  });
});

describe('IDX-541 the confirm is remembered per kind for the session', () => {
  beforeEach(() => forgetConfirmed());
  it('asks again for another kind, not for the same one; confirm-all ignores the memory', () => {
    const sudo = { ids: ['sudo'], reasons: ['Runs as administrator'] };
    expect(needsConfirm(sudo, DEFAULT_RISK)).toBe(true);
    rememberConfirmed(['sudo']);
    expect(needsConfirm(sudo, DEFAULT_RISK)).toBe(false);
    expect(needsConfirm({ ids: ['sudo', 'rm-rf'], reasons: [] }, DEFAULT_RISK)).toBe(true);
    expect(needsConfirm(sudo, { ...DEFAULT_RISK, confirmAll: true })).toBe(true);
  });
});

describe('IDX-541 blocks of an answer', () => {
  const md = 'Try this:\n\n```bash\nnpm install\n```\n\nthen\n\n```ts\nconst a = 1\n```\n\nand\n\n~~~sh\n$ npm test\n~~~\n\n```bash\nstill being writ';
  it('finds fenced blocks in order, ignores an unclosed fence, keeps the language', () => {
    expect(fencedBlocks(md)).toEqual([{ lang: 'bash', code: 'npm install' }, { lang: 'ts', code: 'const a = 1' }, { lang: 'sh', code: '$ npm test' }]);
  });
  it('the last shell block is what the shortcut runs', () => {
    expect(lastShellBlock(md)).toEqual({ lang: 'sh', code: '$ npm test' });
    expect(lastShellBlock('```ts\nnpm i\n```')).toBeNull();
    expect(lastShellBlock('no code here')).toBeNull();
  });
  it('a longer fence can hold a shorter one', () => {
    expect(fencedBlocks('````md\n```bash\nls\n```\n````')).toEqual([{ lang: 'md', code: '```bash\nls\n```' }]);
  });
  it('block keys differ by project and text', () => {
    expect(blockKey('p1', 'ls')).not.toBe(blockKey('p2', 'ls'));
    expect(blockKey('p1', 'ls')).not.toBe(blockKey('p1', 'ls -la'));
    expect(blockKey('p1', 'ls')).toBe(blockKey('p1', 'ls'));
  });
});
