import { describe, expect, it } from 'vitest';
import { AlwaysAllowMemory, alwaysLabel, alwaysPatterns, alwaysScope, cloudAction, commandAllowedBy, commandHeadline, commandPlainSentence, describeCommand, splitSteps } from '../src/command-steps.js';
import { STEP_TAGS } from '../src/config-approval-card.js';

// IDX-660: the real request from Rahul's Grok chat (27 Oct 2026, 15:12 IST).
const REAL = `aws ec2 describe-key-pairs --region us-east-1 --query 'KeyPairs[].KeyName' --output text; echo; test -s "$HOME/.cache/huggingface/token" && echo HF_TOKEN_PRESENT || echo NO_TOKEN; aws ec2 describe-instances --region us-east-1 --instance-ids i-0a3ce1c363920a1d0 --query 'Reservations[0].Instances[0].{State:State.Name,Subnet:SubnetId,Key:KeyName,Az:Placement.AvailabilityZone}' --output json`;

describe('splitSteps', () => {
  it('splits on ; && || | and keeps each step’s exact text', () => {
    const s = splitSteps(REAL);
    expect(s.map((x) => x.op)).toEqual([null, ';', ';', '&&', '||', ';']);
    expect(s[0]!.text).toBe(`aws ec2 describe-key-pairs --region us-east-1 --query 'KeyPairs[].KeyName' --output text`);
    expect(s[2]!.text).toBe('test -s "$HOME/.cache/huggingface/token"');
    expect(s[5]!.text.startsWith('aws ec2 describe-instances')).toBe(true);
  });
  it('never splits inside quotes, $( ), backticks or a here-doc', () => {
    expect(splitSteps(`echo "a; b && c" | wc -l`).map((x) => x.text)).toEqual(['echo "a; b && c"', 'wc -l']);
    expect(splitSteps('echo $(ls; pwd) && date')).toHaveLength(2);
    expect(splitSteps('echo `ls | wc`; date')).toHaveLength(2);
    const here = splitSteps("cat > notes.txt <<'EOF'\nline; one && two\nEOF\nls");
    expect(here.map((x) => x.text)).toEqual(["cat > notes.txt <<'EOF'\nline; one && two\nEOF", 'ls']);
  });
  it('keeps a loop or an if block as one step', () => {
    expect(splitSteps('for d in a b; do echo $d; done; ls')).toHaveLength(2);
    expect(splitSteps('if test -f x; then rm x; fi')).toHaveLength(1);
  });
  it('2>&1 and &> are redirects, not separators', () => {
    expect(splitSteps('npm test 2>&1 | tail -5').map((x) => x.text)).toEqual(['npm test 2>&1', 'tail -5']);
    expect(splitSteps('make &> log.txt')).toHaveLength(1);
  });
});

