import { describe, expect, it } from 'vitest';
import { detectDetached, parseProgress, plainCommand, splitBackground, tailLines } from '../src/jobs.js';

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
