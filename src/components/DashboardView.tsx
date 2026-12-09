import {
  AlertTriangle,
  Archive,
  BookMarked,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FolderArchive,
  Layers,
  Map as MapIcon,
} from 'lucide-react';
import type {
  AuthUser,
  DashboardStats,
  NotificationItem,
} from '../types/sipar.ts';
import {
  formatDateId,
  formatDateTimeId,
  isLoanOverdue,
  LoanStatusText,
} from './StatusText.tsx';
import { HeroStatCard, type HeroStatVariant } from './ui/SiparUI.tsx';

interface DashboardViewProps {
  user: AuthUser;
  stats: DashboardStats | null;
  loading: boolean;
  notifications?: NotificationItem[];
  officeName?: string;
  onNavigate: (tab: string, filter?: string, category?: string) => void;
  onOpenLoanDetail: (loanId: string) => void;
  onOpenNotification?: (notif: NotificationItem) => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const AVATAR_TONES = [
  'bg-[#E4F1ED] text-[#286879] border border-[#C7E0D8]',
  'bg-[#E5EFF6] text-[#2B4358] border border-[#CBE0EE]',
  'bg-[#E8EFE5] text-[#2E5D40] border border-[#CCE0C5]',
  'bg-[#F5EFE3] text-[#7A5416] border border-[#E7DAC0]',
];

export function DashboardView({
  user,
  stats,
  loading,
  notifications = [],
  officeName = 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
  onNavigate,
  onOpenLoanDetail,
  onOpenNotification,
}: DashboardViewProps) {
  const isOfficer =
    user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';

  if (loading || !stats) {
    return (
      <div className="space-y-5">
        <div className="h-14 bg-white border border-[#E1E8E8] rounded-[14px] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {(isOfficer ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4]).map((i) => (
            <div
              key={i}
              className="h-[116px] bg-white border border-[#E1E8E8] rounded-[14px] animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 h-72 bg-white border border-[#E1E8E8] rounded-[14px] animate-pulse" />
          <div className="lg:col-span-5 h-72 bg-white border border-[#E1E8E8] rounded-[14px] animate-pulse" />
        </div>
        <div className="h-60 bg-white border border-[#E1E8E8] rounded-[14px] animate-pulse" />
      </div>
    );
  }

  const kpiCards: Array<{
    label: string;
    value: number;
    sub: string;
    icon: typeof Archive;
    variant: HeroStatVariant;
    onClick: () => void;
  }> = isOfficer
    ? [
        {
          label: 'Total Arsip',
          value: stats.archives.total,
          sub: `${stats.archives.available} tersedia di rak`,
          icon: Archive,
          variant: 'mint',
          onClick: () => onNavigate('archives', undefined, 'ALL'),
        },
        {
          label: 'Buku Tanah',
          value: stats.archives.totalBT,
          sub: 'Kategori BT pertanahan',
          icon: BookMarked,
          variant: 'blue',
          onClick: () => onNavigate('archives', undefined, 'BT'),
        },
        {
          label: 'Surat Ukur',
          value: stats.archives.totalSU,
          sub: 'Kategori SU terdata',
          icon: MapIcon,
          variant: 'sage',
          onClick: () => onNavigate('archives', undefined, 'SU'),
        },
        {
          label: 'Warkah',
          value: stats.archives.totalWarkah,
          sub: 'Dokumen warkah arsip',
          icon: FolderArchive,
          variant: 'sand',
          onClick: () => onNavigate('archives', undefined, 'WARKAH'),
        },
        {
          label: 'Arsip Lainnya',
          value: stats.archives.totalCustom,
          sub: 'Kategori tambahan',
          icon: Layers,
          variant: 'mint',
          onClick: () => onNavigate('archives', undefined, 'ALL'),
        },
        {
          label: 'Arsip Dipinjam',
          value: stats.archives.loaned,
          sub: `${stats.loans.active} aktif · ${stats.loans.approved} siap diambil`,
          icon: BookOpen,
          variant: 'blue',
          onClick: () => onNavigate('loans', 'SEDANG_DIPINJAM'),
        },
        {
          label: 'Permohonan Baru',
          value: stats.loans.waitingApproval,
          sub: 'Menunggu persetujuan',
          icon: Clock,
          variant: 'sand',
          onClick: () => onNavigate('loans', 'MENUNGGU_PERSETUJUAN'),
        },
        {
          label: 'Peminjaman Terlambat',
          value: stats.loans.overdue,
          sub: `${stats.loans.pendingReturnInspection} cek kembali`,
          icon: AlertTriangle,
          variant: 'peach',
          onClick: () =>
            stats.loans.overdue > 0
              ? onNavigate('loans', 'OVERDUE')
              : onNavigate('returns'),
        },
      ]
    : [
        {
          label: 'Permohonan Saya',
          value: stats.loans.total,
          sub: `${stats.loans.draft} draft tersimpan`,
          icon: FilePlus2,
          variant: 'mint',
          onClick: () => onNavigate('loans'),
        },
        {
          label: 'Menunggu Persetujuan',
          value: stats.loans.waitingApproval,
          sub: 'Dalam proses petugas',
          icon: Clock,
          variant: 'sand',
          onClick: () => onNavigate('loans', 'MENUNGGU_PERSETUJUAN'),
        },
        {
          label: 'Sedang Dipinjam',
          value: stats.loans.active + stats.loans.approved,
          sub: `${stats.loans.approved} siap diambil`,
          icon: BookOpen,
          variant: 'blue',
          onClick: () => onNavigate('loans', 'SEDANG_DIPINJAM'),
        },
        {
          label: 'Peminjaman Selesai',
          value: stats.loans.completed,
          sub: 'Telah dikembalikan',
          icon: CheckCircle2,
          variant: 'sage',
          onClick: () => onNavigate('loans', 'SELESAI'),
        },
      ];

  const totalArchives = Math.max(1, stats.archives.total);
  const availablePct =
    stats.archives.total === 0
      ? 0
      : Math.round((stats.archives.available / totalArchives) * 100);
  const loanedPct =
    stats.archives.total === 0 ? 0 : Math.max(0, 100 - availablePct);

  // SVG Donut geometry
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const availableDash = (availablePct / 100) * circumference;
  const loanedDash = (loanedPct / 100) * circumference;

  const categoryBreakdown = [
    {
      label: 'Buku Tanah (BT)',
      count: stats.archives.totalBT,
      color: '#3B8290',
      bg: '#E4F1ED',
      category: 'BT',
    },
    {
      label: 'Surat Ukur (SU)',
      count: stats.archives.totalSU,
      color: '#2B4358',
      bg: '#E5EFF6',
      category: 'SU',
    },
    {
      label: 'Warkah',
      count: stats.archives.totalWarkah,
      color: '#75AFAF',
      bg: '#E8EFE5',
      category: 'WARKAH',
    },
    {
      label: 'Arsip Lainnya',
      count: stats.archives.totalCustom,
      color: '#8D6A2E',
      bg: '#F5EFE3',
      category: 'ALL',
    },
  ];

  const recentActivities =
    notifications.length > 0
      ? notifications.slice(0, 5).map((n, idx) => ({
          id: n.id,
          notif: n,
          initials: getInitials(n.title),
          title: n.title,
          detail: n.message,
          time: formatDateTimeId(n.createdAt),
          toneClass: AVATAR_TONES[idx % AVATAR_TONES.length],
          loanId:
            n.relatedId &&
            (n.relatedEntity === 'loan_requests' ||
              n.relatedEntity === 'LOAN_REQUEST' ||
              n.relatedEntity === 'loan_request')
              ? n.relatedId
              : null,
        }))
      : stats.recentLoans.slice(0, 5).map((l, idx) => ({
          id: l.id,
          notif: null as NotificationItem | null,
          initials: getInitials(l.borrowerName),
          title: `${l.borrowerName} · ${l.requestNumber}`,
          detail: l.purpose,
          time: formatDateId(l.requestDate),
          toneClass: AVATAR_TONES[idx % AVATAR_TONES.length],
          loanId: l.id,
        }));

  const resolvedOfficeName =
    officeName && !officeName.toUpperCase().includes('CIAMIS')
      ? officeName
      : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU';

  return (
    <div className="space-y-5">
      {/* Greeting Bar */}
      <div className="sipar-neu-card px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-gradient-to-r from-white via-white to-[#E4F1ED]/40">
        <div>
          <h2 className="text-[18px] font-bold text-[#2B4358] tracking-tight">
            Selamat datang, {user.fullName}
          </h2>
          <p className="text-[12.5px] text-[#77858D] mt-0.5">
            Ringkasan pengelolaan arsip dan transaksi peminjaman terkini
          </p>
        </div>
        <span className="text-[11px] font-bold text-[#286879] bg-[#E4F1ED] border border-[#C7E0D8] px-3 py-1.5 rounded-[9px] uppercase tracking-wide self-start sm:self-auto">
          {resolvedOfficeName}
        </span>
      </div>

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((c) => (
          <HeroStatCard
            key={c.label}
            label={c.label}
            value={c.value}
            sub={c.sub}
            icon={c.icon}
            variant={c.variant}
            onClick={c.onClick}
          />
        ))}
      </div>

      {/* Analytics Visuals & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 sipar-neu-card overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E1E8E8] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-bold text-[#2B4358]">
                Ketersediaan &amp; Komposisi Arsip
              </h3>
              <p className="text-[11.5px] text-[#77858D]">
                Proporsi arsip tersedia di rak dan sebaran kategori pertanahan
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('archives', undefined, 'ALL')}
              className="text-[12px] font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer shrink-0"
            >
              Buka Arsip →
            </button>
          </div>

          <div className="p-5 flex-1 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            {/* Donut SVG */}
            <div className="md:col-span-5 flex flex-col items-center justify-center">
              <div className="relative w-36 h-36 flex items-center justify-center">
                <svg viewBox="0 0 116 116" className="w-full h-full -rotate-90">
                  <circle
                    cx="58"
                    cy="58"
                    r={radius}
                    fill="none"
                    stroke="#E1E8E8"
                    strokeWidth="12"
                  />
                  {stats.archives.total > 0 && (
                    <>
                      <circle
                        cx="58"
                        cy="58"
                        r={radius}
                        fill="none"
                        stroke="#3B8290"
                        strokeWidth="12"
                        strokeDasharray={`${availableDash} ${circumference}`}
                        strokeLinecap="round"
                      />
                      {loanedPct > 0 && (
                        <circle
                          cx="58"
                          cy="58"
                          r={radius}
                          fill="none"
                          stroke="#2B4358"
                          strokeWidth="12"
                          strokeDasharray={`${loanedDash} ${circumference}`}
                          strokeDashoffset={-availableDash}
                          strokeLinecap="round"
                        />
                      )}
                    </>
                  )}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-[22px] font-bold text-[#2B4358] tabular-nums leading-none">
                    {stats.archives.total}
                  </span>
                  <span className="text-[11px] text-[#77858D] mt-1">Total Arsip</span>
                </div>
              </div>

              <div className="mt-4 w-full grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-[10px] bg-[#E4F1ED]/65 border border-[#C7E0D8]">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#286879]">
                    <span className="w-2 h-2 rounded-full bg-[#3B8290]" />
                    <span>Tersedia</span>
                  </div>
                  <div className="text-[15px] font-bold text-[#2B4358] tabular-nums mt-0.5">
                    {stats.archives.available}{' '}
                    <span className="text-[11px] font-normal text-[#77858D]">
                      ({availablePct}%)
                    </span>
                  </div>
                </div>
                <div className="p-2.5 rounded-[10px] bg-[#E5EFF6]/75 border border-[#CBE0EE]">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#2B4358]">
                    <span className="w-2 h-2 rounded-full bg-[#2B4358]" />
                    <span>Dipinjam</span>
                  </div>
                  <div className="text-[15px] font-bold text-[#2B4358] tabular-nums mt-0.5">
                    {stats.archives.loaned}{' '}
                    <span className="text-[11px] font-normal text-[#77858D]">
                      ({loanedPct}%)
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Category Distribution Progress Bars */}
            <div className="md:col-span-7 space-y-3.5">
              {categoryBreakdown.map((cat) => {
                const pct =
                  stats.archives.total === 0
                    ? 0
                    : Math.round((cat.count / totalArchives) * 100);
                return (
                  <button
                    key={cat.label}
                    type="button"
                    onClick={() => onNavigate('archives', undefined, cat.category)}
                    className="w-full text-left group cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[12.5px] mb-1.5">
                      <span className="font-bold text-[#344454] group-hover:text-[#3B8290] transition-colors">
                        {cat.label}
                      </span>
                      <span className="tabular-nums font-bold text-[#2B4358]">
                        {cat.count}{' '}
                        <span className="text-[11px] font-normal text-[#77858D]">
                          ({pct}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#F3F6F6] overflow-hidden border border-[#E1E8E8]">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(cat.count > 0 ? 4 : 0, pct)}%`,
                          backgroundColor: cat.color,
                        }}
                      />
                    </div>
                  </button>
                );
              })}

