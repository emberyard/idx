import { describe, expect, it } from 'vitest';
import { serviceName } from '../src/service-name.js';

const PY = '/Library/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python';
const H = '/Users/sam';
describe('IDX-1912: a background program by what it is', () => {
  it.each([
    [`${PY} -m http.server 8788 --bind 127.0.0.1 --directory ${H}/work/spring sale`, null, 'spring sale preview', 'preview'],
    [`${PY} -m http.server 8792 --bind 127.0.0.1`, `${H}/work/refs-v2`, 'refs-v2 preview', 'preview'],
    [`${PY} -m http.server 8946 --directory .`, `${H}/Library/x/2026-12-18-sandbox-rasnk4`, 'Preview', 'preview'],
    [`${PY} ${H}/kit/serve.py ${H}/Library/Application Support/brands/tonia 8789`, H, 'tonia preview', 'preview'],
    [`${PY} /tmp/v110-serve.py`, '/', 'v110-serve preview', 'preview'],
    ['node node_modules/.bin/vite preview --port 5180', `${H}/studio-app`, 'studio-app preview', 'preview'],
    ['node node_modules/.bin/vite --mode lab', `${H}/studio-app`, 'studio-app dev server', 'preview'],
    [`${PY} server.py`, `${H}/feedback-review`, 'server.py in feedback-review', 'program'],
    ['/Applications/Docker.app/Contents/MacOS/com.docker.backend', '/', 'Docker', 'app'],
    [`${H}/Library/Application Support/x/bridge/wa-bridge -line a -port 3792`, H, 'wa-bridge', 'app'],
  ])('%s', (args, cwd, name, role) => { expect(serviceName(args, cwd, H)).toEqual({ name, role }); });
  it('says nothing when the command says nothing', () => { expect(serviceName('sleep 60', H, H)).toBeNull(); });
});

describe('ticket 1919: shell commands of tracked jobs', () => {
  it('a server started in the background is a preview', () => {
    for (const cmd of ['nohup python3 -m http.server 8000 > log 2>&1', 'npm run dev', 'pnpm preview', 'npx vite']) expect(serviceName(cmd, null)?.role).toBe('preview');
    expect(serviceName('npm run build', null)?.role).not.toBe('preview');
  });
});
