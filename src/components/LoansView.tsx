import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FilePlus2,
  FileText,
  History,
  PackageCheck,
  Printer,
  RotateCcw,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { apiDownloadBlob, apiFetch, triggerBlobDownload } from '../lib/api.ts';
import type { AuthUser, LoanRequest } from '../types/sipar.ts';
import {
  formatDateId,
  formatDateTimeId,
  isLoanOverdue,
  LoanStatusText,
} from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface LoansViewProps {
  user: AuthUser;
  initialFilter?: string;
  selectedLoanId?: string | null;
  onClearSelectedLoan?: () => void;
  onOpenNewLoan: (draft?: LoanRequest | null) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  refreshSignal: number;
}

const FILTER_TABS = [
  { key: 'ALL', label: 'Semua' },
  { key: 'DRAFT', label: 'Draft' },
  { key: 'MENUNGGU_PERSETUJUAN', label: 'Menunggu Persetujuan' },
  { key: 'SIAP_DIAMBIL', label: 'Siap Diambil' },
  { key: 'SEDANG_DIPINJAM', label: 'Sedang Dipinjam' },
  { key: 'MENUNGGU_PENGEMBALIAN', label: 'Menunggu Pengembalian' },
  { key: 'SELESAI', label: 'Selesai' },
  { key: 'DITOLAK', label: 'Ditolak' },
  { key: 'OVERDUE', label: 'Terlambat' },
];

