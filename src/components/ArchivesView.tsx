import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Link2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiDownloadBlob,
  apiFetch,
  triggerBlobDownload,
} from '../lib/api.ts';
import type {
  ArchiveCategory,
  ArchiveItem,
  AuthUser,
  CustomFieldDefinition,
} from '../types/sipar.ts';
import { ArchiveStatusText, formatDateId } from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface ArchivesViewProps {
  user: AuthUser;
  initialCategoryFilter?: string;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onBorrowArchive: (archive: ArchiveItem) => void;
  refreshSignal?: number;
}

export function ArchivesView({
  user,
  initialCategoryFilter = 'ALL',
  onNotify,
  onBorrowArchive,
  refreshSignal = 0,
}: ArchivesViewProps) {
  const canManage = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';

  const [archives, setArchives] = useState<ArchiveItem[]>([]);
  const [categories, setCategories] = useState<ArchiveCategory[]>([]);
  const [allBtOptions, setAllBtOptions] = useState<ArchiveItem[]>([]);
  const [allSuOptions, setAllSuOptions] = useState<ArchiveItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & pagination
  const [search, setSearch] = useState('');
  const [categoryCode, setCategoryCode] = useState(initialCategoryFilter || 'ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [desaFilter, setDesaFilter] = useState('');
  const [kecamatanFilter, setKecamatanFilter] = useState('');
  const [nomorHakFilter, setNomorHakFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Modals
  const [detailArchive, setDetailArchive] = useState<{
    archive: ArchiveItem;
    loanHistory: Array<{
      loanItemId: string;
      requestNumber: string;
      borrowerName: string;
      borrowerUnitKerja: string;
      requestDate: string;
      plannedReturnDate: string;
      loanStatus: string;
      itemStatus: string;
      returnedAt?: string | null;
      returnCondition?: string | null;
    }>;
  } | null>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingArchive, setEditingArchive] = useState<ArchiveItem | null>(null);
  const [savingArchive, setSavingArchive] = useState(false);

  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<ArchiveItem | null>(null);

  // Main table multi-select state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmTableBulkDelete, setConfirmTableBulkDelete] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // Form state for Create/Edit Archive
  const [form, setForm] = useState({
    kodeArsip: '',
    categoryCode: 'BT',
    desa: '',
    kecamatan: '',
    jenisHak: 'Hak Milik',
    nomorHak: '',
    nomorSuratUkur: '',
    tahunSu: '',
    nomorBerkas: '',
    jenisKegiatan: '',
    tahunKegiatan: '',
    namaPemohon: '',
    tahun: '',
    lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
    rak: '',
    lemari: '',
    nomorBoks: '',
    keterangan: '',
    linkedArchiveId: '',
    customData: {} as Record<string, string>,
  });

  // Custom Category form state
  const [catForm, setCatForm] = useState({
    code: '',
    name: '',
    description: '',
    fields: [] as CustomFieldDefinition[],
  });

  async function loadCategories() {
    try {
      const res = await apiFetch<{ categories: ArchiveCategory[] }>('/api/archives/categories');
      setCategories(res.categories);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat kategori.');
    }
  }

  async function loadRelationCandidates() {
    if (!canManage) return;
    try {
      const [btRes, suRes] = await Promise.all([
        apiFetch<{ archives: ArchiveItem[] }>('/api/archives?categoryCode=BT&limit=100'),
        apiFetch<{ archives: ArchiveItem[] }>('/api/archives?categoryCode=SU&limit=100'),
      ]);
      setAllBtOptions(btRes.archives);
      setAllSuOptions(suRes.archives);
    } catch {
      // non-blocking
    }
  }

  async function loadArchives(targetPage = page) {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: '15',
      });
      if (search.trim()) params.set('search', search.trim());
      if (categoryCode !== 'ALL') params.set('categoryCode', categoryCode);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (desaFilter.trim()) params.set('desa', desaFilter.trim());
      if (kecamatanFilter.trim()) params.set('kecamatan', kecamatanFilter.trim());
      if (nomorHakFilter.trim()) params.set('nomorHak', nomorHakFilter.trim());

      const res = await apiFetch<{
        archives: ArchiveItem[];
        pagination: { page: number; total: number; totalPages: number };
      }>(`/api/archives?${params.toString()}`);

      setArchives(res.archives);
      setPage(res.pagination.page);
      setTotalCount(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar arsip.');
    } finally {
      setLoading(false);
    }
  }

  const isFirstArchiveLoadRef = useRef(true);

  useEffect(() => {
    setCategoryCode(initialCategoryFilter || 'ALL');
  }, [initialCategoryFilter]);

  useEffect(() => {
    loadCategories();
  }, []);

  useEffect(() => {
    if (isFirstArchiveLoadRef.current) {
      isFirstArchiveLoadRef.current = false;
      loadArchives(1);
      return;
    }
    const t = setTimeout(() => {
      loadArchives(1);
    }, 220);
    return () => clearTimeout(t);
  }, [search, categoryCode, statusFilter, desaFilter, kecamatanFilter, nomorHakFilter]);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadArchives(page);
    }
  }, [refreshSignal]);

  function openCreateModal() {
    setEditingArchive(null);
    setForm({
      kodeArsip: '',
      categoryCode: 'BT',
      desa: '',
      kecamatan: '',
      jenisHak: 'Hak Milik',
      nomorHak: '',
      nomorSuratUkur: '',
      tahunSu: '',
      nomorBerkas: '',
      jenisKegiatan: '',
      tahunKegiatan: '',
      namaPemohon: '',
      tahun: '',
      lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
      rak: '',
      lemari: '',
      nomorBoks: '',
      keterangan: '',
      linkedArchiveId: '',
      customData: {},
    });
    loadRelationCandidates();
    setEditModalOpen(true);
  }

  function openEditModal(item: ArchiveItem) {
    setEditingArchive(item);
    const linkedId =
      item.categoryCode === 'BT'
        ? item.relatedSuratUkur?.[0]?.id || ''
        : item.categoryCode === 'SU'
          ? item.relatedBukuTanah?.[0]?.id || ''
          : '';

    const customStr: Record<string, string> = {};
    if (item.customData) {
      for (const [k, v] of Object.entries(item.customData)) {
        customStr[k] = v !== null && v !== undefined ? String(v) : '';
      }
    }

    setForm({
      kodeArsip: item.kodeArsip,
      categoryCode: item.categoryCode,
      desa: item.desa,
      kecamatan: item.kecamatan,
      jenisHak: item.jenisHak || 'Hak Milik',
      nomorHak: item.nomorHak || '',
      nomorSuratUkur: item.nomorSuratUkur || '',
      tahunSu: item.tahunSu ? String(item.tahunSu) : '',
      nomorBerkas: item.nomorBerkas || '',
      jenisKegiatan: item.jenisKegiatan || '',
      tahunKegiatan: item.tahunKegiatan ? String(item.tahunKegiatan) : '',
      namaPemohon: item.namaPemohon || '',
      tahun: item.tahun ? String(item.tahun) : '',
      lokasiPenyimpanan: item.lokasiPenyimpanan,
      rak: item.rak,
      lemari: item.lemari,
      nomorBoks: item.nomorBoks,
      keterangan: item.keterangan || '',
      linkedArchiveId: linkedId,
      customData: customStr,
    });
    loadRelationCandidates();
    setEditModalOpen(true);
  }

  async function openDetailModal(id: string) {
    try {
      const res = await apiFetch<{
        archive: ArchiveItem;
        loanHistory: any[];
      }>(`/api/archives/${id}`);
      setDetailArchive(res);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat detail arsip.');
    }
  }

  async function handleSaveArchive(e: React.FormEvent) {
    e.preventDefault();
    setSavingArchive(true);
    try {
      const payload = {
        kodeArsip: form.kodeArsip.trim() || undefined,
        categoryCode: form.categoryCode,
        desa: form.desa.trim(),
        kecamatan: form.kecamatan.trim(),
        jenisHak: form.categoryCode === 'BT' ? form.jenisHak.trim() || null : null,
        nomorHak: form.nomorHak.trim() || null,
        nomorSuratUkur: form.nomorSuratUkur.trim() || null,
        tahunSu: form.tahunSu ? Number(form.tahunSu) : null,
        nomorBerkas: form.nomorBerkas.trim() || null,
        jenisKegiatan: form.jenisKegiatan.trim() || null,
        tahunKegiatan: form.tahunKegiatan ? Number(form.tahunKegiatan) : null,
        namaPemohon: form.namaPemohon.trim() || null,
        tahun: form.tahun ? Number(form.tahun) : null,
        lokasiPenyimpanan: form.lokasiPenyimpanan.trim(),
        rak: form.rak.trim(),
        lemari: form.lemari.trim(),
        nomorBoks: form.nomorBoks.trim(),
        keterangan: form.keterangan.trim() || null,
        linkedArchiveId: form.linkedArchiveId || null,
        customData: form.customData,
      };

      if (editingArchive) {
        await apiFetch(`/api/archives/${editingArchive.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Data arsip ${editingArchive.kodeArsip} berhasil diperbarui.`);
      } else {
        await apiFetch('/api/archives', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', 'Data arsip baru berhasil ditambahkan ke database.');
      }

      setEditModalOpen(false);
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan data arsip.');
    } finally {
      setSavingArchive(false);
    }
  }

  async function handleDeactivateArchive() {
    if (!confirmDelete) return;
    try {
      await apiFetch(`/api/archives/${confirmDelete.id}`, { method: 'DELETE' });
      onNotify('success', `Arsip ${confirmDelete.kodeArsip} berhasil dinonaktifkan.`);
      setSelectedIds((prev) => prev.filter((id) => id !== confirmDelete.id));
      setConfirmDelete(null);
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menonaktifkan arsip.');
    }
  }

  async function executeBulkDelete(targetIds: string[]) {
    if (targetIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const res = await apiFetch<{ deletedCount: number }>('/api/archives/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: targetIds }),
      });
      onNotify('success', `${res.deletedCount} data arsip berhasil dihapus (dinonaktifkan).`);
      setSelectedIds([]);
      setConfirmTableBulkDelete(false);
      loadArchives(page);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus data arsip terpilih.');
    } finally {
      setBulkDeleting(false);
    }
  }

  async function handleSaveCustomCategory(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/archives/categories', {
        method: 'POST',
        body: JSON.stringify({
          code: catForm.code.trim().toUpperCase(),
          name: catForm.name.trim(),
          description: catForm.description.trim() || undefined,
          customFieldsSchema: catForm.fields,
        }),
      });
      onNotify('success', `Kategori arsip ${catForm.name} berhasil ditambahkan.`);
      setCategoryModalOpen(false);
      setCatForm({ code: '', name: '', description: '', fields: [] });
      loadCategories();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menambahkan kategori custom.');
    }
  }

  async function handleExport(format: 'excel' | 'pdf') {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (categoryCode !== 'ALL') params.set('categoryCode', categoryCode);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (desaFilter.trim()) params.set('desa', desaFilter.trim());
      if (kecamatanFilter.trim()) params.set('kecamatan', kecamatanFilter.trim());
      if (nomorHakFilter.trim()) params.set('nomorHak', nomorHakFilter.trim());

      const blob = await apiDownloadBlob(`/api/archives/export/${format}?${params.toString()}`);
      triggerBlobDownload(
        blob,
        format === 'excel' ? 'database_arsip_manis.xlsx' : 'daftar_arsip_manis.pdf'
      );
      onNotify('success', `Export ${format.toUpperCase()} berhasil diunduh.`);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengekspor data.');
    }
  }

  async function handleDownloadTemplate() {
    try {
      const blob = await apiDownloadBlob('/api/archives/template/excel');
      triggerBlobDownload(blob, 'template_import_arsip_manis.xlsx');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunduh template Excel.');
    }
  }

  async function handleImportExcel(e: React.FormEvent) {
    e.preventDefault();
    if (!importFile) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      const res = await apiFetch<{
        importedCount: number;
        autoCreatedSuCount?: number;
        linkedRelationCount?: number;
      }>('/api/archives/import/excel', {
        method: 'POST',
        body: fd,
      });
      const extraInfo =
        res.autoCreatedSuCount && res.autoCreatedSuCount > 0
          ? ` (${res.autoCreatedSuCount} data SU otomatis terisi & terhubung)`
          : '';
      onNotify('success', `${res.importedCount} arsip berhasil diimpor dari Excel${extraInfo}.`);
      setImportModalOpen(false);
      setImportFile(null);
      loadArchives(1);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengimpor file Excel.');
    } finally {
      setImporting(false);
    }
  }

  const selectedCategoryObj = categories.find((c) => c.code === form.categoryCode);

  return (
    <div className="space-y-4">
      {/* Header + Horizontal Category Tabs + 2-Column Administrative Filter Form */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[15.5px] font-bold text-[#2B4358]">
              {canManage ? 'Database Arsip Pertanahan' : 'Katalog Arsip Pertanahan'}
            </h2>
            <span className="px-2.5 py-0.5 rounded-[7px] bg-[#E4F1ED] text-[11.5px] font-bold text-[#286879] tabular-nums">
              {totalCount} arsip
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <OutlineButton type="button" onClick={() => handleExport('excel')}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#285A3A]" />
              Excel
            </OutlineButton>
            <OutlineButton type="button" onClick={() => handleExport('pdf')}>
              <FileText className="w-3.5 h-3.5 text-[#9A342B]" />
              PDF
            </OutlineButton>

            {canManage && (
              <>
                <SecondaryButton type="button" onClick={() => setImportModalOpen(true)}>
                  <Upload className="w-3.5 h-3.5" />
                  Import
                </SecondaryButton>
                <SecondaryButton type="button" onClick={() => setCategoryModalOpen(true)}>
                  <FolderPlus className="w-3.5 h-3.5" />
                  Kategori
                </SecondaryButton>
                <PrimaryButton type="button" onClick={openCreateModal}>
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Arsip
                </PrimaryButton>
              </>
            )}
          </div>
        </div>

        {/* Horizontal Category Tabs */}
        <div className="px-5 pt-2.5 flex items-center gap-5 overflow-x-auto border-b border-[#E1E8E8] bg-white">
          <button
            type="button"
            onClick={() => setCategoryCode('ALL')}
            className={`pb-2.5 text-[12.5px] font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              categoryCode === 'ALL'
                ? 'border-[#3B8290] text-[#3B8290]'
                : 'border-transparent text-[#77858D] hover:text-[#2B4358]'
            }`}
          >
            Semua Arsip
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategoryCode(cat.code)}
              className={`pb-2.5 text-[12.5px] font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                categoryCode === cat.code
                  ? 'border-[#3B8290] text-[#3B8290]'
                  : 'border-transparent text-[#77858D] hover:text-[#2B4358]'
              }`}
            >
              {cat.name} ({cat.code})
            </button>
          ))}
        </div>

        {/* 2-Column Administrative Filter Form (Clean & Flat) */}
        <div className="p-4 sm:p-5 bg-white grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-[12.5px]">
          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Pencarian
            </label>
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#77858D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Kode arsip, no. hak, SU, desa..."
                className="sipar-input pl-9"
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Status Arsip
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="sipar-input flex-1"
            >
              <option value="ALL">Semua</option>
              <option value="TERSEDIA">Tersedia</option>
              <option value="DIPESAN">Dipesan (Siap Diambil)</option>
              <option value="DIPINJAM">Sedang Dipinjam</option>
              <option value="RUSAK">Rusak</option>
            </select>
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Kecamatan
            </label>
            <input
              type="text"
              value={kecamatanFilter}
              onChange={(e) => setKecamatanFilter(e.target.value)}
              placeholder="Semua kecamatan"
              className="sipar-input flex-1"
            />
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Desa / Kel.
            </label>
            <input
              type="text"
              value={desaFilter}
              onChange={(e) => setDesaFilter(e.target.value)}
              placeholder="Semua desa"
              className="sipar-input flex-1"
            />
          </div>

          <div className="flex items-center gap-3">
            <label className="w-24 text-right font-bold text-[#344454] shrink-0">
              Nomor Hak
            </label>
            <input
              type="text"
              value={nomorHakFilter}
              onChange={(e) => setNomorHakFilter(e.target.value)}
              placeholder="Semua no. hak"
              className="sipar-input flex-1 tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Bulk Selection Action Bar for Main Table */}
      {canManage && selectedIds.length > 0 && (
        <div className="sipar-neu-card px-5 py-3 border border-[#EACFC3] bg-[#F6E9E3]/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[12.5px] font-bold text-[#9A342B]">
            {selectedIds.length} arsip dipilih dari daftar
          </div>
          <div className="flex items-center gap-2">
            <OutlineButton
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5"
            >
              Batal Pilih
            </OutlineButton>
            <button
              type="button"
              onClick={() => setConfirmTableBulkDelete(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Hapus Terpilih ({selectedIds.length})
            </button>
          </div>
        </div>
      )}

      {/* Clean Flat Data Table */}
      <div className="sipar-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                {canManage && (
                  <th className="py-3 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      title="Pilih semua arsip yang dapat dihapus di halaman ini"
                      checked={(() => {
                        const deletable = archives.filter(
                          (a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN'
                        );
                        return (
                          deletable.length > 0 &&
                          deletable.every((a) => selectedIds.includes(a.id))
                        );
                      })()}
                      onChange={(e) => {
                        const deletableIds = archives
                          .filter((a) => a.status !== 'DIPINJAM' && a.status !== 'DIPESAN')
                          .map((a) => a.id);
                        if (e.target.checked) {
                          setSelectedIds((prev) => Array.from(new Set([...prev, ...deletableIds])));
                        } else {
                          setSelectedIds((prev) => prev.filter((id) => !deletableIds.includes(id)));
                        }
                      }}
                      className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer"
                    />
                  </th>
                )}
                <th className="py-3 px-3.5">Kode Arsip</th>
                <th className="py-3 px-3.5">Kategori</th>
                <th className="py-3 px-3.5">Desa / Kecamatan</th>
                <th className="py-3 px-3.5">No. Hak / No. SU</th>
                <th className="py-3 px-3.5">Relasi BT-SU</th>
                <th className="py-3 px-3.5">Lokasi Rak / Boks</th>
                <th className="py-3 px-3.5">Status</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E8] bg-white">
              {loading ? (
                <tr>
                  <td colSpan={canManage ? 9 : 8} className="py-10 text-center text-[#77858D]">
                    Memuat data arsip dari database...
                  </td>
                </tr>
              ) : archives.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 9 : 8} className="py-10 text-center text-[#77858D]">
                    Tidak ada arsip yang sesuai dengan pencarian atau filter.
                  </td>
                </tr>
              ) : (
                archives.map((item) => {
                  const hasRelSU = (item.relatedSuratUkur?.length || 0) > 0;
                  const hasRelBT = (item.relatedBukuTanah?.length || 0) > 0;
                  const isLockedLoan = item.status === 'DIPINJAM' || item.status === 'DIPESAN';
                  const isChecked = selectedIds.includes(item.id);
                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-[#F6E9E3]/45' : 'hover:bg-[#F3F6F6]/70'
                      }`}
                    >
                      {canManage && (
                        <td className="py-2.5 pl-4 pr-2">
                          <input
                            type="checkbox"
                            disabled={isLockedLoan}
                            checked={isChecked}
                            title={
                              isLockedLoan
                                ? 'Arsip sedang dipinjam/dipesan'
                                : 'Pilih arsip untuk dihapus'
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedIds((prev) => [...prev, item.id]);
                              } else {
                                setSelectedIds((prev) => prev.filter((id) => id !== item.id));
                              }
                            }}
                            className="rounded-[4px] border-[#E1E8E8] accent-[#9A342B] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        </td>
                      )}
                      <td className="py-2.5 px-3.5 tabular-nums font-bold text-[#3B8290] whitespace-nowrap">
                        {item.kodeArsip}
                        {item.isDemo && (
                          <span className="block text-[10.5px] font-bold text-[#7A5416]">
                            Data Demo
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 font-bold text-[#2B4358] whitespace-nowrap">
                        {item.categoryCode}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#344454]">
                        <div className="font-bold text-[#2B4358]">{item.desa}</div>
                        <div className="text-[11.5px] text-[#77858D]">
                          Kec. {item.kecamatan}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 tabular-nums text-[#344454]">
                        <div>{item.nomorHak || item.nomorBerkas || '-'}</div>
                        <div className="text-[11.5px] text-[#77858D]">
                          {item.nomorSuratUkur ? `SU: ${item.nomorSuratUkur}` : 'SU: Tidak ada'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        {hasRelSU ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[7px] bg-[#E4F1ED] border border-[#C7E0D8] text-[#286879] font-bold text-[11px]">
                            <Link2 className="w-3 h-3" />
                            SU: {item.relatedSuratUkur![0].kodeArsip}
                          </span>
                        ) : hasRelBT ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[7px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] font-bold text-[11px]">
                            <Link2 className="w-3 h-3" />
                            BT: {item.relatedBukuTanah![0].kodeArsip}
                          </span>
                        ) : (
                          <span className="text-[#77858D]">Mandiri</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-[#77858D]">
                        <div className="text-[#344454]">{item.lokasiPenyimpanan}</div>
                        <div className="text-[11.5px] tabular-nums text-[#77858D]">
                          {item.rak} · {item.lemari} · {item.nomorBoks}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <ArchiveStatusText status={item.status} />
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetailModal(item.id)}
                            title="Lihat Detail"
                            className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#E4F1ED] cursor-pointer transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {item.status === 'TERSEDIA' && (
                            <button
                              type="button"
                              onClick={() => onBorrowArchive(item)}
                              className="px-2.5 py-1.5 rounded-[8px] bg-[#3B8290] text-white text-[11.5px] font-bold hover:bg-[#286879] whitespace-nowrap cursor-pointer transition-colors"
                            >
                              Pinjam
                            </button>
                          )}
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                title="Edit Arsip"
                                className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#2B4358] hover:bg-[#E5EFF6] cursor-pointer transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(item)}
                                title="Nonaktifkan Arsip"
                                className="p-1.5 rounded-[8px] border border-[#EACFC3] bg-white text-[#9A342B] hover:bg-[#F6E9E3] cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-5 py-3 border-t border-[#E1E8E8] flex items-center justify-between text-[12px] text-[#77858D] bg-[#F3F6F6]/65">
          <span>
            Halaman <strong className="tabular-nums text-[#2B4358]">{page}</strong> dari{' '}
            <strong className="tabular-nums text-[#2B4358]">{totalPages}</strong> (Total{' '}
            {totalCount} arsip)
          </span>
          <div className="flex items-center gap-2">
            <OutlineButton
              type="button"
              disabled={page <= 1}
              onClick={() => loadArchives(page - 1)}
              className="px-3 py-1.5"
            >
              Sebelumnya
            </OutlineButton>
            <OutlineButton
              type="button"
              disabled={page >= totalPages}
              onClick={() => loadArchives(page + 1)}
              className="px-3 py-1.5"
            >
              Berikutnya
            </OutlineButton>
          </div>
        </div>
      </div>

      {/* Modal: Detail Arsip */}
      {detailArchive && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-3.5 bg-[#F3F6F6] border-b border-[#E1E8E8] flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[#3B8290]">
                  DETAIL ARSIP · {detailArchive.archive.categoryCode}
                </p>
                <h3 className="text-[15.5px] font-bold text-[#2B4358] tabular-nums">
                  {detailArchive.archive.kodeArsip}
                </h3>
              </div>
              <ArchiveStatusText status={detailArchive.archive.status} />
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-[12.5px]">
                <div>
                  <span className="text-[#77858D] text-[11.5px] block">Desa / Kecamatan</span>
                  <span className="font-bold text-[#2B4358]">
                    {detailArchive.archive.desa} / {detailArchive.archive.kecamatan}
                  </span>
                </div>
                <div>
                  <span className="text-[#77858D] text-[11.5px] block">Jenis &amp; Nomor Hak</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.jenisHak || '-'} ·{' '}
                    {detailArchive.archive.nomorHak || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[#77858D] text-[11.5px] block">Nomor Surat Ukur</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.nomorSuratUkur || 'Tidak tersedia'}
                  </span>
                </div>
                <div>
                  <span className="text-[#77858D] text-[11.5px] block">Tahun</span>
                  <span className="tabular-nums text-[#344454]">
                    {detailArchive.archive.tahun || detailArchive.archive.tahunSu || '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[#77858D] text-[11.5px] block">Penyimpanan Fisik</span>
                  <span className="text-[#344454]">
                    {detailArchive.archive.lokasiPenyimpanan} ({detailArchive.archive.rak} /{' '}
                    {detailArchive.archive.lemari} / {detailArchive.archive.nomorBoks})
                  </span>
                </div>
                {detailArchive.archive.categoryCode === 'WARKAH' && (
                  <>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Nomor Berkas</span>
                      <span className="tabular-nums text-[#344454]">
                        {detailArchive.archive.nomorBerkas || '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Jenis Kegiatan</span>
                      <span className="text-[#344454]">
                        {detailArchive.archive.jenisKegiatan || '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#77858D] text-[11.5px] block">Nama Pemohon</span>
                      <span className="text-[#344454]">
                        {detailArchive.archive.namaPemohon || '-'}
                      </span>
                    </div>
                  </>
                )}
                {detailArchive.archive.customData &&
                  Object.entries(detailArchive.archive.customData).map(([k, v]) => (
                    <div key={k}>
                      <span className="text-[#77858D] text-[11.5px] block">{k}</span>
                      <span className="text-[#344454]">{String(v ?? '-')}</span>
                    </div>
                  ))}
              </div>

              {detailArchive.archive.keterangan && (
                <div className="text-[12.5px] bg-[#F3F6F6] p-3.5 rounded-[10px] border border-[#E1E8E8] text-[#344454]">
                  <strong>Keterangan:</strong> {detailArchive.archive.keterangan}
                </div>
              )}

              {(detailArchive.archive.relatedSuratUkur?.length ||
                detailArchive.archive.relatedBukuTanah?.length) ? (
                <div className="pt-3 border-t border-[#E1E8E8]">
                  <h4 className="text-[13px] font-bold text-[#2B4358] mb-2">
                    Relasi Arsip Terhubung (Foreign Key)
                  </h4>
                  <div className="space-y-2">
                    {detailArchive.archive.relatedSuratUkur?.map((su) => (
                      <div
                        key={su.id}
                        className="flex items-center justify-between text-[12px] p-3 rounded-[10px] border border-[#C7E0D8] bg-[#E4F1ED]"
                      >
                        <div>
                          <span className="tabular-nums font-bold text-[#286879]">
                            {su.kodeArsip}
                          </span>{' '}
                          · SU {su.nomorSuratUkur || '-'} · {su.desa}
                        </div>
                        <ArchiveStatusText status={su.status} />
                      </div>
                    ))}
                    {detailArchive.archive.relatedBukuTanah?.map((bt) => (
                      <div
                        key={bt.id}
                        className="flex items-center justify-between text-[12px] p-3 rounded-[10px] border border-[#CBE0EE] bg-[#E5EFF6]"
                      >
                        <div>
                          <span className="tabular-nums font-bold text-[#2B4358]">
                            {bt.kodeArsip}
                          </span>{' '}
                          · {bt.nomorHak || '-'} · {bt.desa}
                        </div>
                        <ArchiveStatusText status={bt.status} />
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="pt-3 border-t border-[#E1E8E8]">
                <h4 className="text-[13px] font-bold text-[#2B4358] mb-2">
                  Riwayat Peminjaman Arsip
                </h4>
                {detailArchive.loanHistory.length === 0 ? (
                  <p className="text-[12px] text-[#77858D]">Arsip ini belum pernah dipinjam.</p>
                ) : (
                  <div className="overflow-x-auto border border-[#E1E8E8] rounded-[12px] bg-white">
                    <table className="w-full text-left text-[12px]">
                      <thead className="bg-[#F3F6F6] border-b border-[#E1E8E8] text-[#344454] font-bold">
                        <tr>
                          <th className="py-2.5 px-3">No. Permohonan</th>
                          <th className="py-2.5 px-3">Peminjam</th>
                          <th className="py-2.5 px-3">Tanggal Pinjam</th>
                          <th className="py-2.5 px-3">Status Item</th>
                          <th className="py-2.5 px-3">Kondisi Kembali</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E1E8E8]">
                        {detailArchive.loanHistory.map((h) => (
                          <tr key={h.loanItemId} className="hover:bg-[#F3F6F6]/70">
                            <td className="py-2.5 px-3 tabular-nums font-bold text-[#3B8290]">
                              {h.requestNumber}
                            </td>
                            <td className="py-2.5 px-3">{h.borrowerName}</td>
                            <td className="py-2.5 px-3 tabular-nums text-[#77858D]">
                              {formatDateId(h.requestDate)}
                            </td>
                            <td className="py-2.5 px-3">{h.itemStatus}</td>
                            <td className="py-2.5 px-3">{h.returnCondition || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E1E8E8]">
                {detailArchive.archive.status === 'TERSEDIA' && (
                  <PrimaryButton
                    type="button"
                    onClick={() => {
                      const target = detailArchive.archive;
                      setDetailArchive(null);
                      onBorrowArchive(target);
                    }}
                  >
                    Pinjam Arsip Ini
                  </PrimaryButton>
                )}
                <OutlineButton type="button" onClick={() => setDetailArchive(null)}>
                  Tutup
                </OutlineButton>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Tambah / Edit Arsip */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-2xl w-full max-h-[92vh] overflow-y-auto">
            <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-white">
                {editingArchive
                  ? `Edit Arsip: ${editingArchive.kodeArsip}`
                  : 'Tambah Arsip Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                className="p-1.5 rounded-[8px] text-[#C6D5DF] hover:text-white hover:bg-[#354F67] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveArchive} className="p-5 space-y-4 text-[12.5px]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kategori Arsip
                  </label>
                  <select
                    disabled={Boolean(editingArchive)}
                    value={form.categoryCode}
                    onChange={(e) =>
                      setForm({ ...form, categoryCode: e.target.value, linkedArchiveId: '' })
                    }
                    className="sipar-input"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kode Arsip (Opsional, otomatis jika kosong)
                  </label>
                  <input
                    type="text"
                    value={form.kodeArsip}
                    onChange={(e) => setForm({ ...form, kodeArsip: e.target.value })}
                    placeholder="Contoh: BT-003"
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Desa / Kelurahan *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.desa}
                    onChange={(e) => setForm({ ...form, desa: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Kecamatan *</label>
                  <input
                    type="text"
                    required
                    value={form.kecamatan}
                    onChange={(e) => setForm({ ...form, kecamatan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Nomor Hak</label>
                  <input
                    type="text"
                    value={form.nomorHak}
                    onChange={(e) => setForm({ ...form, nomorHak: e.target.value })}
                    placeholder="Contoh: Hak 123"
                    className="sipar-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Tahun</label>
                  <input
                    type="number"
                    value={form.tahun}
                    onChange={(e) => setForm({ ...form, tahun: e.target.value })}
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              {form.categoryCode === 'BT' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-[#F3F6F6] rounded-[12px] border border-[#E1E8E8]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Jenis Hak</label>
                    <select
                      value={form.jenisHak}
                      onChange={(e) => setForm({ ...form, jenisHak: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="Hak Milik">Hak Milik</option>
                      <option value="Hak Guna Bangunan">Hak Guna Bangunan</option>
                      <option value="Hak Pakai">Hak Pakai</option>
                      <option value="Hak Guna Usaha">Hak Guna Usaha</option>
                      <option value="Hak Wakaf">Hak Wakaf</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nomor SU (Kosongkan jika belum ada)
                    </label>
                    <input
                      type="text"
                      value={form.nomorSuratUkur}
                      onChange={(e) => setForm({ ...form, nomorSuratUkur: e.target.value })}
                      placeholder="SU 456/2019 atau kosong"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Relasi ke Surat Ukur (ID)
                    </label>
                    <select
                      value={form.linkedArchiveId}
                      onChange={(e) => setForm({ ...form, linkedArchiveId: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="">Tidak ada relasi SU</option>
                      {allSuOptions.map((su) => (
                        <option key={su.id} value={su.id}>
                          {su.kodeArsip} — {su.nomorSuratUkur || su.desa}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {form.categoryCode === 'SU' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-[#F3F6F6] rounded-[12px] border border-[#E1E8E8]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Nomor SU *</label>
                    <input
                      type="text"
                      value={form.nomorSuratUkur}
                      onChange={(e) => setForm({ ...form, nomorSuratUkur: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Tahun SU</label>
                    <input
                      type="number"
                      value={form.tahunSu}
                      onChange={(e) => setForm({ ...form, tahunSu: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Relasi ke Buku Tanah (ID)
                    </label>
                    <select
                      value={form.linkedArchiveId}
                      onChange={(e) => setForm({ ...form, linkedArchiveId: e.target.value })}
                      className="sipar-input"
                    >
                      <option value="">Tidak ada relasi BT</option>
                      {allBtOptions.map((bt) => (
                        <option key={bt.id} value={bt.id}>
                          {bt.kodeArsip} — {bt.nomorHak || bt.desa}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {form.categoryCode === 'WARKAH' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-[#F3F6F6] rounded-[12px] border border-[#E1E8E8]">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nomor Berkas
                    </label>
                    <input
                      type="text"
                      value={form.nomorBerkas}
                      onChange={(e) => setForm({ ...form, nomorBerkas: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Jenis Kegiatan
                    </label>
                    <input
                      type="text"
                      value={form.jenisKegiatan}
                      onChange={(e) => setForm({ ...form, jenisKegiatan: e.target.value })}
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Tahun Kegiatan
                    </label>
                    <input
                      type="number"
                      value={form.tahunKegiatan}
                      onChange={(e) => setForm({ ...form, tahunKegiatan: e.target.value })}
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Nama Pemohon
                    </label>
                    <input
                      type="text"
                      value={form.namaPemohon}
                      onChange={(e) => setForm({ ...form, namaPemohon: e.target.value })}
                      className="sipar-input"
                    />
                  </div>
                </div>
              )}

              {selectedCategoryObj &&
                selectedCategoryObj.customFieldsSchema &&
                selectedCategoryObj.customFieldsSchema.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-[#F3F6F6] rounded-[12px] border border-[#E1E8E8]">
                    {selectedCategoryObj.customFieldsSchema.map((f) => (
                      <div key={f.key}>
                        <label className="block font-bold text-[#344454] mb-1">
                          {f.label} {f.required ? '*' : ''}
                        </label>
                        <input
                          type={f.type}
                          required={Boolean(f.required)}
                          value={form.customData[f.key] || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              customData: { ...form.customData, [f.key]: e.target.value },
                            })
                          }
                          className="sipar-input"
                        />
                      </div>
                    ))}
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-[#344454] mb-1">
                    Lokasi Penyimpanan *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.lokasiPenyimpanan}
                    onChange={(e) => setForm({ ...form, lokasiPenyimpanan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">Rak *</label>
                  <input
                    type="text"
                    required
                    value={form.rak}
                    onChange={(e) => setForm({ ...form, rak: e.target.value })}
                    placeholder="R-01"
                    className="sipar-input tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Lemari / Boks *
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      required
                      value={form.lemari}
                      onChange={(e) => setForm({ ...form, lemari: e.target.value })}
                      placeholder="L-01"
                      className="sipar-input tabular-nums"
                    />
                    <input
                      type="text"
                      required
                      value={form.nomorBoks}
                      onChange={(e) => setForm({ ...form, nomorBoks: e.target.value })}
                      placeholder="B-01"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#344454] mb-1">Keterangan</label>
                <textarea
                  rows={2}
                  value={form.keterangan}
                  onChange={(e) => setForm({ ...form, keterangan: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E1E8E8]">
                <OutlineButton type="button" onClick={() => setEditModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit" disabled={savingArchive}>
                  {savingArchive ? 'Menyimpan...' : 'Simpan Arsip'}
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Kategori Custom */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-lg w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-white">
                Buat Kategori Arsip Custom
              </h3>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                className="p-1.5 rounded-[8px] text-[#C6D5DF] hover:text-white hover:bg-[#354F67] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCustomCategory} className="p-5 space-y-3 text-[12.5px]">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kode Kategori *
                  </label>
                  <input
                    type="text"
                    required
                    value={catForm.code}
                    onChange={(e) => setCatForm({ ...catForm, code: e.target.value })}
                    placeholder="Contoh: PBT atau GU"
                    className="sipar-input tabular-nums uppercase"
                  />
                </div>
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Nama Kategori *
                  </label>
                  <input
                    type="text"
                    required
                    value={catForm.name}
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                    placeholder="Contoh: Peta Bidang Tanah"
                    className="sipar-input"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-[#344454] mb-1">Deskripsi</label>
                <input
                  type="text"
                  value={catForm.description}
                  onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="pt-2 border-t border-[#E1E8E8]">
                <div className="flex items-center justify-between mb-2">
                  <span className="font-bold text-[#344454]">
                    Field Tambahan Terkonfigurasi
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCatForm({
                        ...catForm,
                        fields: [
                          ...catForm.fields,
                          {
                            key: `field_${catForm.fields.length + 1}`,
                            label: '',
                            type: 'text',
                            required: false,
                          },
                        ],
                      })
                    }
                    className="text-[#3B8290] font-bold hover:underline cursor-pointer"
                  >
                    + Tambah Field
                  </button>
                </div>
                {catForm.fields.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 mb-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Label field"
                      value={f.label}
                      onChange={(e) => {
                        const next = [...catForm.fields];
                        next[idx] = {
                          ...next[idx],
                          label: e.target.value,
                          key:
                            e.target.value
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '_')
                              .replace(/^_|_$/g, '') || `field_${idx + 1}`,
                        };
                        setCatForm({ ...catForm, fields: next });
                      }}
                      className="sipar-input col-span-6"
                    />
                    <select
                      value={f.type}
                      onChange={(e) => {
                        const next = [...catForm.fields];
                        next[idx] = {
                          ...next[idx],
                          type: e.target.value as 'text' | 'number' | 'date',
                        };
                        setCatForm({ ...catForm, fields: next });
                      }}
                      className="sipar-input col-span-4"
                    >
                      <option value="text">Teks</option>
                      <option value="number">Angka</option>
                      <option value="date">Tanggal</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setCatForm({
                          ...catForm,
                          fields: catForm.fields.filter((_, i) => i !== idx),
                        })
                      }
                      className="col-span-2 text-[#9A342B] font-bold text-center cursor-pointer"
                    >
                      Hapus
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E1E8E8]">
                <OutlineButton type="button" onClick={() => setCategoryModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit">Simpan Kategori</PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Import Excel */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-[15px] font-bold text-white">
                Import Database Arsip (Excel)
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1.5 rounded-[8px] text-[#C6D5DF] hover:text-white hover:bg-[#354F67] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[12.5px] text-[#77858D] leading-relaxed">
                Unduh template Excel terlebih dahulu agar format kolom sesuai, lalu unggah file
                <code className="mx-1 px-1.5 py-0.5 rounded bg-[#F3F6F6] text-[#2B4358]">.xlsx</code> untuk menambahkan data arsip secara massal.
              </p>
              <SecondaryButton
                type="button"
                onClick={handleDownloadTemplate}
                className="w-full py-2.5"
              >
                <Download className="w-4 h-4" />
                Unduh Template Import Excel
              </SecondaryButton>

              <form onSubmit={handleImportExcel} className="space-y-4">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  required
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="block w-full text-[12px] text-[#77858D] file:mr-3 file:py-2 file:px-3.5 file:rounded-[8px] file:border file:border-[#E1E8E8] file:bg-[#F3F6F6] file:text-[#2B4358] file:font-bold"
                />
                <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                  <OutlineButton type="button" onClick={() => setImportModalOpen(false)}>
                    Batal
                  </OutlineButton>
                  <PrimaryButton type="submit" disabled={!importFile || importing}>
                    {importing ? 'Mengimpor...' : 'Proses Import'}
                  </PrimaryButton>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Arsip */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#F3F6F6] border-b border-[#E1E8E8]">
              <h3 className="text-[15px] font-bold text-[#2B4358]">Hapus Arsip</h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[12.5px] text-[#77858D] leading-relaxed">
                Anda yakin ingin menghapus arsip{' '}
                <strong className="tabular-nums text-[#3B8290]">
                  {confirmDelete.kodeArsip}
                </strong>{' '}
                ({confirmDelete.desa})? Arsip tanpa riwayat peminjaman akan dihapus permanen dari database.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton type="button" onClick={() => setConfirmDelete(null)}>
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  onClick={handleDeactivateArchive}
                  className="px-4 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer"
                >
                  Ya, Hapus
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Konfirmasi Hapus Massal dari Tabel Utama */}
      {confirmTableBulkDelete && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 bg-[#F3F6F6] border-b border-[#E1E8E8]">
              <h3 className="text-[15px] font-bold text-[#2B4358]">
                Hapus {selectedIds.length} Arsip Terpilih
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[12.5px] text-[#77858D] leading-relaxed">
                Anda yakin ingin menghapus sebanyak{' '}
                <strong className="text-[#9A342B] tabular-nums">{selectedIds.length} arsip</strong>{' '}
                yang dipilih? Arsip tanpa riwayat peminjaman akan dihapus permanen dan kode arsipnya dapat digunakan kembali.
              </p>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => setConfirmTableBulkDelete(false)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => executeBulkDelete(selectedIds)}
                  className="px-4 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12.5px] font-bold hover:bg-[#7F2820] cursor-pointer disabled:opacity-50"
                >
                  {bulkDeleting ? 'Menghapus...' : `Ya, Hapus (${selectedIds.length})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
