import { shortcutInfo } from '#config';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { Permission, PermissionDecision } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { useActions } from '../store/context';
import { Button, Kbd } from '../ui';
import { toolSummary } from './tools';

/** Keys come from the shortcut table (Settings ▸ Shortcuts lists the same ones). */
const keyOf = (id: 'permission.allow' | 'permission.always' | 'permission.deny'): string => shortcutInfo(id).keys[0] ?? '';
const KEYS = { allow: keyOf('permission.allow'), always: keyOf('permission.always'), deny: keyOf('permission.deny') } as const;
const KEY: Record<string, PermissionDecision> = { [KEYS.allow]: 'allow', [KEYS.always]: 'always', [KEYS.deny]: 'deny' };

/** `enter`: the request arrived live (ticket 61), so it rises in once; one already waiting when the chat opens is just there. */
export function PermissionCard({ permission, active, enter: enterProp = false }: { permission: Permission; active: boolean; enter?: boolean }) {
  const [enter] = useState(enterProp);
  const actions = useActions();
  const allowRef = useRef<HTMLButtonElement>(null);
  const answer = (d: PermissionDecision) => void actions.answerPermission(permission.sessionId, permission.id, d);
  const answerRef = useRef(answer);
  answerRef.current = answer;

  useEffect(() => {
    if (!active) return;
    // Focus for the 1/2/3 + Enter keys, but no ring until the user actually moves focus with the keyboard.
    allowRef.current?.focus({ focusVisible: false });
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      const d = KEY[e.key];
      if (d && !(d === 'always' && permission.allowAlways === false)) {
        e.preventDefault();
        answerRef.current(d);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, permission.id, permission.allowAlways]);

  return (
    <section role="group" aria-label="Permission request" className={cn('transcript-card border-warning-border bg-warning-surface p-3', enter && 'animate-message-in')}>
      <header className="flex items-center gap-2 text-sm font-medium text-warning-foreground">
        <ShieldAlert aria-hidden className="size-icon" />
        <span>{permission.title ?? `Allow ${permission.displayName ?? permission.tool}?`}</span>
      </header>
      {permission.description || permission.decisionReason ? (
        <p className="mt-1 text-sm text-muted-foreground">{permission.description ?? permission.decisionReason}</p>
      ) : null}
      {/* The whole command is what is being approved: it wraps (never truncates) at any width; very long input scrolls. */}
      <div data-command className="mt-2 max-h-composer-max overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-md bg-well px-3 py-2 font-mono text-code text-well-foreground">
        {toolSummary(permission.tool, permission.input)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button ref={allowRef} size="sm" onClick={() => answer('allow')}>Allow once <Kbd keys={KEYS.allow} tone="on-primary" /></Button>
        {permission.allowAlways === false ? null : (
          <Button size="sm" variant="outline" onClick={() => answer('always')}>Always allow <Kbd keys={KEYS.always} /></Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => answer('deny')}>Deny <Kbd keys={KEYS.deny} /></Button>
      </div>
    </section>
  );
}
