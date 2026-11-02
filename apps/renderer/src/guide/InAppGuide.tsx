import { GUIDE, keysFor, shortcutInfo, type ShortcutId } from '#config';
import { useRef } from 'react';
import { Button, Dialog, Kbd } from '../ui';
import { formatShortcut } from '../lib/format';
import { useActions } from '../store/context';
import { useGuideOn } from '../store/labs';
import { useInAppGuide } from './guideStore';

/** ticket 205: Help ▸ Guide. Keys come from the shortcut list. Each topic opens its Settings page. */
export function InAppGuide() {
  const open = useInAppGuide((s) => s.open);
  const setOpen = useInAppGuide((s) => s.setOpen);
  const on = useGuideOn();
  const actions = useActions();
  const closeRef = useRef<HTMLButtonElement>(null);
  const openPage = (section: string) => {
    setOpen(false);
    actions.openSettings(section as never);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen} title={GUIDE.title} className="max-w-dialog-wide overflow-hidden" closeLabel={GUIDE.close} closeRef={closeRef} initialFocusRef={closeRef}>
      {on ? (
        <div className="flex max-h-composer-max flex-col gap-4 overflow-y-auto px-4 pb-4" data-testid="in-app-guide">
          {GUIDE.topics.map((topic) => (
            <section key={topic.id} data-guide-topic={topic.id} className="flex flex-col gap-1 border-b border-border pb-3 last:border-b-0">
              <h3 className="text-sm font-medium">{topic.title}</h3>
              {topic.lines.map((line) => <p key={line} className="text-sm text-muted-foreground">{line}</p>)}
              {topic.shortcuts.length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {topic.shortcuts.map((id) => {
                    const keys = keysFor(id as ShortcutId);
                    return (
                      <li key={id} data-shortcut={id} data-keys={keys} className="flex items-center gap-2 text-xs">
                        <span className="min-w-0 flex-1 text-muted-foreground">{shortcutInfo(id as ShortcutId).label}</span>
                        <Kbd keys={keys} />
                        <span className="sr-only">{formatShortcut(keys)}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <div>
                <Button size="xs" variant="outline" onClick={() => openPage(topic.settings)}>{GUIDE.openSettings}</Button>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-3 px-4 pb-4" data-testid="in-app-guide-off">
          <p className="text-sm">{GUIDE.off}</p>
          <div><Button size="sm" variant="outline" onClick={() => openPage('labs')}>{GUIDE.openSettings}</Button></div>
        </div>
      )}
    </Dialog>
  );
}
