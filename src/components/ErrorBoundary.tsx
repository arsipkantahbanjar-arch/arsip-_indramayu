import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let displayMessage = error?.message || 'Terjadi kesalahan pada aplikasi.';
    try {
      const parsed = JSON.parse(displayMessage);
      if (parsed && typeof parsed.error === 'string') {
        displayMessage = parsed.error.includes('Missing or insufficient permissions')
          ? 'Akses ditolak oleh aturan keamanan sistem. Pastikan akun Anda aktif dan memiliki izin yang sesuai.'
          : parsed.error;
      }
    } catch {
      // Keep original message if not JSON
    }
    return {
      hasError: true,
      message: displayMessage,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F3F6F6] flex items-center justify-center p-5">
          <div className="max-w-md w-full sipar-neu-card overflow-hidden">
            <div className="bg-[#2B4358] px-5 py-4 border-b border-[#3C6177] flex items-center gap-3 text-white">
              <div className="w-9 h-9 rounded-[10px] bg-[#F5EFE3] text-[#7A5416] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div>
                <h1 className="text-[14.5px] font-bold text-white">Gangguan Aplikasi — ARSIP MANIS</h1>
                <p className="text-[11.5px] text-[#CBE0EE]">
                  Sistem menghentikan proses untuk menjaga keamanan data.
                </p>
              </div>
            </div>
            <div className="p-5 space-y-4 text-[12.5px] text-[#344454] bg-white">
              <div className="p-3.5 rounded-[10px] bg-[#F6E9E3] border border-[#EACFC3] text-[#9A342B] font-medium">
                {this.state.message}
              </div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 px-4 rounded-[9px] bg-[#3B8290] text-white font-bold hover:bg-[#286879] sipar-neu-btn inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Muat Ulang Halaman
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