export function LoansView({
  user,
  initialFilter = 'ALL',
  selectedLoanId,
  onClearSelectedLoan,
  onOpenNewLoan,
  onNotify,
  refreshSignal,
}: LoansViewProps) {
  const isOfficer = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';

  const [statusFilter, setStatusFilter] = useState(initialFilter);
  const [loans, setLoans] = useState<LoanRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const [detailLoan, setDetailLoan] = useState<LoanRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Action states inside detail modal
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [handoverNotes, setHandoverNotes] = useState('');
  const [showReviseBox, setShowReviseBox] = useState(false);
  const [reviseReason, setReviseReason] = useState('');
  const [selectedReturnItemIds, setSelectedReturnItemIds] = useState<string[]>([]);
  const [returnNotes, setReturnNotes] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // PDF Preview Modal
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState('');

  useEffect(() => {
    setStatusFilter(initialFilter);
  }, [initialFilter]);

  async function loadLoans() {
    setLoading(true);
    try {
      const res = await apiFetch<{ loans: LoanRequest[] }>(
        `/api/loans?status=${encodeURIComponent(statusFilter)}`
      );
      setLoans(res.loans);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar peminjaman.');
    } finally {
      setLoading(false);
    }
  }

  async function openLoanDetail(loanId: string) {
    const shouldShowSpinner = !detailLoan || detailLoan.id !== loanId;
    if (shouldShowSpinner) {
      setDetailLoading(true);
    }
    setShowRejectBox(false);
    setRejectReason('');
    setShowReviseBox(false);
    setReviseReason('');
    setSelectedReturnItemIds([]);
    setReturnNotes('');
    try {
      const res = await apiFetch<{ loan: LoanRequest }>(`/api/loans/${loanId}`);
      setDetailLoan(res.loan);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat detail transaksi.');
    } finally {
      setDetailLoading(false);
    }
  }

  useEffect(() => {
    loadLoans();
  }, [statusFilter, refreshSignal]);

  useEffect(() => {
    if (selectedLoanId) {
      openLoanDetail(selectedLoanId);
    }
  }, [selectedLoanId]);

  function closeDetail() {
    setDetailLoan(null);
    if (onClearSelectedLoan) onClearSelectedLoan();
  }

  async function handleSubmitDraft(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'SUBMIT' }),
      });
      onNotify('success', 'Permohonan berhasil diajukan untuk persetujuan Petugas Arsip.');
      await Promise.all([loadLoans(), openLoanDetail(loanId)]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengajukan permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancelDraft(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'CANCEL' }),
      });
      onNotify('info', 'Draft permohonan telah dibatalkan.');
      closeDetail();
      await loadLoans();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal membatalkan draft.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApprove(loanId: string) {
    setActionBusy(true);
    try {
      const res = await apiFetch<{ document: { documentNumber: string } }>(
        `/api/loans/${loanId}/approve`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      onNotify(
        'success',
        `Permohonan disetujui! Berita Acara ${res.document.documentNumber} berhasil diterbitkan.`
      );
      await Promise.all([loadLoans(), openLoanDetail(loanId)]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyetujui permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReject(loanId: string) {
    if (rejectReason.trim().length < 3) {
      onNotify('error', 'Alasan penolakan wajib diisi.');
      return;
    }
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      onNotify('info', 'Permohonan telah ditolak dengan alasan tercatat.');
      await Promise.all([loadLoans(), openLoanDetail(loanId)]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menolak permohonan.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleHandover(loanId: string) {
    setActionBusy(true);
    try {
      await apiFetch(`/api/loans/${loanId}/handover`, {
        method: 'POST',
        body: JSON.stringify({ notes: handoverNotes.trim() }),
      });
      onNotify('success', 'Penyerahan fisik arsip tercatat. Status menjadi Sedang Dipinjam.');
      setHandoverNotes('');
      await Promise.all([loadLoans(), openLoanDetail(loanId)]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mencatat penyerahan fisik.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReviseDocument(loanId: string) {
    if (reviseReason.trim().length < 3) {
      onNotify('error', 'Alasan revisi Berita Acara wajib diisi.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await apiFetch<{ document: { revisionNumber: number } }>(
        `/api/loans/${loanId}/documents/revise`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reviseReason.trim() }),
        }
      );
      onNotify('success', `Revisi ke-${res.document.revisionNumber} Berita Acara diterbitkan.`);
      setShowReviseBox(false);
      setReviseReason('');
      await openLoanDetail(loanId);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menerbitkan revisi Berita Acara.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRequestReturn(loanId: string) {
    if (selectedReturnItemIds.length === 0) {
      onNotify('error', 'Pilih minimal 1 arsip yang akan dikembalikan.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await apiFetch<{ returnTransaction: { returnNumber: string } }>(
        `/api/loans/${loanId}/return-request`,
        {
          method: 'POST',
          body: JSON.stringify({
            loanItemIds: selectedReturnItemIds,
            notes: returnNotes.trim() || undefined,
          }),
        }
      );
      onNotify(
        'success',
        `Pengajuan pengembalian ${res.returnTransaction.returnNumber} tercatat dan menunggu pemeriksaan fisik Petugas Arsip.`
      );
      setSelectedReturnItemIds([]);
      setReturnNotes('');
      await Promise.all([loadLoans(), openLoanDetail(loanId)]);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengajukan pengembalian.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handlePreviewPdf(loanId: string, docId: string, label: string) {
    try {
      const blob = await apiDownloadBlob(`/api/loans/${loanId}/documents/${docId}/pdf`);
      const url = URL.createObjectURL(blob);
      setPdfPreviewTitle(label);
      setPdfPreviewUrl(url);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal membuka pratinjau PDF.');
    }
  }

  async function handleDownloadPdf(
    loanId: string,
    docId: string,
    docNumber: string,
    rev: number
  ) {
    try {
      const blob = await apiDownloadBlob(
        `/api/loans/${loanId}/documents/${docId}/pdf?download=1`
      );
      const safeName = `${docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${rev}.pdf`;
      triggerBlobDownload(blob, safeName);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh PDF.');
    }
  }

  function closePdfPreview() {
    if (pdfPreviewUrl) {
      URL.revokeObjectURL(pdfPreviewUrl);
    }
    setPdfPreviewUrl(null);
  }

  function toggleReturnItem(id: string) {
    setSelectedReturnItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function toggleAllReturnItems(returnableIds: string[], selectAll: boolean) {
    if (selectAll) {
      setSelectedReturnItemIds(returnableIds);
    } else {
      setSelectedReturnItemIds([]);
    }
  }

  return (
    <div className="space-y-4">
      {/* Header & Clean Underline Filter Tabs */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-[15.5px] font-bold text-[#2B4358]">
              {isOfficer ? 'Daftar Transaksi Peminjaman Arsip' : 'Permohonan & Pinjaman Saya'}
            </h2>
            <p className="text-[11.5px] text-[#77858D]">
              Pantau persetujuan, serah terima fisik, dan pengembalian arsip
            </p>
          </div>
          <PrimaryButton type="button" onClick={() => onOpenNewLoan(null)}>
            <FilePlus2 className="w-3.5 h-3.5" />
            Ajukan Peminjaman Baru
          </PrimaryButton>
        </div>

        <div className="px-5 pt-2.5 flex items-center gap-5 overflow-x-auto bg-white">
          {FILTER_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setStatusFilter(t.key)}
              className={`pb-3 pt-1 text-[12.5px] font-bold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === t.key
                  ? 'border-[#3B8290] text-[#3B8290]'
                  : 'border-transparent text-[#77858D] hover:text-[#2B4358]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="sipar-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                <th className="py-3 px-4">No. Permohonan</th>
                <th className="py-3 px-4">Peminjam</th>
                <th className="py-3 px-4">Arsip Dipinjam</th>
                <th className="py-3 px-4">Keperluan</th>
                <th className="py-3 px-4">Tgl Ajuan / Kembali</th>
                <th className="py-3 px-4">Berita Acara</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E8] text-[12.5px] bg-white">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#77858D]">
                    Memuat transaksi peminjaman...
                  </td>
                </tr>
              ) : loans.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#77858D]">
                    Belum ada transaksi pada filter status ini.
                  </td>
                </tr>
              ) : (
                loans.map((loan) => {
                  const latestDoc = loan.documents?.find((d) => d.isLatest) || loan.documents?.[0];
                  const overdue = isLoanOverdue(loan);
                  return (
                    <tr key={loan.id} className="hover:bg-[#F3F6F6]/70 transition-colors">
                      <td className="py-3 px-4 tabular-nums font-bold text-[#3B8290] whitespace-nowrap">
                        {loan.requestNumber}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-[#2B4358]">{loan.borrowerName}</div>
                        <div className="text-[11.5px] text-[#77858D] tabular-nums">
                          {loan.borrowerNip}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="tabular-nums font-bold text-[#344454]">
                          {loan.items.map((i) => i.snapshotKodeArsip).join(', ')}
                        </div>
                        <div className="text-[11.5px] text-[#77858D]">
                          {loan.items.length} item arsip
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#344454] max-w-xs truncate">
                        {loan.purpose}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-[#77858D] whitespace-nowrap">
                        <div>{formatDateId(loan.requestDate)}</div>
                        <div className="text-[11.5px] text-[#77858D]">
                          s/d {formatDateId(loan.plannedReturnDate)}
                        </div>
                      </td>
                      <td className="py-3 px-4 tabular-nums whitespace-nowrap">
                        {latestDoc ? (
                          <span className="text-[#286879] font-bold">
                            {latestDoc.documentNumber}
                          </span>
                        ) : (
                          <span className="text-[#77858D]">Belum terbit</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <LoanStatusText status={loan.status} overdue={overdue} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <SecondaryButton
                          type="button"
                          onClick={() => openLoanDetail(loan.id)}
                          className="px-3 py-1.5 text-[11.5px]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Detail &amp; Proses
                        </SecondaryButton>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Loan Detail Modal */}
      {(detailLoan || detailLoading) && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {detailLoading || !detailLoan ? (
              <div className="py-12 text-center text-[13px] text-[#77858D]">
                Memuat detail transaksi...
              </div>
            ) : (
              <>
                <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-[15.5px] font-bold tabular-nums text-white">
                        {detailLoan.requestNumber}
                      </h3>
                      <LoanStatusText
                        status={detailLoan.status}
                        overdue={isLoanOverdue(detailLoan)}
                      />
                    </div>
                    <p className="text-[11.5px] text-[#C6D5DF] mt-1">
                      Diajukan {formatDateTimeId(detailLoan.requestDate)} · Rencana kembali{' '}
                      <strong className="tabular-nums text-white">
                        {formatDateId(detailLoan.plannedReturnDate)}
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeDetail}
                    className="p-1.5 rounded-[8px] text-[#C6D5DF] hover:text-white hover:bg-[#354F67] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 overflow-y-auto space-y-4">
                  {/* Borrower & Purpose Info */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5 text-[12.5px] bg-[#F3F6F6]/80 p-4 rounded-[12px] border border-[#E1E8E8]">
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Peminjam</span>
                      <strong className="text-[#2B4358]">{detailLoan.borrowerName}</strong>
                    </div>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">NIP</span>
                      <span className="tabular-nums font-bold text-[#3B8290]">
                        {detailLoan.borrowerNip}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Jabatan</span>
                      <span className="text-[#344454]">{detailLoan.borrowerJabatan}</span>
                    </div>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Unit Kerja</span>
                      <span className="text-[#344454]">{detailLoan.borrowerUnitKerja}</span>
                    </div>
                    <div className="md:col-span-2 pt-2 border-t border-[#E1E8E8]">
                      <span className="text-[#77858D] text-[11.5px] block">Keperluan</span>
                      <p className="text-[#344454] font-bold mt-0.5">{detailLoan.purpose}</p>
                      {detailLoan.notes && (
                        <p className="text-[#77858D] mt-1">Catatan: {detailLoan.notes}</p>
                      )}
                      {detailLoan.rejectionReason && (
                        <p className="text-[#9A342B] font-bold mt-1">
                          Alasan Penolakan: {detailLoan.rejectionReason}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Borrowed Items Table (with partial return checkboxes when active) */}
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <h4 className="text-[13px] font-bold text-[#2B4358]">
                        Rincian Item Arsip ({detailLoan.items.length} item)
                      </h4>
                      {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                        detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                        <span className="text-[11.5px] text-[#77858D]">
                          Centang item yang ingin dikembalikan (mendukung pengembalian bertahap BT/SU)
                        </span>
                      )}
                    </div>
                    <div className="overflow-x-auto border border-[#E1E8E8] rounded-[12px] bg-white">
                      <table className="w-full text-left text-[12px] border-collapse">
                        <thead className="bg-[#F3F6F6] border-b border-[#E1E8E8] text-[11.5px] text-[#344454] font-bold">
                          <tr>
                            {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                              detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                              <th className="py-2.5 px-3 whitespace-nowrap">
                                {(() => {
                                  const returnableIds = detailLoan.items
                                    .filter((it) => it.itemStatus === 'DIPINJAM')
                                    .map((it) => it.id);
                                  if (returnableIds.length === 0) return 'Pilih';
                                  const allChecked = returnableIds.every((id) =>
                                    selectedReturnItemIds.includes(id)
                                  );
                                  return (
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                      <input
                                        type="checkbox"
                                        checked={allChecked}
                                        onChange={(e) =>
                                          toggleAllReturnItems(returnableIds, e.target.checked)
                                        }
                                        className="rounded-[4px] border-[#E1E8E8] accent-[#3B8290] cursor-pointer"
                                      />
                                      <span>Pilih Semua</span>
                                    </label>
                                  );
                                })()}
                              </th>
                            )}
                            <th className="py-2.5 px-3">Kode</th>
                            <th className="py-2.5 px-3">Jenis</th>
                            <th className="py-2.5 px-3">Desa / Kecamatan</th>
                            <th className="py-2.5 px-3">No. Hak / SU</th>
                            <th className="py-2.5 px-3">Status Item</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E1E8E8]">
                          {detailLoan.items.map((item) => {
                            const canSelectReturn =
                              (detailLoan.status === 'SEDANG_DIPINJAM' ||
                                detailLoan.status === 'MENUNGGU_PENGEMBALIAN') &&
                              item.itemStatus === 'DIPINJAM';
                            return (
                              <tr key={item.id} className="hover:bg-[#F3F6F6]/70">
                                {(detailLoan.status === 'SEDANG_DIPINJAM' ||
                                  detailLoan.status === 'MENUNGGU_PENGEMBALIAN') && (
                                  <td className="py-2.5 px-3">
                                    {canSelectReturn && (
                                      <input
                                        type="checkbox"
                                        checked={selectedReturnItemIds.includes(item.id)}
                                        onChange={() => toggleReturnItem(item.id)}
                                        className="rounded-[4px] border-[#E1E8E8] accent-[#3B8290] cursor-pointer"
                                      />
                                    )}
                                  </td>
                                )}
                                <td className="py-2.5 px-3 tabular-nums font-bold text-[#3B8290]">
                                  {item.snapshotKodeArsip}
                                </td>
                                <td className="py-2.5 px-3 text-[#344454]">
                                  {item.snapshotCategoryName}
                                </td>
                                <td className="py-2.5 px-3 text-[#344454]">
                                  {item.snapshotDesa} / {item.snapshotKecamatan}
                                </td>
                                <td className="py-2.5 px-3 tabular-nums text-[#344454]">
                                  {item.snapshotNomorHak || '-'} ·{' '}
                                  {item.snapshotNomorSu || 'Tanpa SU'}
                                </td>
                                <td className="py-2.5 px-3">
                                  <LoanStatusText status={item.itemStatus} />
                                  {item.returnCondition && (
                                    <span className="block text-[11px] text-[#77858D] mt-0.5">
                                      Kondisi: {item.returnCondition}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Partial / Full Return Request Box */}
                    {selectedReturnItemIds.length > 0 && (
                      <div className="mt-3 p-3.5 rounded-[12px] border border-[#CBE0EE] bg-[#E5EFF6]/65 flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <input
                          type="text"
                          value={returnNotes}
                          onChange={(e) => setReturnNotes(e.target.value)}
                          placeholder="Catatan pengembalian (opsional)..."
                          className="sipar-input flex-1"
                        />
                        <PrimaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleRequestReturn(detailLoan.id)}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Ajukan Pengembalian ({selectedReturnItemIds.length} Item)
                        </PrimaryButton>
                      </div>
                    )}
                  </div>

                  {/* Action Bars by Role & Status */}
                  {detailLoan.status === 'DRAFT' &&
                    (detailLoan.borrowerId === user.id || user.roleCode === 'ADMIN_KANTOR') && (
                      <div className="flex flex-wrap justify-end gap-2 p-3.5 rounded-[12px] bg-[#F3F6F6] border border-[#E1E8E8]">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleCancelDraft(detailLoan.id)}
                          className="px-3.5 py-2 rounded-[9px] border border-[#EACFC3] bg-white text-[#9A342B] text-[12px] font-bold hover:bg-[#F6E9E3] cursor-pointer"
                        >
                          Batalkan Draft
                        </button>
                        <SecondaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => {
                            const draftCopy = detailLoan;
                            closeDetail();
                            onOpenNewLoan(draftCopy);
                          }}
                        >
                          Edit Daftar Arsip
                        </SecondaryButton>
                        <PrimaryButton
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleSubmitDraft(detailLoan.id)}
                        >
                          <Send className="w-3.5 h-3.5" />
                          Ajukan Permohonan Sekarang
                        </PrimaryButton>
                      </div>
                    )}

                  {isOfficer && detailLoan.status === 'MENUNGGU_PERSETUJUAN' && (
                    <div className="p-4 rounded-[12px] bg-[#F5EFE3]/80 border border-[#E7DAC0] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[#2B4358]">
                          Tindakan Persetujuan Petugas Arsip
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => setShowRejectBox(!showRejectBox)}
                            className="px-3.5 py-2 rounded-[9px] border border-[#EACFC3] bg-white text-[#9A342B] text-[12px] font-bold hover:bg-[#F6E9E3] flex items-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Tolak Permohonan
                          </button>
                          <PrimaryButton
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleApprove(detailLoan.id)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Setujui &amp; Terbitkan Berita Acara
                          </PrimaryButton>
                        </div>
                      </div>

                      {showRejectBox && (
                        <div className="flex flex-col sm:flex-row gap-2 pt-2.5 border-t border-[#E7DAC0]">
                          <input
                            type="text"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="Tuliskan alasan penolakan (wajib)..."
                            className="sipar-input flex-1"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleReject(detailLoan.id)}
                            className="px-4 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12px] font-bold hover:bg-[#7F2820] shrink-0 cursor-pointer"
                          >
                            Konfirmasi Tolak
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {isOfficer &&
                    (detailLoan.status === 'SIAP_DIAMBIL' ||
                      detailLoan.status === 'DISETUJUI') && (
                      <div className="p-4 rounded-[12px] bg-[#E5EFF6]/75 border border-[#CBE0EE] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex-1">
                          <p className="text-[12.5px] font-bold text-[#2B4358]">
                            Serah Terima Fisik Arsip
                          </p>
                          <p className="text-[11.5px] text-[#77858D]">
                            Arsip telah dikunci. Catat penyerahan fisik saat peminjam mengambil arsip
                            di ruang arsip.
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={handoverNotes}
                            onChange={(e) => setHandoverNotes(e.target.value)}
                            placeholder="Catatan serah terima..."
                            className="sipar-input"
                          />
                          <PrimaryButton
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleHandover(detailLoan.id)}
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            Catat Penyerahan Fisik
                          </PrimaryButton>
                        </div>
                      </div>
                    )}

                  {/* Berita Acara Documents & Revisions */}
                  {detailLoan.documents && detailLoan.documents.length > 0 && (
                    <div className="border border-[#E1E8E8] rounded-[12px] overflow-hidden bg-white">
                      <div className="px-4 py-3 bg-[#F3F6F6] border-b border-[#E1E8E8] flex items-center justify-between flex-wrap gap-2">
                        <h4 className="text-[13px] font-bold text-[#2B4358] flex items-center gap-1.5">
                          <FileText className="w-4 h-4 text-[#3B8290]" />
                          Berita Acara Peminjaman &amp; Pengembalian Arsip (PDF)
                        </h4>
                        {isOfficer &&
                          detailLoan.documents.some(
                            (d) =>
                              d.documentType !== 'PENGEMBALIAN' &&
                              !d.documentNumber.startsWith('BA-KMB')
                          ) && (
                            <button
                              type="button"
                              onClick={() => setShowReviseBox(!showReviseBox)}
                              className="text-[12px] font-bold text-[#3B8290] hover:text-[#286879] hover:underline cursor-pointer"
                            >
                              + Terbitkan Revisi BA Peminjaman
                            </button>
                          )}
                      </div>

                      <div className="p-4 space-y-3">
                        {showReviseBox && (
                          <div className="flex flex-col sm:flex-row gap-2 p-3 bg-[#F3F6F6] rounded-[10px] border border-[#E1E8E8]">
                            <input
                              type="text"
                              value={reviseReason}
                              onChange={(e) => setReviseReason(e.target.value)}
                              placeholder="Alasan penerbitan revisi Berita Acara..."
                              className="sipar-input flex-1"
                            />
                            <PrimaryButton
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleReviseDocument(detailLoan.id)}
                            >
                              Simpan Revisi
                            </PrimaryButton>
                          </div>
                        )}

                        <div className="divide-y divide-[#E1E8E8]">
                          {detailLoan.documents.map((doc) => {
                            const isReturnBa =
                              doc.documentType === 'PENGEMBALIAN' ||
                              doc.documentNumber.startsWith('BA-KMB');
                            return (
                              <div
                                key={doc.id}
                                className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]"
                              >
                                <div>
                                  <div className="tabular-nums font-bold text-[#2B4358] flex flex-wrap items-center gap-1.5">
                                    <span>
                                      {doc.documentNumber} · Revisi {doc.revisionNumber}
                                    </span>
                                    <span
                                      className={`text-[10.5px] font-bold px-2 py-0.5 rounded-[6px] border ${
                                        isReturnBa
                                          ? 'bg-[#E8EFE5] text-[#285A3A] border-[#CFE0C8]'
                                          : 'bg-[#E5EFF6] text-[#2B4358] border-[#CBE0EE]'
                                      }`}
                                    >
                                      {isReturnBa ? 'BA Pengembalian' : 'BA Peminjaman'}
                                    </span>
                                    {doc.isLatest && !isReturnBa && (
                                      <span className="text-[10.5px] font-bold text-[#286879] px-2 py-0.5 rounded-[6px] bg-[#E4F1ED] border border-[#C7E0D8]">
                                        Versi Terbaru
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11.5px] text-[#77858D] mt-0.5">
                                    Diterbitkan {formatDateTimeId(doc.issuedAt)}
                                    {doc.returnNumber
                                      ? ` · No. Pengembalian: ${doc.returnNumber}`
                                      : ''}
                                    {doc.revisionReason ? ` · Alasan: ${doc.revisionReason}` : ''}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <SecondaryButton
                                    type="button"
                                    onClick={() =>
                                      handlePreviewPdf(
                                        detailLoan.id,
                                        doc.id,
                                        `${doc.documentNumber} (Rev. ${doc.revisionNumber})`
                                      )
                                    }
                                    className="px-3 py-1.5 text-[11.5px]"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    Preview &amp; Cetak
                                  </SecondaryButton>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDownloadPdf(
                                        detailLoan.id,
                                        doc.id,
                                        doc.documentNumber,
                                        doc.revisionNumber
                                      )
                                    }
                                    className="px-3 py-1.5 rounded-[8px] bg-[#2B4358] text-white text-[11.5px] font-bold hover:bg-[#354F67] flex items-center gap-1.5 cursor-pointer transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    Download PDF
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Transaction History Timeline */}
                  {detailLoan.transactions && detailLoan.transactions.length > 0 && (
                    <div className="pt-3 border-t border-[#E1E8E8]">
                      <h4 className="text-[13px] font-bold text-[#2B4358] mb-2 flex items-center gap-1.5">
                        <History className="w-4 h-4 text-[#3B8290]" />
                        Riwayat Proses Transaksi
                      </h4>
                      <div className="space-y-1.5 text-[12px]">
                        {detailLoan.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2 border-b border-[#E1E8E8] last:border-0"
                          >
                            <div>
                              <strong className="text-[#3B8290]">{tx.action}</strong> —{' '}
                              <span className="text-[#344454]">{tx.notes || '-'}</span>
                            </div>
                            <div className="text-[11.5px] text-[#77858D] tabular-nums whitespace-nowrap">
                              {tx.actorName} · {formatDateTimeId(tx.createdAt)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* PDF Preview Modal */}
      {pdfPreviewUrl && (
        <div className="fixed inset-0 z-[60] sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-5xl w-full h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E1E8E8] flex items-center justify-between bg-[#2B4358] text-white">
              <h4 className="text-[13.5px] font-bold text-white tabular-nums">
                Pratinjau Berita Acara: {pdfPreviewTitle}
              </h4>
              <div className="flex items-center gap-2">
                <PrimaryButton
                  type="button"
                  onClick={() => {
                    const frame = document.getElementById(
                      'ba-pdf-frame'
                    ) as HTMLIFrameElement | null;
                    frame?.contentWindow?.focus();
                    frame?.contentWindow?.print();
                  }}
                >
                  <Printer className="w-3.5 h-3.5" />
                  Cetak Dokumen
                </PrimaryButton>
                <OutlineButton type="button" onClick={closePdfPreview}>
                  Tutup
                </OutlineButton>
              </div>
            </div>
            <iframe
              id="ba-pdf-frame"
              src={pdfPreviewUrl}
              title="Pratinjau PDF Berita Acara"
              className="flex-1 w-full bg-[#F3F6F6]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
