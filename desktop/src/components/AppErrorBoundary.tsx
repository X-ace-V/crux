import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Top-level error boundary. Without one, any uncaught error thrown during render
 * unmounts the entire React tree in production and leaves a dead white window
 * that only an app restart can clear (dev shows the red overlay instead — which
 * is why the blank screen was production-only). This catches that throw and
 * shows a recoverable card: "Reload" reloads the renderer (clearing the wedged
 * in-memory state) without killing the whole Electron process.
 */
class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep a console trail in dev; stripped in production builds.
    console.error('[AppErrorBoundary] caught:', error, info?.componentStack);
  }

  handleReload = () => {
    // HashRouter app — a renderer reload rebuilds all in-memory state from
    // scratch, which is exactly what clears the freeze, without a full restart.
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: '#0b0b0d',
          color: '#e5e7eb',
          fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
          zIndex: 2147483647,
        }}
      >
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>
            Something went wrong
          </div>
          <div style={{ fontSize: 13, opacity: 0.7, marginBottom: 20, lineHeight: 1.5 }}>
            The app hit an unexpected error. Reloading fixes it — your chats are safe.
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            style={{
              padding: '9px 20px',
              fontSize: 14,
              fontWeight: 500,
              color: '#fff',
              background: '#016fd6',
              border: 'none',
              borderRadius: 8,
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export default AppErrorBoundary;
