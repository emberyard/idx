import { COPY_MESSAGE } from '#config';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { IconButton, Tooltip } from '../ui';

/** Ticket 1809: the person's own message gets the same quiet Copy icon the answers have. It copies the text they typed, nothing the app added. */
export function CopyMessageButton({ text, size = 'sm', side }: { text: string; size?: 'xs' | 'sm'; side?: 'top' | 'bottom' }) {
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false)); };
  return (
    <Tooltip {...(side ? { side } : {})} label={copied ? COPY_MESSAGE.copied : COPY_MESSAGE.label}>
      <IconButton label={COPY_MESSAGE.label} size={size} variant="quiet" data-testid="copy-message" onClick={copy} onBlur={() => setCopied(false)}>
        {copied ? <Check /> : <Copy />}
      </IconButton>
    </Tooltip>
  );
}
