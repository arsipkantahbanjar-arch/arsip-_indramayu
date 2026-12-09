import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  MailCheck,
  Plus,
  Send,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  changeOwnPassword,
  createUserWithPasswordByAdmin,
  deleteStaffInvite,
  deleteUserByAdmin,
  formatFirebaseAuthError,
  listStaffInvites,
  listUsers,
  recordInviteEmailSentAudit,
  saveStaffInvite,
  updateUserByAdmin,
} from '../lib/firestoreService.ts';
import {
  buildInviteShareText,
  sendStaffInviteEmailViaGmail,
  type StaffInviteEmailPayload,
} from '../lib/gmailService.ts';
import type { AuthUser, RoleCode, StaffInvite } from '../types/sipar.ts';
import { formatDateTimeId, RoleLabel } from './StatusText.tsx';
import {
  OutlineButton,
  PrimaryButton,
  processProfilePhotoFile,
  UserAvatar,
  type OfficeIdentity,
} from './ui/SiparUI.tsx';

interface UsersAdminViewProps {
  currentUser: AuthUser;
  officeIdentity?: OfficeIdentity;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

type ModalMode = 'create_account' | 'invite_google' | 'edit_user' | 'edit_invite';

const INVITE_APP_URL_STORAGE_KEY = 'arsip_manis_invite_app_url';

function isDevPreviewOrigin(url: string): boolean {
  return url.includes('://ais-dev-');
}

function toSharedPreviewUrl(url: string): string {
  return url.replace('://ais-dev-', '://ais-pre-');
}

function getDefaultInviteAppUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = (window.localStorage.getItem(INVITE_APP_URL_STORAGE_KEY) || '').trim();
    if (/^https?:\/\//i.test(saved) && !isDevPreviewOrigin(saved)) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage access errors
  }
  const origin = window.location.origin.replace(/\/+$/, '');
  return isDevPreviewOrigin(origin) ? toSharedPreviewUrl(origin) : origin;
}

