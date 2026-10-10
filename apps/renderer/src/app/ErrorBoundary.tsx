import { Bug } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button, EmptyState } from '../ui';

export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState tone="error" icon={Bug} title={`${this.props.label} hit a problem`} description={this.state.error.message}
        action={<Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>Reload view</Button>} />
    );
  }
}
