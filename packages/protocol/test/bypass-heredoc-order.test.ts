import { describe, expect, it } from 'vitest';
import { bypassVerdict, type BypassContext } from '../src/bypass-policy.js';

/**
 * IDX-1420: a script written in the same line is judged on what it holds WHEN it runs (line order), and a script run by an interpreter
 * (python3 f, node f, or a `#!` line naming one) is judged as code for it, like `python3 -c`, not only as shell text.
 */
const ctx: BypassContext = { cwd: '/Users/me/proj', home: '/Users/me', heldCategories: ['delete-outside', 'app-data'] };
const sh = (command: string) => bypassVerdict('Bash', { command }, ctx);

describe('IDX-1420 here-doc scripts follow line order', () => {
  it('a later echo that overwrites the here-doc file is what runs', () => {
    const line = "cat > /tmp/x.sh <<'EOF'\necho hi\nEOF\necho 'rm -rf ~/Documents' > /tmp/x.sh; bash /tmp/x.sh";
    expect(sh(line)).toMatchObject({ held: true, category: 'delete-outside' });
  });
  it('a script run BEFORE the here-doc writes it is not judged on the here-doc body', () => {
    const line = "bash /tmp/x.sh\ncat > /tmp/x.sh <<'EOF'\nrm -rf ~/Documents\nEOF";
    expect(sh(line).held).toBe(false);
  });
  it('the second of two here-docs to the same file is what runs', () => {
    const line = "cat > /tmp/x.sh <<'EOF'\necho hi\nEOF\ncat > /tmp/x.sh <<'EOF'\nrm -rf ~/Documents\nEOF\nbash /tmp/x.sh";
    expect(sh(line)).toMatchObject({ held: true, category: 'delete-outside' });
    const back = "cat > /tmp/x.sh <<'EOF'\nrm -rf ~/Documents\nEOF\ncat > /tmp/x.sh <<'EOF'\necho hi\nEOF\nbash /tmp/x.sh";
    expect(sh(back).held).toBe(false);
  });
});

describe('IDX-1420 a script run by an interpreter is judged as its code', () => {
  const py = "import shutil, os\nshutil.rmtree(os.path.expanduser('~/Documents'))";
  it('python3 f', () => {
    expect(sh(`cat > /tmp/x.py <<'EOF'\n${py}\nEOF\npython3 /tmp/x.py`)).toMatchObject({ held: true, category: 'delete-outside' });
  });
  it('node f', () => {
    expect(sh("cat > /tmp/x.js <<'EOF'\nrequire('fs').rmSync('/Users/me/Documents', { recursive: true })\nEOF\nnode /tmp/x.js")).toMatchObject({ held: true, category: 'delete-outside' });
  });
  it('./f with a python #! line', () => {
    expect(sh(`cat > /tmp/x <<'EOF'\n#!/usr/bin/env python3\n${py}\nEOF\nchmod +x /tmp/x; /tmp/x`)).toMatchObject({ held: true, category: 'delete-outside' });
  });
  it('a harmless python script stays allowed (no new friction)', () => {
    expect(sh("cat > /tmp/x.py <<'EOF'\nprint('hi')\nEOF\npython3 /tmp/x.py").held).toBe(false);
    expect(sh("cat > /tmp/x.py <<'EOF'\nimport os\nos.remove('build/out.txt')\nEOF\npython3 /tmp/x.py").held).toBe(false);
  });
});