export function UsersAdminView({
  currentUser,
  officeIdentity,
  onNotify,
}: UsersAdminViewProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<ModalMode>('create_account');
  const [editingUser, setEditingUser] = useState<AuthUser | null>(null);
  const [editingInvite, setEditingInvite] = useState<StaffInvite | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingOwnPassword, setSavingOwnPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Send Invite Email via Gmail confirmation modal state
  const [emailInviteTarget, setEmailInviteTarget] = useState<StaffInvite | null>(null);
  const [inviteAppUrl, setInviteAppUrl] = useState<string>(() => getDefaultInviteAppUrl());
  const [sendingInviteEmail, setSendingInviteEmail] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Delete User confirmation modal state
  const [deletingUser, setDeletingUser] = useState<AuthUser | null>(null);
  const [deletingUserBusy, setDeletingUserBusy] = useState(false);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin.replace(/\/+$/, '') : '';
  const isCurrentOriginDevPreview = isDevPreviewOrigin(currentOrigin);

  const [ownPasswordForm, setOwnPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [hasPasswordProvider, setHasPasswordProvider] = useState(() =>
    Boolean(auth.currentUser?.providerData.some((p) => p.providerId === 'password'))
  );
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    username: '',
    password: '',
    fullName: '',
    nip: '',
    jabatan: '',
    unitKerja: '',
    email: '',
    phone: '',
    photoUrl: null as string | null,
    roleCode: 'USER_PEMINJAM' as RoleCode,
    isActive: true,
  });

  const resolvedOfficeName =
    officeIdentity?.officeName &&
    !officeIdentity.officeName.toUpperCase().includes('CIAMIS') &&
    officeIdentity.officeName !== 'Instansi Pengelola Arsip'
      ? officeIdentity.officeName
      : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU';

  async function loadAll() {
    setLoading(true);
    try {
      const [uList, invList] = await Promise.all([listUsers(), listStaffInvites()]);
      setUsers(uList);
      setInvites(invList);
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memuat daftar pengguna.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function buildEmailPayload(inv: StaffInvite): StaffInviteEmailPayload {
    const resolvedAppUrl = (inviteAppUrl.trim() || getDefaultInviteAppUrl()).replace(
      /\/+$/,
      ''
    );
    return {
      recipientEmail: inv.email,
      fullName: inv.fullName,
      username: inv.username,
      nip: inv.nip,
      jabatan: inv.jabatan,
      unitKerja: inv.unitKerja,
      roleCode: inv.roleCode,
      officeName: resolvedOfficeName,
      senderName: currentUser.fullName,
      appUrl: resolvedAppUrl,
    };
  }

  function openCreateAccount() {
    setEditingUser(null);
    setEditingInvite(null);
    setModalMode('create_account');
    setShowPassword(false);
    setForm({
      username: '',
      password: '',
      fullName: '',
      nip: '',
      jabatan: '',
      unitKerja: '',
      email: '',
      phone: '',
      photoUrl: null,
      roleCode: 'USER_PEMINJAM',
      isActive: true,
    });
    setModalOpen(true);
  }

  function openCreateInvite() {
    setEditingUser(null);
    setEditingInvite(null);
    setModalMode('invite_google');
    setShowPassword(false);
    setForm({
      username: '',
      password: '',
      fullName: '',
      nip: '',
      jabatan: '',
      unitKerja: '',
      email: '',
      phone: '',
      photoUrl: null,
      roleCode: 'USER_PEMINJAM',
      isActive: true,
    });
    setModalOpen(true);
  }

  function openEditUser(u: AuthUser) {
    setEditingUser(u);
    setEditingInvite(null);
    setModalMode('edit_user');
    setShowPassword(false);
    setOwnPasswordForm({
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    });
    setHasPasswordProvider(
      Boolean(auth.currentUser?.providerData.some((p) => p.providerId === 'password'))
    );
    setForm({
      username: u.username,
      password: '',
      fullName: u.fullName,
      nip: u.nip,
      jabatan: u.jabatan,
      unitKerja: u.unitKerja,
      email: u.email || '',
      phone: u.phone || '',
      photoUrl: u.photoUrl || null,
      roleCode: u.roleCode,
      isActive: u.isActive ?? true,
    });
    setModalOpen(true);
  }

  function openEditInvite(inv: StaffInvite) {
    setEditingUser(null);
    setEditingInvite(inv);
    setModalMode('edit_invite');
    setShowPassword(false);
    setForm({
      username: inv.username,
      password: '',
      fullName: inv.fullName,
      nip: inv.nip,
      jabatan: inv.jabatan,
      unitKerja: inv.unitKerja,
      email: inv.email,
      phone: inv.phone || '',
      photoUrl: inv.photoUrl || null,
      roleCode: inv.roleCode,
      isActive: inv.isActive,
    });
    setModalOpen(true);
  }

  async function handleSelectUserPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const processed = await processProfilePhotoFile(file);
      setForm((prev) => ({ ...prev, photoUrl: processed }));
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memproses foto pegawai.');
    }
  }

  async function handleSaveOwnPassword() {
    if (!ownPasswordForm.newPassword || ownPasswordForm.newPassword.length < 8) {
      onNotify('error', 'Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (ownPasswordForm.newPassword !== ownPasswordForm.confirmPassword) {
      onNotify('error', 'Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setSavingOwnPassword(true);
    try {
      await changeOwnPassword(
        ownPasswordForm.currentPassword,
        ownPasswordForm.newPassword
      );
      setHasPasswordProvider(true);
      setOwnPasswordForm({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
      });
      onNotify(
        'success',
        'Kata sandi akun berhasil disimpan. Anda dapat login menggunakan Username, NIP, atau Email.'
      );
    } catch (err: unknown) {
      onNotify('error', formatFirebaseAuthError(err));
    } finally {
      setSavingOwnPassword(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (
      modalMode === 'edit_user' &&
      editingUser?.id === currentUser.id &&
      ownPasswordForm.newPassword
    ) {
      if (ownPasswordForm.newPassword.length < 8) {
        onNotify('error', 'Kata sandi baru minimal 8 karakter.');
        return;
      }
      if (ownPasswordForm.newPassword !== ownPasswordForm.confirmPassword) {
        onNotify('error', 'Konfirmasi kata sandi baru tidak cocok.');
        return;
      }
    }
    setSaving(true);
    try {
      if (modalMode === 'edit_user' && editingUser) {
        await updateUserByAdmin(currentUser, editingUser.id, {
          fullName: form.fullName.trim(),
          nip: form.nip.trim(),
          jabatan: form.jabatan.trim(),
          unitKerja: form.unitKerja.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          photoUrl: form.photoUrl,
          roleCode: form.roleCode,
          isActive: form.isActive,
        });
        if (editingUser.id === currentUser.id && ownPasswordForm.newPassword) {
          await changeOwnPassword(
            ownPasswordForm.currentPassword,
            ownPasswordForm.newPassword
          );
          setHasPasswordProvider(true);
          setOwnPasswordForm({
            currentPassword: '',
            newPassword: '',
            confirmPassword: '',
          });
        }
        onNotify('success', `Data pengguna ${form.fullName} berhasil diperbarui.`);
        setModalOpen(false);
        loadAll();
      } else if (modalMode === 'create_account') {
        const created = await createUserWithPasswordByAdmin(currentUser, {
          username: form.username.trim(),
          password: form.password,
          fullName: form.fullName.trim(),
          nip: form.nip.trim(),
          jabatan: form.jabatan.trim(),
          unitKerja: form.unitKerja.trim(),
          email: form.email.trim() || undefined,
          phone: form.phone.trim() || null,
          photoUrl: form.photoUrl,
          roleCode: form.roleCode,
          isActive: form.isActive,
        });
        onNotify(
          'success',
          `Akun ${created.fullName} (@${created.username}) berhasil dibuat dan siap digunakan untuk login.`
        );
        setModalOpen(false);
        loadAll();
      } else {
        const savedInvite = await saveStaffInvite(currentUser, {
          email: form.email.trim(),
          username: form.username.trim(),
          fullName: form.fullName.trim(),
          nip: form.nip.trim(),
          jabatan: form.jabatan.trim(),
          unitKerja: form.unitKerja.trim(),
          phone: form.phone.trim() || null,
          photoUrl: form.photoUrl,
          roleCode: form.roleCode,
          isActive: form.isActive,
        });
        onNotify(
          'success',
          editingInvite
            ? `Prapendaftaran ${form.fullName} berhasil diperbarui.`
            : `Akses Google untuk ${form.fullName} (${form.email}) didaftarkan. Konfirmasi pengiriman email undangan di bawah.`
        );
        setModalOpen(false);
        await loadAll();
        if (!editingInvite) {
          setCopiedInvite(false);
          setInviteAppUrl(getDefaultInviteAppUrl());
          setEmailInviteTarget(savedInvite);
        }
      }
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menyimpan data pengguna.');
    } finally {
      setSaving(false);
    }
  }

  function handleInviteUrlChange(value: string) {
    setInviteAppUrl(value);
    const normalized = value.trim().replace(/\/+$/, '');
    try {
      if (/^https?:\/\//i.test(normalized) && !isDevPreviewOrigin(normalized)) {
        window.localStorage.setItem(INVITE_APP_URL_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage write errors
    }
  }

  async function handleConfirmSendInviteEmail() {
    if (!emailInviteTarget) return;
    const normalizedUrl = inviteAppUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(normalizedUrl)) {
      onNotify(
        'error',
        'Tautan aplikasi tujuan harus berupa URL lengkap yang diawali https:// atau http://'
      );
      return;
    }
    if (isDevPreviewOrigin(normalizedUrl)) {
      onNotify(
        'error',
        'URL Preview Pengembangan (ais-dev-) hanya bisa diakses oleh pemilik proyek dan akan menyebabkan Error 403 bagi pegawai. Gunakan URL Share (ais-pre-) atau URL Production.'
      );
      return;
    }
    setSendingInviteEmail(true);
    try {
      const payload = buildEmailPayload(emailInviteTarget);
      const result = await sendStaffInviteEmailViaGmail(payload);
      await recordInviteEmailSentAudit(
        currentUser,
        emailInviteTarget,
        result.messageId
      ).catch(() => {});
      onNotify(
        'success',
        `Email undangan akses Google berhasil dikirim ke ${emailInviteTarget.email} melalui Gmail.`
      );
      setEmailInviteTarget(null);
    } catch (err: unknown) {
      onNotify('error', formatFirebaseAuthError(err));
    } finally {
      setSendingInviteEmail(false);
    }
  }

  async function handleCopyInviteText(inv: StaffInvite) {
    const normalizedUrl = inviteAppUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(normalizedUrl)) {
      onNotify(
        'error',
        'Tautan aplikasi tujuan harus berupa URL lengkap yang diawali https:// atau http://'
      );
      return;
    }
    try {
      const text = buildInviteShareText(buildEmailPayload(inv));
      await navigator.clipboard.writeText(text);
      setCopiedInvite(true);
      onNotify('success', `Teks dan tautan undangan untuk ${inv.email} disalin.`);
      setTimeout(() => setCopiedInvite(false), 2500);
    } catch {
      onNotify('error', 'Gagal menyalin teks undangan ke clipboard.');
    }
  }

  async function toggleActive(u: AuthUser) {
    try {
      await updateUserByAdmin(currentUser, u.id, { isActive: !u.isActive });
      onNotify(
        'success',
        `Akun ${u.fullName} berhasil ${u.isActive ? 'dinonaktifkan' : 'diaktifkan'}.`
      );
      loadAll();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengubah status akun.');
    }
  }

  async function handleConfirmDeleteUser() {
    if (!deletingUser) return;
    setDeletingUserBusy(true);
    try {
      await deleteUserByAdmin(currentUser, deletingUser.id);
      onNotify(
        'success',
        `Akun pengguna ${deletingUser.fullName} (@${deletingUser.username}) telah dihapus permanen.`
      );
      setDeletingUser(null);
      loadAll();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus pengguna.');
    } finally {
      setDeletingUserBusy(false);
    }
  }

  async function handleRemoveInvite(inv: StaffInvite) {
    try {
      await deleteStaffInvite(currentUser, inv.id);
      onNotify('success', `Prapendaftaran ${inv.email} telah dihapus.`);
      loadAll();
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus prapendaftaran.');
    }
  }

  const registeredEmails = new Set(
    users.map((u) => (u.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const pendingInvites = invites.filter(
    (inv) => !registeredEmails.has(inv.email.trim().toLowerCase())
  );

  const modalTitle =
    modalMode === 'edit_user' && editingUser
      ? `Edit Pengguna: ${editingUser.fullName}`
      : modalMode === 'edit_invite' && editingInvite
        ? `Edit Prapendaftaran: ${editingInvite.email}`
        : modalMode === 'invite_google'
          ? 'Undang Akses Pegawai (Google)'
          : 'Buat Akun Pengguna (Username & Kata Sandi)';

  const isEditingSelf =
    modalMode === 'edit_user' && editingUser?.id === currentUser.id;

  return (
    <div className="space-y-4">
      <div className="sipar-neu-card px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[11px] bg-[#E5EFF6] text-[#2B4358] border border-[#CBE0EE] flex items-center justify-center sipar-neu-icon shrink-0">
            <UserCheck className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-[16px] font-bold text-[#2B4358]">
              Manajemen Pengguna & Hak Akses
            </h2>
            <p className="text-[12px] text-[#77858D] mt-0.5">
              Buat akun Username & kata sandi untuk pegawai, atau daftarkan undangan login Google dan kirimkan langsung via Gmail.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <OutlineButton type="button" onClick={openCreateInvite}>
            <MailCheck className="w-3.5 h-3.5 text-[#3B8290]" />
            Undang Akses Google
          </OutlineButton>
          <PrimaryButton type="button" onClick={openCreateAccount}>
            <Plus className="w-3.5 h-3.5" />
            Buat Akun (User & Sandi)
          </PrimaryButton>
        </div>
      </div>

      {/* Active Registered Users Table */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-bold text-[#2B4358]">
            Pegawai Terdaftar
          </h3>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-[7px] bg-[#E5EFF6] border border-[#CBE0EE] text-[11.5px] font-bold text-[#2B4358] tabular-nums">
            {users.length} akun
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                <th className="py-3 px-4">Nama Lengkap</th>
                <th className="py-3 px-4">Username / NIP / Email</th>
                <th className="py-3 px-4">Jabatan & Unit Kerja</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Status Akun</th>
                <th className="py-3 px-4">Login Terakhir</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E8] bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#77858D]">
                    Memuat daftar pegawai...
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const hasExternalEmail =
                    Boolean(u.email) && !String(u.email).endsWith('@arsipmanis.local');
                  const isBootstrappedPrimaryAdmin =
                    (u.email || '').trim().toLowerCase() ===
                    BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
                  const canDelete =
                    u.id !== currentUser.id && !isBootstrappedPrimaryAdmin;

                  return (
                    <tr key={u.id} className="hover:bg-[#F3F6F6]/70 transition-colors">
                      <td className="py-3 px-4 font-bold text-[#2B4358]">
                        <div className="flex items-center gap-3">
                          <UserAvatar
                            fullName={u.fullName}
                            photoUrl={u.photoUrl}
                            className="w-9 h-9 text-[11.5px] bg-[#2B4358] text-white"
                          />
                          <div>
                            <span>{u.fullName}</span>
                            {u.isDemo && (
                              <span className="inline-block ml-1.5 px-2 py-0.5 rounded-[6px] bg-[#F5EFE3] border border-[#E7DAC0] text-[#7A5416] text-[10.5px] font-bold">
                                Data Demo
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <div className="text-[#2B4358] font-bold">@{u.username}</div>
                        <div className="text-[11.5px] text-[#77858D]">
                          NIP {u.nip}
                          {hasExternalEmail ? ` · ${u.email}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#344454]">
                        <div>{u.jabatan}</div>
                        <div className="text-[11.5px] text-[#77858D]">{u.unitKerja}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-[6px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] font-bold text-[11px]">
                          <RoleLabel roleCode={u.roleCode} />
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {u.isActive ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[6px] bg-[#E4F1ED] border border-[#C7E0D8] text-[#286879] font-bold text-[11px]">
                            <CheckCircle2 className="w-3 h-3" />
                            Aktif
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[6px] bg-[#F3F6F6] border border-[#E1E8E8] text-[#77858D] font-bold text-[11px]">
                            <UserX className="w-3 h-3" />
                            Nonaktif
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 tabular-nums text-[#77858D]">
                        {formatDateTimeId(u.lastLoginAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#3B8290] hover:text-white hover:border-[#3B8290] cursor-pointer transition-colors"
                            title="Edit Pengguna"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => toggleActive(u)}
                              className={`px-2.5 py-1.5 rounded-[8px] border text-[11.5px] font-bold cursor-pointer transition-colors ${
                                u.isActive
                                  ? 'border-[#E7DAC0] bg-white text-[#7A5416] hover:bg-[#F5EFE3]'
                                  : 'border-[#C7E0D8] bg-white text-[#286879] hover:bg-[#E4F1ED]'
                              }`}
                            >
                              {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeletingUser(u)}
                              className="p-1.5 rounded-[8px] border border-[#EACFC3] bg-white text-[#9A342B] hover:bg-[#F6E9E3] cursor-pointer transition-colors"
                              title="Hapus Pengguna Permanen"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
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
      </div>

      {/* Pending Staff Invites Table */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-[#E1E8E8] flex items-center justify-between gap-2">
          <div className="text-[15px] font-bold text-[#2B4358] flex items-center gap-2">
            <MailCheck className="w-4 h-4 text-[#3B8290]" />
            Prapendaftaran Akses Google
          </div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-[7px] bg-[#E4F1ED] border border-[#C7E0D8] text-[11.5px] font-bold text-[#286879] tabular-nums">
            Menunggu Login Pertama: {pendingInvites.length}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-[#E1E8E8] bg-[#F3F6F6]/85 text-[11.5px] font-bold text-[#344454]">
                <th className="py-3 px-4">Nama Lengkap</th>
                <th className="py-3 px-4">Email Google / NIP</th>
                <th className="py-3 px-4">Jabatan & Unit Kerja</th>
                <th className="py-3 px-4">Role Ditetapkan</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E8] bg-white">
              {pendingInvites.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#77858D]">
                    Tidak ada undangan pegawai yang menunggu aktivasi login pertama.
                  </td>
                </tr>
              ) : (
                pendingInvites.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#F3F6F6]/70 transition-colors">
                    <td className="py-3 px-4 font-bold text-[#2B4358]">{inv.fullName}</td>
                    <td className="py-3 px-4 tabular-nums">
                      <div className="text-[#3B8290] font-bold">{inv.email}</div>
                      <div className="text-[11.5px] text-[#77858D]">NIP {inv.nip}</div>
                    </td>
                    <td className="py-3 px-4 text-[#344454]">
                      <div>{inv.jabatan}</div>
                      <div className="text-[11.5px] text-[#77858D]">{inv.unitKerja}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-[6px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] font-bold text-[11px]">
                        <RoleLabel roleCode={inv.roleCode} />
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCopiedInvite(false);
                            setInviteAppUrl(getDefaultInviteAppUrl());
                            setEmailInviteTarget(inv);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] border border-[#C7E0D8] bg-[#E4F1ED] text-[#286879] hover:bg-[#3B8290] hover:text-white hover:border-[#3B8290] text-[11.5px] font-bold cursor-pointer transition-colors"
                          title="Kirim Email Undangan via Gmail"
                        >
                          <Send className="w-3 h-3" />
                          Kirim Email
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditInvite(inv)}
                          className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#3B8290] hover:bg-[#3B8290] hover:text-white hover:border-[#3B8290] cursor-pointer transition-colors"
                          title="Edit Prapendaftaran"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveInvite(inv)}
                          className="p-1.5 rounded-[8px] border border-[#EACFC3] bg-white text-[#9A342B] hover:bg-[#F6E9E3] cursor-pointer transition-colors"
                          title="Hapus Prapendaftaran"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit User or Staff Invite Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4 overflow-y-auto">
          <div className="sipar-modal-surface max-w-lg w-full overflow-hidden my-auto">
            <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#75AFAF]" />
                {modalTitle}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-[8px] text-[#E1E8E8] hover:text-white hover:bg-[#354F67] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 space-y-3.5 text-[12.5px]">
              {(modalMode === 'invite_google' || modalMode === 'edit_invite') && (
                <div className="p-3 rounded-[10px] bg-[#E4F1ED] border border-[#C7E0D8] text-[12px] text-[#286879] leading-relaxed">
                  Setelah prapendaftaran disimpan, Anda dapat langsung mengirim <strong>email undangan resmi melalui Gmail</strong> ke alamat email pegawai agar mereka menerima tautan masuk.
                </div>
              )}

              <div className="flex items-center justify-between gap-3 p-3.5 rounded-[12px] bg-[#F3F6F6] border border-[#E1E8E8]">
                <div className="flex items-center gap-3">
                  <UserAvatar
                    fullName={form.fullName || form.username || form.email || 'Pegawai'}
                    photoUrl={form.photoUrl}
                    className="w-11 h-11 text-xs bg-[#2B4358] text-white"
                  />
                  <div>
                    <div className="font-bold text-[#2B4358]">Foto Profil Pegawai</div>
                    <div className="text-[11.5px] text-[#77858D]">
                      JPG, PNG, atau WebP (opsional)
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleSelectUserPhoto}
                    className="hidden"
                  />
                  <OutlineButton
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-2.5 py-1.5"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#3B8290]" />
                    {form.photoUrl ? 'Ganti' : 'Pilih Foto'}
                  </OutlineButton>
                  {form.photoUrl && (
                    <OutlineButton
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, photoUrl: null }))}
                      className="px-2.5 py-1.5 text-[#9A342B] border-[#EACFC3] hover:bg-[#F6E9E3]"
                      title="Hapus Foto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </OutlineButton>
                  )}
                </div>
              </div>

              {modalMode === 'create_account' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                      Username *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={60}
                      value={form.username}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          username: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''),
                        })
                      }
                      placeholder="budi.santoso"
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                      Kata Sandi Awal *
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                        placeholder="Minimal 8 karakter"
                        className="sipar-input pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#77858D] hover:text-[#2B4358] cursor-pointer"
                        aria-label="Tampilkan kata sandi"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                    {modalMode === 'invite_google' || modalMode === 'edit_invite'
                      ? 'Email Google Pegawai *'
                      : 'Email (Opsional)'}
                  </label>
                  <input
                    type="email"
                    required={modalMode === 'invite_google' || modalMode === 'edit_invite'}
                    disabled={modalMode === 'edit_invite'}
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder={
                      modalMode === 'create_account'
                        ? 'Opsional (email kontak / login)'
                        : 'pegawai@gmail.com'
                    }
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">NIP *</label>
                  <input
                    type="text"
                    required
                    minLength={1}
                    maxLength={40}
                    value={form.nip}
                    onChange={(e) => setForm({ ...form, nip: e.target.value })}
                    className="sipar-input tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                  Nama Lengkap *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="sipar-input"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                    Jabatan *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={100}
                    value={form.jabatan}
                    onChange={(e) => setForm({ ...form, jabatan: e.target.value })}
                    className="sipar-input"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                    Unit Kerja *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={form.unitKerja}
                    onChange={(e) => setForm({ ...form, unitKerja: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                    Role Hak Akses *
                  </label>
                  <select
                    value={form.roleCode}
                    onChange={(e) => setForm({ ...form, roleCode: e.target.value as RoleCode })}
                    className="sipar-input"
                  >
                    <option value="ADMIN_KANTOR">Admin Kantor</option>
                    <option value="PETUGAS_ARSIP">Petugas Arsip</option>
                    <option value="USER_PEMINJAM">User Peminjam</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                    No. Telepon
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="sipar-input"
                  />
                </div>
              </div>

              {modalMode === 'edit_user' && isEditingSelf && (
                <div className="p-4 rounded-[12px] bg-[#E5EFF6]/55 border border-[#CBE0EE] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-[#2B4358] flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-[#3B8290]" />
                        {hasPasswordProvider
                          ? 'Ubah Kata Sandi Akun Ini'
                          : 'Atur Kata Sandi Login (Username / NIP)'}
                      </div>
                      <div className="text-[11.5px] text-[#77858D] mt-0.5">
                        Username: <strong className="text-[#2B4358]">@{editingUser?.username}</strong>
                        {!hasPasswordProvider &&
                          ' · Tambahkan kata sandi agar dapat masuk tanpa akun Google.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="text-[11.5px] font-bold text-[#77858D] hover:text-[#2B4358] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {showPassword ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          Sembunyikan
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          Tampilkan
                        </>
                      )}
                    </button>
                  </div>

                  {hasPasswordProvider && (
                    <div>
                      <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                        Kata Sandi Saat Ini
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={ownPasswordForm.currentPassword}
                        onChange={(e) =>
                          setOwnPasswordForm({
                            ...ownPasswordForm,
                            currentPassword: e.target.value,
                          })
                        }
                        placeholder="Wajib diisi jika mengganti kata sandi"
                        className="sipar-input"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                        Kata Sandi Baru
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        minLength={8}
                        value={ownPasswordForm.newPassword}
                        onChange={(e) =>
                          setOwnPasswordForm({
                            ...ownPasswordForm,
                            newPassword: e.target.value,
                          })
                        }
                        placeholder="Minimal 8 karakter"
                        className="sipar-input"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                        Konfirmasi Kata Sandi
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        minLength={8}
                        value={ownPasswordForm.confirmPassword}
                        onChange={(e) =>
                          setOwnPasswordForm({
                            ...ownPasswordForm,
                            confirmPassword: e.target.value,
                          })
                        }
                        placeholder="Ulangi kata sandi baru"
                        className="sipar-input"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <OutlineButton
                      type="button"
                      disabled={savingOwnPassword || !ownPasswordForm.newPassword}
                      onClick={handleSaveOwnPassword}
                      className="px-3 py-1.5"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-[#3B8290]" />
                      {savingOwnPassword ? 'Menyimpan Sandi...' : 'Simpan Kata Sandi'}
                    </OutlineButton>
                  </div>
                </div>
              )}

              {modalMode === 'edit_user' && !isEditingSelf && (
                <div className="p-3.5 rounded-[10px] bg-[#F3F6F6] border border-[#E1E8E8] text-[11.5px] text-[#77858D]">
                  <div className="font-bold text-[#2B4358]">
                    Pengaturan Kata Sandi (@{editingUser?.username})
                  </div>
                  <p className="mt-0.5 leading-relaxed">
                    Pemilik akun dapat mengatur atau mengubah kata sandinya secara langsung melalui menu{' '}
                    <strong className="text-[#2B4358]">Pengaturan &amp; Akun → Profil Akun</strong>{' '}
                    setelah masuk ke sistem.
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E1E8E8]">
                <OutlineButton type="button" onClick={() => setModalOpen(false)}>
                  Batal
                </OutlineButton>
                <PrimaryButton type="submit" disabled={saving}>
                  {saving
                    ? 'Menyimpan...'
                    : modalMode === 'edit_user'
                      ? 'Simpan Perubahan'
                      : modalMode === 'create_account'
                        ? 'Buat Akun Pegawai'
                        : modalMode === 'edit_invite'
                          ? 'Simpan Prapendaftaran'
                          : 'Simpan & Lanjut Kirim Email'}
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Send Staff Invite Email via Gmail */}
      {emailInviteTarget && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4 overflow-y-auto">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden my-auto">
            <div className="px-5 py-3.5 bg-[#2B4358] text-white flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-white flex items-center gap-2">
                <Send className="w-4 h-4 text-[#75AFAF]" />
                Kirim Email Undangan via Gmail
              </h3>
              <button
                type="button"
                disabled={sendingInviteEmail}
                onClick={() => setEmailInviteTarget(null)}
                className="p-1.5 rounded-[8px] text-[#E1E8E8] hover:text-white hover:bg-[#354F67] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-[12.5px]">
              <div className="p-3.5 rounded-[12px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] leading-relaxed">
                Sistem akan mengirim email undangan resmi atas nama akun Gmail Anda ke alamat di bawah ini. Penerima cukup mengklik tautan di email lalu memilih <strong>Masuk dengan Google</strong>.
              </div>

              {(isCurrentOriginDevPreview || isDevPreviewOrigin(inviteAppUrl)) && (
                <div className="p-3.5 rounded-[12px] bg-[#F5EFE3] border border-[#E7DAC0] text-[#7A5416] text-[12px] leading-relaxed">
                  <strong>Catatan Akses Link (Hindari Error 403):</strong> URL preview pengembangan (<code className="font-mono text-[11px]">ais-dev-...</code>) terkunci hanya untuk pemilik proyek. Gunakan URL <strong>Share</strong> (<code className="font-mono text-[11px]">ais-pre-...</code> setelah mengaktifkan tombol <strong>Share</strong>) atau ganti dengan <strong>URL Production</strong> hasil <strong>Publish</strong>.
                </div>
              )}

              <div className="p-3.5 rounded-[12px] bg-[#F3F6F6] border border-[#E1E8E8] space-y-1.5 text-[12px]">
                <div className="flex justify-between gap-3">
                  <span className="text-[#77858D]">Penerima:</span>
                  <span className="font-bold text-[#2B4358] text-right">
                    {emailInviteTarget.fullName}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#77858D]">Email Google:</span>
                  <span className="font-bold text-[#3B8290] text-right tabular-nums">
                    {emailInviteTarget.email}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#77858D]">NIP / Username:</span>
                  <span className="font-bold text-[#344454] text-right tabular-nums">
                    {emailInviteTarget.nip} · @{emailInviteTarget.username}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[#77858D]">Role Hak Akses:</span>
                  <span className="font-bold text-[#286879] text-right">
                    <RoleLabel roleCode={emailInviteTarget.roleCode} />
                  </span>
                </div>
                <div className="pt-2 border-t border-[#E1E8E8] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="invite-app-url-input"
                      className="text-[#344454] font-bold text-[11.5px]"
                    >
                      Tautan Aplikasi Tujuan (URL Share / Production)
                    </label>
                    {isCurrentOriginDevPreview && (
                      <button
                        type="button"
                        onClick={() => handleInviteUrlChange(toSharedPreviewUrl(currentOrigin))}
                        className="text-[11px] font-bold text-[#3B8290] hover:underline cursor-pointer"
                      >
                        Pakai URL Share
                      </button>
                    )}
                  </div>
                  <input
                    id="invite-app-url-input"
                    type="url"
                    value={inviteAppUrl}
                    onChange={(e) => handleInviteUrlChange(e.target.value)}
                    placeholder="https://..."
                    className="sipar-input text-[11.5px]"
                  />
                  {isDevPreviewOrigin(inviteAppUrl) && (
                    <div className="text-[11px] font-bold text-[#9A342B]">
                      Peringatan: tautan masih memakai URL ais-dev- dan akan menghasilkan Error 403 untuk pegawai lain.
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton
                  type="button"
                  disabled={sendingInviteEmail}
                  onClick={() => handleCopyInviteText(emailInviteTarget)}
                >
                  {copiedInvite ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#286879]" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#3B8290]" />
                      Salin Undangan
                    </>
                  )}
                </OutlineButton>

                <div className="flex items-center gap-2 ml-auto">
                  <OutlineButton
                    type="button"
                    disabled={sendingInviteEmail}
                    onClick={() => setEmailInviteTarget(null)}
                  >
                    Tutup
                  </OutlineButton>
                  <PrimaryButton
                    type="button"
                    disabled={sendingInviteEmail}
                    onClick={handleConfirmSendInviteEmail}
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingInviteEmail ? 'Mengirim...' : 'Kirim Email Sekarang'}
                  </PrimaryButton>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Permanent Delete User */}
      {deletingUser && (
        <div className="fixed inset-0 z-50 sipar-modal-backdrop flex items-center justify-center p-4 overflow-y-auto">
          <div className="sipar-modal-surface max-w-md w-full overflow-hidden my-auto">
            <div className="px-5 py-3.5 bg-[#9A342B] text-white flex items-center justify-between">
              <h3 className="text-[14.5px] font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Hapus Pengguna Permanen
              </h3>
              <button
                type="button"
                disabled={deletingUserBusy}
                onClick={() => setDeletingUser(null)}
                className="p-1.5 rounded-[8px] text-white/80 hover:text-white hover:bg-black/15 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-[12.5px]">
              <div className="p-3.5 rounded-[12px] bg-[#F6E9E3] border border-[#EACFC3] text-[#9A342B] leading-relaxed">
                <strong>Perhatian:</strong> Penghapusan akun bersifat permanen. Pegawai ini tidak lagi dapat masuk ke aplikasi ARSIP MANIS, sementara riwayat peminjaman dan Audit Trail terdahulu tetap dipertahankan.
              </div>

              <div className="p-3.5 rounded-[12px] bg-[#F3F6F6] border border-[#E1E8E8] flex items-center gap-3">
                <UserAvatar
                  fullName={deletingUser.fullName}
                  photoUrl={deletingUser.photoUrl}
                  className="w-11 h-11 text-xs bg-[#2B4358] text-white"
                />
                <div className="min-w-0">
                  <div className="font-bold text-[#2B4358] truncate">
                    {deletingUser.fullName}
                  </div>
                  <div className="text-[11.5px] text-[#77858D] tabular-nums truncate">
                    @{deletingUser.username} · NIP {deletingUser.nip}
                  </div>
                  <div className="text-[11px] text-[#3B8290] mt-0.5 font-bold">
                    <RoleLabel roleCode={deletingUser.roleCode} />
                    {deletingUser.email &&
                    !deletingUser.email.endsWith('@arsipmanis.local')
                      ? ` · ${deletingUser.email}`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E8E8]">
                <OutlineButton
                  type="button"
                  disabled={deletingUserBusy}
                  onClick={() => setDeletingUser(null)}
                >
                  Batal
                </OutlineButton>
                <button
                  type="button"
                  disabled={deletingUserBusy}
                  onClick={handleConfirmDeleteUser}
                  className="px-3.5 py-2 rounded-[9px] bg-[#9A342B] hover:bg-[#7F2820] text-white text-[12.5px] font-bold sipar-neu-btn inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingUserBusy ? 'Menghapus...' : 'Ya, Hapus Pengguna'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
