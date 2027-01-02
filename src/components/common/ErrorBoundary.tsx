import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    const isVi =
      typeof window !== 'undefined' && window.localStorage.getItem('chatly_language') === 'vi';
    let message = error.message || (isVi ? 'Đã xảy ra lỗi không mong muốn.' : 'An unexpected error occurred.');
    try {
      const parsed = JSON.parse(message);
      if (parsed?.error) {
        message = `${parsed.error} (${parsed.operationType || 'operation'} on ${parsed.path || 'database'})`;
      }
    } catch {
      // keep raw message
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[EChatly ErrorBoundary]', error, info?.componentStack);
    const msg = error?.message || '';
    const isChunkErr =
      /failed to fetch dynamically imported module/i.test(msg) ||
      /importing a module script failed/i.test(msg) ||
      /loading chunk [\w-]+ failed/i.test(msg);
    if (isChunkErr && typeof window !== 'undefined') {
      try {
        const key = 'chatly_chunk_reload_at';
        const last = Number(window.sessionStorage.getItem(key) || '0');
        if (Date.now() - last > 15_000) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // fallback to showing manual reload button
      }
    }
  }

  render() {
    if (this.state.hasError) {
      const isVi =
        typeof window !== 'undefined' && window.localStorage.getItem('chatly_language') === 'vi';
      return (
        <div className="min-h-dvh flex items-center justify-center bg-[#F7F7F5] dark:bg-[#111110] px-6">
          <div className="max-w-md w-full rounded-2xl border border-[#E4E4E0] dark:border-[#282825] bg-white dark:bg-[#181816] p-8 text-center shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-[#2563EB]/10 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="font-display text-xl font-semibold text-[#141413] dark:text-[#F5F4F0] mb-2">
              {isVi ? 'Đã xảy ra lỗi' : 'Something went wrong'}
            </h1>
            <p className="text-sm text-[#6E6E68] dark:text-[#9A9A92] mb-6 break-words">
              {this.state.message}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#DFDFDA] dark:border-[#2C2C28] text-[#141413] dark:text-[#F5F4F0] hover:bg-[#F4F4F1] dark:hover:bg-[#232320] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isVi ? 'Thử lại' : 'Try again'}
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
                {isVi ? 'Tải lại ứng dụng' : 'Reload Application'}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
