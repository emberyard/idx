import { Component, type ReactNode } from 'react';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { hrefOf } from '../app';
import { Icon } from './icons';
import { Button, ButtonLink } from '../kit';

const E = PHONE_WEB.copy.screenError;

/**
 * IDX-922: one screen's safety net. Something the Mac sent that does not fit (an older or newer Mac, a half-written answer) used to
 * throw and blank the whole app. Now that screen says so, with Try again (draws it again) and a way back to the Inbox.
 */
export class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean; attempt: number }> {
  override state = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): Partial<{ failed: boolean }> {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return <div key={this.state.attempt} className="screen-host">{this.props.children}</div>;
    return (
      <main className="screen screen-center" role="alert" data-testid="screen-error">
        <Icon name="alert" className="icon-lg" />
        <h1 className="center-title">{E.title}</h1>
        <p className="muted">{E.body}</p>
        <div className="center-actions">
          <Button variant="primary" data-testid="screen-retry" onClick={() => this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }))}>{E.retry}</Button>
          <ButtonLink href={hrefOf({ name: 'home' })}>{E.home}</ButtonLink>
        </div>
      </main>
    );
  }
}
