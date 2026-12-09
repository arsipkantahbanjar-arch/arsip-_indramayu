import React, { useEffect, useState } from 'react';
import {
  Database,
  Download,
  FlaskConical,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { apiFetch, triggerBlobDownload } from '../lib/api.ts';
import { auth } from '../lib/firebase.ts';
import {
  exportFullDatabaseBackup,
  getUserProfile,
} from '../lib/firestoreService.ts';
import { formatDateTimeId } from './StatusText.tsx';
import { OutlineButton, PrimaryButton, SecondaryButton } from './ui/SiparUI.tsx';

interface AdminSystemViewProps {
  mode: 'audit' | 'settings';
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
  onIdentityUpdated?: () => void;
}

export function AdminSystemView({
  mode,
  onNotify,
  onIdentityUpdated,
}: AdminSystemViewProps) {
  // Audit state
  const [logs, setLogs] = useState<any[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditAction, setAuditAction] = useState('ALL');
  const [auditSearch, setAuditSearch] = useState('');

  // Settings, Demo & Backup state
  const [settings, setSettings] = useState({
    officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
    ministryName: 'ARSIP MANIS — Manajemen Arsip Indramayu Sinergis',
    officeAddress: '',
    officePhone: '',
    officeEmail: '',
    headOfArchiveName: '',
    headOfArchiveNip: '',
    defaultLoanDays: 7,
    backupScheduleCron: '0 2 * * *',
    backupRetentionDays: 30,
  });
  const [hasDemoData, setHasDemoData] = useState(false);
  const [demoStats, setDemoStats] = useState({ archives: 0, users: 0 });
  const [backupStatusInfo, setBackupStatusInfo] = useState<{
    lastBackupAt: string | null;
    lastBackupStatus: string | null;
    lastBackupMessage: string | null;
  }>({ lastBackupAt: null, lastBackupStatus: null, lastBackupMessage: null });

  const [busy, setBusy] = useState(false);

  async function loadAudit(page = 1) {
    try {
      const p = new URLSearchParams({ page: String(page), limit: '25' });
      if (auditAction !== 'ALL') p.set('action', auditAction);
      if (auditSearch.trim()) p.set('search', auditSearch.trim());
      const res = await apiFetch<{
        logs: any[];
        pagination: { page: number; totalPages: number };
      }>(`/api/admin/audit-logs?${p.toString()}`);
      setLogs(res.logs);
      setAuditPage(res.pagination.page);
      setAuditTotalPages(res.pagination.totalPages);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat audit trail.');
    }
  }

  async function loadSettingsAndBackups() {
    try {
      const sRes = await apiFetch<{
        settings: any;
        hasDemoData: boolean;
        demoStats: { archives: number; users: number };
      }>('/api/admin/settings');

      if (sRes.settings) {
        setSettings({
          officeName: sRes.settings.officeName || '',
          ministryName: sRes.settings.ministryName || '',
          officeAddress: sRes.settings.officeAddress || '',
          officePhone: sRes.settings.officePhone || '',
          officeEmail: sRes.settings.officeEmail || '',
          headOfArchiveName: sRes.settings.headOfArchiveName || '',
          headOfArchiveNip: sRes.settings.headOfArchiveNip || '',
          defaultLoanDays: sRes.settings.defaultLoanDays || 7,
          backupScheduleCron: sRes.settings.backupScheduleCron || '0 2 * * *',
          backupRetentionDays: sRes.settings.backupRetentionDays || 30,
        });
        setBackupStatusInfo({
          lastBackupAt: sRes.settings.lastBackupAt ?? null,
          lastBackupStatus: sRes.settings.lastBackupStatus ?? null,
          lastBackupMessage: sRes.settings.lastBackupMessage ?? null,
        });
      }
      setHasDemoData(sRes.hasDemoData);
      setDemoStats(sRes.demoStats);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat pengaturan sistem.');
    }
  }

  useEffect(() => {
    if (mode === 'audit') loadAudit(1);
    else loadSettingsAndBackups();
  }, [mode, auditAction]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...settings,
          defaultLoanDays: Number(settings.defaultLoanDays),
          backupRetentionDays: Number(settings.backupRetentionDays),
        }),
      });
      onNotify('success', 'Pengaturan instansi dan kebijakan backup berhasil disimpan.');
      if (onIdentityUpdated) onIdentityUpdated();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSeedDemo() {
    setBusy(true);
    try {
      const res = await apiFetch<{
        archivesCreated: number;
        accountsCreated: Array<{ username: string; roleCode: string }>;
      }>('/api/admin/demo/seed', {
        method: 'POST',
      });
      onNotify(
        'success',
        `Data demo dimuat (${res.archivesCreated} arsip: BT-001, SU-001, BT-002, WRK-001 dan ${res.accountsCreated.length} profil demo).`
      );
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat data demo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearDemo() {
    setBusy(true);
    try {
      const res = await apiFetch<{
        removedArchives: number;
        removedLoans: number;
        removedUsers: number;
      }>('/api/admin/demo/clear', { method: 'POST' });
      onNotify(
        'success',
        `Data demo dibersihkan (${res.removedArchives} arsip, ${res.removedLoans} transaksi, ${res.removedUsers} profil demo).`
      );
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus data demo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBackup() {
    setBusy(true);
    try {
      const uid = auth.currentUser?.uid;
      if (!uid) throw new Error('Sesi pengguna tidak ditemukan.');
      const actor = await getUserProfile(uid);
      if (!actor) throw new Error('Profil admin tidak ditemukan.');

      const res = await exportFullDatabaseBackup(actor);
      triggerBlobDownload(res.blob, res.fileName);
      onNotify('success', `Backup database ${res.fileName} berhasil diekspor dan diunduh.`);
      loadSettingsAndBackups();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengekspor backup database.');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'audit') {
    return (
      <div className="space-y-4">
        <div className="sipar-neu-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[11px] bg-[#E5EFF6] text-[#2B4358] border border-[#CBE0EE] flex items-center justify-center sipar-neu-icon shrink-0">
              <ShieldCheck className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold text-[#2B4358]">
                Audit Trail & Jejak Keamanan
              </h2>
              <p className="text-[12px] text-[#77858D] mt-0.5">
                Rekam jejak seluruh aktivitas perubahan data, peminjaman, persetujuan, dan backup.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Cari deskripsi..."
              className="sipar-input w-48"
            />
            <select
              value={auditAction}
              onChange={(e) => setAuditAction(e.target.value)}
              className="sipar-input w-48"
            >
              <option value="ALL">Semua Aktivitas</option>
              <option value="LOGIN">Login</option>
              <option value="ARCHIVE_CREATE">Tambah Arsip</option>
              <option value="ARCHIVE_UPDATE">Edit Arsip</option>
              <option value="ARCHIVE_DELETE">Hapus Arsip</option>
              <option value="ARCHIVE_BULK_DELETE">Hapus Massal Arsip</option>
              <option value="ARCHIVE_DEACTIVATE">Nonaktifkan Arsip</option>
              <option value="LOAN_SUBMIT">Pengajuan Pinjam</option>
              <option value="LOAN_APPROVE">Persetujuan</option>
              <option value="LOAN_REJECT">Penolakan</option>
              <option value="LOAN_HANDOVER">Penyerahan Fisik</option>
              <option value="LOAN_RETURN_CONFIRM">Konfirmasi Pengembalian</option>
              <option value="LOAN_LOG_DELETE">Hapus Log Peminjaman</option>
              <option value="USER_CREATE">Daftarkan User</option>
              <option value="USER_UPDATE">Edit User</option>
              <option value="USER_DELETE">Hapus User</option>
              <option value="USER_INVITE_EMAIL">Email Undangan Google</option>
              <option value="BACKUP_CREATE">Backup Database</option>
            </select>
            <PrimaryButton type="button" onClick={() => loadAudit(1)}>
              Cari
            </PrimaryButton>
          </div>
        </div>

        <div className="sipar-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                  <th className="py-3 px-4">Waktu</th>
                  <th className="py-3 px-4">Pengguna</th>
                  <th className="py-3 px-4">Aktivitas</th>
                  <th className="py-3 px-4">Deskripsi</th>
                  <th className="py-3 px-4">Entitas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1E8E8] bg-white">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-[#77858D]">
                      Belum ada rekaman audit.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#F3F6F6]/70 transition-colors">
                      <td className="py-3 px-4 tabular-nums text-[#77858D] whitespace-nowrap">
                        {formatDateTimeId(l.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-[#2B4358]">{l.userName}</div>
                        <div className="text-[11.5px] text-[#77858D]">{l.userRole || '-'}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-[6px] bg-[#E4F1ED] border border-[#C7E0D8] text-[#286879] font-bold text-[11px] tabular-nums">
                          {l.action}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[#344454]">{l.description}</td>
                      <td className="py-3 px-4 tabular-nums text-[#77858D] whitespace-nowrap">
                        {l.entityType || '-'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-3 border-t border-[#E1E8E8] flex items-center justify-between text-[12px] text-[#77858D] bg-[#F3F6F6]/70">
            <span>
              Halaman <strong className="tabular-nums text-[#2B4358]">{auditPage}</strong>{' '}
              dari <strong className="tabular-nums text-[#2B4358]">{auditTotalPages}</strong>
            </span>
            <div className="flex gap-2">
              <OutlineButton
                type="button"
                disabled={auditPage <= 1}
                onClick={() => loadAudit(auditPage - 1)}
                className="px-3 py-1.5"
              >
                Sebelumnya
              </OutlineButton>
              <OutlineButton
                type="button"
                disabled={auditPage >= auditTotalPages}
                onClick={() => loadAudit(auditPage + 1)}
                className="px-3 py-1.5"
              >
                Berikutnya
              </OutlineButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Pengaturan Kantor */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-4 bg-white border-b border-[#E1E8E8]">
          <h2 className="text-[16px] font-bold text-[#2B4358]">
            Pengaturan Instansi & Kebijakan Peminjaman
          </h2>
          <p className="text-[12px] text-[#77858D] mt-0.5">
            Konfigurasi identitas kantor untuk Berita Acara serta batas durasi peminjaman standar.
          </p>
        </div>
        <form onSubmit={handleSaveSettings} className="p-5 space-y-4 text-[12.5px]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3.5">
            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Nama Kementerian / Induk Instansi
              </label>
              <input
                type="text"
                required
                value={settings.ministryName}
                onChange={(e) => setSettings({ ...settings, ministryName: e.target.value })}
                className="sipar-input"
              />
            </div>
            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Nama Kantor
              </label>
              <input
                type="text"
                required
                value={settings.officeName}
                onChange={(e) => setSettings({ ...settings, officeName: e.target.value })}
                className="sipar-input"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Alamat Kantor
              </label>
              <input
                type="text"
                required
                value={settings.officeAddress}
                onChange={(e) => setSettings({ ...settings, officeAddress: e.target.value })}
                className="sipar-input"
              />
            </div>

            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Default Durasi Pinjam (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={settings.defaultLoanDays}
                onChange={(e) =>
                  setSettings({ ...settings, defaultLoanDays: Number(e.target.value) })
                }
                className="sipar-input tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Retensi Arsip Backup (Hari)
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={settings.backupRetentionDays}
                onChange={(e) =>
                  setSettings({ ...settings, backupRetentionDays: Number(e.target.value) })
                }
                className="sipar-input tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-[#E1E8E8]">
            <PrimaryButton type="submit" disabled={busy}>
              Simpan Pengaturan
            </PrimaryButton>
          </div>
        </form>
      </div>

      {/* Data Demo & Pengujian */}
      <div className="sipar-neu-card overflow-hidden">
        <div className="px-5 py-4 bg-white border-b border-[#E1E8E8] flex items-start gap-3">
          <div className="w-10 h-10 rounded-[11px] bg-[#E4F1ED] text-[#286879] border border-[#C7E0D8] flex items-center justify-center sipar-neu-icon shrink-0">
            <FlaskConical className="w-4.5 h-4.5" />
          </div>
          <div>
            <h3 className="text-[15.5px] font-bold text-[#2B4358]">
              Data Demo Pengujian (Terpisah dari Data Asli)
            </h3>
            <p className="text-[12px] text-[#77858D] mt-0.5">
              Memuat data uji standar: BT-001 (dengan relasi SU-001), BT-002 (tanpa SU), WRK-001,
              serta profil pengujian. Dapat dihapus bersih sebelum operasional penuh.
            </p>
          </div>
        </div>

        <div className="p-5">
          {hasDemoData ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[12px] bg-[#F5EFE3] border border-[#E7DAC0] text-[12.5px]">
              <div className="text-[#7A5416] leading-relaxed">
                <strong>Data Demo Aktif:</strong> {demoStats.archives} arsip demo dan{' '}
                {demoStats.users} profil demo tersimpan di database. Hapus sebelum aplikasi
                digunakan secara resmi.
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleClearDemo}
                className="px-3.5 py-2 rounded-[9px] bg-[#9A342B] text-white text-[12px] font-bold hover:bg-[#7F2820] sipar-neu-btn flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Seluruh Data Demo
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12.5px]">
              <span className="text-[#77858D]">
                Belum ada data demo aktif di database.
              </span>
              <SecondaryButton type="button" disabled={busy} onClick={handleSeedDemo}>
                <FlaskConical className="w-3.5 h-3.5" />
                Muat Data Demo Pengujian
              </SecondaryButton>
            </div>
          )}
        </div>
      </div>

      {/* Backup & Pemulihan Database */}
      <div className="sipar-neu-card overflow-hidden">
        <div className="px-5 py-4 bg-white border-b border-[#E1E8E8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-[11px] bg-[#E5EFF6] text-[#2B4358] border border-[#CBE0EE] flex items-center justify-center sipar-neu-icon shrink-0">
              <Database className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-bold text-[#2B4358]">
                Backup Database Lengkap (JSON)
              </h3>
              <p className="text-[12px] text-[#77858D] mt-0.5">
                Ekspor seluruh koleksi database (arsip, relasi BT-SU, transaksi peminjaman, pengembalian, dokumen Berita Acara, dan audit log) ke penyimpanan lokal / eksternal.
              </p>
            </div>
          </div>
          <PrimaryButton type="button" disabled={busy} onClick={handleExportBackup}>
            <Download className="w-3.5 h-3.5" />
            {busy ? 'Mengekspor...' : 'Ekspor Backup Database'}
          </PrimaryButton>
        </div>

        <div className="p-5">
          {backupStatusInfo.lastBackupAt ? (
            <div
              className={`p-3.5 rounded-[12px] border text-[12.5px] flex items-start gap-2.5 ${
                backupStatusInfo.lastBackupStatus === 'GAGAL'
                  ? 'bg-[#F6E9E3] border-[#EACFC3] text-[#9A342B]'
                  : 'bg-[#E8EFE5] border-[#CFE0C8] text-[#2E5D40]'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <strong>
                  Status Terakhir ({formatDateTimeId(backupStatusInfo.lastBackupAt)}):
                </strong>{' '}
                {backupStatusInfo.lastBackupMessage}
              </div>
            </div>
          ) : (
            <div className="text-[12.5px] text-[#77858D]">
              Belum ada catatan ekspor backup manual. Klik tombol Ekspor Backup Database di atas untuk mengunduh arsip cadangan lengkap.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
