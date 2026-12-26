import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * IDX-1183 (R3-04) guard: every place that can answer an approval request. A new one fails this test until it is reviewed and added
 * here with what enables it: an answer nobody pressed for is allowed only where the person chose the rule, and it must name that rule
 * in the chat's decision line. Counts are per file (calls of the `session.answerPermission` RPC or of an `.answerPermission(` method).
 */
const ALLOWED: Record<string, { n: number; why: string }> = {
  // A press by the person
  'apps/renderer/src/approval/useAnswerFlow.ts': { n: 1, why: 'press on an approval card (Low: after the 5 s Undo window of that card)' },
  'apps/renderer/src/approval/AllowAllSafeButton.tsx': { n: 1, why: 'Allow all safe: press, list, Undo window' },
  'apps/renderer/src/store/actions.ts': { n: 1, why: 'the store action every renderer press goes through' },
  'apps/renderer/src/chat/PermissionCard.tsx': { n: 2, why: 'press on the plan card: approve (only while the plan is on screen), or keep planning, with the typed words' },
  'apps/renderer/src/chat/QuestionCard.tsx': { n: 1, why: 'press (question card; ticket 1582)' },
  'apps/renderer/src/chat/ElicitationCard.tsx': { n: 1, why: 'press (MCP form)' },
  'apps/renderer/src/composer/Composer.tsx': { n: 1, why: 'the person typed the answer to a question' },
  'apps/desktop/src/main/host/host-api.ts': { n: 3, why: 'press on Allow or Deny in a macOS notification; both go through one private sender' },
  'apps/host/src/phone/desktop-page.ts': { n: 1, why: 'press on the paired desktop browser page' },
  'apps/phone/src/parts/Approve.tsx': { n: 4, why: 'phone press (Deny, medium confirm, hold, and Deny on the Undo toast for the Allow just pressed); low-risk Allow sends only after that press, when the shared Undo window ends (two bindings of the same sender: the page host and the card)' },
  'apps/phone/src/parts/PermissionCard.tsx': { n: 1, why: 'phone press' },
  'apps/mobile/src/net.ts': { n: 1, why: 'the one sender of the native phone: it answers only the pressed request, by its id, and only while it still reads the same (who may call it: the second test below)' },
  // Plumbing
  'apps/host/src/router.ts': { n: 1, why: 'the RPC handler' },
  'packages/adapter-gemini/src/gemini-session.ts': { n: 1, why: 'driver delegating to its inner driver' },
  'apps/host/src/sessions/session-service.ts': { n: 10, why: 'ticket 1959: a request that could not be stored is refused, never allowed (1, the driver call); ticket 1956: what the person pressed Always allow for in this chat (1; never in Run without asking, never a held or high-risk request, never a delete or a move); and before those: the driver call (2, the answer itself); the app’s own reading tools: past chats (Settings switch) and, IDX-1271, the agent server’s read tools for chats the app handed it (one call, decision line names the rule); Run without asking (the mode the person chose, held list waits); one approval for a batch of workers (a later start in that reply is allowed with the first; a denial denies the folded ones too); an answers-only run (the person asked for answers only, two calls, before Run without asking): a command the app rates read-only and low risk is allowed, a write is denied, and the decision line names that rule (the answer also says the run did not change files)' },
  // Checks that never ship
  'apps/host/src/smoke/real-smoke.ts': { n: 1, why: 'real-agent check only: refuses every approval request in the Ask-first probe; never ships in the app’s answer path' },
  // Rules the person chose
  'apps/host/src/start-host.ts': { n: 2, why: '"If I don’t answer" timeout (default Never; decision line names it); Answer for me when away (questions and plans only, default off, its own note)' },
  'apps/host/src/cli-bridge/cli-bridge-service.ts': { n: 1, why: 'Act for me (another chat answers; off by default; decision line names it)' },
};

const root = join(fileURLToPath(new URL('.', import.meta.url)), '../../..');
const CALL = /(?:call|rpc)\(\s*'session\.answerPermission'|\.answerPermission\(/g;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'out' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|mts|mjs)$/.test(name) && !/\.test\.|\.spec\./.test(name)) yield p;
  }
}

describe('IDX-1183: the places that can answer a request', () => {
  it('are exactly the reviewed list (a new call site must be added here, with what enables it)', () => {
    const found: Record<string, number> = {};
    for (const top of ['apps', 'packages']) {
      for (const pkg of readdirSync(join(root, top))) {
        const src = join(root, top, pkg, 'src');
        try { statSync(src); } catch { continue; }
        for (const f of files(src)) {
          const n = (readFileSync(f, 'utf8').match(CALL) ?? []).length;
          if (n > 0) found[relative(root, f)] = n;
        }
      }
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([k, v]) => [k, v.n])));
  });

  it('phone-core’s armed Allow (`createPendingAllows`, #942: sends only after a press, when its Undo window ends) is wired only on the reviewed press path', () => {
    // A phone app that wires it hands it a send callback; list that file here (with its press path) once reviewed.
    const WIRED: string[] = [
      'apps/mobile/src/safeAllow.tsx', // pressAllow / pressAllowAll from the native card and Inbox, then the Undo window; the sender is session.answerPermission allow, bound by the screen that can reach the Mac
      'apps/phone/src/parts/Approve.tsx', // pressAllow / pressAllowAll, then the Undo window; the sender is session.answerPermission allow
    ];
    const users: string[] = [];
    for (const top of ['apps', 'packages']) {
      for (const pkg of readdirSync(join(root, top))) {
        const src = join(root, top, pkg, 'src');
        try { statSync(src); } catch { continue; }
        for (const f of files(src)) {
          const rel = relative(root, f);
          if (rel.startsWith('packages/phone-core/')) continue;
          if (/createPendingAllows\(/.test(readFileSync(f, 'utf8'))) users.push(rel);
        }
      }
    }
    expect(users.sort()).toEqual(WIRED);
  });

  it('the native phone’s sender is called only from the reviewed press paths', () => {
    // Every one is a press (Deny, confirm, hold, a question's Send, swipe + Undo window); safeAllow also resends a pressed answer the Mac never got.
    const PRESSES = ['apps/mobile/src/chat/AnswerSheet.tsx', 'apps/mobile/src/chat/Approval.tsx',
      'apps/mobile/src/chat/boxAnswer.ts', // Send pressed on words typed under a request: they refuse it, send a plan back or answer a question; never allow a tool
      'apps/mobile/src/safeAllow.tsx', 'apps/mobile/src/screens/Work.tsx'];
    const users = [...files(join(root, 'apps/mobile/src'))].filter((f) => !f.endsWith('/net.ts') && /\b(sendAnswer|answerRequest)\(/.test(readFileSync(f, 'utf8')));
    expect(users.map((f) => relative(root, f)).sort()).toEqual(PRESSES);
  });
});
