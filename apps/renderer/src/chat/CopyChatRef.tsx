import { useEffect, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { CHAT_ACTIONS, CHAT_LINK, chatReferenceText } from '#config';
import { copyText } from '../lib/clipboard';
import { IconButton } from '../ui';

/** One click in the chat header copies the chat's reference, to paste into another chat. The same text as the menus' `copyId`; the tick shows only after the write worked. */
export function CopyChatRef({ sessionId, title, className }: { sessionId: string; title: string; className?: string | undefined }) {
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(0), CHAT_LINK.copiedMs);
    return () => clearTimeout(t);
  }, [copied]);
  useEffect(() => setCopied(0), [sessionId]);
  const ref = chatReferenceText(title, sessionId);
  if (!ref) return null;
  return (
    <IconButton label={CHAT_ACTIONS.copyId.label} size="sm" variant="quiet" data-testid="header-copy-ref" {...(className ? { className } : {})}
      onClick={() => void copyText(ref, CHAT_LINK.copy.copiedWhat).then((ok) => { if (ok) setCopied((n) => n + 1); })}>
      {copied ? <Check /> : <Link2 />}
    </IconButton>
  );
}
