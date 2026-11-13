import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { Button, EmptyState } from '../kit';
import { Header } from '../parts/ui';

/**
 * IDX-1193: capture-only. The web app is served by the Mac, so a real visit never needs this screen.
 * The native app shows it when the app and the Mac disagree. Preview paints the same words.
 */
export function UpdatePreview() {
  const C = PHONE_COMPAT.copy;
  return (
    <main className="screen screen-edge" data-testid="screen-update-needed">
      <Header title={C.macOld.title} />
      <div className="form">
        <EmptyState lead>{C.macOld.body('0.1.40')}</EmptyState>
        <p className="muted" data-testid="update-mac">{PHONE_NATIVE.settings.onThisMac('0.1.40')}</p>
        <p className="muted" data-testid="update-needs">{PHONE_NATIVE.settings.needsIdx('0.1.85')}</p>
        <Button variant="primary" wide data-testid="update-retry">{C.tryAgain}</Button>
        <Button variant="quiet" wide data-testid="update-safari">{C.useInSafari}</Button>
      </div>
    </main>
  );
}
