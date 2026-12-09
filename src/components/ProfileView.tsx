import React, { useRef, useState } from 'react';
import { Camera, Eye, EyeOff, KeyRound, Trash2 } from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import {
  changeOwnPassword,
  formatFirebaseAuthError,
  updateOwnProfile,
} from '../lib/firestoreService.ts';
import type { AuthUser } from '../types/sipar.ts';
import { RoleLabel } from './StatusText.tsx';
import {
  OutlineButton,
  PrimaryButton,
  processProfilePhotoFile,
  UserAvatar,
} from './ui/SiparUI.tsx';

interface ProfileViewProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function ProfileView({ user, onUserUpdated, onNotify }: ProfileViewProps) {
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [photoUrl, setPhotoUrl] = useState<string | null>(user.photoUrl || null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [hasPasswordProvider, setHasPasswordProvider] = useState(() =>
    Boolean(auth.currentUser?.providerData.some((p) => p.providerId === 'password'))
  );

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingPhoto(true);
    try {
      const processed = await processProfilePhotoFile(file);
      const updated = await updateOwnProfile(user.id, { photoUrl: processed });
      setPhotoUrl(updated.photoUrl ?? processed);
      onUserUpdated(updated);
      onNotify('success', 'Foto profil pegawai berhasil diperbarui.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal mengunggah foto profil.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleRemovePhoto() {
    setUploadingPhoto(true);
    try {
      const updated = await updateOwnProfile(user.id, { photoUrl: null });
      setPhotoUrl(null);
      onUserUpdated(updated);
      onNotify('success', 'Foto profil telah dihapus.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal menghapus foto profil.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await updateOwnProfile(user.id, {
        email: email.trim(),
        phone: phone.trim() || null,
        photoUrl,
      });
      onUserUpdated(updated);
      onNotify('success', 'Informasi profil akun berhasil diperbarui.');
    } catch (err: any) {
      onNotify('error', err.message || 'Gagal memperbarui profil.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      onNotify('error', 'Konfirmasi kata sandi baru tidak cocok.');
      return;
    }
    setSavingPassword(true);
    try {
      const wasExisting = hasPasswordProvider;
      await changeOwnPassword(currentPassword, newPassword);
      setHasPasswordProvider(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify(
        'success',
        wasExisting
          ? 'Kata sandi akun berhasil diperbarui.'
          : 'Kata sandi login berhasil dibuat. Anda sekarang dapat masuk menggunakan Username atau NIP.'
      );
    } catch (err: unknown) {
      onNotify('error', formatFirebaseAuthError(err));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-4">
      <div className="sipar-neu-card overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-white to-[#F3F6F6]/70 border-b border-[#E1E8E8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <UserAvatar
              fullName={user.fullName}
              photoUrl={photoUrl}
              className="w-14 h-14 text-base bg-[#2B4358] text-white border border-[#E1E8E8] sipar-neu-icon"
            />
            <div>
              <h2 className="text-[16px] font-bold text-[#2B4358]">
                Profil Pegawai
              </h2>
              <p className="text-[12px] text-[#77858D] mt-0.5">
                Identitas kepegawaian (NIP, Jabatan, Unit Kerja, Role) dikelola oleh Admin Kantor.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoSelected}
              className="hidden"
            />
            <OutlineButton
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera className="w-3.5 h-3.5 text-[#3B8290]" />
              {uploadingPhoto ? 'Mengunggah...' : photoUrl ? 'Ganti Foto' : 'Unggah Foto'}
            </OutlineButton>
            {photoUrl && (
              <OutlineButton
                type="button"
                disabled={uploadingPhoto}
                onClick={handleRemovePhoto}
                title="Hapus Foto"
                className="text-[#9A342B] border-[#EACFC3] hover:bg-[#F6E9E3] px-2.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </OutlineButton>
            )}
          </div>
        </div>

        <div className="p-5 space-y-5 bg-white">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5 pb-4 text-[12.5px] border-b border-[#E1E8E8]">
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">Nama Lengkap</dt>
              <dd className="font-bold text-[#2B4358] mt-0.5">{user.fullName}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">NIP</dt>
              <dd className="tabular-nums font-bold text-[#3B8290] mt-0.5">{user.nip}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">Jabatan</dt>
              <dd className="text-[#344454] mt-0.5">{user.jabatan}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">Unit Kerja</dt>
              <dd className="text-[#344454] mt-0.5">{user.unitKerja}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">Akun / Username</dt>
              <dd className="tabular-nums font-medium text-[#344454] mt-0.5">@{user.username}</dd>
            </div>
            <div>
              <dt className="text-[11.5px] font-bold text-[#77858D]">Hak Akses</dt>
              <dd className="mt-1">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-[6px] bg-[#E5EFF6] border border-[#CBE0EE] text-[#2B4358] font-bold text-[11px]">
                  <RoleLabel roleCode={user.roleCode} />
                </span>
              </dd>
            </div>
          </dl>

          <form onSubmit={handleSubmit} className="space-y-4 text-[12.5px]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5">
              <div>
                <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                  Email Kontak *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="sipar-input"
                />
              </div>
              <div>
                <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                  Nomor Telepon / WA
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="sipar-input"
                />
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[#E1E8E8]">
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? 'Menyimpan...' : 'Simpan Perubahan Profil'}
              </PrimaryButton>
            </div>
          </form>
        </div>
      </div>

      {/* Password Management Card */}
      <div className="sipar-card overflow-hidden">
        <div className="px-5 py-4 bg-white border-b border-[#E1E8E8] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[11px] bg-[#E4F1ED] text-[#286879] border border-[#C7E0D8] flex items-center justify-center sipar-neu-icon shrink-0">
              <KeyRound className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-[15.5px] font-bold text-[#2B4358]">
                {hasPasswordProvider
                  ? 'Ubah Kata Sandi'
                  : 'Buat Kata Sandi Login (Username / NIP)'}
              </h3>
              <p className="text-[12px] text-[#77858D] mt-0.5">
                {hasPasswordProvider
                  ? 'Perbarui kata sandi akun Anda secara berkala untuk menjaga keamanan akses arsip.'
                  : `Tambahkan kata sandi agar Anda dapat masuk memakai Username (@${user.username})${user.nip && user.nip !== '-' ? ` atau NIP (${user.nip})` : ''} selain tombol Google.`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowPasswords((s) => !s)}
            className="text-[12px] font-bold text-[#77858D] hover:text-[#2B4358] inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            {showPasswords ? (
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

        <form onSubmit={handlePasswordSubmit} className="p-5 space-y-4 text-[12.5px]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5">
            {hasPasswordProvider && (
              <div className="sm:col-span-2">
                <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                  Kata Sandi Saat Ini *
                </label>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Masukkan kata sandi saat ini"
                  className="sipar-input"
                />
              </div>
            )}
            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Kata Sandi Baru *
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimal 8 karakter"
                className="sipar-input"
              />
            </div>
            <div>
              <label className="block text-[12px] font-bold text-[#344454] mb-1.5">
                Konfirmasi Kata Sandi Baru *
              </label>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi kata sandi baru"
                className="sipar-input"
              />
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-[#E1E8E8]">
            <PrimaryButton type="submit" disabled={savingPassword}>
              {savingPassword
                ? 'Menyimpan...'
                : hasPasswordProvider
                  ? 'Perbarui Kata Sandi'
                  : 'Simpan Kata Sandi'}
            </PrimaryButton>
          </div>
        </form>
      </div>
    </div>
  );
}