              <div className="pt-2 border-t border-[#E1E8E8] grid grid-cols-2 gap-3 text-[12px]">
                <div className="flex items-center justify-between px-3 py-2 rounded-[9px] bg-[#F3F6F6]">
                  <span className="text-[#77858D]">Total Transaksi</span>
                  <strong className="tabular-nums text-[#2B4358]">
                    {stats.loans.total}
                  </strong>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-[9px] bg-[#F3F6F6]">
                  <span className="text-[#77858D]">Selesai Kembali</span>
                  <strong className="tabular-nums text-[#286879]">
                    {stats.loans.completed}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 sipar-neu-card overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#E1E8E8] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-bold text-[#2B4358]">
                Aktivitas Terbaru
              </h3>
              <p className="text-[11.5px] text-[#77858D]">
                Pembaruan sistem dan transaksi terkini
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onNavigate(user.roleCode === 'ADMIN_KANTOR' ? 'audit' : 'loans')
              }
              className="text-[12px] font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer shrink-0"
            >
              Lihat Semua →
            </button>
          </div>

          <div className="p-4 flex-1">
            {recentActivities.length === 0 ? (
              <div className="h-full min-h-[180px] flex flex-col items-center justify-center gap-2 text-[12.5px] text-[#77858D] border border-dashed border-[#E1E8E8] rounded-[12px] bg-[#F3F6F6]/60">
                <FileSpreadsheet className="w-5 h-5 text-[#75AFAF]" />
                <span>Belum ada aktivitas terbaru.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {recentActivities.map((act) => {
                  const clickable = Boolean(
                    (act.notif && onOpenNotification) || act.loanId
                  );
                  return (
                    <div
                      key={act.id}
                      onClick={() => {
                        if (act.notif && onOpenNotification) {
                          onOpenNotification(act.notif);
                        } else if (act.loanId) {
                          onOpenLoanDetail(act.loanId);
                        }
                      }}
                      className={`p-2.5 rounded-[11px] border border-transparent flex items-center gap-3 transition-all ${
                        clickable
                          ? 'hover:bg-[#F3F6F6] hover:border-[#E1E8E8] cursor-pointer'
                          : ''
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-[10px] flex items-center justify-center text-[11.5px] font-bold shrink-0 sipar-neu-icon ${act.toneClass}`}
                      >
                        {act.initials}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-bold text-[#2B4358] truncate">
                          {act.title}
                        </div>
                        <div className="text-[11.5px] text-[#77858D] truncate">
                          {act.detail}
                        </div>
                      </div>
                      <div className="text-[11px] tabular-nums text-[#77858D] shrink-0 hidden sm:block">
                        {act.time}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Row 3: Clean Flat Recent Loans Table */}
      <section className="sipar-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E1E8E8] flex items-center justify-between gap-4 bg-white">
          <div>
            <h3 className="text-[15px] font-bold text-[#2B4358]">
              Peminjaman Terbaru
            </h3>
            <p className="text-[11.5px] text-[#77858D]">
              Daftar permohonan dan transaksi peminjaman arsip terkini
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('loans')}
            className="text-[12px] font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer shrink-0"
          >
            Lihat Semua →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                <th className="py-3 px-4">No. Permohonan</th>
                <th className="py-3 px-4">Peminjam</th>
                <th className="py-3 px-4">Keperluan</th>
                <th className="py-3 px-4">Batas Kembali</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E8] bg-white">
              {stats.recentLoans.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#77858D]">
                    Belum ada transaksi peminjaman arsip.
                  </td>
                </tr>
              ) : (
                stats.recentLoans.map((loan) => (
                  <tr
                    key={loan.id}
                    onClick={() => onOpenLoanDetail(loan.id)}
                    className="hover:bg-[#F3F6F6]/70 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 tabular-nums font-bold text-[#3B8290] whitespace-nowrap">
                      {loan.requestNumber}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#2B4358]">
                        {loan.borrowerName}
                      </div>
                      <div className="text-[11.5px] text-[#77858D]">
                        {loan.borrowerUnitKerja}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#344454] max-w-xs truncate">
                      {loan.purpose}
                    </td>
                    <td className="py-3 px-4 tabular-nums text-[#344454] whitespace-nowrap">
                      {formatDateId(loan.plannedReturnDate)}
                    </td>
                    <td className="py-3 px-4">
                      <LoanStatusText status={loan.status} overdue={isLoanOverdue(loan)} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLoanDetail(loan.id);
                        }}
                        title="Lihat Detail Permohonan"
                        className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#3B8290] hover:text-white transition-colors inline-flex items-center justify-center cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
