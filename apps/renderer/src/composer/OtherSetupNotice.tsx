import { CLI_READINESS } from '#config';
import { useActions } from '../store/context';
import { Button, Card } from '../ui';
import { WarnIcon } from '../ui/icons';

/** ticket 1969: "this agent is not installed", for an agent with no setup card of its own. Same shape as the others. */
export function OtherSetupNotice({ message, onRetry }: { message: string; onRetry(): void }) {
  const actions = useActions();
  return (
    <Card role="alert" size="sm" data-testid="other-setup-notice" className="mb-2 flex flex-col gap-2 type-ui">
      <p className="flex items-start gap-2 font-medium text-foreground">
        <WarnIcon aria-hidden className="mt-0.5 size-icon-sm shrink-0 text-attn" />
        <span>{message}</span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => actions.openSettings('profiles')}>{CLI_READINESS.setPath}</Button>
        <Button size="sm" variant="ghost" onClick={onRetry}>{CLI_READINESS.tryAgain}</Button>
      </div>
    </Card>
  );
}
