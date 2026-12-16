import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportHoustonRenderCrash, requestHoustonRecovery } from '../lib/runtimeRecovery';

interface RootErrorBoundaryProps {
  children: ReactNode;
}

interface RootErrorBoundaryState {
  failed: boolean;
}

/** Keep a root render fault visible while the external supervisor recovers it. */
export class RootErrorBoundary extends Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  state: RootErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): RootErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Houston root UI failed to render', error, info.componentStack);
    reportHoustonRenderCrash(error, info.componentStack || '');
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <main className="houston-crash-screen" role="alert">
        <section>
          <h1>Houston Encountered a Problem</h1>
          <p>Artemis is closing the affected processes and returning to Launchpad. You do not need to reboot the device.</p>
          <button type="button" onClick={requestHoustonRecovery}>Return to Launchpad Now</button>
        </section>
      </main>
    );
  }
}
