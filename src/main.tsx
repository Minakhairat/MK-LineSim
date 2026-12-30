import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { getRecoveryCopy } from './utils/recoveryCopy';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  confirmingClear: boolean;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', confirmingClear: false };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      message: error?.message || String(error) || 'Unexpected runtime error',
      confirmingClear: false,
    };
  }

  // Note: Reload preserves open project & unsaved work; Clear Cache warns that it deletes local library data.
  private handleResetAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {
      // Ignore cleanup errors and force reload
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const copy = getRecoveryCopy();
      return (
        <div
          dir={copy.dir}
          data-testid="runtime-recovery-screen"
          className="flex min-h-screen items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-6 text-neutral-900 dark:text-neutral-100"
        >
          <div className="w-full max-w-md rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-neutral-900 p-6 shadow-xl">
            <h1 className="text-base font-bold text-red-600 dark:text-red-400">
              {copy.title}
            </h1>
            <p className="mt-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              {copy.description}
            </p>
            <p className="mt-2 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
              {copy.reloadReassurance}
            </p>
            <pre className="mt-3 max-h-28 overflow-auto rounded bg-neutral-100 dark:bg-neutral-950 p-2 text-[11px] font-mono text-neutral-700 dark:text-neutral-300" dir="ltr">
              {this.state.message}
            </pre>
            {this.state.confirmingClear && (
              <div className="mt-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                {copy.clearCacheWarning}
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 min-h-[44px] rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                {copy.reloadBtn}
              </button>
              {!this.state.confirmingClear ? (
                <button
                  type="button"
                  onClick={() => this.setState({ confirmingClear: true })}
                  className="flex-1 min-h-[44px] rounded-lg border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  {copy.clearCacheBtn}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void this.handleResetAndReload()}
                    className="flex-1 min-h-[44px] rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    {copy.confirmClearBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => this.setState({ confirmingClear: false })}
                    className="min-h-[44px] rounded-lg border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    {copy.cancelBtn}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    registerSW({
      immediate: true,
      onRegisterError() {
        // Never block application boot if SW registration fails on subpath/private mode
      },
    });
  } catch {
    // Ignore synchronous SW registration issues
  }
}

function ForceCrashProbe() {
  if (
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('__force_crash') === '1'
  ) {
    throw new Error('Forced diagnostic render error for B-10 Recovery Screen verification');
  }
  return null;
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    {import.meta.env.DEV ? <ForceCrashProbe /> : null}
    <App />
  </AppErrorBoundary>
);
