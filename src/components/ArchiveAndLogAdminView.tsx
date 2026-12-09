import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ArchiveCategory, ArchiveItem, LoanRequest } from '../types/sipar.ts';
import {
  ArchiveStatusText,
  formatDateId,
  formatDateTimeId,
  isLoanOverdue,
  LoanStatusText,
} from './StatusText.tsx';
import { OutlineButton } from './ui/SiparUI.tsx';

interface ArchiveAndLogAdminViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onDataChanged?: () => void;
}

type ActiveSection = 'archives' | 'loan_logs';

const ACTIVE_LOAN_STATUSES = new Set([
  'MENUNGGU_PERSETUJUAN',
  'DISETUJUI',
  'SIAP_DIAMBIL',
  'SEDANG_DIPINJAM',
  'MENUNGGU_PENGEMBALIAN',
]);

export function ArchiveAndLogAdminView({
  onNotify,
  onDataChanged,
}: ArchiveAndLogAdminViewProps) {
  const [section, setSection] = useState<ActiveSection>('archives');

  // =========================================================================
  // SECTION 1: HAPUS DATA ARSIP STATE
  // =========================================================================
  const [categories, setCategories] = useState<ArchiveCategory[]>([]);
  const [archSearch, setArchSearch] = useState('');
  const [archCategory, setArchCategory] = useState('ALL');
  const [archStatus, setArchStatus] = useState('ALL');
  const [archDesa, setArchDesa] = useState('');
  const [archKecamatan, setArchKecamatan] = useState('');
  const [archNomorHak, setArchNomorHak] = useState('');
  const [archRangeStart, setArchRangeStart] = useState(1);
  const [archRangeEnd, setArchRangeEnd] = useState(100);
  const [archResults, setArchResults] = useState<ArchiveItem[]>([]);
  const [archTotal, setArchTotal] = useState(0);
  const [archLoading, setArchLoading] = useState(true);
  const [archSelectedIds, setArchSelectedIds] = useState<string[]>([]);
  const [archConfirmIds, setArchConfirmIds] = useState<string[] | null>(null);
  const [archDeleting, setArchDeleting] = useState(false);

  // =========================================================================
  // SECTION 2: HAPUS LOG PINJAMAN STATE
  // =========================================================================
  const [allLoans, setAllLoans] = useState<LoanRequest[]>([]);
  const [loansLoading, setLoansLoading] = useState(true);
  const [loanSearch, setLoanSearch] = useState('');
  const [loanStatus, setLoanStatus] = useState('ALL');
  const [loanSelectedIds, setLoanSelectedIds] = useState<string[]>([]);
  const [loanConfirmTargets, setLoanConfirmTargets] = useState<LoanRequest[] | null>(null);
  const [loanDeleting, setLoanDeleting] = useState(false);

  async function loadCategories() {
    try {
      const res = await apiFetch<{ categories: ArchiveCategory[] }>('/api/archives/categories');
      setCategories(res.categories);
    } catch {
      // non-blocking
    }
  }

  async function loadArchivesForDeletion() {
    setArchLoading(true);
    try {
      const safeStart = Math.max(1, Math.floor(archRangeStart) || 1);
      const safeEnd = Math.min(
        safeStart + 99,
        Math.max(safeStart, Math.floor(archRangeEnd) || safeStart + 99)
      );
      const params = new URLSearchParams({
        rangeStart: String(safeStart),
        rangeEnd: String(safeEnd),
        sort: 'code_asc',
      });
      if (archSearch.trim()) params.set('search', archSearch.trim());
      if (archCategory !== 'ALL') params.set('categoryCode', archCategory);
      if (archStatus !== 'ALL') params.set('status', archStatus);
      if (archDesa.trim()) params.set('desa', archDesa.trim());
      if (archKecamatan.trim()) params.set('kecamatan', archKecamatan.trim());
      if (archNomorHak.trim()) params.set('nomorHak', archNomorHak.trim());

      const res = await apiFetch<{
        archives: ArchiveItem[];
        pagination: { total: number };
      }>(`/api/archives?${params.toString()}`);
      setArchResults(res.archives);
      setArchTotal(res.pagination.total);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar arsip.');
    } finally {
      setArchLoading(false);
    }
  }

  async function loadLoanLogs() {
    setLoansLoading(true);
    try {
      const res = await apiFetch<{ loans: LoanRequest[] }>('/api/loans?status=ALL');
      setAllLoans(res.loans);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat log peminjaman.');
    } finally {
      setLoansLoading(false);
    }
  }

  useEffect(() => {
    loadCategories();
    loadLoanLogs();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadArchivesForDeletion();
    }, 200);
    return () => clearTimeout(t);
  }, [
    archSearch,
    archCategory,
    archStatus,
    archDesa,
    archKecamatan,
    archNomorHak,
    archRangeStart,
    archRangeEnd,
  ]);

  function stepArchRange(direction: -1 | 1) {
    const span = Math.max(1, Math.min(100, archRangeEnd - archRangeStart + 1));
    if (direction === -1) {
      const nextStart = Math.max(1, archRangeStart - span);
      setArchRangeStart(nextStart);
      setArchRangeEnd(nextStart + span - 1);
    } else {
      const nextStart = archRangeStart + span;
      setArchRangeStart(nextStart);
      setArchRangeEnd(nextStart + span - 1);
    }
  }

  async function executeArchiveDelete() {
    if (!archConfirmIds || archConfirmIds.length === 0) return;
    setArchDeleting(true);
    try {
      const res = await apiFetch<{
        deletedCount: number;
        hardDeletedCount?: number;
        softDeactivatedCount?: number;
      }>('/api/archives/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: archConfirmIds }),
      });
      onNotify(
        'success',
        `${res.deletedCount} data arsip berhasil dihapus (${res.hardDeletedCount ?? 0} permanen, ${res.softDeactivatedCount ?? 0} dinonaktifkan karena memiliki riwayat pinjam).`
      );
      setArchSelectedIds((prev) => prev.filter((id) => !archConfirmIds.includes(id)));
      setArchConfirmIds(null);
      await loadArchivesForDeletion();
      if (onDataChanged) onDataChanged();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus data arsip terpilih.');
    } finally {
      setArchDeleting(false);
    }
  }

  const filteredLoans = useMemo(() => {
    const term = loanSearch.trim().toLowerCase();
    return allLoans.filter((loan) => {
      if (loanStatus === 'OVERDUE') {
        if (!isLoanOverdue(loan)) return false;
      } else if (loanStatus !== 'ALL') {
        if (loan.status !== loanStatus) return false;
      }

      if (!term) return true;
      const itemsText = (loan.items || [])
        .map(
          (it) =>
            `${it.snapshotKodeArsip} ${it.snapshotDesa} ${it.snapshotKecamatan} ${it.snapshotNomorHak || ''}`
        )
        .join(' ')
        .toLowerCase();
      const hay = `${loan.requestNumber} ${loan.borrowerName} ${loan.borrowerNip} ${loan.borrowerUnitKerja} ${loan.purpose} ${itemsText}`.toLowerCase();
      return hay.includes(term);
    });
  }, [allLoans, loanSearch, loanStatus]);

  async function executeLoanLogDelete() {
    if (!loanConfirmTargets || loanConfirmTargets.length === 0) return;
    const ids = loanConfirmTargets.map((l) => l.id);
    setLoanDeleting(true);
    try {
      const res = await apiFetch<{
        deletedCount: number;
        restoredArchivesCount?: number;
      }>('/api/loans/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
      const restoredInfo =
        res.restoredArchivesCount && res.restoredArchivesCount > 0
          ? ` dan ${res.restoredArchivesCount} arsip dipulihkan ke status Tersedia`
          : '';
      onNotify(
        'success',
        `${res.deletedCount} log peminjaman berhasil dihapus permanen${restoredInfo}.`
      );
      setLoanSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      setLoanConfirmTargets(null);
      await Promise.all([loadLoanLogs(), loadArchivesForDeletion()]);
      if (onDataChanged) onDataChanged();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus log peminjaman.');
    } finally {
      setLoanDeleting(false);
    }
  }

  const archConfirmItems = useMemo(() => {
    if (!archConfirmIds) return [];
    const set = new Set(archConfirmIds);
    return archResults.filter((a) => set.has(a.id));
  }, [archConfirmIds, archResults]);

  const confirmLoansIncludeActive = Boolean(
    loanConfirmTargets?.some((l) => ACTIVE_LOAN_STATUSES.has(l.status))
  );

  return (
    <div className="space-y-4">
      {/* Unified Header + Tab Switcher */}
      <div className="sipar-neu-card px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[11px] bg-[#F6E9E3] text-[#9A342B] border border-[#EACFC3] flex items-center justify-center sipar-neu-icon shrink-0">
            <Trash2 className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-[16px] font-bold text-[#2B4358]">
              Manajemen Arsip dan Log Peminjaman
            </h2>
            <p className="text-[12px] text-[#77858D] mt-0.5">
              Pusat penghapusan data arsip pertanahan serta pembersihan log transaksi peminjaman &amp; pengembalian oleh Admin Kantor.
            </p>
          </div>
        </div>

        <div className="inline-flex p-1 rounded-[11px] bg-[#F3F6F6] border border-[#E1E8E8] self-start lg:self-auto shrink-0">
          <button
            type="button"
            onClick={() => setSection('archives')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-[8px] text-[12.5px] font-bold transition-all cursor-pointer ${
              section === 'archives'
                ? 'bg-[#2B4358] text-white shadow-sm'
                : 'text-[#344454] hover:text-[#2B4358]'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Hapus Data Arsip</span>
            <span
              className={`px-1.5 py-0.5 rounded-[5px] text-[10.5px] tabular-nums ${
                section === 'archives'
                  ? 'bg-[#3B8290] text-white'
                  : 'bg-white text-[#77858D] border border-[#E1E8E8]'
              }`}
            >
              {archTotal}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSection('loan_logs')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-[8px] text-[12.5px] font-bold transition-all cursor-pointer ${
              section === 'loan_logs'
                ? 'bg-[#2B4358] text-white shadow-sm'
                : 'text-[#344454] hover:text-[#2B4358]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Hapus Log Pinjaman</span>
            <span
              className={`px-1.5 py-0.5 rounded-[5px] text-[10.5px] tabular-nums ${
                section === 'loan_logs'
                  ? 'bg-[#3B8290] text-white'
                  : 'bg-white text-[#77858D] border border-[#E1E8E8]'
              }`}
            >
              {allLoans.length}
            </span>
          </button>
        </div>
      </div>

      {/* ================================================================ */}
      {/* TAB 1: HAPUS DATA ARSIP                                          */}
      {/* ================================================================ */}
      {section === 'archives' && (
        <div className="space-y-4">
          <div className="sipar-card overflow-hidden">
            <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-[#2B4358]">
                  Filter &amp; Penghapusan Data Arsip
                </h3>
                <p className="text-[12px] text-[#77858D] mt-0.5">
                  Arsip tanpa riwayat peminjaman akan dihapus permanen. Arsip yang sedang dipinjam/dipesan terkunci sampai log peminjamannya diselesaikan atau dihapus.
                </p>
              </div>
              <span className="px-2.5 py-0.5 rounded-[7px] border border-[#EACFC3] bg-[#F6E9E3] text-[#9A342B] font-bold text-[11.5px] tabular-nums">
                {archSelectedIds.length} arsip dipilih
              </span>
            </div>

            {/* Filters + Range */}
            <div className="p-4 sm:p-5 border-b border-[#E1E8E8] bg-white space-y-3 text-[12.5px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#77858D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={archSearch}
                    onChange={(e) => {
                      setArchSearch(e.target.value);
                      setArchRangeStart(1);
                      setArchRangeEnd(100);
                    }}
                    placeholder="Cari kode arsip, no. hak, SU, desa..."
                    className="sipar-input pl-9"
                  />
                </div>
                <select
                  value={archCategory}
                  onChange={(e) => {
                    setArchCategory(e.target.value);
                    setArchRangeStart(1);
                    setArchRangeEnd(100);
                  }}
                  className="sipar-input"
                >
                  <option value="ALL">Semua Kategori</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.code}>
                      {cat.name} ({cat.code})
                    </option>
                  ))}
                </select>
                <select
                  value={archStatus}
                  onChange={(e) => {
                    setArchStatus(e.target.value);
                    setArchRangeStart(1);
                    setArchRangeEnd(100);
                  }}
                  className="sipar-input"
                >
                  <option value="ALL">Semua Status</option>
                  <option value="TERSEDIA">Tersedia</option>
                  <option value="RUSAK">Rusak</option>
                  <option value="DIPINJAM">Sedang Dipinjam</option>
                  <option value="DIPESAN">Dipesan</option>
                </select>
                <input
                  type="text"
                  value={archKecamatan}
                  onChange={(e) => {
                    setArchKecamatan(e.target.value);
                    setArchRangeStart(1);
                    setArchRangeEnd(100);
                  }}
                  placeholder="Filter Kecamatan..."
                  className="sipar-input"
                />
                <input
                  type="text"
                  value={archDesa}
                  onChange={(e) => {
                    setArchDesa(e.target.value);
                    setArchRangeStart(1);
                    setArchRangeEnd(100);
                  }}
                  placeholder="Filter Desa / Kel..."
                  className="sipar-input"
                />
                <input
                  type="text"
                  value={archNomorHak}
                  onChange={(e) => {
                    setArchNomorHak(e.target.value);
                    setArchRangeStart(1);
                    setArchRangeEnd(100);
                  }}
                  placeholder="Filter Nomor Hak..."
                  className="sipar-input tabular-nums"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#344454]">Rentang No:</span>
                  <input
                    type="number"
                    min={1}
                    value={archRangeStart}
                    onChange={(e) => {
                      const val = Math.max(1, Number(e.target.value) || 1);
                      setArchRangeStart(val);
                      if (archRangeEnd < val) setArchRangeEnd(val + 99);
                    }}
                    className="sipar-input !w-20 !py-1 text-center tabular-nums"
                  />
                  <span className="text-[#77858D]">s/d</span>
                  <input
                    type="number"
                    min={archRangeStart}
                    max={archRangeStart + 99}
                    value={archRangeEnd}
                    onChange={(e) => {
                      const val = Math.max(
                        archRangeStart,
                        Math.min(archRangeStart + 99, Number(e.target.value) || archRangeStart)
                      );
                      setArchRangeEnd(val);
                    }}
                    className="sipar-input !w-20 !py-1 text-center tabular-nums"
                  />
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={archRangeStart <= 1}
                      onClick={() => stepArchRange(-1)}
                      className="p-1.5 rounded-[7px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#F3F6F6] disabled:opacity-40 cursor-pointer"
                      title="Rentang sebelumnya"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={archRangeEnd >= archTotal}
                      onClick={() => stepArchRange(1)}
                      className="p-1.5 rounded-[7px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#F3F6F6] disabled:opacity-40 cursor-pointer"
                      title="Rentang berikutnya"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <span className="text-[11.5px] text-[#77858D] tabular-nums">
                    ({archResults.length} tampil dari {archTotal} total)
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {archSelectedIds.length > 0 && (
                    <OutlineButton
                      type="button"
                      onClick={() => setArchSelectedIds([])}
                      className="px-3 py-1.5"
                    >
                      Reset Pilihan
                    </OutlineButton>
                  )}
                  <button
                    type="button"
                    disabled={archSelectedIds.length === 0}
                    onClick={() => setArchConfirmIds(archSelectedIds)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Arsip Terpilih ({archSelectedIds.length})
                  </button>
                </div>
              </div>
            </div>

            {/* Archives Table */}
            <div className="overflow-x-auto bg-white">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                    <th className="py-3 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        title="Pilih semua yang dapat dihapus"
                        checked={(() => {
                          const deletable = archResults.filter(
                            (a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN'
                          );
                          return (
                            deletable.length > 0 &&
                            deletable.every((a) => archSelectedIds.includes(a.id))
                          );
                        })()}
                        onChange={(e) => {
                          const deletableIds = archResults
                            .filter((a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN')
                            .map((a) => a.id);
                          if (e.target.checked) {
                            setArchSelectedIds((prev) =>
                              Array.from(new Set([...prev, ...deletableIds]))
                            );
                          } else {
                            setArchSelectedIds((prev) =>
                              prev.filter((id) => !deletableIds.includes(id))
                            );
                          }
                        }}
                        className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-3">Kode Arsip</th>
                    <th className="py-3 px-3">Kategori</th>
                    <th className="py-3 px-3">Desa / Kecamatan</th>
                    <th className="py-3 px-3">No. Hak / No. SU</th>
                    <th className="py-3 px-3">Lokasi</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E8E8]">
                  {archLoading ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#77858D]">
                        Memuat data arsip...
                      </td>
                    </tr>
                  ) : archResults.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#77858D]">
                        Tidak ada arsip yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    archResults.map((item) => {
                      const isLocked = item.status === 'DIPINJAM' || item.status === 'DIPESAN';
                      const checked = archSelectedIds.includes(item.id);
                      return (
                        <tr
                          key={item.id}
                          onClick={() => {
                            if (isLocked) return;
                            setArchSelectedIds((prev) =>
                              prev.includes(item.id)
                                ? prev.filter((id) => id !== item.id)
                                : [...prev, item.id]
                            );
                          }}
                          className={`transition-colors ${
                            isLocked
                              ? 'opacity-60 bg-[#F3F6F6] cursor-not-allowed'
                              : checked
                                ? 'bg-[#F6E9E3]/60 cursor-pointer'
                                : 'hover:bg-[#F3F6F6]/70 cursor-pointer'
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              disabled={isLocked}
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setArchSelectedIds((prev) => [...prev, item.id]);
                                } else {
                                  setArchSelectedIds((prev) =>
                                    prev.filter((id) => id !== item.id)
                                  );
                                }
                              }}
                              className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer disabled:cursor-not-allowed"
                            />
                          </td>
                          <td className="py-2.5 px-3 tabular-nums font-bold text-[#3B8290] whitespace-nowrap">
                            {item.kodeArsip}
                            {item.isDemo && (
                              <span className="block text-[10.5px] font-bold text-[#7A5416]">
                                Data Demo
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#2B4358]">
                            {item.categoryCode}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-[#2B4358]">{item.desa}</span>
                            <span className="text-[#77858D]"> · Kec. {item.kecamatan}</span>
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-[#344454]">
                            {item.nomorHak || item.nomorBerkas || '-'} ·{' '}
                            {item.nomorSuratUkur || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-[#77858D]">
                            {item.rak} · {item.lemari} · {item.nomorBoks}
                          </td>
                          <td className="py-2.5 px-3">
                            <ArchiveStatusText status={item.status} />
                          </td>
                          <td
                            className="py-2.5 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isLocked}
                              onClick={() => setArchConfirmIds([item.id])}
                              title={
                                isLocked
                                  ? 'Arsip sedang dipinjam/dipesan'
                                  : 'Hapus arsip ini'
                              }
                              className="p-1.5 rounded-[8px] border border-[#EACFC3] bg-white text-[#9A342B] hover:bg-[#F6E9E3] cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB 2: HAPUS LOG PINJAMAN                                        */}
      {/* ================================================================ */}
      {section === 'loan_logs' && (
        <div className="space-y-4">
          <div className="sipar-card overflow-hidden">
            <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-bold text-[#2B4358]">
                  Filter &amp; Penghapusan Log Peminjaman
                </h3>
                <p className="text-[12px] text-[#77858D] mt-0.5">
                  Menghapus log peminjaman akan membersihkan riwayat transaksi, item pinjam, pemeriksaan pengembalian, serta Berita Acara terkait. Arsip yang masih berstatus dipinjam/dipesan pada log tersebut otomatis dikembalikan ke <strong>Tersedia</strong>.
                </p>
              </div>
              <span className="px-2.5 py-0.5 rounded-[7px] border border-[#EACFC3] bg-[#F6E9E3] text-[#9A342B] font-bold text-[11.5px] tabular-nums">
                {loanSelectedIds.length} log dipilih
              </span>
            </div>

            {/* Filters + Action Bar */}
            <div className="p-4 sm:p-5 border-b border-[#E1E8E8] bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-2.5 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#77858D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={loanSearch}
                    onChange={(e) => setLoanSearch(e.target.value)}
                    placeholder="Cari no. permohonan, peminjam, NIP, kode arsip..."
                    className="sipar-input pl-9"
                  />
                </div>
                <select
                  value={loanStatus}
                  onChange={(e) => setLoanStatus(e.target.value)}
                  className="sipar-input w-full sm:w-56"
                >
                  <option value="ALL">Semua Status Log</option>
                  <option value="SELESAI">Selesai</option>
                  <option value="DITOLAK">Ditolak</option>
                  <option value="DIBATALKAN">Dibatalkan</option>
                  <option value="DRAFT">Draft</option>
                  <option value="MENUNGGU_PERSETUJUAN">Menunggu Persetujuan</option>
                  <option value="SIAP_DIAMBIL">Siap Diambil</option>
                  <option value="SEDANG_DIPINJAM">Sedang Dipinjam</option>
                  <option value="MENUNGGU_PENGEMBALIAN">Menunggu Pengembalian</option>
                  <option value="OVERDUE">Terlambat</option>
                </select>
                <span className="text-[11.5px] text-[#77858D] tabular-nums">
                  {filteredLoans.length} dari {allLoans.length} log
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {loanSelectedIds.length > 0 && (
                  <OutlineButton
                    type="button"
                    onClick={() => setLoanSelectedIds([])}
                    className="px-3 py-1.5"
                  >
                    Reset Pilihan
                  </OutlineButton>
                )}
                <button
                  type="button"
                  disabled={loanSelectedIds.length === 0}
                  onClick={() => {
                    const selectedSet = new Set(loanSelectedIds);
                    const targets = allLoans.filter((l) => selectedSet.has(l.id));
                    if (targets.length > 0) setLoanConfirmTargets(targets);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Log Terpilih ({loanSelectedIds.length})
                </button>
              </div>
            </div>

            {/* Loan Logs Table */}
            <div className="overflow-x-auto bg-white">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                    <th className="py-3 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        title="Pilih semua log peminjaman yang tampil"
                        checked={
                          filteredLoans.length > 0 &&
                          filteredLoans.every((l) => loanSelectedIds.includes(l.id))
                        }
                        onChange={(e) => {
                          const visibleIds = filteredLoans.map((l) => l.id);
                          if (e.target.checked) {
                            setLoanSelectedIds((prev) =>
                              Array.from(new Set([...prev, ...visibleIds]))
                            );
                          } else {
                            setLoanSelectedIds((prev) =>
                              prev.filter((id) => !visibleIds.includes(id))
                            );
                          }
                        }}
                        className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-3">No. Permohonan &amp; Waktu</th>
                    <th className="py-3 px-3">Peminjam &amp; Unit Kerja</th>
                    <th className="py-3 px-3">Arsip &amp; Keperluan</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Berita Acara</th>
                    <th className="py-3 px-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E8E8]">
                  {loansLoading ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#77858D]">
                        Memuat log peminjaman...
                      </td>
                    </tr>
                  ) : filteredLoans.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-[#77858D]">
                        Tidak ada log peminjaman yang cocok dengan filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLoans.map((loan) => {
                      const checked = loanSelectedIds.includes(loan.id);
                      const overdue = isLoanOverdue(loan);
                      const itemCodes = (loan.items || []).map((i) => i.snapshotKodeArsip);
                      return (
                        <tr
                          key={loan.id}
                          onClick={() =>
                            setLoanSelectedIds((prev) =>
                              prev.includes(loan.id)
                                ? prev.filter((id) => id !== loan.id)
                                : [...prev, loan.id]
                            )
                          }
                          className={`transition-colors cursor-pointer ${
                            checked ? 'bg-[#F6E9E3]/60' : 'hover:bg-[#F3F6F6]/70'
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setLoanSelectedIds((prev) => [...prev, loan.id]);
                                } else {
                                  setLoanSelectedIds((prev) =>
                                    prev.filter((id) => id !== loan.id)
                                  );
                                }
                              }}
                              className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="tabular-nums font-bold text-[#3B8290]">
                              {loan.requestNumber}
                            </div>
                            <div className="text-[11px] tabular-nums text-[#77858D]">
                              {formatDateTimeId(loan.requestDate)}
                            </div>
                            {loan.isDemo && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded-[5px] bg-[#F5EFE3] border border-[#E7DAC0] text-[#7A5416] text-[10px] font-bold">
                                Data Demo
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-[#2B4358]">{loan.borrowerName}</div>
                            <div className="text-[11.5px] text-[#77858D] tabular-nums">
                              NIP {loan.borrowerNip} · {loan.borrowerUnitKerja}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 max-w-xs">
                            <div className="text-[#2B4358] font-bold truncate">
                              {itemCodes.length > 0
                                ? `${itemCodes.slice(0, 3).join(', ')}${
                                    itemCodes.length > 3
                                      ? ` (+${itemCodes.length - 3} lainnya)`
                                      : ''
                                  }`
                                : '0 item arsip'}
                            </div>
                            <div className="text-[11.5px] text-[#77858D] truncate">
                              {loan.purpose}
                            </div>
                            <div className="text-[10.5px] tabular-nums text-[#77858D]">
                              Batas kembali: {formatDateId(loan.plannedReturnDate)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="flex flex-col items-start gap-1">
                              <LoanStatusText status={loan.status} />
                              {overdue && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] bg-[#F6E9E3] border border-[#EACFC3] text-[#9A342B] font-bold text-[10.5px]">
                                  Terlambat
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 tabular-nums text-[#344454] whitespace-nowrap">
                            {(loan.documents?.length || 0) > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] text-[11px] font-bold">
                                <FileText className="w-3 h-3 text-[#3B8290]" />
                                {loan.documents!.length} dokumen
                              </span>
                            ) : (
                              <span className="text-[#77858D]">-</span>
                            )}
                          </td>
                          <td
                            className="py-2.5 px-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => setLoanConfirmTargets([loan])}
                              title="Hapus Log Peminjaman Permanen"
                              className="p-1.5 rounded-[8px] border border-[#EACFC3] bg-white text-[#9A342B] hover:bg-[#F6E9E3] cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* CONFIRMATION MODAL: DELETE ARCHIVES                              */}
      {/* ================================================================ */}
      {archConfirmIds && archConfirmIds.length > 0 && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#9A342B] text-white flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Konfirmasi Hapus Data Arsip
              </h3>
              <button
                type="button"
                disabled={archDeleting}
                onClick={() => setArchConfirmIds(null)}
                className="p-1.5 rounded-[8px] text-white/80 hover:text-white hover:bg-black/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-[12.5px]">
              <p className="text-[#344454] leading-relaxed">
                Anda yakin ingin menghapus sebanyak{' '}
                <strong className="text-[#9A342B] tabular-nums">
                  {archConfirmIds.length} data arsip
                </strong>
                ? Arsip yang tidak memiliki riwayat peminjaman akan dihapus permanen, sedangkan yang memiliki riwayat akan dinonaktifkan dan kode arsipnya dibebaskan.
              </p>

              {archConfirmItems.length > 0 && (
                <div className="p-3 rounded-[10px] bg-[#F3F6F6] border border-[#E1E8E8] max-h-36 overflow-y-auto space-y-1 text-[11.5px]">
                  {archConfirmItems.slice(0, 12).map((a) => (
                    <div key={a.id} className="flex justify-between gap-2">
                      <span className="font-bold text-[#2B4358] tabular-nums">
                        {a.kodeArsip}
                      </span>
                      <span className="text-[#77858D] truncate">
                        {a.desa} · Kec. {a.kecamatan}
                      </span>
                    </div>
                  ))}
                  {archConfirmItems.length > 12 && (
                    <div className="text-[#77858D] pt-1">
                      +{archConfirmItems.length - 12} arsip lainnya...
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton
                  type="button"
                  disabled={archDeleting}
                  onClick={() => setArchConfirmIds(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={archDeleting}
                  onClick={executeArchiveDelete}
                  className="px-4 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer disabled:opacity-50"
                >
                  {archDeleting
                    ? 'Menghapus...'
                    : `Ya, Hapus (${archConfirmIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* CONFIRMATION MODAL: DELETE LOAN LOGS                             */}
      {/* ================================================================ */}
      {loanConfirmTargets && loanConfirmTargets.length > 0 && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#9A342B] text-white flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Konfirmasi Hapus Log Peminjaman
              </h3>
              <button
                type="button"
                disabled={loanDeleting}
                onClick={() => setLoanConfirmTargets(null)}
                className="p-1.5 rounded-[8px] text-white/80 hover:text-white hover:bg-black/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-[12.5px]">
              <p className="text-[#344454] leading-relaxed">
                Anda akan menghapus permanen sebanyak{' '}
                <strong className="text-[#9A342B] tabular-nums">
                  {loanConfirmTargets.length} log peminjaman
                </strong>{' '}
                beserta seluruh catatan item, riwayat pengembalian, dan dokumen Berita Acara yang terhubung.
              </p>

              {confirmLoansIncludeActive && (
                <div className="p-3.5 rounded-[11px] bg-[#F5EFE3] border border-[#E7DAC0] text-[#7A5416] text-[12px] leading-relaxed">
                  <strong>Perhatian:</strong> Sebagian log yang dipilih masih berstatus aktif (dipinjam / dipesan). Menghapus log ini akan otomatis memulihkan status arsip terkait kembali menjadi <strong>Tersedia</strong>.
                </div>
              )}

              <div className="p-3 rounded-[10px] bg-[#F3F6F6] border border-[#E1E8E8] max-h-40 overflow-y-auto space-y-1.5 text-[11.5px]">
                {loanConfirmTargets.slice(0, 12).map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#3B8290] tabular-nums">
                      {l.requestNumber}
                    </span>
                    <span className="text-[#2B4358] truncate">{l.borrowerName}</span>
                  </div>
                ))}
                {loanConfirmTargets.length > 12 && (
                  <div className="text-[#77858D] pt-1">
                    +{loanConfirmTargets.length - 12} log peminjaman lainnya...
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton
                  type="button"
                  disabled={loanDeleting}
                  onClick={() => setLoanConfirmTargets(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={loanDeleting}
                  onClick={executeLoanLogDelete}
                  className="px-4 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer disabled:opacity-50"
                >
                  {loanDeleting
                    ? 'Menghapus...'
                    : `Ya, Hapus Log (${loanConfirmTargets.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
