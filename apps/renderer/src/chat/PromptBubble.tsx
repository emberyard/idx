import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { SentText } from './SentText';

/** The person's message: one look everywhere it is drawn (the chat, and each lane of a try). */
export const PROMPT_ROW_CLASS = 'group/user flex items-center justify-end [[data-user-row]+&]:-mt-3';
export const PROMPT_COLUMN_CLASS = 'flex min-w-0 max-w-bubble-max flex-col items-end gap-1';
export const PROMPT_BUBBLE_CLASS = 'relative flex min-w-0 max-w-full flex-col gap-2 break-words text-pretty rounded-xl rounded-br-sm bg-message px-4 py-2.5 text-read';

/** A read-only bubble of what the person said. The chat's own row adds its menu, edit and delivery marks around the same classes. */
export function PromptBubble({ id, text, className, children }: { id: string; text: string; className?: string; children?: ReactNode }) {
  return (
    <div data-reveal-group="" data-user-row data-prompt-id={id} className={cn(PROMPT_ROW_CLASS, className)}>
      <div className={PROMPT_COLUMN_CLASS}>
        <div data-bubble data-testid="user-message" className={PROMPT_BUBBLE_CLASS}>
          <SentText text={text} />
        </div>
        {children}
      </div>
    </div>
  );
}