describe('IDX-857 / 858 / 861 / 863: the reader gives plain tags to help, stops, background jobs, comments and shell words', () => {
  const words = (s: string) => s.split(' ');
  const tags = (c: string): string[] => describeCommand(c).steps.map((s) => s.tag);
  it('help and version only read', () => {
    expect(tags('daytona create --help 2>&1 | head -50')).toEqual(['read', 'read']);
    expect(tags('modal --help')).toEqual(['read']);
    expect(tags('opencode run --help')).toEqual(['read']);
    expect(tags('rm -rf ~ --help')).toEqual(['delete']);
    expect(tags('modal run --detach x.py')).toEqual(['spend']);
  });
  it('stop is "stops or checks", not a spend; launch is still a spend; a delete is still a delete', () => {
    expect(cloudAction(words('modal app stop ap-1'))).toMatchObject({ verb: 'manage', provider: 'Modal' });
    expect(cloudAction(words('aws ec2 stop-instances --instance-ids i-1'))).toMatchObject({ verb: 'manage' });
    expect(cloudAction(words('modal billing summary'))).toMatchObject({ verb: 'read' });
    expect(tags('modal app stop -y ap-1')).toEqual(['manage']);
    expect(tags('pkill -f "modal run"')).toEqual(['manage']);
    expect(tags('kill -0 $(cat /tmp/p.pid)')).toEqual(['read']);
    expect(tags('modal run --detach x.py')).toEqual(['spend']);
    expect(tags('aws ec2 terminate-instances --instance-ids i-1')).toEqual(['delete']);
    expect(describeCommand('modal app stop ap-1').danger).toBe(false);
  });
  it('a background job shows its purpose (disown is not a command to read)', () => {
    const d = describeCommand('nohup python3 serve.py > /tmp/o.log 2>&1 & disown');
    expect(d.steps.map((s) => s.tag)).toEqual(['files', 'read']); // the log redirect writes a file; `disown` is a listed, uncounted word
    expect(d.counted.map((s) => s.tag)).toEqual(['files']);
    expect(describeCommand('nohup python3 serve.py &  disown').steps.map((s) => s.tag)).not.toContain('unknown');
    expect(describeCommand('nohup python3 serve.py & disown').counted.map((s) => s.tag)).toEqual(['runs']);
    expect(commandHeadline(describeCommand('nohup python3 serve.py & disown'), 'Claude')).toBe('Claude wants to run a command that runs code');
    expect(tags('sleep 3 & disown; echo started')).not.toContain('unknown');
  });
  it('comments, case arms, `command -v`, local, function definitions are not unknown commands', () => {
    expect(tags('# upload the token\nls')).toEqual(['read', 'read']);
    expect(tags('case "$T" in *:*) A="$T";; *) A="x:$T";; esac')).not.toContain('unknown');
    expect(tags('command -v gcloud')).toEqual(['read']);
    expect(tags('f() {\nlocal url="$1"\n}')).not.toContain('unknown');
    expect(tags('for c in a b; do command -v $c >/dev/null && echo ok; done')).not.toContain('unknown');
  });
  it('a `)` glued to /dev/null closes the group, it is not a file written', () => {
    expect(tags('(cat x 2>/dev/null)')).toEqual(['read']);
    expect(tags('(sleep 9; echo hi) >/tmp/o 2>&1')).toEqual(['files']);
    expect(tags('cat x 2>/dev/null)')).toEqual(['read']);
    expect(tags('(echo x > out.txt)')).toEqual(['files']);
  });
});

describe('cloudAction', () => {
  const words = (s: string) => s.split(' ');
  it('reads the verb, not the CLI name', () => {
    expect(cloudAction(words('aws ec2 describe-instances --region us-east-1'))).toMatchObject({ verb: 'read', provider: 'AWS', pattern: 'aws ec2 describe-*' });
    expect(cloudAction(words('aws --region us-east-1 ec2 describe-key-pairs'))).toMatchObject({ verb: 'read', action: 'ec2 describe-key-pairs' });
    expect(cloudAction(words('aws --debug s3 ls'))).toMatchObject({ verb: 'read', action: 's3 ls' });
    expect(cloudAction(words('aws ec2 run-instances --image-id ami-1'))).toMatchObject({ verb: 'spend' });
    expect(cloudAction(words('aws ec2 terminate-instances --instance-ids i-1'))).toMatchObject({ verb: 'delete' });
    expect(cloudAction(words('aws sts get-caller-identity'))).toMatchObject({ verb: 'read' });
    expect(cloudAction(words('gcloud compute instances list'))).toMatchObject({ verb: 'read', provider: 'Google Cloud' });
    expect(cloudAction(words('gcloud compute instances create vm-1 --zone x'))).toMatchObject({ verb: 'spend' });
    expect(cloudAction(words('gcloud compute instances describe run-1'))).toMatchObject({ verb: 'read' });
    expect(cloudAction(words('az vm list'))).toMatchObject({ verb: 'read', provider: 'Azure' });
    expect(cloudAction(words('az group delete -n rg'))).toMatchObject({ verb: 'delete' });
    expect(cloudAction(words('kubectl get pods'))).toMatchObject({ verb: 'read' });
    expect(cloudAction(words('terraform destroy'))).toMatchObject({ verb: 'delete' });
    expect(cloudAction(words('terraform apply'))).toMatchObject({ verb: 'spend' });
  });
  it('an action it does not know is unknown, never high', () => {
    expect(cloudAction(words('aws ec2 frobnicate-things'))).toMatchObject({ verb: 'unknown' });
  });
  it('is null for anything else', () => {
    expect(cloudAction(words('ls -la'))).toBeNull();
  });
});

