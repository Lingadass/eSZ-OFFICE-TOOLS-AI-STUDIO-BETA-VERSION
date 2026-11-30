import React from 'react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  variant?: 'page' | 'inline' | 'modal';
  label?: string;
  resetKey?: string | number;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({hasError: false, message: ''});
    }
  }

  private handleRecover = () => {
    this.setState({hasError: false, message: ''});
    this.props.onReset?.();
  };

  override render() {
    if (this.state.hasError) {
      const variant = this.props.variant ?? 'page';
      const title = this.props.label
        ? `${this.props.label} encountered an issue`
        : 'Workspace encountered an issue';

      if (variant === 'modal') {
        return (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label={title}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">{title}</h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Your document edits are untouched in memory and local storage. You can dismiss this dialog and continue working.
              </p>
              <p className="mt-3 rounded-lg bg-slate-100 p-3 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {this.state.message}
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={this.handleRecover}
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
                >
                  Dismiss Dialog
                </button>
              </div>
            </div>
          </div>
        );
      }

      if (variant === 'inline') {
        return (
          <div
            role="alert"
            className="flex h-full min-h-[260px] flex-1 items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100"
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-base font-bold">{title}</h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Other open tabs and your saved vault files remain unaffected. Try recovering this view or switching tabs.
              </p>
              <p className="mt-3 rounded-lg bg-slate-100 p-3 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {this.state.message}
              </p>
              <div className="mt-5 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={this.handleRecover}
                  className="min-h-[40px] rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
                >
                  Recover View
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Reload App
                </button>
              </div>
            </div>
          </div>
        );
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h1 className="text-lg font-bold">{title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Your documents remain safely stored in local device storage. Reload the application to recover your session.
            </p>
            <p className="mt-3 rounded-lg bg-slate-100 p-3 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {this.state.message}
            </p>
            <div className="mt-5 flex gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[44px] rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 dark:bg-blue-600"
              >
                Reload eSZ OFFICE
              </button>
              <button
                type="button"
                onClick={this.handleRecover}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Try Recovering View
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
