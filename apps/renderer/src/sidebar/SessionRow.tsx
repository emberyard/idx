import type { Session } from '../host/rpc';
import { Pin } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { StatusGlyph, Truncate } from '../ui';
import { glyphFor } from './status';
import { usePreferredModel } from '../composer/modelPrefs';
import { rowDetail } from './rowDetail';
import { useIdx } from '../store/context';

/** Title + relative time + status dot; a second line only when something is not the default. */
export function SessionRow({ session, active, slim = false, now, onSelect }: { session: Session; active: boolean; slim?: boolean; now: number; onSelect: () => void }) {
  const g = glyphFor(session.status);
  const models = useIdx((s) => s.models);
  const profileModel = useIdx((s) => s.profiles.find((p) => p.id === session.profileId)?.model ?? null);
  const finished = session.status === 'done';
  const projectModel = usePreferredModel(session.projectId);
  const detail = useMemo(
    () => (slim ? [] : rowDetail(session, { models, projectModel, profileModel })),
    [slim, session, models, projectModel, profileModel],
  );
  return (
    <button
      type="button"
      aria-current={active || undefined}
      onClick={onSelect}
      className={cn(
        'flex min-h-row-slim w-full flex-col justify-center gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-quick',
        active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover',
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <StatusGlyph kind={g.kind} label={g.label} />
        <Truncate text={session.title} className={cn('text-sm font-medium', slim ? 'text-sidebar-muted-foreground' : 'text-sidebar-foreground')} />
        {finished ? <span className="shrink-0 text-xs text-sidebar-subtle-foreground">finished</span> : null}
        <span className="ml-auto flex shrink-0 items-center gap-1 text-xs tabular-nums text-sidebar-muted-foreground">
          {session.pinned ? <Pin aria-label="Pinned" className="size-icon-status" /> : null}
          {formatAge(now - session.lastEventAt)}
        </span>
      </span>
      {detail.length > 0 ? (
        <span data-detail className="flex min-w-0 pl-3.5">
          <Truncate text={detail.map((d) => d.text).join(' · ')} className="text-xs text-sidebar-muted-foreground">
            {detail.map((d, i) => (
              <span key={d.text}>{i > 0 ? ' · ' : null}<span className={cn(d.danger && 'text-error-foreground')}>{d.text}</span></span>
            ))}
          </Truncate>
        </span>
      ) : null}
    </button>
  );
}
