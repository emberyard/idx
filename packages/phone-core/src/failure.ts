import { PHONE_REMOTE, STOP_ERROR, TOOL_FAILURE } from '@idx/protocol/config';
import { hideSecrets } from '@idx/protocol/secret-mask';
import { testsFailed } from '@idx/protocol/tool-failure';
import type { ToolCardData } from './chatv2.ts';

/** Ticket 2050: what failed, in words the phone already holds. Rules only; nothing is asked of the Mac for it. */

/** The id of the tests check in a result (`turnChecks` on the Mac). */
const TESTS = 'tests';
const TESTS_RUN = new RegExp(PHONE_REMOTE.results.detail.checks.find((c) => c.id === TESTS)!.pattern, 'i');

/** The turn's last test run, when it failed and says how many: that step, and "Tests failed: 1 of 412, crops to a face". */
export function failedTests(cards: readonly ToolCardData[]): { checkId: string; cardId: string; line: string } | null {
  const run = cards.findLast((c) => { const command = (c.input as { command?: unknown } | null)?.command; return typeof command === 'string' && TESTS_RUN.test(command); });
  if (run?.state !== 'failed') return null;
  const read = testsFailed(run.output);
  // The phone may hold only the end of the output: the Mac read all of it, so its count and file win, and what the end says must agree with them.
  const whole = run.cut ? /^(\d+) tests? failed(?: in (\S+\.\w+))?/.exec(run.cut.failure ?? '') : null;
  if (run.cut && !whole) return null;
  const failed = whole ? Number(whole[1]) : read?.failed;
  if (failed === undefined) return null;
  const same = read?.failed === failed ? read : null;
  return { checkId: TESTS, cardId: run.id, line: TOOL_FAILURE.testsLine(failed, same?.total ?? null, same?.test ?? null, whole ? whole[2] ?? null : same?.file ?? null) };
}

const NAMES_ERROR = /\b(?:\w*error|fatal|fail(?:ed|ure)?|cannot|can't|could not|not found|denied|refused|missing|invalid|panic|exception|exited|terminated)\b/i;
/**
 * The line of a stopped run's own words that names the error, for a card whose sentence only says that it stopped. Null when there is none, or when the
 * sentence is that line already. A key in it is hidden.
 */
export function firstErrorLine(raw: string, said: string | null): string | null {
  const lines = raw.replace(/^(?:Start|Resume|Send) failed:\s*/, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => NAMES_ERROR.test(l)) ?? lines[0];
  if (!line || line.replace(/[.!?]+$/, '') === said?.replace(/[.!?]+$/, '')) return null;
  const shown = hideSecrets(line);
  return shown.length > STOP_ERROR.detailFoldChars ? `${shown.slice(0, STOP_ERROR.detailFoldChars - 1).trimEnd()}\u2026` : shown;
}
