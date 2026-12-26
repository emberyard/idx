import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { LazyMarkdown } from '../chat/LazyMarkdown';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useClient, useIdxStore } from '../store/context';
import { typedId, useTypedText } from '../store/typedDrafts';
import { Button, Card, IconButton, Input, Tooltip } from '../ui';
import { isTypingPlace } from '../ui/focusPolicy';
import { askAside, closeAside } from './ask';
import { focusTaken, useAside } from './store';

const C = SIDE_QUESTION.copy;

/** A field with words in it, or a terminal: someone is typing there, and the card leaves the cursor alone. */
function someoneTyping(el: Element | null): boolean {
  if (!isTypingPlace(el)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return el.value !== '' || el.closest('.xterm') !== null;
  return (el?.textContent ?? '') !== '';
}

/** ticket 1887: the side question of one chat, just above the message box: the last question, its answer, and a field for the next one. */
export default function AsideCard({ sessionId }: { sessionId: string }) {
  const chat = useAside((s) => s.chats[sessionId]);
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const width = useReadingWidth();
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useTypedText(typedId.aside(sessionId));
  const wantsFocus = chat?.wantsFocus === true;
  useEffect(() => {
    if (!wantsFocus) return;
    if (!someoneTyping(document.activeElement)) field.current?.focus({ preventScroll: true });
    focusTaken(sessionId);
  }, [wantsFocus, sessionId]);
  if (!chat) return null;
  const item = chat.items.at(-1);

  const close = () => {
    closeAside(client, sessionId);
    actions.focusComposer();
  };
  const ask = () => {
    if (text.trim() !== '' && askAside(client, store.getState(), sessionId, text)) setText('');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const addToChat = (question: string, answer: string) => {
    store.setState((s) => ({ composerFocus: s.composerFocus + 1, composerInsert: { text: C.inTheBox(question, answer), nonce: (s.composerInsert?.nonce ?? 0) + 1 } }));
  };

  return (
    <div className={cn('mx-auto w-full px-gutter pb-2', width)}>
      <Card variant="raised" size="sm" role="region" aria-label={C.title} data-testid="side-question" className="flex flex-col gap-2" onKeyDown={onKeyDown}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="card-title">{C.title}</h3>
          <Tooltip label={C.closeTip}>
            <IconButton label={C.close} size="xs" data-testid="side-question-close" onClick={close}><X /></IconButton>
          </Tooltip>
        </div>
        {item ? (
          <>
            <Tooltip label={item.question}><p className="type-ui line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">{item.question}</p></Tooltip>
            <div className="max-h-64 overflow-y-auto" aria-live="polite" data-testid="side-question-answer">
              {item.answer !== undefined ? <LazyMarkdown text={item.answer} /> : <p className="type-ui text-muted-foreground">{item.note ?? C.answering}</p>}
            </div>
            {item.answer !== undefined ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" data-testid="side-question-copy" onClick={() => void copyText(item.answer ?? '', C.copiedWhat)}>{C.copy}</Button>
                <Tooltip label={C.addToChatHint}>
                  <Button variant="secondary" size="sm" data-testid="side-question-add" onClick={() => addToChat(item.question, item.answer ?? '')}>{C.addToChat}</Button>
                </Tooltip>
              </div>
            ) : null}
          </>
        ) : null}
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <Input ref={field} size="sm" aria-label={C.box} data-testid="side-question-input" placeholder={item ? C.followUp : C.placeholder} maxLength={SIDE_QUESTION.maxQuestionChars} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="secondary" size="sm" disabled={text.trim() === ''}>{C.ask}</Button>
        </form>
        <p className="type-meta text-subtle-foreground">{C.quiet}</p>
      </Card>
    </div>
  );
}
