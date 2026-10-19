// Shared by the chat-vs-CLI dogfood and parity harnesses: realistic messy session data and real (trusted) key events over CDP.
// Seeded straight into the scratch idx.db (never the user's data).

export const longText = (n) => Array.from({ length: n }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog ${i * 7919 % 1000}`).join('\n');

const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
const tr = (id, output, isError = false) => ({ type: 'tool_result', id, output, isError });

/** `turns` realistic turns: multi-line prompts, markdown with code and tables, every tool kind, errors, huge outputs, sub-agents, plans, hooks, images. */
export function seedMessy(db, sessionId, { turns = 60, imagePath = null, startTs = Date.now() - 3_600_000 } = {}) {
  let ts = startTs;
  const msg = (id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`${sessionId}:${id}`, sessionId, role, JSON.stringify(parts), (ts += 1500));
  const usage = (n) => ({ type: 'usage', inputTokens: 56139, outputTokens: 288 + n, durationMs: 5251, costUsd: 0.18, totalCostUsd: 0.18 * n, totalTokens: 57610 * n });
  for (let i = 1; i <= turns; i++) {
    const k = i % 10;
    const p = `t${i}`;
    const prompt = k === 3 ? `Refactor the loader.\n\n- keep the public API\n- add tests\n- no new deps\n\n\`\`\`ts\nexport function load(path: string): Promise<Config> {}\n\`\`\`` : k === 7 ? `this is a very long prompt ${'that keeps going and going with detail about the thing I want '.repeat(12)}` : `step ${i}: ${['run the tests', 'why is this slow', 'fix the type error in the parser', 'add a flag for dry runs', 'explain the diff', 'ok continue', 'now the docs', 'rename it everywhere', 'check the build', 'ship it'][k]}`;
    msg(`${p}-u`, 'user', [{ type: 'text', text: prompt }, ...(k === 5 && imagePath ? [{ type: 'image', path: imagePath }] : [])]);
    const parts = [];
    if (k % 2 === 0) parts.push({ type: 'thinking', text: `Plan for step ${i}.\n\nRead the file, look at callers, make the smallest edit, run the tests.` });
    parts.push({ type: 'text', text: `Looking at step ${i}.` });
    parts.push(tu(`${p}-r`, 'Read', { file_path: `/repo/src/module${i % 7}.ts` }));
    parts.push(tu(`${p}-g`, 'Grep', { pattern: 'loadConfig', path: '/repo/src' }));
    if (k === 1 || k === 6) parts.push(tu(`${p}-e`, 'Edit', { file_path: `/repo/src/module${i % 7}.ts`, old_string: longText(40), new_string: longText(45).replace(/dog/g, 'cat') }));
    if (k === 4) parts.push(tu(`${p}-w`, 'Write', { file_path: `/repo/src/new${i}.ts`, content: longText(120) }));
    parts.push(tu(`${p}-b`, 'Bash', { command: k === 0 ? 'pnpm test --reporter=verbose' : 'git status --short', description: k === 0 ? 'Run the tests' : 'Check the tree' }));
    if (k === 8) parts.push(tu(`${p}-a`, 'Agent', { subagent_type: 'Explore', description: 'Find every caller of load()', prompt: 'find callers' }));
    if (k === 9) parts.push(tu(`${p}-td`, 'TodoWrite', { todos: [{ content: 'Edit parser', status: 'completed', activeForm: 'Editing parser' }, { content: 'Run tests', status: 'in_progress', activeForm: 'Running tests' }, { content: 'Update docs', status: 'pending', activeForm: 'Updating docs' }] }));
    if (k === 2) parts.push(tu(`${p}-wf`, 'WebFetch', { url: 'https://example.com/docs', prompt: 'summarise' }));
    msg(`${p}-a`, 'assistant', parts);
    msg(`${p}-r`, 'tool', [tr(`${p}-r`, Array.from({ length: 60 }, (_, j) => `${String(j + 1).padStart(6)}\texport const v${j} = ${j};`).join('\n'))]);
    msg(`${p}-g`, 'tool', [tr(`${p}-g`, 'src/a.ts:12: loadConfig()\nsrc/b.ts:40: loadConfig()\nsrc/c.ts:7: loadConfig()')]);
    if (k === 1 || k === 6) msg(`${p}-e`, 'tool', [tr(`${p}-e`, 'ok')]);
    if (k === 4) msg(`${p}-w`, 'tool', [tr(`${p}-w`, 'ok')]);
    if (k === 2) msg(`${p}-wf`, 'tool', [tr(`${p}-wf`, 'The page documents the loader.')]);
    if (k === 8) msg(`${p}-ag`, 'tool', [tr(`${p}-a`, 'Found 4 callers.')]);
    if (k === 9) msg(`${p}-tdr`, 'tool', [tr(`${p}-td`, 'Todos updated')]);
    msg(`${p}-b`, 'tool', [k === 0 ? tr(`${p}-b`, `${longText(400)}\nExit code 1\n3 failed`, true) : tr(`${p}-b`, ' M src/a.ts\n?? src/new.ts')]);
    msg(`${p}-a2`, 'assistant', [{ type: 'text', text: k === 3
      ? `Done. Here is the new shape:\n\n\`\`\`ts\nexport async function load(path: string): Promise<Config> {\n  const raw = await readFile(path, 'utf8');\n  return parse(raw);\n}\n\`\`\`\n\n| file | change |\n|---|---|\n| src/load.ts | rewritten |\n| src/load.test.ts | new |\n\nSee [the docs](https://example.com/docs) and \`/repo/src/load.ts:12\`.`
      : `Finished step ${i}. ${'The change is small and the tests pass. '.repeat(k === 7 ? 18 : 2)}` }]);
    msg(`${p}-s`, 'system', [{ type: 'worked', durationMs: 20000 + i * 900, toolCount: parts.filter((x) => x.type === 'tool_use').length }, usage(i),
      ...(k === 1 || k === 6 ? [{ type: 'files_changed', files: [{ path: `/repo/src/module${i % 7}.ts`, add: 45, del: 40 }] }] : [])]);
    if (k === 0) msg(`${p}-h`, 'system', [{ type: 'notice', kind: 'hook', tone: 'info', title: 'SessionStart hook', detail: 'SessionStart:resume\nready' }]);
  }
}

