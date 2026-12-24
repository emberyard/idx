import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_OUTPUT } from '@idx/protocol/config-phone-output';
import { plainToolFailure } from '@idx/protocol/tool-failure';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, SessionToolOutputParams, SessionToolOutputResult } from '@idx/protocol/schemas';

/**
 * IDX-1899 (change 16): what a phone gets of a tool's output. The stored rows and what a window reads never change: this makes a copy on the
 * way out of the phone gateway. A shortened output says so (`cut`: its full size, and for a failed step the plain sentence worked out from
 * the WHOLE output, because the line that names the failure is often above the last twelve).
 */

/** The last `n` characters, never starting in the middle of a character pair. */
function lastChars(s: string, n: number): string {
  if (s.length <= n) return s;
  const at = s.length - n;
  const code = s.charCodeAt(at);
  return s.slice(code >= 0xdc00 && code <= 0xdfff ? at + 1 : at);
}

/** The end of an output, or null when all of it already fits. */
export function outputTail(output: string): { output: string; lines: number; chars: number } | null {
  const text = output.replace(/\s+$/, '');
  const lines = text.split('\n');
  if (lines.length <= PHONE_OUTPUT.maxLines && text.length <= PHONE_OUTPUT.maxChars) return null;
  return { output: lastChars(lines.slice(-PHONE_OUTPUT.maxLines).join('\n'), PHONE_OUTPUT.maxChars), lines: lines.length, chars: text.length };
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function trimMessage(m: unknown): unknown {
  if (!isRec(m) || !Array.isArray(m.parts)) return m;
  let changed = false;
  const parts = m.parts.map((p: unknown) => {
    if (!isRec(p) || p.type !== 'tool_result' || typeof p.output !== 'string') return p;
    const t = outputTail(p.output);
    if (!t) return p;
    changed = true;
    const failure = p.isError === true && p.streaming !== true ? { failure: plainToolFailure(p.output).sentence } : {};
    return { ...p, output: t.output, cut: { lines: t.lines, chars: t.chars, ...failure } };
  });
  return changed ? { ...m, parts } : m;
}

/** A `session.messages` answer with its long tool outputs shortened; the same object when nothing was long. */
export function trimMessagesResult(result: unknown): unknown {
  if (!isRec(result) || !Array.isArray(result.messages)) return result;
  let changed = false;
  const messages = result.messages.map((m: unknown) => { const next = trimMessage(m); if (next !== m) changed = true; return next; });
  return changed ? { ...result, messages } : result;
}

/** The same for one `session.event` that carries a message. */
export function trimSessionEvent(params: unknown): unknown {
  if (!isRec(params) || !isRec(params.event) || params.event.type !== 'message') return params;
  const message = trimMessage(params.event.message);
  return message === params.event.message ? params : { ...params, event: { ...params.event, message } };
}

/** The git preamble lines a phone drops before it counts (`phoneLines` in phone-core). */
const PREAMBLE = /^(diff --git|index |--- |\+\+\+ )/;

/**
 * A `session.diff` answer cut to what a phone draws. Lines past `diffLinesMax` are emptied, not removed, so every released phone still
 * counts how many are left on the Mac. A file that no longer fits in `diffMaxBytes` says "too large". `hunkHashes` are for revert (Mac only).
 */
export function trimDiffResult(result: unknown): unknown {
  if (!Array.isArray(result)) return result;
  let bytes = 0;
  return result.map((f: unknown) => {
    if (!isRec(f) || typeof f.patch !== 'string') return f;
    const { hunkHashes: _macOnly, ...file } = f;
    let kept = 0;
    let inHunk = false;
    const patch = f.patch.split('\n').map((line) => {
      inHunk ||= line.startsWith('@@');
      if (!inHunk && PREAMBLE.test(line)) return line;
      kept += 1;
      return kept > PHONE_REMOTE.results.diffLinesMax ? '' : line.slice(0, PHONE_OUTPUT.diffLineMaxChars);
    }).join('\n');
    const size = Buffer.byteLength(JSON.stringify(patch));
    if (bytes + size > PHONE_OUTPUT.diffMaxBytes) return { ...file, patch: '', kind: 'too_large' };
    bytes += size;
    return { ...file, patch };
  });
}

/** `session.toolOutput`: one stored output, asked for by a tap. Read-only; `message` is already limited to the named chat. */
export function toolOutput(message: (sessionId: string, messageId: string) => Message | undefined, p: SessionToolOutputParams): SessionToolOutputResult {
  const part = message(p.id, p.messageId)?.parts.find((x) => x.type === 'tool_result' && x.id === p.toolUseId);
  if (part?.type !== 'tool_result') throw new RpcError(RpcErrorCode.NotFound, 'This output is not on the Mac any more.');
  const text = part.output.replace(/\s+$/, '');
  return { output: lastChars(text, PHONE_OUTPUT.fullMaxChars), chars: text.length };
}