describe('describeCommand + commandHeadline', () => {
  it('the real request: three read-only checks, two on AWS, not red', () => {
    const d = describeCommand(REAL);
    expect(d.counted.map((s) => s.tag)).toEqual(['read', 'read', 'read']);
    expect(d.danger).toBe(false);
    expect(commandHeadline(d, 'Grok')).toBe('Grok wants to run 3 read-only checks (2 on AWS)');
  });
  it('all on one cloud', () => {
    expect(commandHeadline(describeCommand('aws ec2 describe-vpcs; aws ec2 describe-subnets'), 'Grok')).toBe('Grok wants to run 2 read-only checks on AWS');
    expect(commandHeadline(describeCommand('aws s3 ls'), 'Claude')).toBe('Claude wants to run a read-only check on AWS');
  });
  it('red only for delete or spend', () => {
    expect(describeCommand('aws ec2 run-instances --count 1').danger).toBe(true);
    expect(describeCommand('rm -rf build').danger).toBe(true);
    expect(describeCommand('mkdir out && cp a out/').danger).toBe(false);
    expect(describeCommand('curl https://example.com').danger).toBe(false);
    expect(describeCommand('frobnicate --all').danger).toBe(false);
  });
  it('mixed steps list their counts worst first', () => {
    expect(commandHeadline(describeCommand('ls; rm a.txt; cp b c; cat d'), 'Claude')).toBe('Claude wants to run 4 steps: 1 deletes, 1 changes files, 2 read-only');
    expect(commandHeadline(describeCommand('rm -rf ./build'), 'Claude')).toBe('Claude wants to delete files');
  });
  it('tags', () => {
    const tag = (c: string) => describeCommand(c).steps[0]!.tag;
    expect(tag('echo hi > out.txt')).toBe('files');
    expect(tag('echo hi > /dev/null')).toBe('read');
    expect(tag('git status')).toBe('read');
    expect(tag('git push origin main')).toBe('network');
    expect(tag('git clean -fd')).toBe('delete');
    expect(tag('npm install')).toBe('files');
    expect(tag('npm test')).toBe('runs');
    expect(tag('sed -i "" s/a/b/ f.txt')).toBe('files');
    expect(tag('find . -name x -delete')).toBe('delete');
    expect(tag('FOO=1 env BAR=2 cat x')).toBe('read');
    expect(tag('sudo cat /etc/hosts')).toBe('files');
    expect(tag('frobnicate')).toBe('unknown');
    expect(tag('for f in *.log; do rm $f; done')).toBe('delete');
  });
  it('every tag has its words', () => {
    for (const t of Object.values(STEP_TAGS)) { expect(t.label).not.toBe(''); expect(t.count(2)).toContain('2'); }
  });
});

describe('Always allow scope', () => {
  it('IDX-1183 UX-13: the button never says more than its hover text: a chat-only scope says "this chat" on the button, a project scope says so in its hover text', () => {
    const bash = { tool: 'Bash', input: { command: 'git status' } };
    const rule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git status:*' }], behavior: 'allow', destination: 'localSettings' };
    for (const cli of ['claude', 'cursor', 'grok', 'gemini']) {
      for (const extra of [{}, { suggestions: [rule] }]) {
        const scope = alwaysScope(cli, { ...bash, ...extra });
        const chatOnly = scope.hint.startsWith('For the rest of this chat');
        expect(alwaysLabel(scope).startsWith('For this chat:'), `${cli} ${scope.kind}`).toBe(chatOnly);
        if (!chatOnly) expect(scope.hint).toMatch(/project/);
      }
    }
  });
  it('patterns per non-trivial part; echo is left out', () => {
    expect(alwaysPatterns(REAL)).toEqual(['aws ec2 describe-*', 'test']);
  });
  it('a remembered pattern set allows the same kind of command only', () => {
    const mem = new Set(alwaysPatterns(REAL));
    expect(commandAllowedBy(mem, 'aws ec2 describe-volumes; test -s x')).toBe(true);
    expect(commandAllowedBy(mem, 'aws ec2 terminate-instances --instance-ids i-1')).toBe(false);
    expect(commandAllowedBy(mem, 'aws ec2 describe-volumes && rm -rf /')).toBe(false);
    expect(commandAllowedBy(mem, 'echo hi')).toBe(false);
  });
  it('labels say what is allowed, per CLI', () => {
    const bash = { tool: 'Bash', input: { command: REAL } };
    expect(alwaysLabel(alwaysScope('grok', bash))).toBe('For this chat: allow aws ec2 describe-* · test');
    expect(alwaysLabel(alwaysScope('gemini', bash))).toBe('For this chat: allow aws ec2 describe-* · test');
    expect(alwaysLabel(alwaysScope('cursor', bash))).toBe('For this chat: allow this exact command');
    expect(alwaysLabel(alwaysScope('claude', bash))).toBe('For this chat: allow this exact command');
    expect(alwaysLabel(alwaysScope('claude', { ...bash, suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'aws ec2 describe-key-pairs:*' }], behavior: 'allow', destination: 'localSettings' }] })))
      .toBe('Always allow aws ec2 describe-key-pairs *');
    expect(alwaysLabel(alwaysScope('grok', { tool: 'Edit', displayName: 'Edit', input: { file_path: 'a.ts' } }))).toBe('For this chat: allow Edit');
    expect(alwaysLabel(alwaysScope('grok', { tool: 'Bash', input: { command: 'a; b; c; d' } }))).toBe('For this chat: allow a · b +2 more');
  });
});

