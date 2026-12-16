import { Component, type ErrorInfo, type ReactNode } from 'react';

interface MixerErrorBoundaryProps {
  children: ReactNode;
  onClose: () => void;
}

interface MixerErrorBoundaryState {
  hasError: boolean;
}

/**
 * The mixer is an overlay over the currently-running preset.  Keep a fault in
 * that overlay contained so the underlying editor remains available instead
 * of React replacing the whole kiosk with an empty page.
 */
export class MixerErrorBoundary extends Component<MixerErrorBoundaryProps, MixerErrorBoundaryState> {
  state: MixerErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MixerErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // The kiosk captures browser stderr in the Houston launch log. Keep the
    // component stack with the error so a future malformed runtime payload is
    // diagnosable without leaving a white screen.
    console.error('Mixer overlay failed to render', error, info.componentStack);
  }

  private retry = () => {
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        className="flex h-full w-full flex-col items-center justify-center gap-5 px-8 text-center"
        style={{
          background: 'var(--app-surface, #09090b)',
          color: 'var(--app-text-primary, #ffffff)',
        }}
        role="alert"
      >
        <div>
          <h2 className="text-2xl font-bold">Mixer Could Not Open</h2>
          <p className="mt-2 text-sm" style={{ color: 'var(--app-text-secondary, #a1a1aa)' }}>
            Your current preset is still active. Return to it, or try opening the mixer again.
          </p>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={this.props.onClose}
            className="rounded-full border px-5 py-3 font-semibold"
            style={{ borderColor: 'var(--app-border, #3f3f46)', color: 'var(--app-text-primary, #ffffff)' }}
          >
            Return
          </button>
          <button
            type="button"
            onClick={this.retry}
            className="rounded-full px-5 py-3 font-semibold"
            style={{ backgroundColor: 'var(--app-emphasis, #f15025)', color: 'var(--app-emphasis-contrast, #ffffff)' }}
          >
            Try Again
          </button>
        </div>
      </section>
    );
  }
}
