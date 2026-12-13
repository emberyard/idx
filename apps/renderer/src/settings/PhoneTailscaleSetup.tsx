import { Check, Circle, Copy, CircleHelp } from 'lucide-react';
import { useState } from 'react';
import { PHONE_REMOTE } from '#config';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { openLink } from '../links/openLink';
import { Button, toast } from '../ui';
import { setupSteps, type SetupState } from './phoneSetup';

const S = PHONE_REMOTE.copy.setup;

const ICON: Record<SetupState, typeof Check> = { done: Check, todo: Circle, unknown: CircleHelp, waiting: Circle, yours: Circle };

/** Ticket 1684: Tailscale in six steps, each with its live state and one next step. The app only reads; the person runs every command. */
export function PhoneTailscaleSetup({ status, onCheck }: { status: PhoneRemoteStatus; onCheck: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(() => toast({ title: PHONE_REMOTE.copy.copied }), () => toast({ title: PHONE_REMOTE.copy.copyFailed, tone: 'error' }));
  };
  const check = async () => { setBusy(true); try { await onCheck(); } finally { setBusy(false); } };
  return (
    <div className="flex flex-col gap-3" data-testid="phone-setup">
      <ol className="flex flex-col gap-3">
        {setupSteps(status).map((step, i) => {
          const Icon = ICON[step.state];
          return (
            <li key={step.id} data-testid={`phone-setup-${step.id}`} data-state={step.state} className="flex flex-col gap-1">
              <div className="flex items-center gap-2 type-ui">
                <Icon aria-hidden className="size-icon shrink-0" />
                <span>{i + 1}. {S.stepTitle[step.id]}</span>
                <span className="type-meta text-muted-foreground" data-testid={`phone-setup-${step.id}-state`}>{S.stateWord[step.state]}</span>
              </div>
              {step.help ? <p className="pl-6 type-meta text-muted-foreground">{step.help}</p> : null}
              {step.command ? (
                <div className="flex items-center gap-2 pl-6">
                  <code data-testid={step.id === 'serving' ? 'phone-serve-command' : `phone-setup-${step.id}-command`} className="min-w-0 overflow-x-auto rounded-md bg-muted px-2 py-1 type-code whitespace-nowrap">{step.command}</code>
                  <Button size="sm" variant="secondary" onClick={() => copy(step.command!)}><Copy aria-hidden className="size-icon" />{S.copy}</Button>
                </div>
              ) : null}
              {step.link ? <div className="pl-6"><Button size="sm" variant="secondary" onClick={() => void openLink(step.link!.url)}>{step.link.label}</Button></div> : null}
            </li>
          );
        })}
      </ol>
      <div><Button size="sm" variant="primary" data-testid="phone-setup-check" disabled={busy} onClick={() => void check()}>{busy ? S.checking : S.check}</Button></div>
    </div>
  );
}
