import { describe, expect, it } from 'vitest';
import { endlessJob, progressBarPercent, shortJobName, detectDetached, detectStuck, jobCpuPercent, nextCpuQuiet, parseJobCpu, parseProgress, plainCommand, readableJobName, selfMatchingPgrep, splitBackground, tailLines } from '../src/jobs.js';

describe('IDX-398 plainCommand: a job is named by its main command', () => {
  it('drops cd, wrappers, redirections and &; keeps the script', () => {
    expect(plainCommand('cd /Users/x/work && nohup python3 /Users/x/work/pull2.py --all > upload.log 2>&1 &')).toBe('python3 pull2.py --all');
    expect(plainCommand('nohup ./upload.sh >/dev/null 2>&1 & echo $!')).toBe('upload.sh');
    expect(plainCommand('FOO=1 caffeinate -i rclone copy ./data remote:bkt &> rclone.log &')).toBe('rclone copy data remote:bkt');
    expect(plainCommand('env -i nice -n 10 npm run build')).toBe('npm run build');
  });
  it('a command that is only a redirection keeps it; a heredoc body never names a job', () => {
    expect(plainCommand('cd /Users/someone/work && cat > pull2.py <<EOF')).toBe('cat > pull2.py');
    expect(plainCommand("cat > '/a/b c/x.txt' <<'EOF'\nhello\nEOF")).toBe('cat > x.txt');
  });
  it('quotes and sentences are left as written', () => {
    expect(plainCommand('make build && echo "a && b"')).toBe('echo "a && b"');
    expect(plainCommand('Upload the raw files')).toBe('Upload the raw files');
  });
});

describe('IDX-756 readableJobName', () => {
  it('names a script, the folder that tells two runs apart, and the flag arguments', () => {
    expect(readableJobName('python3 $O/anuj/month-pool/run_invites.py run --count 10')).toBe('run_invites · anuj · count 10');
    expect(readableJobName('python3 $O/li/month-pool/run_invites.py run --count 40')).toBe('run_invites · li · count 40');
    expect(readableJobName('python3 /tmp/pull2.py --all')).toBe('pull2 · all');
    expect(readableJobName('Upload the raw files')).toBe('Upload the raw files');
  });
});

describe('IDX-398 detectDetached', () => {
  it('finds a nohup … & job with its log, folder and the pid the call printed', () => {
    expect(detectDetached('cd /p/q && nohup python3 pull2.py > logs/upload.log 2>&1 & echo $!', '48211\n')).toEqual([
      { command: 'nohup python3 pull2.py > logs/upload.log 2>&1', logPath: 'logs/upload.log', pid: 48211, dir: '/p/q' },
    ]);
  });
  it('a plain `&` with no log or pid is still a job; /dev/null is no log', () => {
    expect(detectDetached('npm run dev &')).toEqual([{ command: 'npm run dev' }]);
    expect(detectDetached('./serve.sh > /dev/null 2>&1 &')).toEqual([{ command: './serve.sh > /dev/null 2>&1' }]);
  });
  it('never a job: && chains, 2>&1, &>, a waited-for &, a short sleep, quoted &', () => {
    expect(detectDetached('make && make test')).toEqual([]);
    expect(detectDetached('pnpm test 2>&1 | tail -5')).toEqual([]);
    expect(detectDetached('pnpm build &> build.log')).toEqual([]);
    expect(detectDetached('a & b & wait')).toEqual([]);
    expect(detectDetached('sleep 1 & echo hi')).toEqual([]);
    expect(detectDetached('echo "tom & jerry"')).toEqual([]);
  });
  it('IDX-1546: a background piece the same call kills is not a job; a real nohup job next to it still is', () => {
    expect(detectDetached('du -sh ~/Library /Applications > /tmp/du.txt 2>&1 & sleep 20; kill %1; cat /tmp/du.txt')).toEqual([]);
    expect(detectDetached('du -sh ~/Library & sleep 20; kill $!')).toEqual([]);
    expect(detectDetached('du -sh ~/Library & pid=$!; sleep 20; kill -9 $pid')).toEqual([]);
    expect(detectDetached('du -sh ~/Library & nohup python3 pull.py > pull.log 2>&1 & sleep 5; kill %1').map((j) => j.command)).toEqual(['nohup python3 pull.py > pull.log 2>&1']);
    expect(detectDetached('nohup python3 pull.py > pull.log 2>&1 &')).toHaveLength(1);
  });
  it('two jobs in one call take their pids in order; `[1] 123` from job control counts', () => {
    expect(detectDetached('a.sh & b.sh &', '[1] 101\n[2] 102\n').map((j) => j.pid)).toEqual([101, 102]);
    expect(splitBackground('x > l 2>&1 & echo $!')).toEqual({ background: ['x > l 2>&1'], rest: 'echo $!' });
  });
});

