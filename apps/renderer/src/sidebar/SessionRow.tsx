import { DEFAULT_PERMISSION_MODE, permissionModeInfo } from '#config';
import type { Session } from '../host/rpc';
import { Pin } from 'lucide-react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { StatusGlyph } from '../ui';
import { glyphFor } from './status';
import { modelLabel } from '../composer/models';
import { useIdx } from '../store/context';

export function SessionRow({ session, active, slim = false, now, onSelect }: { session: Session; active: boolean; slim?: boolean; now: number; onSelect: () => void }) {
  const g = glyphFor(session.status);
  const mode = permissionModeInfo(session.permissionMode ?? DEFAULT_PERMISSION_MODE);
  const models = useIdx((s) => s.models);
  const finished = session.status === 'done';
  const modelName = modelLabel(session.model, models);
  return (
    <button
      type="button"
      aria-current={active || undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full flex-col justify-center gap-0.5 rounded-md px-2.5 text-left transition-quick',
        slim ? 'h-row-slim' : 'h-session-card',
        active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover',
      )}
    >
      {slim ? null : (
        <span className="flex items-center gap-1.5 text-xs text-sidebar-muted-foreground">
          <StatusGlyph kind={g.kind} label={g.label} />
          <span className="truncate">{modelName}</span>
          <span className="ml-auto flex items-center gap-1 tabular-nums">
            {session.pinned ? <Pin aria-label="Pinned" className="size-icon-status" /> : null}
            {formatAge(now - session.lastEventAt)}
          </span>
        </span>
      )}
      <span className={cn('flex min-w-0 items-center gap-1.5 text-sm font-medium', slim ? 'text-sidebar-muted-foreground' : 'text-sidebar-foreground/90')}>
        <span className="truncate">{session.title}</span>
        {finished ? <span className="shrink-0 text-xs font-normal text-sidebar-muted-foreground/70">finished</span> : null}
      </span>
      {slim ? null : (
        <span className="truncate text-xs text-sidebar-muted-foreground/80">
          <span className={cn(mode.dangerous && 'text-error-foreground')}>{mode.word}</span> · {session.kind}
        </span>
      )}
    </button>
  );
}
