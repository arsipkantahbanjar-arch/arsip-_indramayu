import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  PackageCheck,
  XCircle,
} from 'lucide-react';

export function formatDateId(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTimeId(value: string | null | undefined): string {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isLoanOverdue(loan: { status: string; plannedReturnDate: string }): boolean {
  if (loan.status !== 'SEDANG_DIPINJAM' && loan.status !== 'MENUNGGU_PENGEMBALIAN') {
    return false;
  }
  return new Date(loan.plannedReturnDate).getTime() < Date.now();
}

export function ArchiveStatusText({ status }: { status: string }) {
  switch (status) {
    case 'TERSEDIA':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E8EFE5] text-[#285A3A] border border-[#CFE0C8] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Tersedia
        </span>
      );
    case 'DIPESAN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F5EFE3] text-[#7A5416] border border-[#E7DAC0] whitespace-nowrap">
          <Lock className="w-3 h-3 shrink-0" />
          Siap Diambil
        </span>
      );
    case 'DIPINJAM':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E5EFF6] text-[#286879] border border-[#CBE0EE] whitespace-nowrap">
          <BookOpen className="w-3 h-3 shrink-0" />
          Sedang Dipinjam
        </span>
      );
    case 'RUSAK':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F6E9E3] text-[#9A342B] border border-[#EACFC3] whitespace-nowrap">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          Rusak
        </span>
      );
    case 'NONAKTIF':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F3F6F6] text-[#77858D] border border-[#E1E8E8] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Nonaktif
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F3F6F6] text-[#344454] border border-[#E1E8E8] whitespace-nowrap">
          <FileText className="w-3 h-3 shrink-0" />
          {status}
        </span>
      );
  }
}

export function LoanStatusText({
  status,
  overdue = false,
}: {
  status: string;
  overdue?: boolean;
}) {
  if (overdue) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F6E9E3] text-[#9A342B] border border-[#EACFC3] whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Terlambat
      </span>
    );
  }

  switch (status) {
    case 'DRAFT':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F3F6F6] text-[#77858D] border border-[#E1E8E8] whitespace-nowrap">
          <FileText className="w-3 h-3 shrink-0" />
          Draft
        </span>
      );
    case 'MENUNGGU_PERSETUJUAN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F5EFE3] text-[#7A5416] border border-[#E7DAC0] whitespace-nowrap">
          <Clock className="w-3 h-3 shrink-0" />
          Menunggu Persetujuan
        </span>
      );
    case 'DISETUJUI':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E4F1ED] text-[#286879] border border-[#C7E0D8] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Disetujui
        </span>
      );
    case 'SIAP_DIAMBIL':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E4F1ED] text-[#286879] border border-[#C7E0D8] whitespace-nowrap">
          <PackageCheck className="w-3 h-3 shrink-0" />
          Siap Diambil
        </span>
      );
    case 'SEDANG_DIPINJAM':
    case 'DIPINJAM':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E5EFF6] text-[#2B4358] border border-[#CBE0EE] whitespace-nowrap">
          <BookOpen className="w-3 h-3 shrink-0" />
          Sedang Dipinjam
        </span>
      );
    case 'MENUNGGU_PENGEMBALIAN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F5EFE3] text-[#7A5416] border border-[#E7DAC0] whitespace-nowrap">
          <Clock className="w-3 h-3 shrink-0" />
          Menunggu Pemeriksaan
        </span>
      );
    case 'SELESAI':
    case 'DIKEMBALIKAN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#E8EFE5] text-[#285A3A] border border-[#CFE0C8] whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          Selesai
        </span>
      );
    case 'DITOLAK':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F6E9E3] text-[#9A342B] border border-[#EACFC3] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Ditolak
        </span>
      );
    case 'DIBATALKAN':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F3F6F6] text-[#77858D] border border-[#E1E8E8] whitespace-nowrap">
          <XCircle className="w-3 h-3 shrink-0" />
          Dibatalkan
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[7px] text-[11px] font-bold bg-[#F3F6F6] text-[#344454] border border-[#E1E8E8] whitespace-nowrap">
          {status}
        </span>
      );
  }
}

export function RoleLabel({ roleCode }: { roleCode: string }) {
  if (roleCode === 'ADMIN_KANTOR') return <>Admin Kantor</>;
  if (roleCode === 'PETUGAS_ARSIP') return <>Petugas Arsip</>;
  return <>User Peminjam</>;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto bg-white shadow-[0_10px_28px_rgba(43,67,88,0.14)] flex items-start justify-between gap-3 px-4 py-3 rounded-[12px] border text-[12.5px] ${
            t.type === 'error'
              ? 'border-[#EACFC3] text-[#9A342B]'
              : t.type === 'success'
                ? 'border-[#C7E0D8] text-[#285A3A]'
                : 'border-[#E1E8E8] text-[#344454]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {t.type === 'error' ? (
              <XCircle className="w-4 h-4 text-[#9A342B] shrink-0 mt-0.5" />
            ) : t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#286879] shrink-0 mt-0.5" />
            ) : (
              <Clock className="w-4 h-4 text-[#3B8290] shrink-0 mt-0.5" />
            )}
            <span className="leading-snug font-medium">{t.text}</span>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="text-[#77858D] hover:text-[#2B4358] text-xs font-bold shrink-0 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      ))}
    </div>
  );
}