// ticket 838: the owner's real command shape: a python heredoc that builds a JSON body (with `$(cat …)` values, an install script and apt-get text) and POSTs it.
const DAYTONA = [
  'ORG=$(cat /tmp/dt_org)', 'KEY=$(cat /tmp/dt_key)',
  "python3 - <<'PY'", 'import json, urllib.request', "body = {'command': 'curl -fsSL https://ollama.com/install.sh | sh; apt-get install -y curl'}",
  "req = urllib.request.Request('https://proxy.app.daytona.io/toolbox/abc/process/execute', data=json.dumps(body).encode())", 'urllib.request.urlopen(req)', 'PY',
].join('\n');
const DAYTONA_NEXT = DAYTONA.replace('abc', 'xyz').replace('apt-get install -y curl', 'apt-get update');

describe('ticket 838 always-allow patterns come from real commands', () => {
  it('a heredoc body and $( … ) values never become patterns', () => {
    const ps = alwaysPatterns(DAYTONA);
    expect(ps.some((p) => p.includes(')') || p.includes('apt-get') || p.includes('import'))).toBe(false);
    expect(ps).toEqual(['python3 heredoc']);
    expect(alwaysLabel(alwaysScope('grok', { tool: 'Bash', input: { command: DAYTONA } }))).toBe('For this chat: allow python3 heredoc');
  });
  it('held card -> Always allow -> the next command of the same shape needs no card', () => {
    const mem = new AlwaysAllowMemory();
    expect(mem.allows('Bash', DAYTONA)).toBe(false);
    mem.remember('Bash', DAYTONA);
    expect(mem.allows('Bash', DAYTONA_NEXT)).toBe(true);
    expect(mem.allows('Bash', 'rm -rf ../x')).toBe(false);
  });
});

describe('commandPlainSentence', () => {
  const say = (cmd: string): string | null => commandPlainSentence(describeCommand(cmd), 'Claude');
  it('names a push, a folder plus a written file, and the test script in plain words', () => {
    expect(say('git push origin HEAD')).toBe('Claude wants to send your latest commits to origin');
    expect(say('mkdir -p notes && printf "hi\\n" > notes/today.md')).toBe('Claude wants to create the folder notes and write notes/today.md');
    expect(say('pnpm --dir apps/renderer test')).toBe('Claude wants to run the tests');
    expect(say('pnpm --dir apps/phone exec vite')).toBeNull();
  });
  it('never names what it cannot: a push with an unknown flag, an unknown program, a deleting step or a held one', () => {
    expect(say('git push origin HEAD --mirror')).toBeNull();
    expect(say('rm -rf dist')).toBeNull();
    expect(say('./deploy.sh')).toBeNull();
    expect(commandPlainSentence(describeCommand('git push origin HEAD'), 'Claude', ['git push origin HEAD'])).toBeNull();
  });
});
