import { SIGNALS_DOC, type SignalsDoc } from '@idx/protocol/signals';

/**
 * Ticket 1583: the one real network call of the anonymous counts. It posts the document (re-checked against the strict schema first) as
 * JSON to an https address, with no cookies or credentials, no redirects followed and a short time limit. True only for a 2xx answer.
 * Tests never reach this: they pass a sender of their own.
 */
export async function postSignals(doc: SignalsDoc, endpoint: string, timeoutMs: number): Promise<boolean> {
  const checked = SIGNALS_DOC.parse(doc);
  if (!/^https:\/\//.test(endpoint)) return false;
  const res = await fetch(endpoint, {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(checked), signal: AbortSignal.timeout(timeoutMs),
  });
  return res.status >= 200 && res.status < 300;
}
