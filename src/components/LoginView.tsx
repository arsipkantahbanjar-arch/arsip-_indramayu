import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase.ts';
import {
  formatFirebaseAuthError,
  loginWithPassword,
  registerBorrowerWithPassword,
  resolveOrCreateGoogleUser,
  verifyDocumentToken,
} from '../lib/firestoreService.ts';
import type { AuthUser, DocumentVerificationResult } from '../types/sipar.ts';
import {
  OutlineButton,
  PrimaryButton,
  SiparLogo,
  type OfficeIdentity,
} from './ui/SiparUI.tsx';

interface LoginViewProps {
  onLoginSuccess: (user: AuthUser) => void;
  verifyToken?: string | null;
  onExitVerify?: () => void;
  officeIdentity: OfficeIdentity;
}

type AuthScreenMode = 'login' | 'register' | 'forgot';

export function LoginView({
  onLoginSuccess,
  verifyToken,
  onExitVerify,
  officeIdentity,
}: LoginViewProps) {
  const [mode, setMode] = useState<AuthScreenMode>('login');
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Username / NIP / Email + Password login state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Self-registration state (USER_PEMINJAM)
  const [regAccountForm, setRegAccountForm] = useState({
    username: '',
    password: '',
    confirmPassword: '',
    fullName: '',
    nip: '',
    jabatan: '',
    unitKerja: '',
    email: '',
    phone: '',
  });
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Onboarding state for first-time Google user without an invite
  const [pendingReg, setPendingReg] = useState<{
    email: string;
    displayName: string;
  } | null>(null);
  const [regForm, setRegForm] = useState({
    fullName: '',
    nip: '',
    jabatan: '',
    unitKerja: '',
    phone: '',
  });

  // QR Verification state
  const [verifyData, setVerifyData] = useState<DocumentVerificationResult | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);

  useEffect(() => {
    if (verifyToken) {
      setVerifyLoading(true);
      verifyDocumentToken(verifyToken)
        .then((d) => setVerifyData(d))
        .catch(() =>
          setVerifyData({ valid: false, error: 'Gagal menghubungi layanan verifikasi.' })
        )
        .finally(() => setVerifyLoading(false));
      return;
    }

    // Resume Google onboarding if user reloaded mid-registration
    if (auth.currentUser && auth.currentUser.emailVerified) {
      setSubmitting(true);
      resolveOrCreateGoogleUser(auth.currentUser)
        .then((res) => {
          if (res.status === 'OK') {
            onLoginSuccess(res.user);
          } else {
            setPendingReg({ email: res.email, displayName: res.displayName });
            setRegForm((prev) => ({
              ...prev,
              fullName: prev.fullName || res.displayName,
            }));
          }
        })
        .catch(async (err: unknown) => {
          setError(formatFirebaseAuthError(err));
          await signOut(auth).catch(() => {});
        })
        .finally(() => setSubmitting(false));
    }
  }, [verifyToken]);

  const displayOfficeName =
    officeIdentity.officeName &&
    !officeIdentity.officeName.toUpperCase().includes('CIAMIS') &&
    officeIdentity.officeName !== 'Instansi Pengelola Arsip'
      ? officeIdentity.officeName
      : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU';

  if (verifyToken) {
    return (
      <div className="min-h-screen bg-[#F3F6F6] flex flex-col justify-center items-center p-5">
        <div className="w-full max-w-lg sipar-modal-surface overflow-hidden">
          <div className="bg-[#2B4358] px-6 py-4 flex items-center gap-3.5 border-b-[3px] border-[#3B8290]">
            <div className="w-10 h-10 rounded-[10px] bg-gradient-to-br from-[#3B8290] to-[#286879] text-white flex items-center justify-center shrink-0 sipar-neu-btn">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] font-bold text-white">
                Verifikasi Berita Acara — ARSIP MANIS
              </h1>
              <p className="text-[11.5px] text-[#C6D5DF] truncate">
                {verifyData?.officeName || displayOfficeName}
              </p>
            </div>
          </div>

          <div className="p-6">
            {verifyLoading ? (
              <div className="py-10 text-center text-[13px] text-[#77858D]">
                Memverifikasi keaslian dokumen...
              </div>
            ) : verifyData?.valid ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-[10px] bg-[#E8EFE5] border border-[#CFE0C8] text-[#285A3A] font-bold text-[12.5px]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Dokumen Berita Acara Terdaftar dan Sah
                </div>
                <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
                  <div className="p-3 rounded-[10px] bg-[#F3F6F6] border border-[#E1E8E8]">
                    <dt className="text-[11px] text-[#77858D]">Nomor Berita Acara</dt>
                    <dd className="tabular-nums font-bold text-[#286879] mt-0.5">
                      {verifyData.documentNumber} (Rev. {verifyData.revisionNumber})
                    </dd>
                  </div>
                  <div className="p-3 rounded-[10px] bg-[#F3F6F6] border border-[#E1E8E8]">
                    <dt className="text-[11px] text-[#77858D]">Nomor Permohonan</dt>
                    <dd className="tabular-nums font-bold text-[#2B4358] mt-0.5">
                      {verifyData.requestNumber}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#77858D]">Nama Peminjam</dt>
                    <dd className="text-[#344454] font-bold mt-0.5">
                      {verifyData.borrowerName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#77858D]">Unit Kerja</dt>
                    <dd className="text-[#344454] mt-0.5">
                      {verifyData.borrowerUnitKerja}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#77858D]">Jumlah Arsip</dt>
                    <dd className="tabular-nums font-bold text-[#344454] mt-0.5">
                      {verifyData.itemCount} arsip
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-[#77858D]">Tanggal Terbit</dt>
                    <dd className="text-[#344454] mt-0.5 tabular-nums">
                      {verifyData.issuedAt
                        ? new Date(verifyData.issuedAt).toLocaleDateString('id-ID')
                        : '-'}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="p-4 rounded-[10px] bg-[#F6E9E3] border border-[#EACFC3] text-[12.5px] text-[#9A342B] font-medium">
                {verifyData?.error ||
                  'Token verifikasi tidak valid atau dokumen tidak ditemukan.'}
              </div>
            )}

            {onExitVerify && (
              <PrimaryButton type="button" onClick={onExitVerify} className="w-full py-2.5 mt-5">
                <ArrowLeft className="w-4 h-4" />
                Kembali ke Login ARSIP MANIS
              </PrimaryButton>
            )}
          </div>
        </div>
      </div>
    );
  }

  function switchMode(nextMode: AuthScreenMode) {
    setMode(nextMode);
    setError('');
    setInfoMessage('');
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMessage('');
    setSubmitting(true);
    try {
      const user = await loginWithPassword(identifier, password);
      onLoginSuccess(user);
    } catch (err: unknown) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegisterAccount(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setInfoMessage('');
    if (regAccountForm.password !== regAccountForm.confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      const created = await registerBorrowerWithPassword({
        username: regAccountForm.username,
        password: regAccountForm.password,
        fullName: regAccountForm.fullName,
        nip: regAccountForm.nip,
        jabatan: regAccountForm.jabatan,
        unitKerja: regAccountForm.unitKerja,
        email: regAccountForm.email,
        phone: regAccountForm.phone,
      });
      onLoginSuccess(created);
    } catch (err: unknown) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    setError('');
    setInfoMessage('');
    setSubmitting(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const res = await resolveOrCreateGoogleUser(cred.user);
      if (res.status === 'OK') {
        onLoginSuccess(res.user);
      } else {
        setPendingReg({ email: res.email, displayName: res.displayName });
        setRegForm({
          fullName: res.displayName,
          nip: '',
          jabatan: '',
          unitKerja: '',
          phone: '',
        });
      }
    } catch (err: unknown) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteRegistration(e: React.FormEvent) {
    e.preventDefault();
    if (!auth.currentUser) {
      setPendingReg(null);
      setError('Sesi Google tidak ditemukan. Silakan masuk ulang.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await resolveOrCreateGoogleUser(auth.currentUser, {
        fullName: regForm.fullName,
        nip: regForm.nip,
        jabatan: regForm.jabatan,
        unitKerja: regForm.unitKerja,
        phone: regForm.phone,
      });
      if (res.status === 'OK') {
        setPendingReg(null);
        onLoginSuccess(res.user);
      }
    } catch (err: unknown) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSwitchAccount() {
    await signOut(auth).catch(() => {});
    setPendingReg(null);
    setError('');
  }

  const isWideCard = Boolean(pendingReg) || mode === 'register';

  return (
    <div className="min-h-screen bg-[#F3F6F6] flex flex-col items-center justify-center p-4 sm:p-6">
      <div
        className={`w-full ${
          isWideCard ? 'max-w-lg' : 'max-w-[440px]'
        } sipar-neu-card overflow-hidden`}
      >
        {/* Formal KKP Header Band */}
        <div className="bg-[#2B4358] text-white px-6 py-5 border-b-[3px] border-[#3B8290]">
          <div className="flex items-center gap-3.5">
            <SiparLogo size="md" light />
            <div className="min-w-0">
              <h1 className="text-[19px] font-bold text-white leading-tight tracking-tight">
                ARSIP MANIS
              </h1>
              <p className="text-[12.5px] text-[#C6D5DF] leading-snug">
                Manajemen Arsip Indramayu Sinergis
              </p>
            </div>
          </div>
          <div className="mt-3.5 pt-2.5 border-t border-white/15 text-[11px] font-bold text-[#E4F1ED] uppercase tracking-wide">
            {displayOfficeName}
          </div>
        </div>

        <div className="p-6 bg-white">
          {error && (
            <div className="mb-4 p-3 rounded-[10px] border border-[#EACFC3] bg-[#F6E9E3] text-[12.5px] text-[#9A342B] font-medium">
              {error}
            </div>
          )}
          {infoMessage && (
            <div className="mb-4 p-3 rounded-[10px] border border-[#CFE0C8] bg-[#E8EFE5] text-[12.5px] text-[#285A3A] font-medium">
              {infoMessage}
            </div>
          )}

          {pendingReg ? (
            <>
              <div className="mb-4 pb-3 border-b border-[#E1E8E8]">
                <h2 className="text-[15px] font-bold text-[#2B4358] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#3B8290]" />
                  Lengkapi Identitas Pegawai
                </h2>
                <p className="text-[12px] text-[#77858D] mt-1">
                  Akun Google <strong className="text-[#2B4358]">{pendingReg.email}</strong>{' '}
                  belum terdaftar pada sistem. Lengkapi data kepegawaian untuk mengakses layanan peminjaman arsip.
                </p>
              </div>

              <form onSubmit={handleCompleteRegistration} className="space-y-3 text-[12.5px]">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Nama Lengkap & Gelar *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={regForm.fullName}
                    onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })}
                    placeholder="Contoh: Budi Santoso, S.H."
                    className="sipar-input"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">NIP *</label>
                    <input
                      type="text"
                      required
                      minLength={1}
                      maxLength={40}
                      value={regForm.nip}
                      onChange={(e) => setRegForm({ ...regForm, nip: e.target.value })}
                      placeholder="199001012015031001"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      No. Telepon / WA
                    </label>
                    <input
                      type="text"
                      maxLength={30}
                      value={regForm.phone}
                      onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                      placeholder="08xxxxxxxxxx"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Jabatan *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={regForm.jabatan}
                      onChange={(e) => setRegForm({ ...regForm, jabatan: e.target.value })}
                      placeholder="Analis Pertanahan"
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Unit Kerja *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={regForm.unitKerja}
                      onChange={(e) => setRegForm({ ...regForm, unitKerja: e.target.value })}
                      placeholder="Seksi Penetapan Hak"
                      className="sipar-input"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#E1E8E8]">
                  <OutlineButton type="button" onClick={handleSwitchAccount} disabled={submitting}>
                    <LogOut className="w-3.5 h-3.5" />
                    Ganti Akun Google
                  </OutlineButton>
                  <PrimaryButton type="submit" disabled={submitting}>
                    {submitting ? 'Menyimpan...' : 'Simpan & Masuk'}
                  </PrimaryButton>
                </div>
              </form>
            </>
          ) : mode === 'register' ? (
            <>
              <div className="mb-4 pb-3 border-b border-[#E1E8E8]">
                <h2 className="text-[15px] font-bold text-[#2B4358] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#3B8290]" />
                  Pendaftaran Akun Peminjam
                </h2>
                <p className="text-[12px] text-[#77858D] mt-1">
                  Buat akun dengan Username, NIP, dan kata sandi untuk mengajukan peminjaman arsip tanpa perlu akun Google.
                </p>
              </div>

              <form onSubmit={handleRegisterAccount} className="space-y-3 text-[12.5px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Username *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={60}
                      value={regAccountForm.username}
                      onChange={(e) =>
                        setRegAccountForm({
                          ...regAccountForm,
                          username: e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''),
                        })
                      }
                      placeholder="contoh: budi.santoso"
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">NIP *</label>
                    <input
                      type="text"
                      required
                      minLength={1}
                      maxLength={40}
                      value={regAccountForm.nip}
                      onChange={(e) =>
                        setRegAccountForm({ ...regAccountForm, nip: e.target.value })
                      }
                      placeholder="199001012015031001"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Kata Sandi *
                    </label>
                    <div className="relative">
                      <input
                        type={showRegPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={regAccountForm.password}
                        onChange={(e) =>
                          setRegAccountForm({ ...regAccountForm, password: e.target.value })
                        }
                        placeholder="Minimal 8 karakter"
                        className="sipar-input pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRegPassword((s) => !s)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#77858D] hover:text-[#2B4358] cursor-pointer"
                        aria-label="Tampilkan kata sandi"
                      >
                        {showRegPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Konfirmasi Kata Sandi *
                    </label>
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={regAccountForm.confirmPassword}
                      onChange={(e) =>
                        setRegAccountForm({
                          ...regAccountForm,
                          confirmPassword: e.target.value,
                        })
                      }
                      placeholder="Ulangi kata sandi"
                      className="sipar-input"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Nama Lengkap & Gelar *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={regAccountForm.fullName}
                    onChange={(e) =>
                      setRegAccountForm({ ...regAccountForm, fullName: e.target.value })
                    }
                    placeholder="Contoh: Budi Santoso, S.H."
                    className="sipar-input"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">Jabatan *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={regAccountForm.jabatan}
                      onChange={(e) =>
                        setRegAccountForm({ ...regAccountForm, jabatan: e.target.value })
                      }
                      placeholder="Analis Pertanahan"
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Unit Kerja *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={120}
                      value={regAccountForm.unitKerja}
                      onChange={(e) =>
                        setRegAccountForm({ ...regAccountForm, unitKerja: e.target.value })
                      }
                      placeholder="Seksi Penetapan Hak"
                      className="sipar-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      Email (Opsional)
                    </label>
                    <input
                      type="email"
                      value={regAccountForm.email}
                      onChange={(e) =>
                        setRegAccountForm({ ...regAccountForm, email: e.target.value })
                      }
                      placeholder="Opsional (email kontak / login)"
                      className="sipar-input"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#344454] mb-1">
                      No. Telepon / WA
                    </label>
                    <input
                      type="text"
                      maxLength={30}
                      value={regAccountForm.phone}
                      onChange={(e) =>
                        setRegAccountForm({ ...regAccountForm, phone: e.target.value })
                      }
                      placeholder="08xxxxxxxxxx"
                      className="sipar-input tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#E1E8E8]">
                  <OutlineButton
                    type="button"
                    onClick={() => switchMode('login')}
                    disabled={submitting}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Kembali ke Login
                  </OutlineButton>
                  <PrimaryButton type="submit" disabled={submitting}>
                    {submitting ? 'Mendaftarkan...' : 'Daftar & Masuk'}
                  </PrimaryButton>
                </div>
              </form>
            </>
          ) : mode === 'forgot' ? (
            <>
              <div className="mb-4 pb-3 border-b border-[#E1E8E8]">
                <h2 className="text-[15px] font-bold text-[#2B4358] flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#3B8290]" />
                  Bantuan Pengaturan Kata Sandi
                </h2>
                <p className="text-[12px] text-[#77858D] mt-1 leading-relaxed">
                  Pengaturan dan pembaruan kata sandi dilakukan langsung di dalam aplikasi tanpa melalui tautan email.
                </p>
              </div>

              <div className="space-y-3 text-[12.5px] text-[#344454]">
                <div className="p-3.5 rounded-[11px] bg-[#E5EFF6]/55 border border-[#CBE0EE] space-y-1.5 leading-relaxed">
                  <p className="font-bold text-[#2B4358]">Cara Mengatur atau Mengubah Kata Sandi:</p>
                  <p>
                    1. Masuk menggunakan tombol <strong>Masuk dengan Google</strong> (jika akun memakai email Google) atau kata sandi saat ini.
                  </p>
                  <p>
                    2. Buka menu <strong>Pengaturan &amp; Akun → Profil Akun</strong> untuk membuat atau memperbarui kata sandi login Username/NIP Anda.
                  </p>
                  <p>
                    3. Jika tetap terkendala akses, hubungi <strong>Admin Kantor</strong> pengelola ARSIP MANIS.
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E1E8E8]">
                  <OutlineButton
                    type="button"
                    onClick={() => switchMode('login')}
                    disabled={submitting}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Kembali ke Login
                  </OutlineButton>
                  <PrimaryButton
                    type="button"
                    disabled={submitting}
                    onClick={handleGoogleSignIn}
                  >
                    Masuk dengan Google
                  </PrimaryButton>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="text-[15.5px] font-bold text-[#2B4358]">
                  Autentikasi Pengguna
                </h2>
                <p className="text-[12.5px] text-[#77858D] mt-1 leading-relaxed">
                  Masuk menggunakan Username / NIP dan kata sandi akun instansi, atau gunakan akun Google pegawai.
                </p>
              </div>

              <form onSubmit={handlePasswordLogin} className="space-y-3.5 text-[12.5px]">
                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Username / NIP / Email
                  </label>
                  <div className="relative">
                    <User className="w-3.5 h-3.5 text-[#77858D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Username, NIP, atau email"
                      className="sipar-input pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-[#344454] mb-1">
                    Kata Sandi
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-[#77858D] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Masukkan kata sandi"
                      className="sipar-input pl-9 pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#77858D] hover:text-[#2B4358] cursor-pointer"
                      aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                    >
                      {showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <PrimaryButton
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5"
                >
                  {submitting ? 'Memverifikasi Akun...' : 'Masuk'}
                </PrimaryButton>

                <div className="flex items-center justify-between text-[12px] pt-0.5">
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer"
                  >
                    Daftar Akun Peminjam
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="font-bold text-[#77858D] hover:text-[#2B4358] cursor-pointer"
                  >
                    Lupa Kata Sandi?
                  </button>
                </div>
              </form>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#E1E8E8]" />
                <span className="shrink-0 mx-3 text-[11.5px] text-[#77858D]">atau</span>
                <div className="flex-grow border-t border-[#E1E8E8]" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={handleGoogleSignIn}
                className="w-full py-2.5 px-4 rounded-[9px] border border-[#E1E8E8] bg-white hover:bg-[#F3F6F6] text-[#2B4358] font-bold text-[12.5px] flex items-center justify-center gap-2.5 transition-all cursor-pointer disabled:opacity-60 shadow-[2px_2px_8px_rgba(43,67,88,0.05)]"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                <span>Masuk dengan Google</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <p className="mt-5 text-[11.5px] text-[#77858D] text-center">
        ARSIP MANIS · Manajemen Arsip Indramayu Sinergis
      </p>
    </div>
  );
}