/** Plain pairs for the 500-message perf session. */
export function seedPairs(db, sessionId, pairs = 250, startTs = Date.now() - 7_200_000) {
  let ts = startTs;
  const ins = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  db.exec('BEGIN');
  for (let i = 1; i <= pairs; i++) {
    ins.run(`${sessionId}:u${i}`, sessionId, 'user', JSON.stringify([{ type: 'text', text: `question ${i}: what does module ${i % 9} do?` }]), (ts += 1000));
    ins.run(`${sessionId}:a${i}`, sessionId, 'assistant', JSON.stringify([{ type: 'text', text: `Answer ${i}. It loads config, validates it, and returns a typed object.\n\n- point one\n- point two\n\n\`\`\`ts\nconst x = ${i};\n\`\`\`` }]), (ts += 1000));
  }
  db.exec('COMMIT');
}

/** A real (trusted) key press: keyDown (+text) then keyUp. `mods`: 1 alt, 2 ctrl, 4 meta, 8 shift. */
export async function press(c, key, { mods = 0, text, code, vk } = {}) {
  const base = { modifiers: mods, key, code: code ?? (key.length === 1 ? `Key${key.toUpperCase()}` : key), windowsVirtualKeyCode: vk ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0) };
  await c.send('Input.dispatchKeyEvent', { type: text !== undefined ? 'keyDown' : 'rawKeyDown', ...base, ...(text !== undefined ? { text } : {}) });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}
export const VK = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, Tab: 9, Backspace: 8 };
export const pressNamed = (c, key, mods = 0) => press(c, key, { mods, vk: VK[key] });
export const typeText = (c, s) => c.send('Input.insertText', { text: s });