describe('IDX-399 tailLines and parseProgress', () => {
  it('a redrawn progress line keeps only its last drawing; colour codes and blanks are dropped; at most n lines', () => {
    const text = 'start\n\u001b[32mok\u001b[0m\n 10%\r 20%\r 30%\n\nlast line\n';
    expect(tailLines(text, 3)).toEqual(['ok', ' 30%', 'last line']);
    expect(tailLines('x'.repeat(300), 1, 10)).toEqual(['xxxxxxxxx…']);
  });
  it('reads percent, ETA and n/m counters (rclone, plain, pytest-style); never invents', () => {
    expect(parseProgress(['Transferred: 1.2 GiB / 8 GiB, 15%, 31 MiB/s, ETA 3m12s'])).toEqual({ percent: 15, eta: '3m12s', done: null, total: null });
    expect(parseProgress(['uploading 12/50 files'])).toEqual({ percent: 24, eta: null, done: 12, total: 50 });
    expect(parseProgress(['frame=  120 fps=30 time=00:00:04.00'])).toEqual({ percent: null, eta: null, done: null, total: null });
    expect(parseProgress(['old 10%', 'new 40% · 2:05 remaining'])).toMatchObject({ percent: 40, eta: '2:05' });
    expect(parseProgress(['date 10/27/2026'])).toMatchObject({ done: null });
    expect(parseProgress(undefined).percent).toBeNull();
  });
});

describe('IDX-687: Possibly stuck', () => {
  const loop = 'until ! pgrep -f "release-watch.sh 0.1.50"; do sleep 15; done';
  const MIN = 60_000;
  const base = { command: 'npm run dev', startedAt: 0, capMinutes: 30 };
  it('flags a polling loop whose pgrep -f pattern matches its own command line', () => {
    expect(selfMatchingPgrep(loop)).toBe('release-watch.sh 0.1.50');
    expect(selfMatchingPgrep("while pgrep -lf 'deploy-wait' >/dev/null; do sleep 5; done")).toBe('deploy-wait');
    expect(detectStuck({ ...base, command: loop, now: 1000 })?.kind).toBe('self-match');
  });
  it('does not flag loops that cannot match themselves', () => {
    expect(selfMatchingPgrep('until ! pgrep -f "[r]elease-watch.sh"; do sleep 15; done')).toBeNull();
    expect(selfMatchingPgrep('until ! kill -0 4242 2>/dev/null; do sleep 15; done')).toBeNull();
    expect(selfMatchingPgrep('until ! pgrep release-watch; do sleep 15; done')).toBeNull();
    expect(selfMatchingPgrep('pgrep -f "release-watch.sh" || echo none')).toBeNull();
    expect(selfMatchingPgrep('until ! pgrep -x -f "release-watch.sh"; do sleep 1; done')).toBeNull();
    expect(selfMatchingPgrep('until ! pgrep -f "$PAT"; do sleep 1; done')).toBeNull();
  });
  it('a pgrep option that takes a value is not read as the pattern', () => {
    expect(selfMatchingPgrep('until ! pgrep -u rahul -f "x-wait"; do sleep 1; done')).toBe('x-wait');
    expect(selfMatchingPgrep('until ! pgrep -u rahul -f "[x]-wait"; do sleep 1; done')).toBeNull();
  });
  const idleCpu = { cpuPct: 0, cpuQuietMs: 31 * MIN };
  it('flags a job silent past the cap only when processor use has also stayed ~0 that long', () => {
    expect(detectStuck({ ...base, now: 31 * MIN, ...idleCpu })?.kind).toBe('idle');
    expect(detectStuck({ ...base, now: 31 * MIN })).toBeNull();
    expect(detectStuck({ ...base, now: 29 * MIN, ...idleCpu })).toBeNull();
    expect(detectStuck({ ...base, now: 40 * MIN, outputChangedAt: 20 * MIN, ...idleCpu })).toBeNull();
    expect(detectStuck({ ...base, now: 51 * MIN, outputChangedAt: 20 * MIN, ...idleCpu })?.reason).toMatch(/No new output for 31m/);
    expect(detectStuck({ ...base, now: 90 * MIN, capMinutes: 120, cpuPct: 0, cpuQuietMs: 90 * MIN })).toBeNull();
    expect(detectStuck({ ...base, now: 31 * MIN, cpuPct: 0, cpuQuietMs: 5 * MIN })).toBeNull();
  });
  it('IDX-758: a job that is still using the processor stays quiet', () => {
    expect(detectStuck({ ...base, now: 90 * MIN, cpuPct: 40, cpuQuietMs: 0 })).toBeNull();
    expect(detectStuck({ ...base, now: 90 * MIN, cpuPct: 1.1, cpuQuietMs: 90 * MIN })).toBeNull();
    expect(detectStuck({ ...base, now: 31 * MIN, cpuPct: 1, cpuQuietMs: 31 * MIN, cpuQuietMin: 30 })?.kind).toBe('idle');
  });
  it('a healthy job (recent output, plain command) is not flagged', () => {
    expect(detectStuck({ ...base, command: 'pytest -x', now: 5 * MIN, outputChangedAt: 4 * MIN, cpuPct: 0, cpuQuietMs: 5 * MIN })).toBeNull();
    expect(detectStuck({ ...base, command: 'until curl -sf localhost:3000; do sleep 2; done', now: 5 * MIN })).toBeNull();
  });
});

