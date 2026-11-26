import { SEND_LATENCY } from '@idx/protocol/config';
/**
 * FS-11: a phone New chat makes the chat, then sends the first message. When that send fails, the chat that was made is kept and the
 * next tap sends into it again: never a second chat (and, with No project, never a second folder). A different choice (project, agent,
 * account, model or mode) is a different chat, so it starts a new one.
 */
export interface FirstSendMade<S> { key: string; session: S }

export async function firstSend<S extends { id: string }>(o: {
  made: FirstSendMade<S> | null;
  /** The choices the chat was made with, as one string. */
  key: string;
  create: () => Promise<S>;
  send: (session: S) => Promise<unknown>;
  /** Called once the chat exists (before the send), so a failed send can be tried again into it. */
  onMade: (made: FirstSendMade<S>) => void;
}): Promise<S> {
  const reuse = o.made !== null && o.made.key === o.key;
  const session = reuse ? o.made!.session : await o.create();
  if (!reuse) o.onMade({ key: o.key, session });
  await o.send(session);
  return session;
}

/** The choices that decide which chat a New chat makes. */
export const firstSendKey = (parts: ReadonlyArray<string | null | undefined>): string => parts.map((p) => p ?? '').join('\u0000');

/**
 * IDX-1529: a message over the phone's limit (`SEND_LATENCY.phoneMaxChars`) is refused here, before anything is made: a New chat used
 * to make the chat on the Mac and then have its first send refused, leaving an empty chat. The one plain sentence, or null when it fits.
 */
export function phoneTooLong(text: string): string | null {
  return text.length > SEND_LATENCY.phoneMaxChars ? SEND_LATENCY.copy.phoneTooLong(SEND_LATENCY.phoneMaxChars) : null;
}
