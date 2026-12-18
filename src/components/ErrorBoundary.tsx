import React from 'react';
import {formatStaffFriendlyError} from '../firebase';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{children: React.ReactNode}, State> {
  state: State = {hasError: false, message: ''};

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: formatStaffFriendlyError(error, 'An unexpected display error occurred. Please reload the Admin app.'),
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[DeraAdmin:ErrorBoundary]', {
      timestamp: new Date().toISOString(),
      message: error.message.slice(0, 320),
      componentStack: (info.componentStack || '').slice(0, 500),
    });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F7FA] dark:bg-[#0B1120] text-[#172033] dark:text-slate-100 flex items-center justify-center p-6">
          <div className="bg-white dark:bg-slate-900 border border-[#E5E7EB] dark:border-slate-800 shadow-sm rounded-xl max-w-lg w-full p-6 space-y-4">
            <h1 className="text-lg font-bold text-[#DC2626] dark:text-rose-400">Application Recovery</h1>
            <p className="text-sm text-[#667085] dark:text-slate-300 break-words">{this.state.message}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => this.setState({hasError: false, message: ''})}
                className="h-9 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#172033] dark:text-slate-100 font-semibold text-xs transition cursor-pointer"
              >
                Try Recover
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="h-9 px-4 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-xs transition cursor-pointer"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
