import { Bug } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError, showFailureNotice, useCrashProbe } from '../obs/obs';
import { Button, EmptyState } from '../ui';

/** ticket 67 live-check probe: throws while its boundary's label is armed (dev builds arm it over CDP). */
function CrashProbe({ label }: { label: string }) {
  const armed = useCrashProbe((s) => s.armed === label);
  // Disarmed by the boundary's componentDidCatch (React re-renders once after a throw; it must throw again).
  if (armed) throw new Error(`Test render error in ${label}`);
  return null;
}

export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  // ticket 67: every boundary hit becomes an error record (main redacts it) and a calm notice with Details / Report.
  override componentDidCatch(error: Error, info: ErrorInfo) {
    if (useCrashProbe.getState().armed === this.props.label) useCrashProbe.getState().arm(null);
    const stack = [error.stack, info.componentStack].filter(Boolean).join('\n');
    reportError(this.props.label, 'boundary', Object.assign(new Error(error.message), { name: error.name, stack }));
    showFailureNotice(this.props.label.toLowerCase(), error.message);
  }
  override render() {
    if (!this.state.error) return <><CrashProbe label={this.props.label} />{this.props.children}</>;
    return (
      <EmptyState tone="error" icon={Bug} title={`${this.props.label} hit a problem`} description={this.state.error.message}
        action={<Button size="sm" variant="secondary" onClick={() => this.setState({ error: null })}>Reload view</Button>} />
    );
  }
}
