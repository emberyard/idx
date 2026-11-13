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
  'apps/renderer/src/chat/PermissionCard.tsx': { n: 1, why: 'press (question / plan cards)' },
  'apps/renderer/src/chat/ElicitationCard.tsx': { n: 1, why: 'press (MCP form)' },
  'apps/renderer/src/composer/Composer.tsx': { n: 1, why: 'the person typed the answer to a question' },
  'apps/renderer/src/inbox/NeedsRow.tsx': { n: 1, why: 'press on a question option in the Inbox' },
  'apps/desktop/src/main/host/host-api.ts': { n: 1, why: 'press on "Allow" in a macOS notification' },
  'apps/host/src/phone/desktop-page.ts': { n: 1, why: 'press on the paired desktop browser page' },
  'apps/phone/src/parts/Approve.tsx': { n: 4, why: 'phone press (Deny, medium confirm, hold, and Deny on the Undo toast for the Allow just pressed); low-risk Allow sends only after that press, when the shared Undo window ends (two bindings of the same sender: the page host and the card)' },
  'apps/phone/src/parts/PermissionCard.tsx': { n: 1, why: 'phone press' },
  'apps/mobile/src/chat/Approval.tsx': { n: 2, why: 'native phone press (Deny, medium confirm, hold, questions); low-risk Allow sends only after that press, when the shared Undo window ends (the sender registered with safeAllow)' },
  'apps/mobile/src/net.ts': { n: 3, why: 'phone Inbox press (Allow after Undo, only the pressed request; Deny); lock-screen Deny press, sent only after the host freshness gate (the phone shows a local notice when the host refuses)' },
  'apps/mobile/src/screens/InboxV2.tsx': { n: 1, why: 'native Inbox Deny with a note, on a press' },
  // Plumbing
  'apps/host/src/router.ts': { n: 1, why: 'the RPC handler' },
  'packages/adapter-gemini/src/gemini-session.ts': { n: 1, why: 'driver delegating to its inner driver' },
  'apps/host/src/sessions/session-service.ts': { n: 4, why: 'the driver call (2, the answer itself); past chats tool (reading only, Settings switch, decision line); Bypass (the mode the person chose, held list waits)' },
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

  it('IDX-1185: phone transports that forward a phone press reach the host only through the shared pipeline, and are listed', () => {
    // A phone's press (session.answerPermission from a phone app above) is forwarded, guarded and stamped by ONE function,
    // `servePhone` (apps/host/src/phone/pipeline.ts). It is not a new call site, so it is not in ALLOWED; the transports that
    // feed it are listed here instead, with what enables them.
    const TRANSPORTS: Record<string, string> = {
      'apps/host/src/phone/gateway.ts': 'Wi-Fi and Tailscale: Settings ▸ Phone on, a paired cookie or bearer',
      'apps/host/src/phone/phone-service.ts': 'the relay ("Use anywhere"): off by default; on only with the stored setting, a relay URL and sealed keys; guard enforces §5.6 and Face ID step-ups',
    };
    const users: string[] = [];
    for (const f of files(join(root, 'apps/host/src'))) if (/servePhone\(/.test(readFileSync(f, 'utf8')) && !f.endsWith('pipeline.ts')) users.push(relative(root, f));
    expect(users.sort()).toEqual(Object.keys(TRANSPORTS).sort());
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
});