describe('IDX-758: per-job processor sample', () => {
  it('parses pid, process group and percent, and skips a line that is not that shape', () => {
    expect(parseJobCpu('  12  12  0.0\n  13  12  40\nbogus\n  14  14  \n')).toEqual([
      { pid: 12, pgid: 12, cpu: 0 },
      { pid: 13, pgid: 12, cpu: 40 },
    ]);
  });
  it('an exact pid that leads its group includes the group; a pid inside someone else\'s group is only itself', () => {
    const rows = [
      { pid: 10, pgid: 10, cpu: 0.2 },
      { pid: 11, pgid: 10, cpu: 3 },
    ];
    expect(jobCpuPercent(10, rows)).toBe(3.2);
    expect(jobCpuPercent(11, rows)).toBe(3);
    expect(jobCpuPercent(99, rows)).toBeNull();
  });
  it('quiet time starts on the first ~0 sample and clears when the job works again', () => {
    expect(nextCpuQuiet(undefined, 0, 1000)).toBe(1000);
    expect(nextCpuQuiet(1000, 0.4, 5000)).toBe(1000);
    expect(nextCpuQuiet(1000, 12, 5000)).toBeNull();
    expect(nextCpuQuiet(null, 0, 8000)).toBe(8000);
  });
});

describe('IDX-884 endlessJob / shortJobName / progressBarPercent', () => {
  it('names a dev server by its folder or package', () => {
    expect(endlessJob('cd /Users/x/console && npm run dev')?.name).toBe('Console dev server');
    expect(endlessJob('pnpm --filter @idx/console dev')?.name).toBe('Console dev server');
    expect(endlessJob('nohup pnpm --dir /a/b/site dev > /tmp/log 2>&1 &')?.name).toBe('Site dev server');
    expect(endlessJob('npx vite')?.name).toBe('Dev server');
    expect(endlessJob('python3 -m http.server 8000')?.kind).toBe('server');
    expect(endlessJob('pnpm run test:watch')?.name).toBe('Watcher');
  });
  it('is null for work that ends', () => {
    expect(endlessJob('pnpm build')).toBeNull();
    expect(endlessJob('rclone copy a b')).toBeNull();
    expect(endlessJob('cd /a/console && python3 pull.py')).toBeNull();
  });
  it('keeps a short description, replaces a long sentence by the command name, else cuts at a word', () => {
    expect(shortJobName('Upload the raw files', 'rclone copy a b')).toBe('Upload the raw files');
    expect(shortJobName('Start the console dev server on port 3000 so we can check the login page and watch the logs', 'cd /x/console && npm run dev')).toBe('Console dev server');
    expect(shortJobName('Run the LinkedIn invite batch for the month pool with ten people and report back', 'python3 /w/anuj/run_invites.py run --count 10')).toBe('run_invites · anuj · count 10');
    const cut = shortJobName('Wait for the long encoding of every proxy file to finish before moving on', undefined);
    expect(cut.length).toBeLessThanOrEqual(44);
    expect(cut.endsWith('…')).toBe(true);
  });
  it('shows a bar only for real progress on the latest line, never for a server', () => {
    expect(progressBarPercent(['copied a', 'Transferred 12/50, 24%'], 'rclone copy a b')).toBe(24);
    expect(progressBarPercent(['100% done', 'listening on 3000'], 'rclone copy a b')).toBeNull();
    expect(progressBarPercent(['building 100%', 'ready'], 'npm run dev')).toBeNull();
    expect(progressBarPercent(['Transferred 5/10, 50%'], 'npm run dev')).toBeNull();
    expect(progressBarPercent([])).toBeNull();
  });
});

describe('IDX-1495: a background row is named by its real command', () => {
  it('a status echo and a time limit never name a job', () => {
    expect(plainCommand('cd /x && pnpm check:pr > out.log 2>&1; echo exit ${PIPESTATUS[0]}')).toBe('pnpm check:pr');
    expect(plainCommand('timeout 580 pnpm check:pr > out.log 2>&1')).toBe('pnpm check:pr');
    expect(readableJobName('timeout -s KILL 10m node build.mjs; echo "rc=$?"')).toBe('build');
  });
});
