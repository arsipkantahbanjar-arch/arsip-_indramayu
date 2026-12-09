import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type FieldPath,
  type Query,
  type QuerySnapshot,
  type Transaction,
} from 'firebase/firestore';
import {
  auth,
  db,
  getSecondaryAuth,
  handleFirestoreError,
  OperationType,
} from './firebase.ts';
import type {
  ArchiveCategory,
  ArchiveItem,
  AuditLogEntry,
  AuthUser,
  BeritaAcaraSnapshot,
  DashboardStats,
  DocumentVerificationResult,
  LinkedArchiveSummary,
  LoanDocumentSummary,
  LoanItem,
  LoanRequest,
  NotificationItem,
  OfficeSettingsData,
  ReturnTransaction,
  RoleCode,
  StaffInvite,
} from '../types/sipar.ts';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'arsipkantahbanjar@gmail.com';

const DEFAULT_OFFICE_SETTINGS = {
  officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
  ministryName: 'KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL',
  officeAddress: 'Jl. Soekarno Hatta No. 15, Indramayu, Jawa Barat 45216',
  officePhone: '(0234) 271234',
  officeEmail: 'kab-indramayu@atrbpn.go.id',
  headOfArchiveName: 'Kepala Seksi Pengelolaan Arsip',
  headOfArchiveNip: '-',
  defaultLoanDays: 7,
  backupScheduleCron: '0 2 * * *',
  backupRetentionDays: 30,
};

function newId(colName: string): string {
  return doc(collection(db, colName)).id;
}

export function safeEmailKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

export function authLookupKey(prefix: 'u' | 'n', value: string): string {
  const clean = value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return `${prefix}_${clean}`.slice(0, 120);
}

function isIndexableNip(nip: string | null | undefined): boolean {
  if (!nip) return false;
  const trimmed = nip.trim();
  if (!trimmed || trimmed === '-') return false;
  const alnum = trimmed.replace(/[^a-zA-Z0-9]/g, '');
  return alnum.length >= 3;
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Username, NIP, email, atau kata sandi tidak sesuai.';
    case 'auth/invalid-email':
      return 'Format alamat email tidak valid.';
    case 'auth/email-already-in-use':
      return 'Alamat email tersebut sudah terdaftar pada akun lain.';
    case 'auth/weak-password':
      return 'Kata sandi terlalu lemah. Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.';
    case 'auth/too-many-requests':
      return 'Terlalu banyak percobaan login. Silakan tunggu beberapa saat lalu coba lagi.';
    case 'auth/user-disabled':
      return 'Akun ini telah dinonaktifkan.';
    case 'auth/requires-recent-login':
      return 'Demi keamanan, silakan keluar lalu masuk kembali sebelum mengubah kata sandi.';
    case 'auth/operation-not-allowed':
      return 'Autentikasi Email/Password belum diaktifkan pada proyek Firebase Console (Authentication → Sign-in method → Email/Password).';
    case 'auth/popup-closed-by-user':
      return 'Proses masuk Google dibatalkan.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'Terjadi kesalahan autentikasi.';
  }
}

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function toOptIso(val: unknown): string | null {
  if (!val) return null;
  return toIso(val);
}

function toTimestamp(val: string | Date): Timestamp {
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Format tanggal tidak valid.');
  }
  return Timestamp.fromDate(d);
}

function isFirestoreSdkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code;
  const msg = (err as { message?: string }).message || '';
  return (
    Boolean(code && typeof code === 'string') ||
    msg.includes('Missing or insufficient permissions') ||
    msg.includes('PERMISSION_DENIED')
  );
}

async function fsGetDoc(path: string, id: string): Promise<DocumentSnapshot<DocumentData>> {
  try {
    return await getDoc(doc(db, path, id));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${path}/${id}`);
  }
}

async function fsGetDocs(
  path: string,
  q: Query<DocumentData>
): Promise<QuerySnapshot<DocumentData>> {
  try {
    return await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

async function fsGetDocsByFieldIn(
  path: string,
  field: string | FieldPath,
  ids: string[]
): Promise<DocumentSnapshot<DocumentData>[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 30) {
    chunks.push(unique.slice(i, i + 30));
  }
  const snaps = await Promise.all(
    chunks.map((chunk) =>
      fsGetDocs(path, query(collection(db, path), where(field, 'in', chunk)))
    )
  );
  return snaps.flatMap((s) => s.docs);
}

async function fsSetDoc(path: string, id: string, data: DocumentData) {
  try {
    await setDoc(doc(db, path, id), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${path}/${id}`);
  }
}

async function fsUpdateDoc(path: string, id: string, data: DocumentData) {
  try {
    await updateDoc(doc(db, path, id), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${path}/${id}`);
  }
}

async function fsDeleteDoc(path: string, id: string) {
  try {
    await deleteDoc(doc(db, path, id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${path}/${id}`);
  }
}

async function fsRunTx<T>(
  path: string,
  fn: (tx: Transaction) => Promise<T>
): Promise<T> {
  try {
    return await runTransaction(db, fn);
  } catch (err) {
    if (isFirestoreSdkError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw err;
  }
}

function mapUserDoc(id: string, data: DocumentData): AuthUser {
  return {
    id,
    username: String(data.username || ''),
    email: data.email ?? null,
    fullName: String(data.fullName || ''),
    nip: String(data.nip || '-'),
    jabatan: String(data.jabatan || '-'),
    unitKerja: String(data.unitKerja || '-'),
    phone: data.phone ?? null,
    photoUrl: data.photoUrl ?? null,
    roleCode: (data.roleCode as RoleCode) || 'USER_PEMINJAM',
    isActive: data.isActive !== false,
    isDemo: Boolean(data.isDemo),
    lastLoginAt: toOptIso(data.lastLoginAt),
  };
}

function mapCategoryDoc(id: string, data: DocumentData): ArchiveCategory {
  return {
    id,
    code: String(data.code || id),
    name: String(data.name || ''),
    description: data.description ?? null,
    isSystem: Boolean(data.isSystem),
    customFieldsSchema: Array.isArray(data.customFieldsSchema) ? data.customFieldsSchema : [],
    isActive: data.isActive !== false,
  };
}

function mapArchiveDoc(id: string, data: DocumentData): ArchiveItem {
  return {
    id,
    kodeArsip: String(data.kodeArsip || ''),
    categoryId: String(data.categoryId || ''),
    categoryCode: String(data.categoryCode || ''),
    desa: String(data.desa || ''),
    kecamatan: String(data.kecamatan || ''),
    namaPemegangHak: data.namaPemegangHak ?? null,
    jenisHak: data.jenisHak ?? null,
    nomorHak: data.nomorHak ?? null,
    nomorSuratUkur: data.nomorSuratUkur ?? null,
    tahunSu: data.tahunSu ?? null,
    nomorBerkas: data.nomorBerkas ?? null,
    jenisKegiatan: data.jenisKegiatan ?? null,
    tahunKegiatan: data.tahunKegiatan ?? null,
    namaPemohon: data.namaPemohon ?? null,
    tahun: data.tahun ?? null,
    lokasiPenyimpanan: String(data.lokasiPenyimpanan || ''),
    rak: String(data.rak || ''),
    lemari: String(data.lemari || ''),
    nomorBoks: String(data.nomorBoks || ''),
    status: String(data.status || 'TERSEDIA'),
    keterangan: data.keterangan ?? null,
    customData: (data.customData && typeof data.customData === 'object' ? data.customData : {}) as Record<
      string,
      string | number | null
    >,
    isDemo: Boolean(data.isDemo),
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
  };
}

function mapLoanDocSummary(id: string, data: DocumentData): LoanDocumentSummary {
  return {
    id,
    loanRequestId: String(data.loanRequestId || ''),
    documentNumber: String(data.documentNumber || ''),
    documentType:
      (data.documentType as 'PEMINJAMAN' | 'PENGEMBALIAN') ||
      (String(data.documentNumber || '').startsWith('BA-KMB') ? 'PENGEMBALIAN' : 'PEMINJAMAN'),
    returnNumber: data.returnNumber ?? data.snapshotPayload?.returnNumber ?? null,
    revisionNumber: Number(data.revisionNumber || 1),
    revisionReason: data.revisionReason ?? null,
    verificationToken: data.verificationToken ? String(data.verificationToken) : undefined,
    isLatest: Boolean(data.isLatest),
    issuedAt: toIso(data.issuedAt),
  };
}

function mapLoanItemDoc(id: string, data: DocumentData): LoanItem {
  return {
    id,
    loanRequestId: String(data.loanRequestId || ''),
    archiveId: String(data.archiveId || ''),
    linkedPairArchiveId: data.linkedPairArchiveId ?? null,
    itemStatus: String(data.itemStatus || 'DIMINTA'),
    snapshotKodeArsip: String(data.snapshotKodeArsip || ''),
    snapshotCategoryCode: String(data.snapshotCategoryCode || ''),
    snapshotCategoryName: String(data.snapshotCategoryName || ''),
    snapshotDesa: String(data.snapshotDesa || ''),
    snapshotKecamatan: String(data.snapshotKecamatan || ''),
    snapshotPemegangHak: data.snapshotPemegangHak ?? null,
    snapshotNomorHak: data.snapshotNomorHak ?? null,
    snapshotNomorSu: data.snapshotNomorSu ?? null,
    snapshotKeterangan: data.snapshotKeterangan ?? null,
    returnedAt: toOptIso(data.returnedAt),
    returnCondition: data.returnCondition ?? null,
    returnNotes: data.returnNotes ?? null,
  };
}

function mapLoanRequestDoc(id: string, data: DocumentData): LoanRequest {
  return {
    id,
    requestNumber: String(data.requestNumber || ''),
    borrowerId: String(data.borrowerId || ''),
    borrowerName: String(data.borrowerName || ''),
    borrowerNip: String(data.borrowerNip || ''),
    borrowerJabatan: String(data.borrowerJabatan || ''),
    borrowerUnitKerja: String(data.borrowerUnitKerja || ''),
    requestDate: toIso(data.requestDate),
    plannedReturnDate: toIso(data.plannedReturnDate),
    purpose: String(data.purpose || ''),
    notes: data.notes ?? null,
    status: String(data.status || 'DRAFT'),
    approvedAt: toOptIso(data.approvedAt),
    rejectedAt: toOptIso(data.rejectedAt),
    rejectionReason: data.rejectionReason ?? null,
    handedOverAt: toOptIso(data.handedOverAt),
    completedAt: toOptIso(data.completedAt),
    isDemo: Boolean(data.isDemo),
    createdAt: toIso(data.createdAt),
    items: [],
    documents: [],
  };
}

function extractYearFromSu(suText: string | null | undefined): number | null {
  if (!suText) return null;
  const match = suText.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function sanitizeMap(obj: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!obj) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function writeAuditInTx(
  tx: Transaction,
  actor: { id: string; fullName: string; roleCode: string },
  params: {
    action: string;
    entityType: string;
    entityId?: string | null;
    description: string;
    beforeData?: Record<string, unknown> | null;
    afterData?: Record<string, unknown> | null;
  }
) {
  const id = newId('audit_logs');
  tx.set(doc(db, 'audit_logs', id), {
    userId: actor.id,
    userName: actor.fullName,
    userRole: actor.roleCode,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId || null,
    description: params.description.slice(0, 500),
    beforeData: sanitizeMap(params.beforeData),
    afterData: sanitizeMap(params.afterData),
    createdAt: serverTimestamp(),
  });
}

async function writeAudit(
  actor: { id: string; fullName: string; roleCode: string },
  params: {
    action: string;
    entityType: string;
    entityId?: string | null;
    description: string;
    beforeData?: Record<string, unknown> | null;
    afterData?: Record<string, unknown> | null;
  }
) {
  const id = newId('audit_logs');
  await fsSetDoc('audit_logs', id, {
    userId: actor.id,
    userName: actor.fullName,
    userRole: actor.roleCode,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId || null,
    description: params.description.slice(0, 500),
    beforeData: sanitizeMap(params.beforeData),
    afterData: sanitizeMap(params.afterData),
    createdAt: serverTimestamp(),
  });
}

async function syncOfficerDirectoryEntry(
  uid: string,
  roleCode: RoleCode,
  isActive: boolean,
  callerCanManageDirectory = false
): Promise<void> {
  const isStaffOfficer = roleCode === 'ADMIN_KANTOR' || roleCode === 'PETUGAS_ARSIP';
  if (!isStaffOfficer || !isActive) {
    if (!callerCanManageDirectory) {
      return;
    }
    const existingSnap = await fsGetDoc('officer_directory', uid).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await fsDeleteDoc('officer_directory', uid).catch(() => {});
    }
    return;
  }

  const existingSnap = await fsGetDoc('officer_directory', uid).catch(() => null);
  if (
    existingSnap &&
    existingSnap.exists() &&
    existingSnap.data().roleCode === roleCode &&
    existingSnap.data().isActive === true
  ) {
    return;
  }
  await fsSetDoc('officer_directory', uid, {
    uid,
    roleCode,
    isActive: true,
    updatedAt: serverTimestamp(),
  }).catch(() => {});
}

async function backfillOfficerDirectory(): Promise<void> {
  const [usersSnap, dirSnap] = await Promise.all([
    fsGetDocs('users', query(collection(db, 'users'))),
    fsGetDocs('officer_directory', query(collection(db, 'officer_directory'))),
  ]);

  const activeOfficers = new Map<string, RoleCode>();
  usersSnap.forEach((d) => {
    const data = d.data();
    if (
      data.isDemo !== true &&
      data.isActive !== false &&
      (data.roleCode === 'ADMIN_KANTOR' || data.roleCode === 'PETUGAS_ARSIP')
    ) {
      activeOfficers.set(d.id, data.roleCode as RoleCode);
    }
  });

  const existingDir = new Map<string, { roleCode: string; isActive: boolean }>();
  dirSnap.forEach((d) => {
    const data = d.data();
    existingDir.set(d.id, {
      roleCode: String(data.roleCode || ''),
      isActive: data.isActive === true,
    });
  });

  for (const [uid, roleCode] of activeOfficers.entries()) {
    const cur = existingDir.get(uid);
    if (!cur || cur.roleCode !== roleCode || !cur.isActive) {
      await fsSetDoc('officer_directory', uid, {
        uid,
        roleCode,
        isActive: true,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }

  for (const uid of existingDir.keys()) {
    if (!activeOfficers.has(uid)) {
      await fsDeleteDoc('officer_directory', uid).catch(() => {});
    }
  }
}

async function getActiveOfficerIds(actor?: AuthUser): Promise<string[]> {
  const callerIsOfficer =
    actor?.roleCode === 'ADMIN_KANTOR' || actor?.roleCode === 'PETUGAS_ARSIP';

  if (callerIsOfficer) {
    const snap = await fsGetDocs('users', query(collection(db, 'users')));
    const ids: string[] = [];
    snap.forEach((d) => {
      const data = d.data();
      if (
        data.isDemo !== true &&
        data.isActive !== false &&
        (data.roleCode === 'ADMIN_KANTOR' || data.roleCode === 'PETUGAS_ARSIP')
      ) {
        ids.push(d.id);
      }
    });
    return ids;
  }

  try {
    const dirSnap = await getDocs(
      query(collection(db, 'officer_directory'), where('isActive', '==', true))
    );
    const ids: string[] = [];
    dirSnap.forEach((d) => {
      const data = d.data();
      const uid = String(data.uid || d.id || '').trim();
      if (uid && data.isActive === true) {
        ids.push(uid);
      }
    });
    return Array.from(new Set(ids));
  } catch {
    // Non-blocking fallback: notification directory read failure must never block loan submission
    return [];
  }
}

async function nextSequence(tx: Transaction, seqKey: string, existingSnap?: { exists: () => boolean; data: () => DocumentData | undefined }) {
  const ref = doc(db, 'document_sequences', seqKey);
  const snap = existingSnap ?? (await tx.get(ref));
  const current = snap.exists() ? Number(snap.data()?.lastNumber || 0) : 0;
  const next = current + 1;
  if (!snap.exists()) {
    tx.set(ref, {
      seqKey,
      lastNumber: 1,
      updatedAt: serverTimestamp(),
    });
    return 1;
  }
  tx.update(ref, {
    lastNumber: next,
    updatedAt: serverTimestamp(),
  });
  return next;
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

// =========================================================================
// AUTHENTICATION, USER PROFILE & STAFF INVITES
// =========================================================================

async function upsertAuthDirectoryEntry(
  key: string,
  lookupType: 'USERNAME' | 'NIP',
  uid: string,
  authEmail: string,
  isActive: boolean,
  strictOwnership = false
): Promise<void> {
  const snap = await fsGetDoc('auth_directory', key);
  if (!snap.exists()) {
    await fsSetDoc('auth_directory', key, {
      uid,
      email: authEmail,
      lookupType,
      isActive,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return;
  }

  const data = snap.data();
  if (data.uid !== uid) {
    if (strictOwnership) {
      throw new Error(
        lookupType === 'USERNAME'
          ? 'Username tersebut sudah digunakan oleh akun lain.'
          : 'NIP tersebut sudah terdaftar pada akun lain.'
      );
    }
    return;
  }

  const updates: DocumentData = {};
  if (data.email !== authEmail) {
    updates.email = authEmail;
  }
  if (data.isActive !== isActive) {
    updates.isActive = isActive;
  }
  if (Object.keys(updates).length > 0) {
    updates.updatedAt = serverTimestamp();
    await fsUpdateDoc('auth_directory', key, updates);
  }
}

export async function syncAuthDirectory(
  uid: string,
  username: string,
  nip: string | null | undefined,
  authEmail: string,
  isActive: boolean,
  strictOwnership = false
): Promise<void> {
  const cleanEmail = authEmail.trim().toLowerCase();
  if (!cleanEmail) return;

  const cleanUsername = username.trim().toLowerCase();
  if (cleanUsername.length >= 2) {
    await upsertAuthDirectoryEntry(
      authLookupKey('u', cleanUsername),
      'USERNAME',
      uid,
      cleanEmail,
      isActive,
      strictOwnership
    );
  }

  if (isIndexableNip(nip)) {
    await upsertAuthDirectoryEntry(
      authLookupKey('n', String(nip)),
      'NIP',
      uid,
      cleanEmail,
      isActive,
      strictOwnership
    );
  }
}

async function resolveIdentifierEmail(identifier: string): Promise<string> {
  const trimmed = identifier.trim();
  if (!trimmed) {
    throw new Error('Masukkan Username, NIP, atau Email Anda.');
  }
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }

  const usernameSnap = await fsGetDoc('auth_directory', authLookupKey('u', trimmed));
  if (usernameSnap.exists()) {
    const data = usernameSnap.data();
    if (data.isActive === false) {
      throw new Error('Akun Anda telah dinonaktifkan oleh Admin Kantor.');
    }
    return String(data.email || '').trim().toLowerCase();
  }

  const nipSnap = await fsGetDoc('auth_directory', authLookupKey('n', trimmed));
  if (nipSnap.exists()) {
    const data = nipSnap.data();
    if (data.isActive === false) {
      throw new Error('Akun Anda telah dinonaktifkan oleh Admin Kantor.');
    }
    return String(data.email || '').trim().toLowerCase();
  }

  throw new Error('Username atau NIP tidak ditemukan.');
}

export async function getUserProfile(uid: string): Promise<AuthUser | null> {
  const snap = await fsGetDoc('users', uid);
  if (!snap.exists()) return null;
  return mapUserDoc(snap.id, snap.data());
}

export async function getInviteByEmail(email: string): Promise<StaffInvite | null> {
  const key = safeEmailKey(email);
  const snap = await fsGetDoc('staff_invites', key);
  if (!snap.exists()) return null;
  const d = snap.data();
  return {
    id: snap.id,
    email: String(d.email || email),
    username: String(d.username || ''),
    fullName: String(d.fullName || ''),
    nip: String(d.nip || ''),
    jabatan: String(d.jabatan || ''),
    unitKerja: String(d.unitKerja || ''),
    phone: d.phone ?? null,
    photoUrl: d.photoUrl ?? null,
    roleCode: (d.roleCode as RoleCode) || 'USER_PEMINJAM',
    isActive: d.isActive !== false,
    createdById: String(d.createdById || ''),
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt),
  };
}

export interface OnboardingRegistrationInput {
  fullName: string;
  nip: string;
  jabatan: string;
  unitKerja: string;
  phone?: string;
}

export interface PasswordRegistrationInput {
  username: string;
  password: string;
  fullName: string;
  nip: string;
  jabatan: string;
  unitKerja: string;
  email?: string;
  phone?: string;
}

export async function loginWithPassword(
  identifier: string,
  password: string
): Promise<AuthUser> {
  if (!password) {
    throw new Error('Masukkan kata sandi Anda.');
  }
  const email = await resolveIdentifierEmail(identifier);
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }

  const profile = await getUserProfile(cred.user.uid);
  if (!profile) {
    await signOut(auth).catch(() => {});
    throw new Error('Profil pengguna belum terdaftar pada database sistem.');
  }
  if (!profile.isActive) {
    await signOut(auth).catch(() => {});
    throw new Error('Akun Anda telah dinonaktifkan oleh Admin Kantor.');
  }

  await fsUpdateDoc('users', cred.user.uid, {
    lastLoginAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  await syncAuthDirectory(
    profile.id,
    profile.username,
    profile.nip,
    cred.user.email || email,
    profile.isActive
  ).catch(() => {});
  await syncOfficerDirectoryEntry(profile.id, profile.roleCode, profile.isActive).catch(() => {});

  const refreshed = await getUserProfile(cred.user.uid);
  return refreshed || profile;
}

export async function registerBorrowerWithPassword(
  input: PasswordRegistrationInput
): Promise<AuthUser> {
  const cleanUsername = input.username.trim().toLowerCase();
  if (
    cleanUsername.length < 3 ||
    cleanUsername.length > 60 ||
    !/^[a-z0-9_.-]+$/.test(cleanUsername)
  ) {
    throw new Error(
      'Username minimal 3 karakter dan hanya boleh menggunakan huruf kecil, angka, titik, garis bawah, atau tanda hubung.'
    );
  }
  if (!input.password || input.password.length < 8) {
    throw new Error('Kata sandi minimal 8 karakter.');
  }
  const cleanNip = input.nip.trim();
  if (!cleanNip) {
    throw new Error('NIP wajib diisi.');
  }

  const rawEmail = (input.email || '').trim().toLowerCase();
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw new Error('Format alamat email tidak valid.');
  }
  if (rawEmail && rawEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('Alamat email tersebut tidak dapat digunakan untuk pendaftaran mandiri.');
  }

  const uKey = authLookupKey('u', cleanUsername);
  const existingU = await fsGetDoc('auth_directory', uKey);
  if (existingU.exists()) {
    throw new Error('Username tersebut sudah digunakan. Silakan pilih username lain.');
  }
  if (isIndexableNip(cleanNip)) {
    const existingN = await fsGetDoc('auth_directory', authLookupKey('n', cleanNip));
    if (existingN.exists()) {
      throw new Error('NIP tersebut sudah terdaftar pada akun lain.');
    }
  }

  const internalEmailSlug = cleanUsername.replace(/[^a-z0-9_-]/g, '_') || 'pegawai';
  const authEmail = rawEmail || `${internalEmailSlug}@arsipmanis.local`;

  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth, authEmail, input.password);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }

  try {
    await fsSetDoc('users', cred.user.uid, {
      uid: cred.user.uid,
      username: cleanUsername,
      email: authEmail,
      fullName: input.fullName.trim().slice(0, 120),
      nip: cleanNip.slice(0, 40),
      jabatan: input.jabatan.trim().slice(0, 100),
      unitKerja: input.unitKerja.trim().slice(0, 120),
      phone: input.phone?.trim() ? input.phone.trim().slice(0, 30) : null,
      photoUrl: null,
      roleCode: 'USER_PEMINJAM',
      isActive: true,
      isDemo: false,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await syncAuthDirectory(cred.user.uid, cleanUsername, cleanNip, authEmail, true, true);
  } catch (err) {
    await cred.user.delete().catch(() => {});
    await signOut(auth).catch(() => {});
    throw err;
  }

  const created = await getUserProfile(cred.user.uid);
  if (!created) throw new Error('Gagal memuat profil akun baru.');

  await writeAudit(
    { id: created.id, fullName: created.fullName, roleCode: created.roleCode },
    {
      action: 'LOGIN',
      entityType: 'users',
      entityId: created.id,
      description: `Pendaftaran mandiri akun peminjam (${created.fullName} · @${created.username}).`,
    }
  );

  return created;
}

export async function createUserWithPasswordByAdmin(
  actor: AuthUser,
  input: {
    username: string;
    password: string;
    fullName: string;
    nip: string;
    jabatan: string;
    unitKerja: string;
    email?: string;
    phone?: string | null;
    photoUrl?: string | null;
    roleCode: RoleCode;
    isActive?: boolean;
  }
): Promise<AuthUser> {
  const cleanUsername = input.username.trim().toLowerCase();
  if (
    cleanUsername.length < 3 ||
    cleanUsername.length > 60 ||
    !/^[a-z0-9_.-]+$/.test(cleanUsername)
  ) {
    throw new Error(
      'Username minimal 3 karakter dan hanya boleh menggunakan huruf kecil, angka, titik, garis bawah, atau tanda hubung.'
    );
  }
  if (!input.password || input.password.length < 8) {
    throw new Error('Kata sandi minimal 8 karakter.');
  }
  const cleanNip = input.nip.trim();
  if (!cleanNip) {
    throw new Error('NIP wajib diisi.');
  }

  const rawEmail = (input.email || '').trim().toLowerCase();
  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    throw new Error('Format alamat email tidak valid.');
  }

  const uKey = authLookupKey('u', cleanUsername);
  const existingU = await fsGetDoc('auth_directory', uKey);
  if (existingU.exists()) {
    throw new Error('Username tersebut sudah digunakan oleh akun lain.');
  }
  if (isIndexableNip(cleanNip)) {
    const existingN = await fsGetDoc('auth_directory', authLookupKey('n', cleanNip));
    if (existingN.exists()) {
      throw new Error('NIP tersebut sudah terdaftar pada akun lain.');
    }
  }

  const internalEmailSlug = cleanUsername.replace(/[^a-z0-9_-]/g, '_') || 'pegawai';
  const authEmail = rawEmail || `${internalEmailSlug}@arsipmanis.local`;
  const isActive = input.isActive !== false;

  const secAuth = getSecondaryAuth();
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(secAuth, authEmail, input.password);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }

  try {
    await fsSetDoc('users', cred.user.uid, {
      uid: cred.user.uid,
      username: cleanUsername,
      email: authEmail,
      fullName: input.fullName.trim().slice(0, 120),
      nip: cleanNip.slice(0, 40),
      jabatan: input.jabatan.trim().slice(0, 100),
      unitKerja: input.unitKerja.trim().slice(0, 120),
      phone: input.phone?.trim() ? input.phone.trim().slice(0, 30) : null,
      photoUrl: input.photoUrl || null,
      roleCode: input.roleCode,
      isActive,
      isDemo: false,
      lastLoginAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await syncAuthDirectory(cred.user.uid, cleanUsername, cleanNip, authEmail, isActive, true);
    await syncOfficerDirectoryEntry(cred.user.uid, input.roleCode, isActive).catch(() => {});
  } catch (err) {
    await cred.user.delete().catch(() => {});
    throw err;
  } finally {
    await signOut(secAuth).catch(() => {});
  }

  const created = await getUserProfile(cred.user.uid);
  if (!created) throw new Error('Gagal memuat profil pengguna yang baru dibuat.');

  await writeAudit(actor, {
    action: 'USER_CREATE',
    entityType: 'users',
    entityId: created.id,
    description: `Admin membuat akun pengguna: ${created.fullName} (@${created.username}, ${created.roleCode}).`,
    afterData: {
      username: created.username,
      fullName: created.fullName,
      nip: created.nip,
      roleCode: created.roleCode,
    },
  });

  return created;
}

export async function sendUserPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Masukkan alamat email yang valid.');
  }
  if (cleanEmail.endsWith('@arsipmanis.local')) {
    throw new Error(
      'Akun ini menggunakan email internal (@arsipmanis.local) dan tidak dapat menerima email reset otomatis. Pengaturan ulang sandi dilakukan melalui menu Profil Akun saat pengguna masuk.'
    );
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) {
    throw new Error('Sesi autentikasi tidak ditemukan. Silakan masuk ulang.');
  }
  if (!newPassword || newPassword.length < 8) {
    throw new Error('Kata sandi baru minimal 8 karakter.');
  }

  const hasPasswordProvider = fbUser.providerData.some(
    (p) => p.providerId === 'password'
  );

  try {
    if (hasPasswordProvider) {
      if (!currentPassword) {
        throw new Error('Masukkan kata sandi saat ini terlebih dahulu.');
      }
      const credential = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, credential);
      await updatePassword(fbUser, newPassword);
    } else {
      const credential = EmailAuthProvider.credential(fbUser.email, newPassword);
      await linkWithCredential(fbUser, credential);
    }
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }

  const profile = await getUserProfile(fbUser.uid).catch(() => null);
  if (profile) {
    await syncAuthDirectory(
      profile.id,
      profile.username,
      profile.nip,
      fbUser.email,
      profile.isActive !== false
    ).catch(() => {});
  }
}

export async function resolveOrCreateGoogleUser(
  fbUser: FirebaseUser,
  registration?: OnboardingRegistrationInput
): Promise<{ status: 'OK'; user: AuthUser } | { status: 'NEEDS_REGISTRATION'; email: string; displayName: string; photoUrl: string | null }> {
  const email = (fbUser.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Akun Google Anda tidak memiliki alamat email yang terverifikasi.');
  }

  const existing = await getUserProfile(fbUser.uid);
  if (existing) {
    if (!existing.isActive) {
      throw new Error('Akun Anda telah dinonaktifkan oleh Admin Kantor.');
    }
    await fsUpdateDoc('users', fbUser.uid, {
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await syncAuthDirectory(
      existing.id,
      existing.username,
      existing.nip,
      email,
      existing.isActive
    ).catch(() => {});
    await syncOfficerDirectoryEntry(
      existing.id,
      existing.roleCode,
      Boolean(existing.isActive)
    ).catch(() => {});
    const refreshed = await getUserProfile(fbUser.uid);
    return { status: 'OK', user: refreshed || existing };
  }

  const isBootstrapAdmin = email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const invite = isBootstrapAdmin ? null : await getInviteByEmail(email).catch(() => null);

  if (isBootstrapAdmin) {
    const username = email.split('@')[0].slice(0, 60) || 'admin_arsip';
    await fsSetDoc('users', fbUser.uid, {
      uid: fbUser.uid,
      username,
      email,
      fullName: (fbUser.displayName || 'Admin Kantor Arsip').slice(0, 120),
      nip: '-',
      jabatan: 'Admin Kantor / Pengelola Arsip',
      unitKerja: 'Subbagian Tata Usaha',
      phone: null,
      photoUrl: fbUser.photoURL || null,
      roleCode: 'ADMIN_KANTOR',
      isActive: true,
      isDemo: false,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const created = await getUserProfile(fbUser.uid);
    if (!created) throw new Error('Gagal membuat profil Admin Kantor.');
    await syncAuthDirectory(created.id, created.username, created.nip, email, true).catch(
      () => {}
    );
    await syncOfficerDirectoryEntry(
      created.id,
      created.roleCode,
      created.isActive !== false
    ).catch(() => {});
    await writeAudit(
      { id: created.id, fullName: created.fullName, roleCode: created.roleCode },
      {
        action: 'LOGIN',
        entityType: 'users',
        entityId: created.id,
        description: `Aktivasi dan login pertama Admin Kantor (${email}).`,
      }
    );
    return { status: 'OK', user: created };
  }

  if (invite && invite.isActive) {
    await fsSetDoc('users', fbUser.uid, {
      uid: fbUser.uid,
      username: invite.username,
      email,
      fullName: invite.fullName,
      nip: invite.nip,
      jabatan: invite.jabatan,
      unitKerja: invite.unitKerja,
      phone: invite.phone || null,
      photoUrl: invite.photoUrl || fbUser.photoURL || null,
      roleCode: invite.roleCode,
      isActive: true,
      isDemo: false,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const created = await getUserProfile(fbUser.uid);
    if (!created) throw new Error('Gagal membuat profil pegawai dari undangan.');
    await syncAuthDirectory(created.id, created.username, created.nip, email, true).catch(
      () => {}
    );
    await syncOfficerDirectoryEntry(
      created.id,
      created.roleCode,
      created.isActive !== false
    ).catch(() => {});
    await writeAudit(
      { id: created.id, fullName: created.fullName, roleCode: created.roleCode },
      {
        action: 'LOGIN',
        entityType: 'users',
        entityId: created.id,
        description: `Aktivasi akun pegawai terdaftar (${created.fullName} · ${created.roleCode}).`,
      }
    );
    return { status: 'OK', user: created };
  }

  if (!registration) {
    return {
      status: 'NEEDS_REGISTRATION',
      email,
      displayName: fbUser.displayName || email.split('@')[0],
      photoUrl: fbUser.photoURL || null,
    };
  }

  const baseUsername = email.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 60) || 'pegawai';
  await fsSetDoc('users', fbUser.uid, {
    uid: fbUser.uid,
    username: baseUsername.length >= 2 ? baseUsername : `user_${fbUser.uid.slice(0, 6)}`,
    email,
    fullName: registration.fullName.trim().slice(0, 120),
    nip: registration.nip.trim().slice(0, 40) || '-',
    jabatan: registration.jabatan.trim().slice(0, 100),
    unitKerja: registration.unitKerja.trim().slice(0, 120),
    phone: registration.phone?.trim() ? registration.phone.trim().slice(0, 30) : null,
    photoUrl: fbUser.photoURL || null,
    roleCode: 'USER_PEMINJAM',
    isActive: true,
    isDemo: false,
    lastLoginAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const created = await getUserProfile(fbUser.uid);
  if (!created) throw new Error('Gagal menyimpan registrasi pegawai.');
  await syncAuthDirectory(created.id, created.username, created.nip, email, true).catch(
    () => {}
  );
  await writeAudit(
    { id: created.id, fullName: created.fullName, roleCode: created.roleCode },
    {
      action: 'LOGIN',
      entityType: 'users',
      entityId: created.id,
      description: `Pendaftaran dan login pegawai baru (${created.fullName}).`,
    }
  );
  return { status: 'OK', user: created };
}

export async function updateOwnProfile(
  uid: string,
  updates: { email?: string; phone?: string | null; photoUrl?: string | null }
): Promise<AuthUser> {
  const payload: DocumentData = {
    updatedAt: serverTimestamp(),
  };
  if (updates.email !== undefined && updates.email.trim()) {
    payload.email = updates.email.trim().toLowerCase();
  }
  if (updates.phone !== undefined) {
    payload.phone = updates.phone ? updates.phone.trim() : null;
  }
  if (updates.photoUrl !== undefined) {
    payload.photoUrl = updates.photoUrl || null;
  }
  await fsUpdateDoc('users', uid, payload);
  const updated = await getUserProfile(uid);
  if (!updated) throw new Error('Profil pengguna tidak ditemukan.');
  return updated;
}

export async function listUsers(): Promise<AuthUser[]> {
  const snap = await fsGetDocs('users', query(collection(db, 'users')));
  return snap.docs
    .map((d) => mapUserDoc(d.id, d.data()))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
}

export async function listStaffInvites(): Promise<StaffInvite[]> {
  const snap = await fsGetDocs('staff_invites', query(collection(db, 'staff_invites')));
  return snap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        email: String(data.email || ''),
        username: String(data.username || ''),
        fullName: String(data.fullName || ''),
        nip: String(data.nip || ''),
        jabatan: String(data.jabatan || ''),
        unitKerja: String(data.unitKerja || ''),
        phone: data.phone ?? null,
        photoUrl: data.photoUrl ?? null,
        roleCode: (data.roleCode as RoleCode) || 'USER_PEMINJAM',
        isActive: data.isActive !== false,
        createdById: String(data.createdById || ''),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
      } satisfies StaffInvite;
    })
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
}

export async function saveStaffInvite(
  actor: AuthUser,
  input: {
    email: string;
    username: string;
    fullName: string;
    nip: string;
    jabatan: string;
    unitKerja: string;
    phone?: string | null;
    photoUrl?: string | null;
    roleCode: RoleCode;
    isActive?: boolean;
  }
): Promise<StaffInvite> {
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Alamat email Google pegawai wajib valid.');
  }
  const key = safeEmailKey(email);
  const existing = await fsGetDoc('staff_invites', key);
  const username =
    input.username.trim().toLowerCase() ||
    email.split('@')[0].replace(/[^a-z0-9_.-]/g, '') ||
    'pegawai';

  if (existing.exists()) {
    await fsUpdateDoc('staff_invites', key, {
      email,
      username,
      fullName: input.fullName.trim(),
      nip: input.nip.trim(),
      jabatan: input.jabatan.trim(),
      unitKerja: input.unitKerja.trim(),
      phone: input.phone?.trim() || null,
      photoUrl: input.photoUrl || null,
      roleCode: input.roleCode,
      isActive: input.isActive !== false,
      updatedAt: serverTimestamp(),
    });
    await writeAudit(actor, {
      action: 'USER_UPDATE',
      entityType: 'staff_invites',
      entityId: key,
      description: `Admin memperbarui prapendaftaran pegawai ${input.fullName.trim()} (${email}).`,
      afterData: { email, roleCode: input.roleCode },
    });
  } else {
    await fsSetDoc('staff_invites', key, {
      email,
      username,
      fullName: input.fullName.trim(),
      nip: input.nip.trim(),
      jabatan: input.jabatan.trim(),
      unitKerja: input.unitKerja.trim(),
      phone: input.phone?.trim() || null,
      photoUrl: input.photoUrl || null,
      roleCode: input.roleCode,
      isActive: input.isActive !== false,
      createdById: actor.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await writeAudit(actor, {
      action: 'USER_CREATE',
      entityType: 'staff_invites',
      entityId: key,
      description: `Admin mendaftarkan akses Google pegawai: ${input.fullName.trim()} (${email}, ${input.roleCode}).`,
      afterData: { email, fullName: input.fullName.trim(), roleCode: input.roleCode },
    });
  }

  const saved = await getInviteByEmail(email);
  if (!saved) throw new Error('Gagal memuat undangan yang disimpan.');
  return saved;
}

export async function deleteStaffInvite(actor: AuthUser, inviteId: string): Promise<void> {
  await fsDeleteDoc('staff_invites', inviteId);
  await writeAudit(actor, {
    action: 'USER_UPDATE',
    entityType: 'staff_invites',
    entityId: inviteId,
    description: `Admin menghapus prapendaftaran akses pegawai (${inviteId}).`,
  });
}

export async function updateUserByAdmin(
  actor: AuthUser,
  userId: string,
  updates: {
    fullName?: string;
    nip?: string;
    jabatan?: string;
    unitKerja?: string;
    email?: string;
    phone?: string;
    photoUrl?: string | null;
    roleCode?: RoleCode;
    isActive?: boolean;
  }
): Promise<AuthUser> {
  if (userId === actor.id && updates.isActive === false) {
    throw new Error('Anda tidak dapat menonaktifkan akun Anda sendiri.');
  }
  const existing = await getUserProfile(userId);
  if (!existing) throw new Error('Pengguna tidak ditemukan.');

  const nextNip = updates.nip !== undefined ? updates.nip.trim() : existing.nip;
  if (
    updates.nip !== undefined &&
    nextNip !== existing.nip &&
    isIndexableNip(nextNip)
  ) {
    const conflictNip = await fsGetDoc('auth_directory', authLookupKey('n', nextNip));
    if (conflictNip.exists() && conflictNip.data().uid !== userId) {
      throw new Error('NIP tersebut sudah digunakan oleh akun pengguna lain.');
    }
  }

  const payload: DocumentData = {
    updatedAt: serverTimestamp(),
  };
  if (updates.fullName !== undefined) payload.fullName = updates.fullName.trim();
  if (updates.nip !== undefined) payload.nip = nextNip;
  if (updates.jabatan !== undefined) payload.jabatan = updates.jabatan.trim();
  if (updates.unitKerja !== undefined) payload.unitKerja = updates.unitKerja.trim();
  if (updates.email !== undefined && updates.email.trim()) {
    payload.email = updates.email.trim().toLowerCase();
  }
  if (updates.phone !== undefined) payload.phone = updates.phone.trim() || null;
  if (updates.photoUrl !== undefined) payload.photoUrl = updates.photoUrl || null;
  if (updates.roleCode !== undefined) payload.roleCode = updates.roleCode;
  if (updates.isActive !== undefined) payload.isActive = updates.isActive;

  await fsUpdateDoc('users', userId, payload);
  const updated = await getUserProfile(userId);
  if (!updated) throw new Error('Pengguna tidak ditemukan setelah pembaruan.');

  // Preserve the Firebase Auth sign-in email in auth_directory (never overwrite with unlinked contact email)
  const dirUsernameSnap = await fsGetDoc(
    'auth_directory',
    authLookupKey('u', updated.username)
  ).catch(() => null);
  const preservedAuthEmail =
    dirUsernameSnap && dirUsernameSnap.exists()
      ? String(dirUsernameSnap.data().email || '')
      : '';
  const authEmailForDir =
    preservedAuthEmail || (existing.email || updated.email || '').trim().toLowerCase();

  if (authEmailForDir) {
    if (
      updates.nip !== undefined &&
      existing.nip !== updated.nip &&
      isIndexableNip(existing.nip)
    ) {
      const oldNipKey = authLookupKey('n', existing.nip);
      const oldNipSnap = await fsGetDoc('auth_directory', oldNipKey).catch(() => null);
      if (oldNipSnap && oldNipSnap.exists() && oldNipSnap.data().uid === userId) {
        await fsDeleteDoc('auth_directory', oldNipKey).catch(() => {});
      }
    }
    await syncAuthDirectory(
      userId,
      updated.username,
      updated.nip,
      authEmailForDir,
      updated.isActive !== false
    ).catch(() => {});
  }
  await syncOfficerDirectoryEntry(
    userId,
    updated.roleCode,
    updated.isActive !== false,
    true
  ).catch(() => {});

  await writeAudit(actor, {
    action: 'USER_UPDATE',
    entityType: 'users',
    entityId: userId,
    description: `Admin memperbarui data pengguna ${updated.fullName}.`,
    beforeData: {
      fullName: existing.fullName,
      nip: existing.nip,
      jabatan: existing.jabatan,
      unitKerja: existing.unitKerja,
      roleCode: existing.roleCode,
      isActive: existing.isActive,
    },
    afterData: {
      fullName: updated.fullName,
      nip: updated.nip,
      jabatan: updated.jabatan,
      unitKerja: updated.unitKerja,
      roleCode: updated.roleCode,
      isActive: updated.isActive,
    },
  });

  return updated;
}

export async function recordInviteEmailSentAudit(
  actor: AuthUser,
  invite: StaffInvite,
  messageId?: string
): Promise<void> {
  await writeAudit(actor, {
    action: 'USER_INVITE_EMAIL',
    entityType: 'staff_invites',
    entityId: invite.id,
    description: `Admin mengirim email undangan akses Google ke ${invite.email} (${invite.fullName} · ${invite.roleCode}).`,
    afterData: {
      email: invite.email,
      fullName: invite.fullName,
      roleCode: invite.roleCode,
      messageId: messageId || null,
    },
  });
}

export async function deleteUserByAdmin(
  actor: AuthUser,
  userId: string
): Promise<void> {
  if (actor.roleCode !== 'ADMIN_KANTOR') {
    throw new Error('Hanya Admin Kantor yang memiliki hak untuk menghapus pengguna.');
  }
  if (userId === actor.id) {
    throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  }

  const existing = await getUserProfile(userId);
  if (!existing) {
    throw new Error('Pengguna tidak ditemukan.');
  }
  if (
    existing.email &&
    existing.email.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()
  ) {
    throw new Error('Akun Admin Utama tidak dapat dihapus.');
  }

  // Prevent deleting users who currently hold active/pending archive loans
  const userLoansSnap = await fsGetDocs(
    'loan_requests',
    query(collection(db, 'loan_requests'), where('borrowerId', '==', userId))
  );
  const activeLoan = userLoansSnap.docs.find((d) =>
    [
      'MENUNGGU_PERSETUJUAN',
      'DISETUJUI',
      'SIAP_DIAMBIL',
      'SEDANG_DIPINJAM',
      'MENUNGGU_PENGEMBALIAN',
    ].includes(String(d.data().status || ''))
  );
  if (activeLoan) {
    throw new Error(
      `Pengguna tidak dapat dihapus karena masih memiliki transaksi peminjaman aktif (${String(
        activeLoan.data().requestNumber || activeLoan.id
      )}). Selesaikan atau tolak transaksi terlebih dahulu.`
    );
  }

  // Clean up auth_directory entries owned by this user
  const lookupKeysToCheck: string[] = [];
  if (existing.username && existing.username.trim().length >= 2) {
    lookupKeysToCheck.push(authLookupKey('u', existing.username));
  }
  if (isIndexableNip(existing.nip)) {
    lookupKeysToCheck.push(authLookupKey('n', existing.nip));
  }
  for (const key of lookupKeysToCheck) {
    const dirSnap = await fsGetDoc('auth_directory', key).catch(() => null);
    if (dirSnap && dirSnap.exists() && dirSnap.data().uid === userId) {
      await fsDeleteDoc('auth_directory', key).catch(() => {});
    }
  }

  // Remove any pending Google invite with this email so deleted user is not auto-recreated as staff
  if (existing.email && !existing.email.trim().toLowerCase().endsWith('@arsipmanis.local')) {
    const inviteKey = safeEmailKey(existing.email);
    const invSnap = await fsGetDoc('staff_invites', inviteKey).catch(() => null);
    if (invSnap && invSnap.exists()) {
      await fsDeleteDoc('staff_invites', inviteKey).catch(() => {});
    }
  }

  // Remove user's notifications subcollection documents
  const notifSnap = await fsGetDocs(
    `users/${userId}/notifications`,
    query(collection(db, 'users', userId, 'notifications'))
  ).catch(() => null);
  if (notifSnap) {
    for (const nDoc of notifSnap.docs) {
      await fsDeleteDoc(`users/${userId}/notifications`, nDoc.id).catch(() => {});
    }
  }

  // Remove officer directory entry if present
  await fsDeleteDoc('officer_directory', userId).catch(() => {});

  // Delete the primary user profile document
  await fsDeleteDoc('users', userId);

  await writeAudit(actor, {
    action: 'USER_DELETE',
    entityType: 'users',
    entityId: userId,
    description: `Admin menghapus akun pengguna secara permanen: ${existing.fullName} (@${existing.username}, ${existing.roleCode}).`,
    beforeData: {
      username: existing.username,
      email: existing.email,
      fullName: existing.fullName,
      nip: existing.nip,
      jabatan: existing.jabatan,
      unitKerja: existing.unitKerja,
      roleCode: existing.roleCode,
      isActive: existing.isActive,
    },
  });
}

// =========================================================================
// OFFICE SETTINGS & BASE SEED
// =========================================================================

let baseSeedCategoriesChecked = false;
let officerSeededUid: string | null = null;

export async function ensureBaseSeed(actor: AuthUser): Promise<void> {
  const isOfficer = actor.roleCode === 'ADMIN_KANTOR' || actor.roleCode === 'PETUGAS_ARSIP';
  if (!isOfficer) {
    return;
  }
  if (baseSeedCategoriesChecked && officerSeededUid === actor.id) {
    return;
  }

  if (!baseSeedCategoriesChecked) {
    const categoryDefs = [
      {
        code: 'BT',
        name: 'Buku Tanah',
        description: 'Dokumen Buku Tanah pendaftaran hak atas tanah.',
      },
      {
        code: 'SU',
        name: 'Surat Ukur',
        description: 'Dokumen Surat Ukur bidang tanah dan gambar situasi.',
      },
      {
        code: 'WARKAH',
        name: 'Warkah',
        description: 'Berkas warkah permohonan pendaftaran dan pemeliharaan data tanah.',
      },
    ];

    for (const cat of categoryDefs) {
      const snap = await fsGetDoc('archive_categories', cat.code);
      if (!snap.exists()) {
        await fsSetDoc('archive_categories', cat.code, {
          code: cat.code,
          name: cat.name,
          description: cat.description,
          isSystem: true,
          customFieldsSchema: [],
          isActive: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    baseSeedCategoriesChecked = true;
  }

  if (actor.roleCode === 'ADMIN_KANTOR') {
    const settingsSnap = await fsGetDoc('office_settings', 'main');
    if (!settingsSnap.exists()) {
      await fsSetDoc('office_settings', 'main', {
        ...DEFAULT_OFFICE_SETTINGS,
        lastBackupAt: null,
        lastBackupStatus: null,
        lastBackupMessage: null,
        updatedById: actor.id,
        updatedAt: serverTimestamp(),
      });
    }
  }

  await backfillOfficerDirectory().catch(() => {});
  officerSeededUid = actor.id;
}

const STATIC_META_TTL_MS = 300_000;
let officeSettingsCache: { fetchedAt: number; data: OfficeSettingsData } | null = null;

function invalidateOfficeSettingsCache() {
  officeSettingsCache = null;
}

export async function getOfficeSettings(forceRefresh = false): Promise<OfficeSettingsData> {
  if (
    !forceRefresh &&
    officeSettingsCache &&
    Date.now() - officeSettingsCache.fetchedAt < STATIC_META_TTL_MS
  ) {
    return officeSettingsCache.data;
  }

  const snap = await fsGetDoc('office_settings', 'main');
  if (!snap.exists()) {
    const fallback: OfficeSettingsData = {
      id: 'main',
      ...DEFAULT_OFFICE_SETTINGS,
      lastBackupAt: null,
      lastBackupStatus: null,
      lastBackupMessage: null,
      updatedById: null,
      updatedAt: new Date().toISOString(),
    };
    officeSettingsCache = { fetchedAt: Date.now(), data: fallback };
    return fallback;
  }
  const d = snap.data();
  const mapped: OfficeSettingsData = {
    id: snap.id,
    officeName: String(d.officeName || DEFAULT_OFFICE_SETTINGS.officeName),
    ministryName: String(d.ministryName || DEFAULT_OFFICE_SETTINGS.ministryName),
    officeAddress: String(d.officeAddress || DEFAULT_OFFICE_SETTINGS.officeAddress),
    officePhone: d.officePhone ?? DEFAULT_OFFICE_SETTINGS.officePhone,
    officeEmail: d.officeEmail ?? DEFAULT_OFFICE_SETTINGS.officeEmail,
    headOfArchiveName: d.headOfArchiveName ?? DEFAULT_OFFICE_SETTINGS.headOfArchiveName,
    headOfArchiveNip: d.headOfArchiveNip ?? DEFAULT_OFFICE_SETTINGS.headOfArchiveNip,
    defaultLoanDays: Number(d.defaultLoanDays || 7),
    backupScheduleCron: String(d.backupScheduleCron || '0 2 * * *'),
    backupRetentionDays: Number(d.backupRetentionDays || 30),
    lastBackupAt: toOptIso(d.lastBackupAt),
    lastBackupStatus: d.lastBackupStatus ?? null,
    lastBackupMessage: d.lastBackupMessage ?? null,
    updatedById: d.updatedById ?? null,
    updatedAt: toIso(d.updatedAt),
  };
  officeSettingsCache = { fetchedAt: Date.now(), data: mapped };
  return mapped;
}

export async function updateOfficeSettings(
  actor: AuthUser,
  input: {
    officeName: string;
    ministryName: string;
    officeAddress: string;
    officePhone?: string;
    officeEmail?: string;
    headOfArchiveName?: string;
    headOfArchiveNip?: string;
    defaultLoanDays: number;
    backupScheduleCron: string;
    backupRetentionDays: number;
  }
): Promise<OfficeSettingsData> {
  const existing = await fsGetDoc('office_settings', 'main');
  const prev = existing.exists() ? existing.data() : null;

  const payload = {
    officeName: input.officeName.trim(),
    ministryName: input.ministryName.trim(),
    officeAddress: input.officeAddress.trim(),
    officePhone: input.officePhone?.trim() || null,
    officeEmail: input.officeEmail?.trim() || null,
    headOfArchiveName: input.headOfArchiveName?.trim() || null,
    headOfArchiveNip: input.headOfArchiveNip?.trim() || null,
    defaultLoanDays: Math.min(90, Math.max(1, Math.round(Number(input.defaultLoanDays) || 7))),
    backupScheduleCron: input.backupScheduleCron.trim() || '0 2 * * *',
    backupRetentionDays: Math.min(365, Math.max(1, Math.round(Number(input.backupRetentionDays) || 30))),
    lastBackupAt: prev?.lastBackupAt ?? null,
    lastBackupStatus: prev?.lastBackupStatus ?? null,
    lastBackupMessage: prev?.lastBackupMessage ?? null,
    updatedById: actor.id,
    updatedAt: serverTimestamp(),
  };

  if (existing.exists()) {
    await fsUpdateDoc('office_settings', 'main', payload);
  } else {
    await fsSetDoc('office_settings', 'main', payload);
  }
  invalidateOfficeSettingsCache();

  await writeAudit(actor, {
    action: 'SETTINGS_UPDATE',
    entityType: 'office_settings',
    entityId: 'main',
    description: 'Admin memperbarui pengaturan instansi dan kebijakan backup.',
    beforeData: prev
      ? {
          officeName: prev.officeName,
          defaultLoanDays: prev.defaultLoanDays,
        }
      : null,
    afterData: {
      officeName: payload.officeName,
      defaultLoanDays: payload.defaultLoanDays,
    },
  });

  return await getOfficeSettings(true);
}

// =========================================================================
// REAL-TIME NOTIFICATIONS
// =========================================================================

function mapNotificationDoc(id: string, data: DocumentData): NotificationItem {
  return {
    id,
    title: String(data.title || ''),
    message: String(data.message || ''),
    type: String(data.type || 'INFO'),
    relatedEntity: data.relatedEntity ?? null,
    relatedId: data.relatedId ?? null,
    isRead: Boolean(data.isRead),
    createdAt: toIso(data.createdAt),
  };
}

export function subscribeNotifications(
  uid: string,
  onData: (items: NotificationItem[]) => void
): () => void {
  let activeUnsub: (() => void) | null = null;
  let disposed = false;

  const subscribeFallback = () => {
    if (disposed) return;
    activeUnsub = onSnapshot(
      query(collection(db, 'users', uid, 'notifications'), limit(40)),
      (snapshot) => {
        const items = snapshot.docs
          .map((d) => mapNotificationDoc(d.id, d.data()))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 30);
        onData(items);
      },
      () => {
        // ignore listener failure after fallback
      }
    );
  };

  const primaryQuery = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('createdAt', 'desc'),
    limit(30)
  );
  activeUnsub = onSnapshot(
    primaryQuery,
    (snapshot) => {
      const items = snapshot.docs.map((d) => mapNotificationDoc(d.id, d.data()));
      onData(items);
    },
    () => {
      if (activeUnsub) {
        activeUnsub();
        activeUnsub = null;
      }
      subscribeFallback();
    }
  );

  return () => {
    disposed = true;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}

export interface OfficerPendingAlert {
  id: string;
  title: string;
  message: string;
  type: 'INFO';
  relatedEntity: 'loan_requests' | 'return_transactions';
  relatedId: string;
  createdAt: string;
}

export function subscribeOfficerPendingAlerts(
  onData: (alerts: OfficerPendingAlert[]) => void
): () => void {
  let pendingLoans: OfficerPendingAlert[] = [];
  let pendingReturns: OfficerPendingAlert[] = [];

  const emit = () => {
    const merged = [...pendingLoans, ...pendingReturns].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    onData(merged);
  };

  const unsubLoans = onSnapshot(
    query(
      collection(db, 'loan_requests'),
      where('status', '==', 'MENUNGGU_PERSETUJUAN'),
      limit(30)
    ),
    (snap) => {
      pendingLoans = snap.docs.map((d) => {
        const data = d.data();
        const reqNum = String(data.requestNumber || d.id);
        const borrowerName = String(data.borrowerName || 'Peminjam');
        return {
          id: `pending_loan_${d.id}`,
          title: 'Permohonan Peminjaman Baru',
          message: `${borrowerName} mengajukan permohonan ${reqNum} (Menunggu Persetujuan).`,
          type: 'INFO' as const,
          relatedEntity: 'loan_requests' as const,
          relatedId: d.id,
          createdAt: toIso(data.requestDate || data.createdAt),
        };
      });
      emit();
    },
    () => {
      // non-blocking
    }
  );

  const unsubReturns = onSnapshot(
    query(
      collection(db, 'return_transactions'),
      where('status', '==', 'MENUNGGU_PEMERIKSAAN'),
      limit(30)
    ),
    (snap) => {
      pendingReturns = snap.docs.map((d) => {
        const data = d.data();
        const retNum = String(data.returnNumber || d.id);
        return {
          id: `pending_ret_${d.id}`,
          title: 'Pengajuan Pengembalian Arsip',
          message: `Pengembalian ${retNum} menunggu pemeriksaan fisik arsip.`,
          type: 'INFO' as const,
          relatedEntity: 'return_transactions' as const,
          relatedId: d.id,
          createdAt: toIso(data.returnDate || data.createdAt),
        };
      });
      emit();
    },
    () => {
      // non-blocking
    }
  );

  return () => {
    unsubLoans();
    unsubReturns();
  };
}

export async function listNotifications(uid: string): Promise<NotificationItem[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', uid, 'notifications'),
        orderBy('createdAt', 'desc'),
        limit(30)
      )
    );
    return snap.docs.map((d) => mapNotificationDoc(d.id, d.data()));
  } catch {
    const fallbackSnap = await fsGetDocs(
      `users/${uid}/notifications`,
      query(collection(db, 'users', uid, 'notifications'), limit(40))
    );
    return fallbackSnap.docs
      .map((d) => mapNotificationDoc(d.id, d.data()))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 30);
  }
}

export async function markNotificationRead(uid: string, notifId: string): Promise<void> {
  if (notifId === 'all') {
    const snap = await fsGetDocs(
      `users/${uid}/notifications`,
      query(collection(db, 'users', uid, 'notifications'), where('isRead', '==', false))
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.forEach((d) => {
      batch.update(d.ref, { isRead: true });
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/notifications`);
    }
  } else {
    if (notifId.startsWith('pending_loan_') || notifId.startsWith('pending_ret_')) {
      return;
    }
    await fsUpdateDoc(`users/${uid}/notifications`, notifId, { isRead: true });
  }
}

// =========================================================================
// ARCHIVES, CATEGORIES & BT <-> SU RELATIONS
// =========================================================================

const ARCHIVE_CATALOG_TTL_MS = 120_000;

interface ArchiveCatalogCacheEntry {
  fetchedAt: number;
  enriched: ArchiveItem[];
  rels: Array<{ id: string; bukuTanahId: string; suratUkurId: string }>;
  byId: Map<string, ArchiveItem>;
}

let categoriesCache: { fetchedAt: number; items: ArchiveCategory[] } | null = null;
let archiveCatalogCache: ArchiveCatalogCacheEntry | null = null;
let archiveCatalogInflight: Promise<ArchiveCatalogCacheEntry> | null = null;

export function invalidateArchiveCatalogCache() {
  archiveCatalogCache = null;
  archiveCatalogInflight = null;
}

function invalidateCategoriesCache() {
  categoriesCache = null;
}

export async function listCategories(forceRefresh = false): Promise<ArchiveCategory[]> {
  if (
    !forceRefresh &&
    categoriesCache &&
    Date.now() - categoriesCache.fetchedAt < STATIC_META_TTL_MS
  ) {
    return categoriesCache.items;
  }
  const snap = await fsGetDocs('archive_categories', query(collection(db, 'archive_categories')));
  const items = snap.docs
    .map((d) => mapCategoryDoc(d.id, d.data()))
    .filter((c) => c.isActive)
    .sort((a, b) => {
      if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
      return a.name.localeCompare(b.name, 'id');
    });
  categoriesCache = { fetchedAt: Date.now(), items };
  return items;
}

export async function createCategory(
  actor: AuthUser,
  input: {
    code: string;
    name: string;
    description?: string;
    customFieldsSchema?: Array<{
      key: string;
      label: string;
      type: 'text' | 'number' | 'date';
      required?: boolean;
    }>;
  }
): Promise<ArchiveCategory> {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{2,20}$/.test(code)) {
    throw new Error('Kode kategori harus 2-20 karakter (huruf besar, angka, _ atau -).');
  }
  const existing = await fsGetDoc('archive_categories', code);
  if (existing.exists()) {
    throw new Error('Kode kategori sudah digunakan.');
  }

  await fsSetDoc('archive_categories', code, {
    code,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    isSystem: false,
    customFieldsSchema: input.customFieldsSchema || [],
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  invalidateCategoriesCache();

  await writeAudit(actor, {
    action: 'CATEGORY_CREATE',
    entityType: 'archive_categories',
    entityId: code,
    description: `Menambahkan kategori arsip baru: ${input.name.trim()} (${code}).`,
    afterData: { code, name: input.name.trim() },
  });

  const saved = await fsGetDoc('archive_categories', code);
  return mapCategoryDoc(saved.id, saved.data()!);
}

export async function updateCategory(
  id: string,
  input: {
    name?: string;
    description?: string | null;
    customFieldsSchema?: Array<{
      key: string;
      label: string;
      type: 'text' | 'number' | 'date';
      required?: boolean;
    }>;
  }
): Promise<ArchiveCategory> {
  const existing = await fsGetDoc('archive_categories', id);
  if (!existing.exists()) throw new Error('Kategori tidak ditemukan.');
  const prev = existing.data()!;
  await fsUpdateDoc('archive_categories', id, {
    name: input.name !== undefined ? input.name.trim() : prev.name,
    description: input.description !== undefined ? input.description : (prev.description ?? null),
    customFieldsSchema: input.customFieldsSchema ?? prev.customFieldsSchema ?? [],
    updatedAt: serverTimestamp(),
  });
  invalidateCategoriesCache();
  const saved = await fsGetDoc('archive_categories', id);
  return mapCategoryDoc(saved.id, saved.data()!);
}

function toLinkedSummary(a: ArchiveItem): LinkedArchiveSummary {
  return {
    id: a.id,
    kodeArsip: a.kodeArsip,
    categoryCode: a.categoryCode,
    desa: a.desa,
    kecamatan: a.kecamatan,
    namaPemegangHak: a.namaPemegangHak ?? null,
    nomorHak: a.nomorHak ?? null,
    nomorSuratUkur: a.nomorSuratUkur ?? null,
    tahunSu: a.tahunSu ?? null,
    status: a.status,
    lokasiPenyimpanan: a.lokasiPenyimpanan,
    rak: a.rak,
    lemari: a.lemari,
    nomorBoks: a.nomorBoks,
  };
}

async function fetchAllActiveArchivesAndRelations(
  forceRefresh = false
): Promise<ArchiveCatalogCacheEntry> {
  if (
    !forceRefresh &&
    archiveCatalogCache &&
    Date.now() - archiveCatalogCache.fetchedAt < ARCHIVE_CATALOG_TTL_MS
  ) {
    return archiveCatalogCache;
  }

  if (!forceRefresh && archiveCatalogInflight) {
    return archiveCatalogInflight;
  }

  const loader = (async (): Promise<ArchiveCatalogCacheEntry> => {
    const [archSnap, relSnap] = await Promise.all([
      fsGetDocs('archives', query(collection(db, 'archives'))),
      fsGetDocs('archive_relations', query(collection(db, 'archive_relations'))),
    ]);

    const activeArchives = archSnap.docs
      .filter((d) => !d.data().deletedAt)
      .map((d) => mapArchiveDoc(d.id, d.data()));

    const archiveMap = new Map(activeArchives.map((a) => [a.id, a]));
    const rels = relSnap.docs.map((d) => ({
      id: d.id,
      bukuTanahId: String(d.data().bukuTanahId || ''),
      suratUkurId: String(d.data().suratUkurId || ''),
    }));

    const suByBt = new Map<string, LinkedArchiveSummary[]>();
    const btBySu = new Map<string, LinkedArchiveSummary[]>();
    for (const r of rels) {
      const su = archiveMap.get(r.suratUkurId);
      const bt = archiveMap.get(r.bukuTanahId);
      if (su && bt) {
        const suList = suByBt.get(bt.id);
        if (suList) suList.push(toLinkedSummary(su));
        else suByBt.set(bt.id, [toLinkedSummary(su)]);

        const btList = btBySu.get(su.id);
        if (btList) btList.push(toLinkedSummary(bt));
        else btBySu.set(su.id, [toLinkedSummary(bt)]);
      }
    }

    const enriched = activeArchives.map((row) => ({
      ...row,
      relatedSuratUkur: suByBt.get(row.id) || [],
      relatedBukuTanah: btBySu.get(row.id) || [],
    }));

    const entry: ArchiveCatalogCacheEntry = {
      fetchedAt: Date.now(),
      enriched,
      rels,
      byId: new Map(enriched.map((a) => [a.id, a])),
    };
    archiveCatalogCache = entry;
    return entry;
  })();

  archiveCatalogInflight = loader;
  try {
    return await loader;
  } finally {
    if (archiveCatalogInflight === loader) {
      archiveCatalogInflight = null;
    }
  }
}

async function hydrateArchiveRelations(arch: ArchiveItem): Promise<ArchiveItem> {
  const [btRelSnap, suRelSnap] = await Promise.all([
    fsGetDocs(
      'archive_relations',
      query(collection(db, 'archive_relations'), where('bukuTanahId', '==', arch.id))
    ),
    fsGetDocs(
      'archive_relations',
      query(collection(db, 'archive_relations'), where('suratUkurId', '==', arch.id))
    ),
  ]);

  const suIds = btRelSnap.docs.map((d) => String(d.data().suratUkurId || '')).filter(Boolean);
  const btIds = suRelSnap.docs.map((d) => String(d.data().bukuTanahId || '')).filter(Boolean);
  const linkedIds = Array.from(new Set([...suIds, ...btIds]));

  if (linkedIds.length === 0) {
    return { ...arch, relatedSuratUkur: [], relatedBukuTanah: [] };
  }

  const linkedDocs = await fsGetDocsByFieldIn('archives', documentId(), linkedIds);
  const linkedMap = new Map(
    linkedDocs
      .filter((d) => d.exists() && !d.data()?.deletedAt)
      .map((d) => [d.id, mapArchiveDoc(d.id, d.data()!)])
  );

  return {
    ...arch,
    relatedSuratUkur: suIds
      .map((id) => linkedMap.get(id))
      .filter((x): x is ArchiveItem => Boolean(x))
      .map(toLinkedSummary),
    relatedBukuTanah: btIds
      .map((id) => linkedMap.get(id))
      .filter((x): x is ArchiveItem => Boolean(x))
      .map(toLinkedSummary),
  };
}

function filterArchivesList(
  rows: ArchiveItem[],
  params: Record<string, string | undefined>
): ArchiveItem[] {
  let list = rows;
  const search = params.search?.trim().toLowerCase() || '';
  if (search) {
    list = list.filter((a) =>
      [
        a.kodeArsip,
        a.desa,
        a.kecamatan,
        a.namaPemegangHak,
        a.nomorHak,
        a.nomorSuratUkur,
        a.nomorBerkas,
        a.namaPemohon,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(search))
    );
  }
  if (params.categoryCode && params.categoryCode !== 'ALL') {
    list = list.filter((a) => a.categoryCode === params.categoryCode);
  }
  if (params.status && params.status !== 'ALL') {
    list = list.filter((a) => a.status === params.status);
  }
  if (params.desa?.trim()) {
    const d = params.desa.trim().toLowerCase();
    list = list.filter((a) => a.desa.toLowerCase().includes(d));
  }
  if (params.kecamatan?.trim()) {
    const k = params.kecamatan.trim().toLowerCase();
    list = list.filter((a) => a.kecamatan.toLowerCase().includes(k));
  }
  if (params.nomorHak?.trim()) {
    const nh = params.nomorHak.trim().toLowerCase();
    list = list.filter((a) => (a.nomorHak || '').toLowerCase().includes(nh));
  }
  if (params.isDemo === 'true') {
    list = list.filter((a) => a.isDemo);
  } else if (params.isDemo === 'false') {
    list = list.filter((a) => !a.isDemo);
  }

  if (params.sort === 'code_asc') {
    list = [...list].sort((a, b) => a.kodeArsip.localeCompare(b.kodeArsip, 'id'));
  } else {
    list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return list;
}

export async function listArchives(params: Record<string, string | undefined>) {
  const { enriched } = await fetchAllActiveArchivesAndRelations();
  const filtered = filterArchivesList(enriched, params);

  const page = Math.max(1, Number(params.page) || 1);
  let limitVal = Math.min(100, Math.max(1, Number(params.limit) || 20));
  let offset = (page - 1) * limitVal;

  const rawStart = params.rangeStart !== undefined ? Number(params.rangeStart) : NaN;
  const rawEnd = params.rangeEnd !== undefined ? Number(params.rangeEnd) : NaN;
  if (Number.isFinite(rawStart) && Number.isFinite(rawEnd) && rawStart >= 1 && rawEnd >= rawStart) {
    const start = Math.floor(rawStart);
    const end = Math.floor(rawEnd);
    offset = start - 1;
    limitVal = Math.min(100, Math.max(1, end - start + 1));
  }

  const sliced = filtered.slice(offset, offset + limitVal);

  return {
    archives: sliced,
    pagination: {
      page,
      limit: limitVal,
      total: filtered.length,
      totalPages: Math.max(1, Math.ceil(filtered.length / limitVal)),
      rangeStart: sliced.length > 0 ? offset + 1 : 0,
      rangeEnd: offset + sliced.length,
    },
  };
}

export async function getArchiveDetail(id: string) {
  const uid = auth.currentUser?.uid || '';
  const cacheFresh =
    archiveCatalogCache && Date.now() - archiveCatalogCache.fetchedAt < ARCHIVE_CATALOG_TTL_MS;
  const cachedArchive = cacheFresh ? archiveCatalogCache!.byId.get(id) : undefined;

  let archive: ArchiveItem;
  if (cachedArchive) {
    archive = cachedArchive;
  } else {
    const snap = await fsGetDoc('archives', id);
    if (!snap.exists() || snap.data().deletedAt) {
      throw new Error('Arsip tidak ditemukan.');
    }
    archive = await hydrateArchiveRelations(mapArchiveDoc(snap.id, snap.data()));
  }

  const profile = uid ? await getUserProfile(uid) : null;
  const isOfficer =
    profile?.roleCode === 'ADMIN_KANTOR' || profile?.roleCode === 'PETUGAS_ARSIP';

  const itemsQuery = isOfficer
    ? query(collection(db, 'loan_items'), where('archiveId', '==', id), limit(25))
    : query(collection(db, 'loan_items'), where('borrowerId', '==', uid));

  const itemsSnap = await fsGetDocs('loan_items', itemsQuery);
  const matchedItemDocs = isOfficer
    ? itemsSnap.docs
    : itemsSnap.docs.filter((d) => String(d.data().archiveId || '') === id);

  const loanHistory: Array<{
    loanItemId: string;
    itemStatus: string;
    returnedAt: string | null;
    returnCondition: string | null;
    requestNumber: string;
    borrowerName: string;
    borrowerUnitKerja: string;
    requestDate: string;
    plannedReturnDate: string;
    loanStatus: string;
  }> = [];

  if (matchedItemDocs.length > 0) {
    const loanIds = Array.from(
      new Set(matchedItemDocs.map((d) => String(d.data().loanRequestId)))
    ).slice(0, 20);
    const loanMap = new Map<string, LoanRequest>();
    await Promise.all(
      loanIds.map(async (lid) => {
        const lSnap = await fsGetDoc('loan_requests', lid);
        if (lSnap.exists()) {
          loanMap.set(lid, mapLoanRequestDoc(lSnap.id, lSnap.data()));
        }
      })
    );

    matchedItemDocs.forEach((d) => {
      const li = mapLoanItemDoc(d.id, d.data());
      const lr = loanMap.get(li.loanRequestId);
      if (!lr) return;
      loanHistory.push({
        loanItemId: li.id,
        itemStatus: li.itemStatus,
        returnedAt: li.returnedAt ?? null,
        returnCondition: li.returnCondition ?? null,
        requestNumber: lr.requestNumber,
        borrowerName: lr.borrowerName,
        borrowerUnitKerja: lr.borrowerUnitKerja,
        requestDate: lr.requestDate,
        plannedReturnDate: lr.plannedReturnDate,
        loanStatus: lr.status,
      });
    });

    loanHistory.sort((a, b) => b.requestDate.localeCompare(a.requestDate));
  }

  return { archive, loanHistory: loanHistory.slice(0, 20) };
}

export interface ArchiveInputPayload {
  kodeArsip?: string;
  categoryCode: string;
  desa: string;
  kecamatan: string;
  namaPemegangHak?: string | null;
  jenisHak?: string | null;
  nomorHak?: string | null;
  nomorSuratUkur?: string | null;
  tahunSu?: number | null;
  nomorBerkas?: string | null;
  jenisKegiatan?: string | null;
  tahunKegiatan?: number | null;
  namaPemohon?: string | null;
  tahun?: number | null;
  lokasiPenyimpanan: string;
  rak: string;
  lemari: string;
  nomorBoks: string;
  keterangan?: string | null;
  customData?: Record<string, string | number | null>;
  linkedArchiveId?: string | null;
}

async function generateArchiveCodeInTx(tx: Transaction, categoryCode: string, seqSnap?: { exists: () => boolean; data: () => DocumentData | undefined }) {
  const year = new Date().getFullYear();
  const cleanCode = categoryCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'ARS';
  const seqKey = `ARCHIVE_${cleanCode}_${year}`;
  const next = await nextSequence(tx, seqKey, seqSnap);
  return `${cleanCode}-${year}-${pad4(next)}`;
}

async function upsertBtSuRelation(
  bukuTanahId: string,
  suratUkurId: string,
  actorId: string
) {
  const relId = `${bukuTanahId}__${suratUkurId}`;
  const existing = await fsGetDoc('archive_relations', relId);
  if (!existing.exists()) {
    await fsSetDoc('archive_relations', relId, {
      bukuTanahId,
      suratUkurId,
      relationType: 'BT_SU',
      notes: null,
      createdById: actorId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
}

async function ensureLinkedSuArchive(
  sourceArchive: ArchiveItem,
  suCategory: ArchiveCategory | undefined,
  actor: AuthUser,
  allActive?: ArchiveItem[]
): Promise<{ autoCreatedSu: boolean; linked: boolean }> {
  const suNumber = sourceArchive.nomorSuratUkur?.trim();
  if (!suNumber) return { autoCreatedSu: false, linked: false };

  let candidateList: ArchiveItem[];
  if (allActive) {
    candidateList = allActive;
  } else {
    const suSnap = await fsGetDocs(
      'archives',
      query(collection(db, 'archives'), where('nomorSuratUkur', '==', suNumber))
    );
    candidateList = suSnap.docs
      .filter((d) => !d.data().deletedAt)
      .map((d) => mapArchiveDoc(d.id, d.data()));
  }

  if (sourceArchive.categoryCode === 'SU') {
    const matchingBts = candidateList.filter(
      (a) =>
        a.categoryCode === 'BT' &&
        (a.nomorSuratUkur || '').trim().toLowerCase() === suNumber.toLowerCase() &&
        a.desa.trim().toLowerCase() === sourceArchive.desa.trim().toLowerCase() &&
        a.kecamatan.trim().toLowerCase() === sourceArchive.kecamatan.trim().toLowerCase()
    );
    for (const bt of matchingBts) {
      await upsertBtSuRelation(bt.id, sourceArchive.id, actor.id);
    }
    return { autoCreatedSu: false, linked: matchingBts.length > 0 };
  }

  let targetSu = candidateList.find(
    (a) =>
      a.categoryCode === 'SU' &&
      (a.nomorSuratUkur || '').trim().toLowerCase() === suNumber.toLowerCase() &&
      a.desa.trim().toLowerCase() === sourceArchive.desa.trim().toLowerCase() &&
      a.kecamatan.trim().toLowerCase() === sourceArchive.kecamatan.trim().toLowerCase()
  );

  let autoCreatedSu = false;

  if (!targetSu && suCategory) {
    const year = new Date().getFullYear();
    const seqKey = `ARCHIVE_SU_${year}`;
    const suId = newId('archives');
    const derivedTahunSu =
      sourceArchive.tahunSu ?? extractYearFromSu(suNumber) ?? sourceArchive.tahun ?? null;

    const suCode = await fsRunTx('archives', async (tx) => {
      const seqRef = doc(db, 'document_sequences', seqKey);
      const seqSnap = await tx.get(seqRef);
      const code = await generateArchiveCodeInTx(tx, 'SU', seqSnap);

      tx.set(doc(db, 'archives', suId), {
        kodeArsip: code,
        categoryId: suCategory.id,
        categoryCode: 'SU',
        desa: sourceArchive.desa,
        kecamatan: sourceArchive.kecamatan,
        namaPemegangHak: sourceArchive.namaPemegangHak || null,
        jenisHak: null,
        nomorHak: sourceArchive.nomorHak || null,
        nomorSuratUkur: suNumber,
        tahunSu: derivedTahunSu,
        nomorBerkas: null,
        jenisKegiatan: null,
        tahunKegiatan: null,
        namaPemohon: null,
        tahun: derivedTahunSu,
        lokasiPenyimpanan: sourceArchive.lokasiPenyimpanan,
        rak: sourceArchive.rak,
        lemari: sourceArchive.lemari,
        nomorBoks: sourceArchive.nomorBoks,
        status: 'TERSEDIA',
        keterangan: `Otomatis terisi dari arsip ${sourceArchive.kodeArsip}`,
        customData: {},
        isDemo: false,
        createdById: actor.id,
        updatedById: actor.id,
        deletedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return code;
    });

    const createdSnap = await fsGetDoc('archives', suId);
    if (createdSnap.exists()) {
      targetSu = mapArchiveDoc(createdSnap.id, createdSnap.data());
      if (allActive) allActive.push(targetSu);
      autoCreatedSu = Boolean(suCode);
    }
  }

  let linked = false;
  if (targetSu && sourceArchive.categoryCode === 'BT') {
    await upsertBtSuRelation(sourceArchive.id, targetSu.id, actor.id);
    linked = true;
  }

  return { autoCreatedSu, linked };
}

export async function createArchive(actor: AuthUser, input: ArchiveInputPayload) {
  const catCode = input.categoryCode.trim().toUpperCase();
  const categories = await listCategories();
  const category = categories.find((c) => c.code.toUpperCase() === catCode);
  if (!category) throw new Error('Kategori arsip tidak ditemukan.');

  const manualCode = input.kodeArsip?.trim();
  if (manualCode) {
    const dupSnap = await fsGetDocs(
      'archives',
      query(collection(db, 'archives'), where('kodeArsip', '==', manualCode))
    );
    const hasDup = dupSnap.docs.some((d) => !d.data().deletedAt);
    if (hasDup) throw new Error('Kode Arsip sudah digunakan.');
  }

  const year = new Date().getFullYear();
  const cleanCode = category.code.replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'ARS';
  const seqKey = `ARCHIVE_${cleanCode}_${year}`;
  const archiveId = newId('archives');

  await fsRunTx('archives', async (tx) => {
    const seqSnap = manualCode
      ? undefined
      : await tx.get(doc(db, 'document_sequences', seqKey));
    const kodeArsip = manualCode || (await generateArchiveCodeInTx(tx, category.code, seqSnap));

    tx.set(doc(db, 'archives', archiveId), {
      kodeArsip,
      categoryId: category.id,
      categoryCode: category.code,
      desa: input.desa.trim(),
      kecamatan: input.kecamatan.trim(),
      namaPemegangHak: input.namaPemegangHak?.trim() || null,
      jenisHak: input.jenisHak?.trim() || null,
      nomorHak: input.nomorHak?.trim() || null,
      nomorSuratUkur: input.nomorSuratUkur?.trim() || null,
      tahunSu: input.tahunSu ?? null,
      nomorBerkas: input.nomorBerkas?.trim() || null,
      jenisKegiatan: input.jenisKegiatan?.trim() || null,
      tahunKegiatan: input.tahunKegiatan ?? null,
      namaPemohon: input.namaPemohon?.trim() || null,
      tahun: input.tahun ?? null,
      lokasiPenyimpanan: input.lokasiPenyimpanan.trim(),
      rak: input.rak.trim(),
      lemari: input.lemari.trim(),
      nomorBoks: input.nomorBoks.trim(),
      status: 'TERSEDIA',
      keterangan: input.keterangan?.trim() || null,
      customData: input.customData || {},
      isDemo: false,
      createdById: actor.id,
      updatedById: actor.id,
      deletedAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    writeAuditInTx(tx, actor, {
      action: 'ARCHIVE_CREATE',
      entityType: 'archives',
      entityId: archiveId,
      description: `Menambahkan arsip ${category.code} (${kodeArsip}).`,
      afterData: {
        kodeArsip,
        categoryCode: category.code,
        desa: input.desa.trim(),
        kecamatan: input.kecamatan.trim(),
        linkedArchiveId: input.linkedArchiveId || null,
      },
    });
  });

  const createdSnap = await fsGetDoc('archives', archiveId);
  const createdArchive = mapArchiveDoc(createdSnap.id, createdSnap.data()!);

  if (input.linkedArchiveId) {
    const targetSnap = await fsGetDoc('archives', input.linkedArchiveId).catch(() => null);
    if (targetSnap && targetSnap.exists() && !targetSnap.data().deletedAt) {
      const target = mapArchiveDoc(targetSnap.id, targetSnap.data());
      if (category.code === 'BT' && target.categoryCode === 'SU') {
        await upsertBtSuRelation(createdArchive.id, target.id, actor.id);
      } else if (category.code === 'SU' && target.categoryCode === 'BT') {
        await upsertBtSuRelation(target.id, createdArchive.id, actor.id);
      }
    }
  } else if (createdArchive.nomorSuratUkur) {
    const suCategory = categories.find((c) => c.code === 'SU');
    await ensureLinkedSuArchive(createdArchive, suCategory, actor);
  }

  invalidateArchiveCatalogCache();
  return { archive: await hydrateArchiveRelations(createdArchive) };
}

export async function updateArchive(
  actor: AuthUser,
  archiveId: string,
  input: Partial<ArchiveInputPayload>
) {
  const existingSnap = await fsGetDoc('archives', archiveId);
  if (!existingSnap.exists() || existingSnap.data().deletedAt) {
    throw new Error('Arsip tidak ditemukan.');
  }
  const existing = mapArchiveDoc(existingSnap.id, existingSnap.data());

  if (input.kodeArsip && input.kodeArsip.trim() !== existing.kodeArsip) {
    const dupSnap = await fsGetDocs(
      'archives',
      query(collection(db, 'archives'), where('kodeArsip', '==', input.kodeArsip.trim()))
    );
    const hasDup = dupSnap.docs.some((d) => d.id !== archiveId && !d.data().deletedAt);
    if (hasDup) throw new Error('Kode Arsip sudah digunakan oleh arsip lain.');
  }

  const nextKode = input.kodeArsip?.trim() || existing.kodeArsip;
  const nextDesa = input.desa !== undefined ? input.desa.trim() : existing.desa;
  const nextKec = input.kecamatan !== undefined ? input.kecamatan.trim() : existing.kecamatan;
  const nextPemegang =
    input.namaPemegangHak !== undefined ? input.namaPemegangHak || null : existing.namaPemegangHak ?? null;
  const nextNomorHak =
    input.nomorHak !== undefined ? input.nomorHak || null : existing.nomorHak ?? null;
  const nextSu =
    input.nomorSuratUkur !== undefined ? input.nomorSuratUkur || null : existing.nomorSuratUkur ?? null;
  const nextLokasi =
    input.lokasiPenyimpanan !== undefined ? input.lokasiPenyimpanan.trim() : existing.lokasiPenyimpanan;

  await fsUpdateDoc('archives', archiveId, {
    kodeArsip: nextKode,
    desa: nextDesa,
    kecamatan: nextKec,
    namaPemegangHak: nextPemegang,
    jenisHak: input.jenisHak !== undefined ? input.jenisHak || null : existing.jenisHak ?? null,
    nomorHak: nextNomorHak,
    nomorSuratUkur: nextSu,
    tahunSu: input.tahunSu !== undefined ? input.tahunSu : existing.tahunSu ?? null,
    nomorBerkas: input.nomorBerkas !== undefined ? input.nomorBerkas || null : existing.nomorBerkas ?? null,
    jenisKegiatan:
      input.jenisKegiatan !== undefined ? input.jenisKegiatan || null : existing.jenisKegiatan ?? null,
    tahunKegiatan: input.tahunKegiatan !== undefined ? input.tahunKegiatan : existing.tahunKegiatan ?? null,
    namaPemohon: input.namaPemohon !== undefined ? input.namaPemohon || null : existing.namaPemohon ?? null,
    tahun: input.tahun !== undefined ? input.tahun : existing.tahun ?? null,
    lokasiPenyimpanan: nextLokasi,
    rak: input.rak !== undefined ? input.rak.trim() : existing.rak,
    lemari: input.lemari !== undefined ? input.lemari.trim() : existing.lemari,
    nomorBoks: input.nomorBoks !== undefined ? input.nomorBoks.trim() : existing.nomorBoks,
    keterangan: input.keterangan !== undefined ? input.keterangan || null : existing.keterangan ?? null,
    customData: input.customData !== undefined ? input.customData : existing.customData || {},
    updatedById: actor.id,
    updatedAt: serverTimestamp(),
  });

  if (input.linkedArchiveId !== undefined) {
    const relField = existing.categoryCode === 'BT' ? 'bukuTanahId' : 'suratUkurId';
    if (existing.categoryCode === 'BT' || existing.categoryCode === 'SU') {
      const relSnap = await fsGetDocs(
        'archive_relations',
        query(collection(db, 'archive_relations'), where(relField, '==', archiveId))
      );
      await Promise.all(relSnap.docs.map((r) => fsDeleteDoc('archive_relations', r.id)));
    }
    if (input.linkedArchiveId) {
      if (existing.categoryCode === 'BT') {
        await upsertBtSuRelation(archiveId, input.linkedArchiveId, actor.id);
      } else if (existing.categoryCode === 'SU') {
        await upsertBtSuRelation(input.linkedArchiveId, archiveId, actor.id);
      }
    }
  } else if (existing.categoryCode === 'BT' && nextSu) {
    const relSnap = await fsGetDocs(
      'archive_relations',
      query(collection(db, 'archive_relations'), where('bukuTanahId', '==', archiveId), limit(1))
    );
    if (relSnap.empty) {
      const updatedSnap = await fsGetDoc('archives', archiveId);
      const cats = await listCategories();
      const suCat = cats.find((c) => c.code === 'SU');
      if (updatedSnap.exists() && !updatedSnap.data().deletedAt) {
        await ensureLinkedSuArchive(mapArchiveDoc(updatedSnap.id, updatedSnap.data()), suCat, actor);
      }
    }
  }

  await writeAudit(actor, {
    action: 'ARCHIVE_UPDATE',
    entityType: 'archives',
    entityId: archiveId,
    description: `Memperbarui data arsip ${nextKode}.`,
    beforeData: {
      desa: existing.desa,
      kecamatan: existing.kecamatan,
      namaPemegangHak: existing.namaPemegangHak ?? null,
      nomorHak: existing.nomorHak ?? null,
      nomorSuratUkur: existing.nomorSuratUkur ?? null,
      lokasiPenyimpanan: existing.lokasiPenyimpanan,
    },
    afterData: {
      desa: nextDesa,
      kecamatan: nextKec,
      namaPemegangHak: nextPemegang,
      nomorHak: nextNomorHak,
      nomorSuratUkur: nextSu,
      lokasiPenyimpanan: nextLokasi,
    },
  });

  invalidateArchiveCatalogCache();
  const finalSnap = await fsGetDoc('archives', archiveId);
  return {
    archive: finalSnap.exists()
      ? await hydrateArchiveRelations(mapArchiveDoc(finalSnap.id, finalSnap.data()))
      : undefined,
  };
}

async function removeOrReleaseArchives(actor: AuthUser, targetRows: ArchiveItem[]) {
  if (targetRows.length === 0) return { hardDeletedCount: 0, softDeactivatedCount: 0 };
  const targetIdList = targetRows.map((r) => r.id);

  // Query only relations & references touching the target archives
  const [btRels, suRels, loanArchItems, loanPairItems, retItems] = await Promise.all([
    fsGetDocsByFieldIn('archive_relations', 'bukuTanahId', targetIdList),
    fsGetDocsByFieldIn('archive_relations', 'suratUkurId', targetIdList),
    fsGetDocsByFieldIn('loan_items', 'archiveId', targetIdList),
    fsGetDocsByFieldIn('loan_items', 'linkedPairArchiveId', targetIdList),
    fsGetDocsByFieldIn('return_items', 'archiveId', targetIdList),
  ]);

  const relIdsToDelete = Array.from(new Set([...btRels, ...suRels].map((d) => d.id)));
  await Promise.all(relIdsToDelete.map((rid) => fsDeleteDoc('archive_relations', rid)));

  const referencedIds = new Set<string>();
  for (const d of loanArchItems) {
    const aid = d.data()?.archiveId;
    if (aid) referencedIds.add(String(aid));
  }
  for (const d of loanPairItems) {
    const pid = d.data()?.linkedPairArchiveId;
    if (pid) referencedIds.add(String(pid));
  }
  for (const d of retItems) {
    const aid = d.data()?.archiveId;
    if (aid) referencedIds.add(String(aid));
  }

  let hardDeletedCount = 0;
  let softDeactivatedCount = 0;

  await Promise.all(
    targetRows.map(async (row) => {
      if (!referencedIds.has(row.id)) {
        await fsDeleteDoc('archives', row.id);
        hardDeletedCount++;
      } else {
        const releasedCode = row.kodeArsip.includes('__DEL_')
          ? row.kodeArsip
          : `${row.kodeArsip}__DEL_${row.id.slice(0, 8)}`;
        await fsUpdateDoc('archives', row.id, {
          kodeArsip: releasedCode,
          status: 'NONAKTIF',
          deletedAt: serverTimestamp(),
          updatedById: actor.id,
          updatedAt: serverTimestamp(),
        });
        softDeactivatedCount++;
      }
    })
  );

  invalidateArchiveCatalogCache();
  return { hardDeletedCount, softDeactivatedCount };
}

export async function deleteArchive(actor: AuthUser, archiveId: string) {
  const snap = await fsGetDoc('archives', archiveId);
  if (!snap.exists() || snap.data().deletedAt) {
    throw new Error('Arsip tidak ditemukan.');
  }
  const existing = mapArchiveDoc(snap.id, snap.data());
  if (existing.status === 'DIPINJAM' || existing.status === 'DIPESAN') {
    throw new Error('Arsip sedang dalam peminjaman aktif atau dipesan, tidak dapat dihapus.');
  }

  const outcome = await removeOrReleaseArchives(actor, [existing]);

  await writeAudit(actor, {
    action: outcome.hardDeletedCount > 0 ? 'ARCHIVE_DELETE' : 'ARCHIVE_DEACTIVATE',
    entityType: 'archives',
    entityId: archiveId,
    description:
      outcome.hardDeletedCount > 0
        ? `Menghapus permanen arsip ${existing.kodeArsip} dari database.`
        : `Menonaktifkan arsip ${existing.kodeArsip} (memiliki riwayat peminjaman) dan membebaskan kode arsip.`,
    beforeData: { kodeArsip: existing.kodeArsip, status: existing.status },
    afterData: {
      mode: outcome.hardDeletedCount > 0 ? 'HARD_DELETE' : 'NONAKTIF_RELEASED',
    },
  });

  return { success: true };
}

export async function bulkDeleteArchives(actor: AuthUser, ids: string[]) {
  const uniqueIds = Array.from(new Set(ids));
  if (uniqueIds.length === 0) throw new Error('Pilih minimal satu arsip yang valid untuk dihapus.');

  const docSnaps = await fsGetDocsByFieldIn('archives', documentId(), uniqueIds);
  const existingRows = docSnaps
    .filter((d) => d.exists() && !d.data()?.deletedAt)
    .map((d) => mapArchiveDoc(d.id, d.data()!));

  if (existingRows.length === 0) {
    throw new Error('Arsip terpilih tidak ditemukan atau sudah dihapus.');
  }

  const blocked = existingRows.filter((r) => r.status === 'DIPINJAM' || r.status === 'DIPESAN');
  if (blocked.length > 0) {
    const codes = blocked.slice(0, 5).map((b) => b.kodeArsip).join(', ');
    throw new Error(
      `Arsip ${codes}${blocked.length > 5 ? ` (+${blocked.length - 5} lainnya)` : ''} sedang dipinjam atau dipesan sehingga tidak dapat dihapus.`
    );
  }

  const outcome = await removeOrReleaseArchives(actor, existingRows);

  await writeAudit(actor, {
    action: 'ARCHIVE_BULK_DELETE',
    entityType: 'archives',
    description: `Menghapus ${existingRows.length} arsip secara massal (${outcome.hardDeletedCount} dihapus permanen, ${outcome.softDeactivatedCount} dinonaktifkan karena memiliki riwayat pinjam).`,
    afterData: {
      deletedCount: existingRows.length,
      hardDeletedCount: outcome.hardDeletedCount,
      softDeactivatedCount: outcome.softDeactivatedCount,
      kodeArsipSample: existingRows.slice(0, 50).map((r) => r.kodeArsip),
    },
  });

  return { success: true, deletedCount: existingRows.length, ...outcome };
}

export async function downloadExcelTemplateBlob(): Promise<Blob> {
  const res = await fetch('/api/docs/template-excel');
  if (!res.ok) throw new Error('Gagal mengunduh template Excel.');
  return await res.blob();
}

export async function exportArchivesBlob(
  format: 'excel' | 'pdf',
  params: Record<string, string | undefined>
): Promise<Blob> {
  const { enriched } = await fetchAllActiveArchivesAndRelations();
  const rows = filterArchivesList(enriched, { ...params, sort: 'code_asc' });

  if (format === 'excel') {
    const res = await fetch('/api/docs/export-excel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sheetName: 'Database_Arsip',
        fileName: 'database_arsip_sipar.xlsx',
        headers: [
          'No',
          'Kode Arsip',
          'Kategori',
          'Desa',
          'Kecamatan',
          'Jenis Hak',
          'Nomor Hak',
          'Nomor SU',
          'Nomor Berkas',
          'Jenis Kegiatan',
          'Tahun',
          'Lokasi',
          'Rak',
          'Lemari',
          'No. Boks',
          'Status',
          'Keterangan',
        ],
        rows: rows.map((a, idx) => [
          idx + 1,
          a.kodeArsip,
          a.categoryCode,
          a.desa,
          a.kecamatan,
          a.jenisHak || '-',
          a.nomorHak || '-',
          a.nomorSuratUkur || '-',
          a.nomorBerkas || '-',
          a.jenisKegiatan || '-',
          a.tahun || '-',
          a.lokasiPenyimpanan,
          a.rak,
          a.lemari,
          a.nomorBoks,
          a.status,
          a.keterangan || '-',
        ]),
      }),
    });
    if (!res.ok) throw new Error('Gagal mengekspor Excel arsip.');
    return await res.blob();
  }

  const settings = await getOfficeSettings().catch(() => null);
  const res = await fetch('/api/docs/report-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'DAFTAR DATABASE ARSIP PERTANAHAN',
      subtitle: `Total ${rows.length} arsip terdaftar`,
      fileName: 'daftar_arsip_sipar.pdf',
      officeHeader: settings?.officeName,
      headers: [
        'No',
        'Kode Arsip',
        'Kategori',
        'Desa',
        'Kecamatan',
        'No. Hak',
        'No. SU',
        'Lokasi / Rak / Boks',
        'Status',
      ],
      rows: rows.slice(0, 500).map((a, idx) => [
        String(idx + 1),
        a.kodeArsip,
        a.categoryCode,
        a.desa,
        a.kecamatan,
        a.nomorHak || '-',
        a.nomorSuratUkur || '-',
        `${a.lokasiPenyimpanan} / ${a.rak} / ${a.nomorBoks}`,
        a.status,
      ]),
    }),
  });
  if (!res.ok) throw new Error('Gagal mengekspor PDF arsip.');
  return await res.blob();
}

export async function importArchivesExcel(actor: AuthUser, file: File) {
  const formData = new FormData();
  formData.append('file', file);
  const parseRes = await fetch('/api/docs/parse-excel', {
    method: 'POST',
    body: formData,
  });
  const parsedJson = await parseRes.json();
  if (!parseRes.ok) {
    throw new Error(parsedJson?.error || 'Gagal membaca file Excel.');
  }

  const rawRows = (parsedJson.rows || []) as Record<string, string>[];
  const categories = await listCategories();
  const catMap = new Map(categories.map((c) => [c.code.toUpperCase(), c]));
  const suCategory = catMap.get('SU');

  const orderedRows = [...rawRows].sort((a, b) => {
    const catA = String(a.kategori || a.Kategori || 'BT').trim().toUpperCase();
    const catB = String(b.kategori || b.Kategori || 'BT').trim().toUpperCase();
    if (catA === 'SU' && catB !== 'SU') return -1;
    if (catA !== 'SU' && catB === 'SU') return 1;
    return 0;
  });

  const existingSnap = await fsGetDocs('archives', query(collection(db, 'archives')));
  const activeArchives = existingSnap.docs
    .filter((d) => !d.data().deletedAt)
    .map((d) => mapArchiveDoc(d.id, d.data()));
  const existingCodes = new Set(activeArchives.map((a) => a.kodeArsip.toLowerCase()));

  let count = 0;
  let autoCreatedSuCount = 0;
  let linkedRelationCount = 0;

  for (const row of orderedRows) {
    const catCode = (String(row.kategori || row.Kategori || 'BT').trim() || 'BT').toUpperCase();
    const cat = catMap.get(catCode);
    if (!cat) throw new Error(`Kategori "${catCode}" tidak ditemukan di sistem.`);

    const desa = String(row.desa || row.Desa || '').trim();
    const kecamatan = String(row.kecamatan || row.Kecamatan || '').trim();
    if (!desa || !kecamatan) {
      throw new Error('Kolom desa dan kecamatan wajib diisi pada setiap baris.');
    }

    const rawCode = String(row.kode_arsip || row['Kode Arsip'] || '').trim();
    if (rawCode && existingCodes.has(rawCode.toLowerCase())) {
      throw new Error(
        `Kode Arsip "${rawCode}" sudah terdaftar di database. Gunakan kode lain atau hapus arsip tersebut terlebih dahulu.`
      );
    }

    const tahunStr = String(row.tahun || row.Tahun || '').trim();
    const tahunSuStr = String(row.tahun_su || row['Tahun SU'] || '').trim();
    const tahunKegStr = String(row.tahun_kegiatan || row['Tahun Kegiatan'] || '').trim();
    const tahunVal = tahunStr ? Number(tahunStr) : null;
    const tahunSuVal = tahunSuStr ? Number(tahunSuStr) : null;
    const tahunKegVal = tahunKegStr ? Number(tahunKegStr) : null;

    const nomorSuVal =
      String(
        row.nomor_surat_ukur || row['Nomor Surat Ukur'] || row.nomor_su || row['Nomor SU'] || ''
      ).trim() || null;

    const archiveId = newId('archives');
    const year = new Date().getFullYear();
    const cleanCode = cat.code.replace(/[^A-Z0-9_-]/g, '').slice(0, 12) || 'ARS';
    const seqKey = `ARCHIVE_${cleanCode}_${year}`;

    const finalCode = await fsRunTx('archives', async (tx) => {
      const seqSnap = rawCode ? undefined : await tx.get(doc(db, 'document_sequences', seqKey));
      const kode = rawCode || (await generateArchiveCodeInTx(tx, cat.code, seqSnap));

      tx.set(doc(db, 'archives', archiveId), {
        kodeArsip: kode,
        categoryId: cat.id,
        categoryCode: cat.code,
        desa,
        kecamatan,
        namaPemegangHak:
          String(row.nama_pemegang_hak || row['Nama Pemegang Hak'] || '').trim() || null,
        jenisHak: String(row.jenis_hak || row['Jenis Hak'] || '').trim() || null,
        nomorHak: String(row.nomor_hak || row['Nomor Hak'] || '').trim() || null,
        nomorSuratUkur: nomorSuVal,
        tahunSu:
          tahunSuVal !== null && Number.isFinite(tahunSuVal)
            ? tahunSuVal
            : extractYearFromSu(nomorSuVal),
        nomorBerkas: String(row.nomor_berkas || row['Nomor Berkas'] || '').trim() || null,
        jenisKegiatan: String(row.jenis_kegiatan || row['Jenis Kegiatan'] || '').trim() || null,
        tahunKegiatan:
          tahunKegVal !== null && Number.isFinite(tahunKegVal) ? tahunKegVal : null,
        namaPemohon: String(row.nama_pemohon || row['Nama Pemohon'] || '').trim() || null,
        tahun: tahunVal !== null && Number.isFinite(tahunVal) ? tahunVal : null,
        lokasiPenyimpanan:
          String(row.lokasi_penyimpanan || row['Lokasi Penyimpanan'] || '').trim() ||
          'Ruang Arsip Utama',
        rak: String(row.rak || row.Rak || '').trim() || 'R-01',
        lemari: String(row.lemari || row.Lemari || '').trim() || 'L-01',
        nomorBoks: String(row.nomor_boks || row['Nomor Boks'] || '').trim() || 'BOX-01',
        status: 'TERSEDIA',
        keterangan: String(row.keterangan || row.Keterangan || '').trim() || null,
        customData: {},
        isDemo: false,
        createdById: actor.id,
        updatedById: actor.id,
        deletedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return kode;
    });

    existingCodes.add(finalCode.toLowerCase());
    count++;

    const createdSnap = await fsGetDoc('archives', archiveId);
    const createdArch = mapArchiveDoc(createdSnap.id, createdSnap.data()!);
    activeArchives.push(createdArch);

    if (createdArch.nomorSuratUkur) {
      const resSu = await ensureLinkedSuArchive(createdArch, suCategory, actor, activeArchives);
      if (resSu.autoCreatedSu) autoCreatedSuCount++;
      if (resSu.linked) linkedRelationCount++;
    }
  }

  invalidateArchiveCatalogCache();

  await writeAudit(actor, {
    action: 'ARCHIVE_IMPORT_EXCEL',
    entityType: 'archives',
    description: `Mengimpor ${count} data arsip dari file Excel (${autoCreatedSuCount} arsip SU otomatis dibuat, ${linkedRelationCount} relasi BT-SU terhubung).`,
  });

  return { importedCount: count, autoCreatedSuCount, linkedRelationCount };
}

// =========================================================================
// LOANS, BERITA ACARA PDF, QR VERIFICATION & RETURNS
// =========================================================================

export async function verifyDocumentToken(token: string): Promise<DocumentVerificationResult> {
  try {
    const snap = await getDoc(doc(db, 'document_verifications', token));
    if (!snap.exists()) {
      return { valid: false, error: 'Dokumen Berita Acara tidak ditemukan.' };
    }
    const d = snap.data();
    return {
      valid: true,
      documentNumber: String(d.documentNumber || ''),
      documentType: (d.documentType as 'PEMINJAMAN' | 'PENGEMBALIAN') || 'PEMINJAMAN',
      revisionNumber: Number(d.revisionNumber || 1),
      issuedAt: toIso(d.issuedAt),
      isLatest: Boolean(d.isLatest),
      officeName: String(d.officeName || ''),
      requestNumber: String(d.requestNumber || ''),
      borrowerName: String(d.borrowerName || ''),
      borrowerUnitKerja: String(d.borrowerUnitKerja || ''),
      itemCount: Number(d.itemCount || 0),
    };
  } catch (err) {
    if (isFirestoreSdkError(err)) {
      return { valid: false, error: 'Gagal memverifikasi dokumen atau token tidak valid.' };
    }
    return { valid: false, error: 'Gagal memverifikasi dokumen.' };
  }
}

export async function listLoans(user: AuthUser, statusFilter = 'ALL'): Promise<{ loans: LoanRequest[] }> {
  const isOfficer = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  const loanQuery = isOfficer
    ? statusFilter && statusFilter !== 'ALL'
      ? statusFilter === 'OVERDUE'
        ? query(
            collection(db, 'loan_requests'),
            where('status', 'in', ['SEDANG_DIPINJAM', 'MENUNGGU_PENGEMBALIAN'])
          )
        : query(collection(db, 'loan_requests'), where('status', '==', statusFilter))
      : query(collection(db, 'loan_requests'))
    : query(collection(db, 'loan_requests'), where('borrowerId', '==', user.id));

  const loanSnap = await fsGetDocs('loan_requests', loanQuery);
  let loans = loanSnap.docs.map((d) => mapLoanRequestDoc(d.id, d.data()));

  if (statusFilter && statusFilter !== 'ALL') {
    const nowMs = Date.now();
    if (statusFilter === 'OVERDUE') {
      loans = loans.filter(
        (l) =>
          (l.status === 'SEDANG_DIPINJAM' || l.status === 'MENUNGGU_PENGEMBALIAN') &&
          new Date(l.plannedReturnDate).getTime() < nowMs
      );
    } else if (!isOfficer) {
      loans = loans.filter((l) => l.status === statusFilter);
    }
  }

  loans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (isOfficer && loans.length > 200) {
    loans = loans.slice(0, 200);
  }

  if (loans.length === 0) return { loans: [] };

  const loanIds = loans.map((l) => l.id);

  const [itemDocs, docDocs, retDocs] = isOfficer
    ? await Promise.all([
        fsGetDocsByFieldIn('loan_items', 'loanRequestId', loanIds),
        fsGetDocsByFieldIn('loan_documents', 'loanRequestId', loanIds),
        fsGetDocsByFieldIn('return_transactions', 'loanRequestId', loanIds),
      ])
    : await Promise.all([
        fsGetDocs(
          'loan_items',
          query(collection(db, 'loan_items'), where('borrowerId', '==', user.id))
        ).then((s) => s.docs),
        fsGetDocs(
          'loan_documents',
          query(collection(db, 'loan_documents'), where('borrowerId', '==', user.id))
        ).then((s) => s.docs),
        fsGetDocs(
          'return_transactions',
          query(collection(db, 'return_transactions'), where('borrowerId', '==', user.id))
        ).then((s) => s.docs),
      ]);

  const items = itemDocs.map((d) => mapLoanItemDoc(d.id, d.data()!));
  const docs = docDocs
    .map((d) => mapLoanDocSummary(d.id, d.data()!))
    .sort((a, b) => {
      const tDiff = b.issuedAt.localeCompare(a.issuedAt);
      return tDiff !== 0 ? tDiff : b.revisionNumber - a.revisionNumber;
    });
  const returns: ReturnTransaction[] = retDocs
    .map((d) => {
      const r = d.data()!;
      return {
        id: d.id,
        returnNumber: String(r.returnNumber || ''),
        loanRequestId: String(r.loanRequestId || ''),
        status: String(r.status || ''),
        returnDate: toIso(r.returnDate),
        confirmedAt: toOptIso(r.confirmedAt),
        notes: r.notes ?? null,
      };
    })
    .sort((a, b) => b.returnDate.localeCompare(a.returnDate));

  const itemsByLoan = new Map<string, LoanItem[]>();
  for (const item of items) {
    const list = itemsByLoan.get(item.loanRequestId);
    if (list) list.push(item);
    else itemsByLoan.set(item.loanRequestId, [item]);
  }
  const docsByLoan = new Map<string, LoanDocumentSummary[]>();
  for (const docItem of docs) {
    const list = docsByLoan.get(docItem.loanRequestId);
    if (list) list.push(docItem);
    else docsByLoan.set(docItem.loanRequestId, [docItem]);
  }
  const returnsByLoan = new Map<string, ReturnTransaction[]>();
  for (const retItem of returns) {
    const list = returnsByLoan.get(retItem.loanRequestId);
    if (list) list.push(retItem);
    else returnsByLoan.set(retItem.loanRequestId, [retItem]);
  }

  const enriched = loans.map((loan) => ({
    ...loan,
    items: itemsByLoan.get(loan.id) || [],
    documents: docsByLoan.get(loan.id) || [],
    returns: returnsByLoan.get(loan.id) || [],
  }));

  return { loans: enriched };
}

export async function getLoanDetail(user: AuthUser, loanId: string): Promise<{ loan: LoanRequest }> {
  const loanSnap = await fsGetDoc('loan_requests', loanId);
  if (!loanSnap.exists()) throw new Error('Permohonan peminjaman tidak ditemukan.');
  const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

  const isOfficer = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  if (!isOfficer && loan.borrowerId !== user.id) {
    throw new Error('Anda tidak berhak melihat permohonan peminjaman milik pengguna lain.');
  }

  const [itemsSnap, txSnap, docsSnap, retSnap, retItemsSnap] = isOfficer
    ? await Promise.all([
        fsGetDocs('loan_items', query(collection(db, 'loan_items'), where('loanRequestId', '==', loanId))),
        fsGetDocs('loan_transactions', query(collection(db, 'loan_transactions'), where('loanRequestId', '==', loanId))),
        fsGetDocs('loan_documents', query(collection(db, 'loan_documents'), where('loanRequestId', '==', loanId))),
        fsGetDocs('return_transactions', query(collection(db, 'return_transactions'), where('loanRequestId', '==', loanId))),
        fsGetDocs('return_items', query(collection(db, 'return_items'), where('loanRequestId', '==', loanId))),
      ])
    : await Promise.all([
        fsGetDocs('loan_items', query(collection(db, 'loan_items'), where('borrowerId', '==', user.id))),
        fsGetDocs('loan_transactions', query(collection(db, 'loan_transactions'), where('borrowerId', '==', user.id))),
        fsGetDocs('loan_documents', query(collection(db, 'loan_documents'), where('borrowerId', '==', user.id))),
        fsGetDocs('return_transactions', query(collection(db, 'return_transactions'), where('borrowerId', '==', user.id))),
        fsGetDocs('return_items', query(collection(db, 'return_items'), where('borrowerId', '==', user.id))),
      ]);

  const filterByLoan = (docs: DocumentSnapshot<DocumentData>[]) =>
    isOfficer ? docs : docs.filter((d) => String(d.data()?.loanRequestId || '') === loanId);

  const items = filterByLoan(itemsSnap.docs).map((d) => mapLoanItemDoc(d.id, d.data()!));
  const transactions = filterByLoan(txSnap.docs)
    .map((d) => {
      const data = d.data()!;
      return {
        id: d.id,
        action: String(data.action || ''),
        notes: data.notes ?? null,
        createdAt: toIso(data.createdAt),
        actorName: String(data.actorName || '-'),
        actorRole: String(data.actorRole || ''),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const documents = filterByLoan(docsSnap.docs)
    .map((d) => mapLoanDocSummary(d.id, d.data()!))
    .sort((a, b) => {
      const cmp = b.issuedAt.localeCompare(a.issuedAt);
      return cmp !== 0 ? cmp : b.revisionNumber - a.revisionNumber;
    });

  const retItems = filterByLoan(retItemsSnap.docs).map((d) => {
    const r = d.data()!;
    return {
      id: d.id,
      returnTransactionId: String(r.returnTransactionId || ''),
      loanItemId: String(r.loanItemId || ''),
      archiveId: String(r.archiveId || ''),
      condition: String(r.condition || 'BAIK'),
      completeness: String(r.completeness || 'LENGKAP'),
      notes: r.notes ?? null,
    };
  });

  const returns: ReturnTransaction[] = filterByLoan(retSnap.docs)
    .map((d) => {
      const r = d.data()!;
      return {
        id: d.id,
        returnNumber: String(r.returnNumber || ''),
        loanRequestId: String(r.loanRequestId || ''),
        status: String(r.status || ''),
        returnDate: toIso(r.returnDate),
        confirmedAt: toOptIso(r.confirmedAt),
        notes: r.notes ?? null,
        items: retItems.filter((ri) => ri.returnTransactionId === d.id),
      };
    })
    .sort((a, b) => b.returnDate.localeCompare(a.returnDate));

  return {
    loan: {
      ...loan,
      items,
      transactions,
      documents,
      returns,
    },
  };
}

const ACTIVE_ITEM_STATUSES_FOR_ARCHIVE = new Set([
  'DISETUJUI',
  'SIAP_DIAMBIL',
  'DIPINJAM',
  'MENUNGGU_PENGEMBALIAN',
]);

async function removeLoanLogs(actor: AuthUser, targetLoanIds: string[]) {
  if (actor.roleCode !== 'ADMIN_KANTOR') {
    throw new Error('Hanya Admin Kantor yang memiliki hak untuk menghapus log peminjaman.');
  }
  const uniqueIds = Array.from(new Set(targetLoanIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('Pilih minimal satu log peminjaman yang akan dihapus.');
  }

  const [
    matchedLoanDocs,
    targetLoanItemDocs,
    targetLoanTxDocs,
    targetRetTxDocs,
    targetRetItemDocs,
    targetLoanDocDocs,
  ] = await Promise.all([
    fsGetDocsByFieldIn('loan_requests', documentId(), uniqueIds),
    fsGetDocsByFieldIn('loan_items', 'loanRequestId', uniqueIds),
    fsGetDocsByFieldIn('loan_transactions', 'loanRequestId', uniqueIds),
    fsGetDocsByFieldIn('return_transactions', 'loanRequestId', uniqueIds),
    fsGetDocsByFieldIn('return_items', 'loanRequestId', uniqueIds),
    fsGetDocsByFieldIn('loan_documents', 'loanRequestId', uniqueIds),
  ]);

  const existingLoans = matchedLoanDocs.filter((d) => d.exists());
  if (existingLoans.length === 0) {
    throw new Error('Log peminjaman yang dipilih tidak ditemukan atau sudah dihapus.');
  }
  const foundLoanIdSet = new Set(existingLoans.map((d) => d.id));

  const affectedArchiveIds = new Set<string>();
  for (const d of targetLoanItemDocs) {
    const data = d.data()!;
    const aid = String(data.archiveId || '');
    const st = String(data.itemStatus || '');
    if (aid && ACTIVE_ITEM_STATUSES_FOR_ARCHIVE.has(st)) {
      affectedArchiveIds.add(aid);
    }
  }

  await Promise.all([
    ...targetRetItemDocs.map((d) => fsDeleteDoc('return_items', d.id)),
    ...targetRetTxDocs.map((d) => fsDeleteDoc('return_transactions', d.id)),
    ...targetLoanDocDocs.map(async (d) => {
      const token = String(d.data()?.verificationToken || '');
      if (token) {
        await fsDeleteDoc('document_verifications', token).catch(() => {});
      }
      await fsDeleteDoc('loan_documents', d.id);
    }),
    ...targetLoanTxDocs.map((d) => fsDeleteDoc('loan_transactions', d.id)),
    ...targetLoanItemDocs.map((d) => fsDeleteDoc('loan_items', d.id)),
    ...Array.from(foundLoanIdSet).map((lid) => fsDeleteDoc('loan_requests', lid)),
  ]);

  let restoredArchivesCount = 0;
  if (affectedArchiveIds.size > 0) {
    const affectedList = Array.from(affectedArchiveIds);
    const otherLoanItems = await fsGetDocsByFieldIn('loan_items', 'archiveId', affectedList);
    const stillHeldArchiveIds = new Set<string>();
    for (const d of otherLoanItems) {
      const data = d.data()!;
      if (
        !foundLoanIdSet.has(String(data.loanRequestId || '')) &&
        ACTIVE_ITEM_STATUSES_FOR_ARCHIVE.has(String(data.itemStatus || ''))
      ) {
        stillHeldArchiveIds.add(String(data.archiveId));
      }
    }

    const toRestore = affectedList.filter((aid) => !stillHeldArchiveIds.has(aid));
    if (toRestore.length > 0) {
      const archDocs = await fsGetDocsByFieldIn('archives', documentId(), toRestore);
      await Promise.all(
        archDocs.map(async (archSnap) => {
          if (archSnap.exists() && !archSnap.data()?.deletedAt) {
            const st = String(archSnap.data()?.status || '');
            if (st === 'DIPINJAM' || st === 'DIPESAN') {
              await fsUpdateDoc('archives', archSnap.id, {
                status: 'TERSEDIA',
                updatedById: actor.id,
                updatedAt: serverTimestamp(),
              }).catch(() => {});
              restoredArchivesCount++;
            }
          }
        })
      );
    }
  }

  invalidateArchiveCatalogCache();

  const deletedMeta = existingLoans.map((d) => ({
    id: d.id,
    requestNumber: String(d.data()?.requestNumber || d.id),
    borrowerName: String(d.data()?.borrowerName || '-'),
    status: String(d.data()?.status || ''),
  }));

  await writeAudit(actor, {
    action: 'LOAN_LOG_DELETE',
    entityType: 'loan_requests',
    entityId: deletedMeta.length === 1 ? deletedMeta[0].id : null,
    description:
      deletedMeta.length === 1
        ? `Admin menghapus log peminjaman ${deletedMeta[0].requestNumber} (${deletedMeta[0].borrowerName})${
            restoredArchivesCount > 0
              ? ` dan memulihkan ${restoredArchivesCount} arsip ke status Tersedia`
              : ''
          }.`
        : `Admin menghapus ${deletedMeta.length} log peminjaman secara massal${
            restoredArchivesCount > 0
              ? ` dan memulihkan ${restoredArchivesCount} arsip ke status Tersedia`
              : ''
          }.`,
    afterData: {
      deletedCount: deletedMeta.length,
      restoredArchivesCount,
      requestNumbersSample: deletedMeta.slice(0, 50).map((m) => m.requestNumber),
    },
  });

  return {
    success: true,
    deletedCount: deletedMeta.length,
    restoredArchivesCount,
  };
}

export async function deleteLoanLog(actor: AuthUser, loanId: string) {
  return await removeLoanLogs(actor, [loanId]);
}

export async function bulkDeleteLoanLogs(actor: AuthUser, ids: string[]) {
  return await removeLoanLogs(actor, ids);
}

export async function createLoan(
  user: AuthUser,
  input: {
    purpose: string;
    plannedReturnDate: string;
    notes?: string;
    submitImmediately?: boolean;
    items: Array<{ archiveId: string; linkedPairArchiveId?: string | null }>;
  }
) {
  const cleanPurpose = input.purpose ? input.purpose.trim() : '';
  if (cleanPurpose.length < 3) {
    throw new Error('Keperluan peminjaman wajib diisi minimal 3 karakter.');
  }
  if (cleanPurpose.length > 500) {
    throw new Error('Keperluan peminjaman maksimal 500 karakter.');
  }
  const plannedTs = toTimestamp(input.plannedReturnDate);
  const uniqueIds = Array.from(new Set((input.items || []).map((i) => i.archiveId)));
  if (uniqueIds.length === 0) {
    throw new Error('Minimal pilih 1 arsip untuk dipinjam.');
  }

  const pairMap = new Map(input.items.map((i) => [i.archiveId, i.linkedPairArchiveId || null]));
  const categories = await listCategories();
  const catNameMap = new Map(categories.map((c) => [c.code, c.name]));
  const submitNow = Boolean(input.submitImmediately);
  const officerIds = submitNow ? await getActiveOfficerIds(user) : [];

  const year = new Date().getFullYear();
  const seqKey = `PJM_${year}`;
  const loanId = newId('loan_requests');

  const requestNumber = await fsRunTx('loan_requests', async (tx) => {
    const seqSnap = await tx.get(doc(db, 'document_sequences', seqKey));
    const archSnaps = await Promise.all(uniqueIds.map((aid) => tx.get(doc(db, 'archives', aid))));

    const archiveRows: ArchiveItem[] = [];
    for (const s of archSnaps) {
      if (!s.exists() || s.data().deletedAt) {
        throw new Error('Sebagian arsip yang dipilih tidak ditemukan atau telah dinonaktifkan.');
      }
      const arch = mapArchiveDoc(s.id, s.data());
      if (arch.status !== 'TERSEDIA') {
        throw new Error(`Arsip ${arch.kodeArsip} sedang tidak tersedia (Status: ${arch.status}).`);
      }
      archiveRows.push(arch);
    }

    const num = await nextSequence(tx, seqKey, seqSnap);
    const reqNum = `PJM/${year}/${pad4(num)}`;
    const hasDemo = archiveRows.some((a) => a.isDemo);
    const initialStatus = submitNow ? 'MENUNGGU_PERSETUJUAN' : 'DRAFT';

    tx.set(doc(db, 'loan_requests', loanId), {
      requestNumber: reqNum,
      borrowerId: user.id,
      borrowerName: user.fullName,
      borrowerNip: user.nip,
      borrowerJabatan: user.jabatan,
      borrowerUnitKerja: user.unitKerja,
      requestDate: serverTimestamp(),
      plannedReturnDate: plannedTs,
      purpose: cleanPurpose,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 500) : null,
      status: initialStatus,
      approvedById: null,
      approvedAt: null,
      rejectedById: null,
      rejectedAt: null,
      rejectionReason: null,
      handedOverById: null,
      handedOverAt: null,
      completedAt: null,
      isDemo: hasDemo,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const arch of archiveRows) {
      const itemId = newId('loan_items');
      tx.set(doc(db, 'loan_items', itemId), {
        loanRequestId: loanId,
        borrowerId: user.id,
        archiveId: arch.id,
        linkedPairArchiveId: pairMap.get(arch.id) || null,
        itemStatus: 'DIMINTA',
        snapshotKodeArsip: arch.kodeArsip,
        snapshotCategoryCode: arch.categoryCode,
        snapshotCategoryName: catNameMap.get(arch.categoryCode) || arch.categoryCode,
        snapshotDesa: arch.desa,
        snapshotKecamatan: arch.kecamatan,
        snapshotPemegangHak: arch.namaPemegangHak || null,
        snapshotNomorHak: arch.nomorHak || null,
        snapshotNomorSu: arch.nomorSuratUkur || null,
        snapshotKeterangan: arch.keterangan ? arch.keterangan.slice(0, 500) : null,
        returnedAt: null,
        returnCondition: null,
        returnNotes: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (submitNow) {
      const ltxId = newId('loan_transactions');
      tx.set(doc(db, 'loan_transactions', ltxId), {
        loanRequestId: loanId,
        borrowerId: user.id,
        action: 'SUBMITTED',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.roleCode,
        notes: `Permohonan diajukan dengan ${archiveRows.length} item arsip.`.slice(0, 500),
        createdAt: serverTimestamp(),
      });

      for (const oid of officerIds) {
        if (oid === user.id) continue;
        const nid = newId('notifications');
        tx.set(doc(db, 'users', oid, 'notifications', nid), {
          userId: oid,
          title: 'Permohonan Peminjaman Baru',
          message: `${user.fullName} mengajukan peminjaman ${reqNum} (${archiveRows.length} arsip).`.slice(0, 500),
          type: 'INFO',
          relatedEntity: 'loan_requests',
          relatedId: loanId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    }

    writeAuditInTx(tx, user, {
      action: submitNow ? 'LOAN_SUBMIT' : 'LOAN_DRAFT_CREATE',
      entityType: 'loan_requests',
      entityId: loanId,
      description: `${submitNow ? 'Mengajukan permohonan' : 'Menyimpan draft'} peminjaman ${reqNum} (${archiveRows.length} arsip).`,
      afterData: {
        requestNumber: reqNum,
        status: initialStatus,
        archives: archiveRows.map((a) => a.kodeArsip),
      },
    });

    return reqNum;
  });

  return { loan: { id: loanId, requestNumber } };
}

export async function updateLoanDraft(
  user: AuthUser,
  loanId: string,
  input: {
    purpose?: string;
    plannedReturnDate?: string;
    notes?: string | null;
    items?: Array<{ archiveId: string; linkedPairArchiveId?: string | null }>;
    action?: 'SAVE_DRAFT' | 'SUBMIT' | 'CANCEL';
  }
) {
  const action = input.action || 'SAVE_DRAFT';
  const categories = await listCategories();
  const catNameMap = new Map(categories.map((c) => [c.code, c.name]));

  const existingItemsSnap = await fsGetDocs(
    'loan_items',
    query(collection(db, 'loan_items'), where('borrowerId', '==', user.id))
  );
  const existingItemRefs = existingItemsSnap.docs
    .filter((d) => String(d.data().loanRequestId || '') === loanId)
    .map((d) => ({
      ref: d.ref,
      archiveId: String(d.data().archiveId),
      kodeArsip: String(d.data().snapshotKodeArsip || ''),
    }));
  const officerIds = action === 'SUBMIT' ? await getActiveOfficerIds(user) : [];

  await fsRunTx('loan_requests', async (tx) => {
    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Permohonan tidak ditemukan.');
    const loanData = loanSnap.data();

    if (loanData.borrowerId !== user.id && user.roleCode !== 'ADMIN_KANTOR') {
      throw new Error('Anda tidak memiliki izin mengubah permohonan ini.');
    }
    if (loanData.status !== 'DRAFT') {
      throw new Error('Hanya permohonan berstatus Draft yang dapat diubah atau dibatalkan.');
    }

    const itemArchiveIds = input.items
      ? Array.from(new Set(input.items.map((i) => i.archiveId)))
      : existingItemRefs.map((i) => i.archiveId);

    const archSnaps = await Promise.all(
      itemArchiveIds.map((aid) => tx.get(doc(db, 'archives', aid)))
    );

    if (action === 'CANCEL') {
      tx.update(loanRef, { status: 'DIBATALKAN', updatedAt: serverTimestamp() });
      for (const item of existingItemRefs) {
        tx.update(item.ref, { itemStatus: 'DIBATALKAN', updatedAt: serverTimestamp() });
      }
      tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
        loanRequestId: loanId,
        borrowerId: String(loanData.borrowerId),
        action: 'CANCELLED',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.roleCode,
        notes: 'Draft permohonan dibatalkan oleh peminjam.',
        createdAt: serverTimestamp(),
      });
      writeAuditInTx(tx, user, {
        action: 'LOAN_DRAFT_CANCEL',
        entityType: 'loan_requests',
        entityId: loanId,
        description: `Membatalkan draft ${loanData.requestNumber}.`,
      });
      return;
    }

    const archiveRows: ArchiveItem[] = [];
    for (const s of archSnaps) {
      if (!s.exists() || s.data().deletedAt) {
        throw new Error('Sebagian arsip tidak ditemukan.');
      }
      const arch = mapArchiveDoc(s.id, s.data());
      if (arch.status !== 'TERSEDIA') {
        throw new Error(`Arsip ${arch.kodeArsip} sedang tidak tersedia (${arch.status}).`);
      }
      archiveRows.push(arch);
    }

    if (input.items) {
      const pairMap = new Map(input.items.map((i) => [i.archiveId, i.linkedPairArchiveId || null]));
      for (const oldItem of existingItemRefs) {
        tx.delete(oldItem.ref);
      }
      for (const arch of archiveRows) {
        tx.set(doc(db, 'loan_items', newId('loan_items')), {
          loanRequestId: loanId,
          borrowerId: String(loanData.borrowerId),
          archiveId: arch.id,
          linkedPairArchiveId: pairMap.get(arch.id) || null,
          itemStatus: 'DIMINTA',
          snapshotKodeArsip: arch.kodeArsip,
          snapshotCategoryCode: arch.categoryCode,
          snapshotCategoryName: catNameMap.get(arch.categoryCode) || arch.categoryCode,
          snapshotDesa: arch.desa,
          snapshotKecamatan: arch.kecamatan,
          snapshotPemegangHak: arch.namaPemegangHak || null,
          snapshotNomorHak: arch.nomorHak || null,
          snapshotNomorSu: arch.nomorSuratUkur || null,
          snapshotKeterangan: arch.keterangan || null,
          returnedAt: null,
          returnCondition: null,
          returnNotes: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    const nextStatus = action === 'SUBMIT' ? 'MENUNGGU_PERSETUJUAN' : 'DRAFT';
    const nextPurpose = input.purpose !== undefined ? input.purpose.trim() : String(loanData.purpose || '');
    if (nextPurpose.length < 3) {
      throw new Error('Keperluan peminjaman wajib diisi minimal 3 karakter.');
    }
    if (nextPurpose.length > 500) {
      throw new Error('Keperluan peminjaman maksimal 500 karakter.');
    }
    const nextNotes =
      input.notes !== undefined
        ? input.notes?.trim()
          ? input.notes.trim().slice(0, 500)
          : null
        : (loanData.notes ?? null);
    const loanUpdates: DocumentData = {
      purpose: nextPurpose,
      plannedReturnDate: input.plannedReturnDate
        ? toTimestamp(input.plannedReturnDate)
        : loanData.plannedReturnDate,
      notes: nextNotes,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    };
    if (action === 'SUBMIT') {
      loanUpdates.requestDate = serverTimestamp();
    }
    tx.update(loanRef, loanUpdates);

    if (action === 'SUBMIT') {
      tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
        loanRequestId: loanId,
        borrowerId: String(loanData.borrowerId),
        action: 'SUBMITTED',
        actorId: user.id,
        actorName: user.fullName,
        actorRole: user.roleCode,
        notes: 'Draft permohonan diajukan untuk persetujuan Petugas Arsip.',
        createdAt: serverTimestamp(),
      });

      for (const oid of officerIds) {
        if (oid === user.id) continue;
        tx.set(doc(db, 'users', oid, 'notifications', newId('notifications')), {
          userId: oid,
          title: 'Permohonan Peminjaman Baru',
          message: `${user.fullName} mengajukan permohonan ${loanData.requestNumber} (${archiveRows.length} arsip).`.slice(0, 500),
          type: 'INFO',
          relatedEntity: 'loan_requests',
          relatedId: loanId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }

      writeAuditInTx(tx, user, {
        action: 'LOAN_SUBMIT',
        entityType: 'loan_requests',
        entityId: loanId,
        description: `Mengajukan permohonan peminjaman ${loanData.requestNumber}.`,
      });
    }
  });

  return await getLoanDetail(user, loanId);
}

export async function approveLoan(actor: AuthUser, loanId: string, notes = '') {
  const itemsSnap = await fsGetDocs(
    'loan_items',
    query(collection(db, 'loan_items'), where('loanRequestId', '==', loanId))
  );
  if (itemsSnap.empty) throw new Error('Permohonan tidak memiliki item arsip.');

  const itemRefs = itemsSnap.docs.map((d) => ({
    ref: d.ref,
    data: mapLoanItemDoc(d.id, d.data()),
  }));
  const uniqueArchiveIds = Array.from(new Set(itemRefs.map((i) => i.data.archiveId))).sort();
  const year = new Date().getFullYear();
  const seqKey = `BA_PJM_${year}`;
  const docId = newId('loan_documents');
  const verificationToken = crypto.randomUUID();

  const result = await fsRunTx('loan_requests', async (tx) => {
    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Permohonan tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    if (loan.status !== 'MENUNGGU_PERSETUJUAN') {
      throw new Error(
        `Permohonan berstatus ${loan.status} dan tidak berada dalam antrean persetujuan.`
      );
    }

    const seqSnap = await tx.get(doc(db, 'document_sequences', seqKey));
    const settingsSnap = await tx.get(doc(db, 'office_settings', 'main'));
    const archSnaps = await Promise.all(
      uniqueArchiveIds.map((aid) => tx.get(doc(db, 'archives', aid)))
    );

    const lockedArchives: ArchiveItem[] = [];
    for (const s of archSnaps) {
      if (!s.exists() || s.data().deletedAt) {
        throw new Error('Sebagian arsip tidak ditemukan atau sudah dinonaktifkan.');
      }
      const arch = mapArchiveDoc(s.id, s.data());
      if (arch.status !== 'TERSEDIA') {
        throw new Error(
          `Gagal menyetujui: Arsip ${arch.kodeArsip} saat ini berstatus ${arch.status} (kemungkinan sudah dipinjam/dipesan transaksi lain).`
        );
      }
      lockedArchives.push(arch);
    }

    const seqNum = await nextSequence(tx, seqKey, seqSnap);
    const docNumber = `BA-PJM/ARSIP/${year}/${pad4(seqNum)}`;
    const approvedIso = new Date().toISOString();

    const sData = settingsSnap.exists() ? settingsSnap.data() : DEFAULT_OFFICE_SETTINGS;

    for (const aid of uniqueArchiveIds) {
      tx.update(doc(db, 'archives', aid), {
        status: 'DIPESAN',
        updatedById: actor.id,
        updatedAt: serverTimestamp(),
      });
    }

    tx.update(loanRef, {
      status: 'SIAP_DIAMBIL',
      approvedById: actor.id,
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const item of itemRefs) {
      tx.update(item.ref, {
        itemStatus: 'SIAP_DIAMBIL',
        updatedAt: serverTimestamp(),
      });
    }

    tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      action: 'APPROVED',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.roleCode,
      notes:
        notes.trim() ||
        'Permohonan disetujui, ketersediaan arsip dikunci (Siap Diambil), Berita Acara diterbitkan.',
      createdAt: serverTimestamp(),
    });

    const snapshot: BeritaAcaraSnapshot = {
      documentType: 'PEMINJAMAN',
      documentNumber: docNumber,
      revisionNumber: 1,
      requestNumber: loan.requestNumber,
      officeName: String(sData.officeName || DEFAULT_OFFICE_SETTINGS.officeName),
      ministryName: String(sData.ministryName || DEFAULT_OFFICE_SETTINGS.ministryName),
      officeAddress: String(sData.officeAddress || DEFAULT_OFFICE_SETTINGS.officeAddress),
      approvalDate: approvedIso,
      handoverDate: null,
      plannedReturnDate: loan.plannedReturnDate,
      borrower: {
        fullName: loan.borrowerName,
        nip: loan.borrowerNip,
        jabatan: loan.borrowerJabatan,
        unitKerja: loan.borrowerUnitKerja,
      },
      officer: {
        fullName: actor.fullName,
        nip: actor.nip,
        jabatan: actor.jabatan,
      },
      purpose: loan.purpose,
      items: itemRefs.map((it, idx) => ({
        no: idx + 1,
        jenisArsip: it.data.snapshotCategoryName,
        kodeArsip: it.data.snapshotKodeArsip,
        desa: it.data.snapshotDesa,
        kecamatan: it.data.snapshotKecamatan,
        namaPemegangHak: it.data.snapshotPemegangHak || '-',
        nomorHak: it.data.snapshotNomorHak || '-',
        nomorSuratUkur: it.data.snapshotNomorSu || '-',
        keterangan: it.data.snapshotKeterangan || '-',
      })),
    };

    tx.set(doc(db, 'loan_documents', docId), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      documentNumber: docNumber,
      documentType: 'PEMINJAMAN',
      returnNumber: null,
      revisionNumber: 1,
      revisionReason: null,
      verificationToken,
      snapshotPayload: snapshot,
      issuedById: actor.id,
      issuedAt: serverTimestamp(),
      isLatest: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'document_verifications', verificationToken), {
      documentNumber: docNumber,
      documentType: 'PEMINJAMAN',
      revisionNumber: 1,
      issuedAt: serverTimestamp(),
      isLatest: true,
      officeName: snapshot.officeName,
      requestNumber: loan.requestNumber,
      borrowerName: loan.borrowerName,
      borrowerUnitKerja: loan.borrowerUnitKerja,
      itemCount: snapshot.items.length,
      createdAt: serverTimestamp(),
    });

    tx.set(doc(db, 'users', loan.borrowerId, 'notifications', newId('notifications')), {
      userId: loan.borrowerId,
      title: 'Permohonan Peminjaman Disetujui',
      message: `Permohonan ${loan.requestNumber} disetujui dan siap diambil. Berita Acara ${docNumber} telah diterbitkan.`,
      type: 'SUCCESS',
      relatedEntity: 'loan_requests',
      relatedId: loanId,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    writeAuditInTx(tx, actor, {
      action: 'LOAN_APPROVE',
      entityType: 'loan_requests',
      entityId: loanId,
      description: `Menyetujui permohonan ${loan.requestNumber} dan menerbitkan Berita Acara ${docNumber}.`,
      afterData: {
        status: 'SIAP_DIAMBIL',
        documentNumber: docNumber,
        lockedArchives: lockedArchives.map((a) => a.kodeArsip),
      },
    });

    return {
      document: {
        id: docId,
        loanRequestId: loanId,
        documentNumber: docNumber,
        documentType: 'PEMINJAMAN' as const,
        revisionNumber: 1,
        verificationToken,
        isLatest: true,
        issuedAt: approvedIso,
      },
    };
  });

  invalidateArchiveCatalogCache();
  return result;
}

export async function rejectLoan(actor: AuthUser, loanId: string, reason: string) {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Alasan penolakan wajib diisi minimal 3 karakter.');
  }

  const itemsSnap = await fsGetDocs(
    'loan_items',
    query(collection(db, 'loan_items'), where('loanRequestId', '==', loanId))
  );
  const itemRefs = itemsSnap.docs.map((d) => d.ref);

  await fsRunTx('loan_requests', async (tx) => {
    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Permohonan tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    if (loan.status !== 'MENUNGGU_PERSETUJUAN') {
      throw new Error('Hanya permohonan Menunggu Persetujuan yang dapat ditolak.');
    }

    tx.update(loanRef, {
      status: 'DITOLAK',
      rejectedById: actor.id,
      rejectedAt: serverTimestamp(),
      rejectionReason: cleanReason,
      updatedAt: serverTimestamp(),
    });

    for (const ref of itemRefs) {
      tx.update(ref, { itemStatus: 'DITOLAK', updatedAt: serverTimestamp() });
    }

    tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      action: 'REJECTED',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.roleCode,
      notes: `Ditolak: ${cleanReason}`,
      createdAt: serverTimestamp(),
    });

    tx.set(doc(db, 'users', loan.borrowerId, 'notifications', newId('notifications')), {
      userId: loan.borrowerId,
      title: 'Permohonan Peminjaman Ditolak',
      message: `Permohonan ${loan.requestNumber} ditolak. Alasan: ${cleanReason}`,
      type: 'ERROR',
      relatedEntity: 'loan_requests',
      relatedId: loanId,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    writeAuditInTx(tx, actor, {
      action: 'LOAN_REJECT',
      entityType: 'loan_requests',
      entityId: loanId,
      description: `Menolak permohonan ${loan.requestNumber}. Alasan: ${cleanReason}`,
    });
  });

  return { success: true };
}

export async function handoverLoan(actor: AuthUser, loanId: string, notes = '') {
  const [itemsSnap, docsSnap] = await Promise.all([
    fsGetDocs(
      'loan_items',
      query(collection(db, 'loan_items'), where('loanRequestId', '==', loanId))
    ),
    fsGetDocs(
      'loan_documents',
      query(collection(db, 'loan_documents'), where('loanRequestId', '==', loanId))
    ),
  ]);

  const itemRefs = itemsSnap.docs.map((d) => ({
    ref: d.ref,
    archiveId: String(d.data().archiveId),
  }));
  const uniqueArchiveIds = Array.from(new Set(itemRefs.map((i) => i.archiveId)));
  const latestPjmDoc = docsSnap.docs
    .filter(
      (d) =>
        d.data().isLatest === true &&
        (d.data().documentType === 'PEMINJAMAN' ||
          String(d.data().documentNumber || '').startsWith('BA-PJM'))
    )[0];

  await fsRunTx('loan_requests', async (tx) => {
    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Permohonan tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    if (loan.status !== 'SIAP_DIAMBIL' && loan.status !== 'DISETUJUI') {
      throw new Error(
        'Penyerahan fisik hanya dapat dilakukan untuk permohonan yang sudah disetujui / siap diambil.'
      );
    }

    const latestDocSnap = latestPjmDoc ? await tx.get(latestPjmDoc.ref) : null;
    const nowIso = new Date().toISOString();

    for (const aid of uniqueArchiveIds) {
      tx.update(doc(db, 'archives', aid), {
        status: 'DIPINJAM',
        updatedById: actor.id,
        updatedAt: serverTimestamp(),
      });
    }

    for (const item of itemRefs) {
      tx.update(item.ref, {
        itemStatus: 'DIPINJAM',
        updatedAt: serverTimestamp(),
      });
    }

    tx.update(loanRef, {
      status: 'SEDANG_DIPINJAM',
      handedOverById: actor.id,
      handedOverAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      action: 'HANDED_OVER',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.roleCode,
      notes: notes.trim() || 'Arsip fisik telah diserahkan kepada peminjam.',
      createdAt: serverTimestamp(),
    });

    if (latestDocSnap && latestDocSnap.exists()) {
      const prevPayload = latestDocSnap.data().snapshotPayload as BeritaAcaraSnapshot;
      tx.update(latestDocSnap.ref, {
        snapshotPayload: {
          ...prevPayload,
          handoverDate: nowIso,
          officer: {
            fullName: actor.fullName,
            nip: actor.nip,
            jabatan: actor.jabatan,
          },
        },
        updatedAt: serverTimestamp(),
      });
    }

    tx.set(doc(db, 'users', loan.borrowerId, 'notifications', newId('notifications')), {
      userId: loan.borrowerId,
      title: 'Penyerahan Arsip Tercatat',
      message: `Arsip untuk permohonan ${loan.requestNumber} telah diserahkan. Mohon kembalikan sebelum ${new Date(loan.plannedReturnDate).toLocaleDateString('id-ID')}.`,
      type: 'INFO',
      relatedEntity: 'loan_requests',
      relatedId: loanId,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    writeAuditInTx(tx, actor, {
      action: 'LOAN_HANDOVER',
      entityType: 'loan_requests',
      entityId: loanId,
      description: `Mencatat penyerahan fisik arsip untuk ${loan.requestNumber}.`,
      afterData: { status: 'SEDANG_DIPINJAM', handoverAt: nowIso },
    });
  });

  invalidateArchiveCatalogCache();
  return { success: true };
}

export async function reviseLoanDocument(actor: AuthUser, loanId: string, reason: string) {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Alasan revisi Berita Acara wajib diisi.');
  }

  const docsSnap = await fsGetDocs(
    'loan_documents',
    query(collection(db, 'loan_documents'), where('loanRequestId', '==', loanId))
  );
  const pjmDocs = docsSnap.docs.filter(
    (d) =>
      d.data().documentType === 'PEMINJAMAN' ||
      String(d.data().documentNumber || '').startsWith('BA-PJM')
  );
  const latestDocRef = pjmDocs.find((d) => d.data().isLatest === true)?.ref;
  if (!latestDocRef) throw new Error('Berita Acara belum pernah diterbitkan.');

  const newDocId = newId('loan_documents');
  const verificationToken = crypto.randomUUID();

  const newDoc = await fsRunTx('loan_documents', async (tx) => {
    const loanSnap = await tx.get(doc(db, 'loan_requests', loanId));
    if (!loanSnap.exists()) throw new Error('Transaksi tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    const latestSnap = await tx.get(latestDocRef);
    if (!latestSnap.exists()) throw new Error('Berita Acara belum pernah diterbitkan.');
    const latestData = latestSnap.data();

    const prevToken = String(latestData.verificationToken || '');
    const prevVerifySnap = prevToken
      ? await tx.get(doc(db, 'document_verifications', prevToken))
      : null;

    const nextRev = Number(latestData.revisionNumber || 1) + 1;
    const prevPayload = latestData.snapshotPayload as BeritaAcaraSnapshot;
    const newSnapshot: BeritaAcaraSnapshot = {
      ...prevPayload,
      revisionNumber: nextRev,
      plannedReturnDate: loan.plannedReturnDate,
      purpose: loan.purpose,
      officer: {
        fullName: actor.fullName,
        nip: actor.nip,
        jabatan: actor.jabatan,
      },
    };

    for (const docItem of pjmDocs) {
      tx.update(docItem.ref, {
        isLatest: false,
        updatedAt: serverTimestamp(),
      });
    }

    if (prevVerifySnap && prevVerifySnap.exists()) {
      tx.update(prevVerifySnap.ref, { isLatest: false });
    }

    tx.set(doc(db, 'loan_documents', newDocId), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      documentNumber: String(latestData.documentNumber),
      documentType: 'PEMINJAMAN',
      returnNumber: null,
      revisionNumber: nextRev,
      revisionReason: cleanReason,
      verificationToken,
      snapshotPayload: newSnapshot,
      issuedById: actor.id,
      issuedAt: serverTimestamp(),
      isLatest: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'document_verifications', verificationToken), {
      documentNumber: String(latestData.documentNumber),
      documentType: 'PEMINJAMAN',
      revisionNumber: nextRev,
      issuedAt: serverTimestamp(),
      isLatest: true,
      officeName: newSnapshot.officeName,
      requestNumber: loan.requestNumber,
      borrowerName: loan.borrowerName,
      borrowerUnitKerja: loan.borrowerUnitKerja,
      itemCount: newSnapshot.items.length,
      createdAt: serverTimestamp(),
    });

    writeAuditInTx(tx, actor, {
      action: 'BERITA_ACARA_REVISE',
      entityType: 'loan_documents',
      entityId: newDocId,
      description: `Menerbitkan revisi ke-${nextRev} Berita Acara ${latestData.documentNumber}. Alasan: ${cleanReason}`,
    });

    return {
      id: newDocId,
      loanRequestId: loanId,
      documentNumber: String(latestData.documentNumber),
      revisionNumber: nextRev,
      verificationToken,
      isLatest: true,
      issuedAt: new Date().toISOString(),
    };
  });

  return { document: newDoc };
}

export async function requestReturn(
  user: AuthUser,
  loanId: string,
  input: { loanItemIds: string[]; notes?: string }
) {
  const uniqueLoanItemIds = Array.from(new Set(input.loanItemIds || []));
  if (uniqueLoanItemIds.length === 0) {
    throw new Error('Pilih minimal 1 arsip untuk dikembalikan.');
  }

  const officerIds = await getActiveOfficerIds(user);
  const year = new Date().getFullYear();
  const seqKey = `KMB_${year}`;
  const retTxId = newId('return_transactions');

  const returnNumber = await fsRunTx('return_transactions', async (tx) => {
    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Transaksi peminjaman tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    if (user.roleCode === 'USER_PEMINJAM' && loan.borrowerId !== user.id) {
      throw new Error('Anda hanya dapat mengajukan pengembalian untuk pinjaman Anda sendiri.');
    }
    if (loan.status !== 'SEDANG_DIPINJAM' && loan.status !== 'MENUNGGU_PENGEMBALIAN') {
      throw new Error('Status transaksi saat ini tidak memungkinkan pengajuan pengembalian.');
    }

    const seqSnap = await tx.get(doc(db, 'document_sequences', seqKey));
    const itemSnaps = await Promise.all(
      uniqueLoanItemIds.map((id) => tx.get(doc(db, 'loan_items', id)))
    );

    const targetItems: LoanItem[] = [];
    for (const s of itemSnaps) {
      if (!s.exists() || s.data().loanRequestId !== loanId) {
        throw new Error('Sebagian item arsip tidak valid.');
      }
      const it = mapLoanItemDoc(s.id, s.data());
      if (it.itemStatus !== 'DIPINJAM') {
        throw new Error(
          `Arsip ${it.snapshotKodeArsip} tidak berstatus Sedang Dipinjam (Status: ${it.itemStatus}).`
        );
      }
      targetItems.push(it);
    }

    const seqNum = await nextSequence(tx, seqKey, seqSnap);
    const retNum = `KMB/${year}/${pad4(seqNum)}`;

    tx.set(doc(db, 'return_transactions', retTxId), {
      returnNumber: retNum,
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      requestedById: user.id,
      receivedById: null,
      status: 'MENUNGGU_PEMERIKSAAN',
      returnDate: serverTimestamp(),
      confirmedAt: null,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 500) : null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const it of targetItems) {
      tx.set(doc(db, 'return_items', newId('return_items')), {
        returnTransactionId: retTxId,
        loanRequestId: loanId,
        borrowerId: loan.borrowerId,
        loanItemId: it.id,
        archiveId: it.archiveId,
        condition: 'BAIK',
        completeness: 'LENGKAP',
        notes: null,
        inspectedById: null,
        inspectedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(doc(db, 'loan_items', it.id), {
        itemStatus: 'MENUNGGU_PENGEMBALIAN',
        updatedAt: serverTimestamp(),
      });
    }

    tx.update(loanRef, {
      status: 'MENUNGGU_PENGEMBALIAN',
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      action: 'RETURN_REQUESTED',
      actorId: user.id,
      actorName: user.fullName,
      actorRole: user.roleCode,
      notes: `Pengajuan pengembalian ${retNum} untuk ${targetItems.length} item (${targetItems
        .map((i) => i.snapshotKodeArsip)
        .join(', ')}).`.slice(0, 500),
      createdAt: serverTimestamp(),
    });

    for (const oid of officerIds) {
      if (oid === user.id) continue;
      tx.set(doc(db, 'users', oid, 'notifications', newId('notifications')), {
        userId: oid,
        title: 'Pengajuan Pengembalian Arsip',
        message: `${loan.borrowerName} mengajukan pengembalian ${targetItems.length} arsip (${retNum}).`.slice(0, 500),
        type: 'INFO',
        relatedEntity: 'return_transactions',
        relatedId: retTxId,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    writeAuditInTx(tx, user, {
      action: 'LOAN_RETURN_REQUEST',
      entityType: 'return_transactions',
      entityId: retTxId,
      description: `Mengajukan pengembalian ${retNum} untuk transaksi ${loan.requestNumber}.`,
      afterData: { items: targetItems.map((i) => i.snapshotKodeArsip) },
    });

    return retNum;
  });

  return { returnTransaction: { id: retTxId, returnNumber } };
}

export async function listPendingReturns(): Promise<{ returns: ReturnTransaction[] }> {
  const pendingSnap = await fsGetDocs(
    'return_transactions',
    query(collection(db, 'return_transactions'), where('status', '==', 'MENUNGGU_PEMERIKSAAN'))
  );
  if (pendingSnap.empty) return { returns: [] };

  const retIds = pendingSnap.docs.map((d) => d.id);
  const loanReqIds = Array.from(
    new Set(pendingSnap.docs.map((d) => String(d.data().loanRequestId || '')).filter(Boolean))
  );

  const [retItemDocs, loanItemDocs, loanReqDocs] = await Promise.all([
    fsGetDocsByFieldIn('return_items', 'returnTransactionId', retIds),
    fsGetDocsByFieldIn('loan_items', 'loanRequestId', loanReqIds),
    fsGetDocsByFieldIn('loan_requests', documentId(), loanReqIds),
  ]);

  const retItems = retItemDocs.map((d) => {
    const data = d.data()!;
    return {
      id: d.id,
      returnTransactionId: String(data.returnTransactionId || ''),
      loanItemId: String(data.loanItemId || ''),
      archiveId: String(data.archiveId || ''),
      condition: String(data.condition || 'BAIK'),
      completeness: String(data.completeness || 'LENGKAP'),
      notes: data.notes ? String(data.notes) : null,
    };
  });
  const loanItemsMap = new Map(
    loanItemDocs.map((d) => [d.id, mapLoanItemDoc(d.id, d.data()!)])
  );
  const loanReqsMap = new Map(
    loanReqDocs
      .filter((d) => d.exists())
      .map((d) => [d.id, mapLoanRequestDoc(d.id, d.data()!)])
  );

  const returns: ReturnTransaction[] = pendingSnap.docs
    .map((d) => {
      const tx = d.data();
      const loanReq = loanReqsMap.get(String(tx.loanRequestId));
      const items = retItems
        .filter((ri) => ri.returnTransactionId === d.id)
        .map((ri) => ({
          id: ri.id,
          loanItemId: String(ri.loanItemId),
          archiveId: String(ri.archiveId),
          condition: String(ri.condition || 'BAIK'),
          completeness: String(ri.completeness || 'LENGKAP'),
          notes: ri.notes ?? null,
          loanItem: loanItemsMap.get(String(ri.loanItemId)),
        }));
      return {
        id: d.id,
        returnNumber: String(tx.returnNumber || ''),
        loanRequestId: String(tx.loanRequestId || ''),
        status: String(tx.status || ''),
        returnDate: toIso(tx.returnDate),
        confirmedAt: toOptIso(tx.confirmedAt),
        notes: tx.notes ?? null,
        loanRequest: loanReq,
        items,
      };
    })
    .sort((a, b) => b.returnDate.localeCompare(a.returnDate));

  return { returns };
}

export async function listCompletedReturns(): Promise<{ returns: ReturnTransaction[] }> {
  const completedSnap = await fsGetDocs(
    'return_transactions',
    query(collection(db, 'return_transactions'), where('status', '==', 'SELESAI'))
  );
  if (completedSnap.empty) return { returns: [] };

  const recentDocs = [...completedSnap.docs]
    .sort((a, b) => {
      const aTime = toOptIso(a.data().confirmedAt) || toIso(a.data().returnDate);
      const bTime = toOptIso(b.data().confirmedAt) || toIso(b.data().returnDate);
      return bTime.localeCompare(aTime);
    })
    .slice(0, 50);

  const retIds = recentDocs.map((d) => d.id);
  const loanReqIds = Array.from(
    new Set(recentDocs.map((d) => String(d.data().loanRequestId || '')).filter(Boolean))
  );

  const [retItemDocs, loanItemDocs, loanReqDocs, docDocs] = await Promise.all([
    fsGetDocsByFieldIn('return_items', 'returnTransactionId', retIds),
    fsGetDocsByFieldIn('loan_items', 'loanRequestId', loanReqIds),
    fsGetDocsByFieldIn('loan_requests', documentId(), loanReqIds),
    fsGetDocsByFieldIn('loan_documents', 'loanRequestId', loanReqIds),
  ]);

  const retItems = retItemDocs.map((d) => {
    const data = d.data()!;
    return {
      id: d.id,
      returnTransactionId: String(data.returnTransactionId || ''),
      loanItemId: String(data.loanItemId || ''),
      archiveId: String(data.archiveId || ''),
      condition: String(data.condition || 'BAIK'),
      completeness: String(data.completeness || 'LENGKAP'),
      notes: data.notes ? String(data.notes) : null,
    };
  });
  const loanItemsMap = new Map(
    loanItemDocs.map((d) => [d.id, mapLoanItemDoc(d.id, d.data()!)])
  );
  const loanReqsMap = new Map(
    loanReqDocs
      .filter((d) => d.exists())
      .map((d) => [d.id, mapLoanRequestDoc(d.id, d.data()!)])
  );
  const kmbDocs = docDocs
    .map((d) => mapLoanDocSummary(d.id, d.data()!))
    .filter((d) => d.documentType === 'PENGEMBALIAN' || d.documentNumber.startsWith('BA-KMB/'))
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

  const returns: ReturnTransaction[] = recentDocs.map((d) => {
    const tx = d.data();
    const retNum = String(tx.returnNumber || '');
    const loanReq = loanReqsMap.get(String(tx.loanRequestId));
    const matchedDoc =
      kmbDocs.find((docItem) => docItem.returnNumber === retNum) ||
      kmbDocs.find((docItem) => docItem.loanRequestId === String(tx.loanRequestId)) ||
      null;

    const items = retItems
      .filter((ri) => ri.returnTransactionId === d.id)
      .map((ri) => ({
        id: ri.id,
        loanItemId: String(ri.loanItemId),
        archiveId: String(ri.archiveId),
        condition: String(ri.condition || 'BAIK'),
        completeness: String(ri.completeness || 'LENGKAP'),
        notes: ri.notes ?? null,
        loanItem: loanItemsMap.get(String(ri.loanItemId)),
      }));

    return {
      id: d.id,
      returnNumber: retNum,
      loanRequestId: String(tx.loanRequestId || ''),
      status: String(tx.status || ''),
      returnDate: toIso(tx.returnDate),
      confirmedAt: toOptIso(tx.confirmedAt),
      notes: tx.notes ?? null,
      loanRequest: loanReq,
      document: matchedDoc,
      items,
    };
  });

  return { returns };
}

export async function confirmReturn(
  actor: AuthUser,
  returnId: string,
  input: {
    notes?: string;
    items: Array<{
      returnItemId: string;
      condition: 'BAIK' | 'BAIK_DENGAN_CATATAN' | 'RUSAK' | 'TIDAK_LENGKAP';
      completeness: 'LENGKAP' | 'TIDAK_LENGKAP';
      notes?: string;
    }>;
  }
) {
  const retInitSnap = await fsGetDoc('return_transactions', returnId);
  if (!retInitSnap.exists()) throw new Error('Transaksi pengembalian tidak ditemukan.');
  const loanId = String(retInitSnap.data().loanRequestId);

  const [retItemsSnap, allLoanItemsSnap, officerIds] = await Promise.all([
    fsGetDocs(
      'return_items',
      query(collection(db, 'return_items'), where('returnTransactionId', '==', returnId))
    ),
    fsGetDocs(
      'loan_items',
      query(collection(db, 'loan_items'), where('loanRequestId', '==', loanId))
    ),
    getActiveOfficerIds(actor),
  ]);

  const inputMap = new Map(input.items.map((i) => [i.returnItemId, i]));
  const year = new Date().getFullYear();
  const seqKey = `BA_KMB_${year}`;
  const returnDocId = newId('loan_documents');
  const verificationToken = crypto.randomUUID();

  return await fsRunTx('return_transactions', async (tx) => {
    const retRef = doc(db, 'return_transactions', returnId);
    const retSnap = await tx.get(retRef);
    if (!retSnap.exists()) throw new Error('Transaksi pengembalian tidak ditemukan.');
    const retTx = retSnap.data();
    if (retTx.status !== 'MENUNGGU_PEMERIKSAAN') {
      throw new Error('Pengembalian ini sudah dikonfirmasi sebelumnya.');
    }

    const loanRef = doc(db, 'loan_requests', loanId);
    const loanSnap = await tx.get(loanRef);
    if (!loanSnap.exists()) throw new Error('Transaksi peminjaman terkait tidak ditemukan.');
    const loan = mapLoanRequestDoc(loanSnap.id, loanSnap.data());

    const seqSnap = await tx.get(doc(db, 'document_sequences', seqKey));
    const settingsSnap = await tx.get(doc(db, 'office_settings', 'main'));

    const existingRetItems = retItemsSnap.docs.map((d) => ({
      ref: d.ref,
      id: d.id,
      loanItemId: String(d.data().loanItemId),
      archiveId: String(d.data().archiveId),
    }));

    for (const ri of existingRetItems) {
      if (!inputMap.has(ri.id)) {
        throw new Error('Semua item pada transaksi pengembalian wajib diperiksa.');
      }
    }

    const allLoanItems = allLoanItemsSnap.docs.map((d) => mapLoanItemDoc(d.id, d.data()));
    const returnedItemIds = new Set(existingRetItems.map((ri) => ri.loanItemId));

    const remainingOut = allLoanItems.filter(
      (it) => it.itemStatus !== 'DIKEMBALIKAN' && !returnedItemIds.has(it.id)
    );
    const hasPendingOtherReturns = remainingOut.some(
      (it) => it.itemStatus === 'MENUNGGU_PENGEMBALIAN'
    );
    const nextLoanStatus =
      remainingOut.length === 0
        ? 'SELESAI'
        : hasPendingOtherReturns
          ? 'MENUNGGU_PENGEMBALIAN'
          : 'SEDANG_DIPINJAM';

    const seqNum = await nextSequence(tx, seqKey, seqSnap);
    const returnDocNumber = `BA-KMB/ARSIP/${year}/${pad4(seqNum)}`;
    const nowIso = new Date().toISOString();
    const sData = settingsSnap.exists() ? settingsSnap.data() : DEFAULT_OFFICE_SETTINGS;

    for (const ri of existingRetItems) {
      const insp = inputMap.get(ri.id)!;
      tx.update(ri.ref, {
        condition: insp.condition,
        completeness: insp.completeness,
        notes: insp.notes?.trim() || null,
        inspectedById: actor.id,
        inspectedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(doc(db, 'loan_items', ri.loanItemId), {
        itemStatus: 'DIKEMBALIKAN',
        returnedAt: serverTimestamp(),
        returnCondition: insp.condition,
        returnNotes: insp.notes?.trim() || null,
        updatedAt: serverTimestamp(),
      });

      tx.update(doc(db, 'archives', ri.archiveId), {
        status: 'TERSEDIA',
        updatedById: actor.id,
        updatedAt: serverTimestamp(),
      });
    }

    const finalNotes = input.notes?.trim() || retTx.notes || null;
    tx.update(retRef, {
      status: 'SELESAI',
      receivedById: actor.id,
      confirmedAt: serverTimestamp(),
      notes: finalNotes,
      updatedAt: serverTimestamp(),
    });

    tx.update(loanRef, {
      status: nextLoanStatus,
      completedAt: remainingOut.length === 0 ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });

    const loanItemMap = new Map(allLoanItems.map((li) => [li.id, li]));
    const returnSnapshot: BeritaAcaraSnapshot = {
      documentType: 'PENGEMBALIAN',
      documentNumber: returnDocNumber,
      revisionNumber: 1,
      requestNumber: loan.requestNumber,
      returnNumber: String(retTx.returnNumber || ''),
      officeName: String(sData.officeName || DEFAULT_OFFICE_SETTINGS.officeName),
      ministryName: String(sData.ministryName || DEFAULT_OFFICE_SETTINGS.ministryName),
      officeAddress: String(sData.officeAddress || DEFAULT_OFFICE_SETTINGS.officeAddress),
      approvalDate: loan.approvedAt || loan.requestDate,
      handoverDate: loan.handedOverAt ?? null,
      plannedReturnDate: loan.plannedReturnDate,
      returnDate: nowIso,
      returnNotes: finalNotes,
      borrower: {
        fullName: loan.borrowerName,
        nip: loan.borrowerNip,
        jabatan: loan.borrowerJabatan,
        unitKerja: loan.borrowerUnitKerja,
      },
      officer: {
        fullName: actor.fullName,
        nip: actor.nip,
        jabatan: actor.jabatan,
      },
      purpose: loan.purpose,
      items: existingRetItems.map((ri, idx) => {
        const li = loanItemMap.get(ri.loanItemId);
        const insp = inputMap.get(ri.id);
        return {
          no: idx + 1,
          jenisArsip: li?.snapshotCategoryName || '-',
          kodeArsip: li?.snapshotKodeArsip || '-',
          desa: li?.snapshotDesa || '-',
          kecamatan: li?.snapshotKecamatan || '-',
          namaPemegangHak: li?.snapshotPemegangHak || '-',
          nomorHak: li?.snapshotNomorHak || '-',
          nomorSuratUkur: li?.snapshotNomorSu || '-',
          keterangan: insp?.notes?.trim() || li?.snapshotKeterangan || '-',
          condition: insp?.condition || 'BAIK',
          completeness: insp?.completeness || 'LENGKAP',
        };
      }),
    };

    tx.set(doc(db, 'loan_documents', returnDocId), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      documentNumber: returnDocNumber,
      documentType: 'PENGEMBALIAN',
      returnNumber: String(retTx.returnNumber || ''),
      revisionNumber: 1,
      revisionReason: null,
      verificationToken,
      snapshotPayload: returnSnapshot,
      issuedById: actor.id,
      issuedAt: serverTimestamp(),
      isLatest: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    tx.set(doc(db, 'document_verifications', verificationToken), {
      documentNumber: returnDocNumber,
      documentType: 'PENGEMBALIAN',
      revisionNumber: 1,
      issuedAt: serverTimestamp(),
      isLatest: true,
      officeName: returnSnapshot.officeName,
      requestNumber: loan.requestNumber,
      borrowerName: loan.borrowerName,
      borrowerUnitKerja: loan.borrowerUnitKerja,
      itemCount: returnSnapshot.items.length,
      createdAt: serverTimestamp(),
    });

    tx.set(doc(db, 'loan_transactions', newId('loan_transactions')), {
      loanRequestId: loanId,
      borrowerId: loan.borrowerId,
      action: remainingOut.length === 0 ? 'FULL_RETURN' : 'PARTIAL_RETURN',
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.roleCode,
      notes:
        remainingOut.length === 0
          ? `Seluruh arsip (${allLoanItems.length} item) telah dikembalikan dan diperiksa. Berita Acara Pengembalian ${returnDocNumber} diterbitkan.`
          : `Pengembalian sebagian (${existingRetItems.length} item) dikonfirmasi (${returnDocNumber}). Masih tersisa ${remainingOut.length} item dipinjam.`,
      createdAt: serverTimestamp(),
    });

    tx.set(doc(db, 'users', loan.borrowerId, 'notifications', newId('notifications')), {
      userId: loan.borrowerId,
      title:
        remainingOut.length === 0
          ? 'Pengembalian Arsip Selesai'
          : 'Pengembalian Sebagian Dikonfirmasi',
      message:
        remainingOut.length === 0
          ? `Seluruh arsip untuk ${loan.requestNumber} telah diterima. Berita Acara Pengembalian ${returnDocNumber} telah diterbitkan.`
          : `${existingRetItems.length} item arsip dari ${loan.requestNumber} telah diterima (${returnDocNumber}). Sisa ${remainingOut.length} item masih aktif dipinjam.`,
      type: 'SUCCESS',
      relatedEntity: 'loan_requests',
      relatedId: loanId,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    for (const oid of officerIds) {
      if (oid === loan.borrowerId) continue;
      tx.set(doc(db, 'users', oid, 'notifications', newId('notifications')), {
        userId: oid,
        title:
          remainingOut.length === 0
            ? 'Pengembalian Arsip Diterima'
            : 'Pengembalian Sebagian Diterima',
        message: `${existingRetItems.length} arsip (${loan.requestNumber} - ${loan.borrowerName}) telah dikembalikan (${returnDocNumber}).`,
        type: 'SUCCESS',
        relatedEntity: 'loan_requests',
        relatedId: loanId,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    writeAuditInTx(tx, actor, {
      action: 'LOAN_RETURN_CONFIRM',
      entityType: 'return_transactions',
      entityId: returnId,
      description: `Mengonfirmasi pengembalian ${retTx.returnNumber} (${existingRetItems.length} arsip) dan menerbitkan Berita Acara ${returnDocNumber}. Status transaksi: ${nextLoanStatus}.`,
      afterData: {
        loanStatus: nextLoanStatus,
        remainingItems: remainingOut.length,
        returnDocumentNumber: returnDocNumber,
      },
    });

    return {
      loanStatus: nextLoanStatus,
      remainingCount: remainingOut.length,
      document: {
        id: returnDocId,
        loanRequestId: loanId,
        documentNumber: returnDocNumber,
        documentType: 'PENGEMBALIAN' as const,
        returnNumber: String(retTx.returnNumber || ''),
        revisionNumber: 1,
        isLatest: true,
        issuedAt: nowIso,
      },
    };
  }).then((res) => {
    invalidateArchiveCatalogCache();
    return res;
  });
}

export async function getBeritaAcaraPdfBlob(
  user: AuthUser,
  loanId: string,
  docId: string,
  download: boolean
): Promise<Blob> {
  const docSnap = await fsGetDoc('loan_documents', docId);
  if (!docSnap.exists()) throw new Error('Dokumen Berita Acara tidak ditemukan.');
  const data = docSnap.data();
  if (data.loanRequestId !== loanId) {
    throw new Error('Dokumen Berita Acara tidak sesuai dengan transaksi.');
  }
  const isOfficer = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  if (!isOfficer && data.borrowerId !== user.id) {
    throw new Error('Akses dokumen ditolak.');
  }

  const res = await fetch('/api/docs/berita-acara-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snapshot: data.snapshotPayload,
      verificationToken: data.verificationToken,
      download,
    }),
  });
  if (!res.ok) {
    throw new Error('Gagal membuat file PDF Berita Acara.');
  }
  return await res.blob();
}

// =========================================================================
// DASHBOARD STATS
// =========================================================================

export async function getDashboardStats(user: AuthUser): Promise<DashboardStats> {
  const isOfficer = user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';

  const [catalog, loanSnap, retSnap, userCountSnap] = await Promise.all([
    fetchAllActiveArchivesAndRelations(),
    fsGetDocs(
      'loan_requests',
      isOfficer
        ? query(collection(db, 'loan_requests'))
        : query(collection(db, 'loan_requests'), where('borrowerId', '==', user.id))
    ),
    isOfficer
      ? fsGetDocs(
          'return_transactions',
          query(collection(db, 'return_transactions'), where('status', '==', 'MENUNGGU_PEMERIKSAAN'))
        )
      : Promise.resolve(null),
    isOfficer
      ? getCountFromServer(query(collection(db, 'users'), where('isActive', '==', true))).catch(() => null)
      : Promise.resolve(null),
  ]);

  let total = 0;
  let totalBT = 0;
  let totalSU = 0;
  let totalWarkah = 0;
  let totalCustom = 0;
  let available = 0;
  let loaned = 0;

  for (const a of catalog.enriched) {
    total++;
    if (a.categoryCode === 'BT') totalBT++;
    else if (a.categoryCode === 'SU') totalSU++;
    else if (a.categoryCode === 'WARKAH') totalWarkah++;
    else totalCustom++;

    if (a.status === 'TERSEDIA') available++;
    if (a.status === 'DIPINJAM' || a.status === 'DIPESAN') loaned++;
  }

  const loans = loanSnap.docs.map((d) => mapLoanRequestDoc(d.id, d.data()));
  const statusMap: Record<string, number> = {};
  let totalLoans = 0;
  let overdue = 0;
  const nowMs = Date.now();
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const monthlyMap = new Map<string, number>();

  for (const l of loans) {
    statusMap[l.status] = (statusMap[l.status] || 0) + 1;
    if (l.status !== 'DRAFT' && l.status !== 'DIBATALKAN') {
      totalLoans++;
      const reqDate = new Date(l.requestDate);
      if (reqDate >= sixMonthsAgo) {
        const monthKey = `${reqDate.getFullYear()}-${String(reqDate.getMonth() + 1).padStart(2, '0')}`;
        monthlyMap.set(monthKey, (monthlyMap.get(monthKey) || 0) + 1);
      }
    }
    if (
      (l.status === 'SEDANG_DIPINJAM' || l.status === 'MENUNGGU_PENGEMBALIAN') &&
      new Date(l.plannedReturnDate).getTime() < nowMs
    ) {
      overdue++;
    }
  }

  const monthlyTrend = Array.from(monthlyMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, count]) => ({ month, count }));

  const recentLoans = [...loans]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  const userCount = userCountSnap ? userCountSnap.data().count : 1;

  return {
    role: user.roleCode,
    archives: {
      total,
      totalBT,
      totalSU,
      totalWarkah,
      totalCustom,
      available,
      loaned,
    },
    loans: {
      total: totalLoans,
      draft: statusMap['DRAFT'] || 0,
      waitingApproval: statusMap['MENUNGGU_PERSETUJUAN'] || 0,
      approved: (statusMap['DISETUJUI'] || 0) + (statusMap['SIAP_DIAMBIL'] || 0),
      active:
        (statusMap['SEDANG_DIPINJAM'] || 0) + (statusMap['MENUNGGU_PENGEMBALIAN'] || 0),
      completed: statusMap['SELESAI'] || 0,
      rejected: statusMap['DITOLAK'] || 0,
      overdue,
      pendingReturnInspection: retSnap ? retSnap.size : 0,
    },
    userCount,
    monthlyTrend,
    recentLoans,
  };
}

// =========================================================================
// REPORTS (9 TYPES + EXCEL / PDF EXPORT)
// =========================================================================

export async function buildReport(params: Record<string, string | undefined>): Promise<{
  title: string;
  headers: string[];
  rows: string[][];
}> {
  const reportType = params.type || 'ALL_LOANS';
  const startDate = params.startDate ? new Date(params.startDate) : null;
  const endDate = params.endDate ? new Date(params.endDate) : null;
  if (endDate) endDate.setHours(23, 59, 59, 999);
  const month = params.month ? Number(params.month) : null;
  const year = params.year ? Number(params.year) : null;
  const borrowerId = params.borrowerId && params.borrowerId !== 'ALL' ? params.borrowerId : '';
  const desa = params.desa?.trim().toLowerCase() || '';
  const kecamatan = params.kecamatan?.trim().toLowerCase() || '';
  const status = params.status && params.status !== 'ALL' ? params.status : '';
  const catFilter = params.categoryCode && params.categoryCode !== 'ALL' ? params.categoryCode : '';

  if (reportType === 'AVAILABILITY_STATS') {
    const archSnap = await fsGetDocs('archives', query(collection(db, 'archives')));
    const grouped = new Map<string, { categoryCode: string; desa: string; kecamatan: string; status: string; count: number }>();

    archSnap.docs.forEach((d) => {
      const a = d.data();
      if (a.deletedAt) return;
      if (desa && !String(a.desa || '').toLowerCase().includes(desa)) return;
      if (kecamatan && !String(a.kecamatan || '').toLowerCase().includes(kecamatan)) return;
      if (catFilter && a.categoryCode !== catFilter) return;

      const key = `${a.categoryCode}|${a.desa}|${a.kecamatan}|${a.status}`;
      const curr = grouped.get(key);
      if (curr) {
        curr.count++;
      } else {
        grouped.set(key, {
          categoryCode: String(a.categoryCode || ''),
          desa: String(a.desa || ''),
          kecamatan: String(a.kecamatan || ''),
          status: String(a.status || ''),
          count: 1,
        });
      }
    });

    return {
      title: 'LAPORAN STATISTIK KETERSEDIAAN ARSIP',
      headers: ['Kategori', 'Desa', 'Kecamatan', 'Status Arsip', 'Jumlah'],
      rows: Array.from(grouped.values()).map((r) => [
        r.categoryCode,
        r.desa,
        r.kecamatan,
        r.status,
        String(r.count),
      ]),
    };
  }

  if (reportType === 'USER_ACTIVITY') {
    const logSnap = await fsGetDocs(
      'audit_logs',
      query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(500))
    );
    const logs = logSnap.docs
      .map((d) => {
        const l = d.data();
        return {
          createdAt: toIso(l.createdAt),
          userId: String(l.userId || ''),
          userName: String(l.userName || ''),
          userRole: String(l.userRole || '-'),
          action: String(l.action || ''),
          entityType: String(l.entityType || ''),
          description: String(l.description || ''),
        };
      })
      .filter((l) => {
        const dt = new Date(l.createdAt);
        if (startDate && dt < startDate) return false;
        if (endDate && dt > endDate) return false;
        if (borrowerId && l.userId !== borrowerId) return false;
        return true;
      });

    return {
      title: 'LAPORAN AKTIVITAS PENGGUNA',
      headers: ['Waktu', 'Pengguna', 'Role', 'Aktivitas', 'Entitas', 'Deskripsi', 'Keterangan'],
      rows: logs.map((l) => [
        new Date(l.createdAt).toLocaleString('id-ID'),
        l.userName,
        l.userRole || '-',
        l.action,
        l.entityType,
        l.description,
        '-',
      ]),
    };
  }

  if (reportType === 'RETURNS') {
    const [retSnap, retItemsSnap, loanItemsSnap, loanReqsSnap] = await Promise.all([
      fsGetDocs('return_transactions', query(collection(db, 'return_transactions'))),
      fsGetDocs('return_items', query(collection(db, 'return_items'))),
      fsGetDocs('loan_items', query(collection(db, 'loan_items'))),
      fsGetDocs('loan_requests', query(collection(db, 'loan_requests'))),
    ]);

    const retTxMap = new Map(
      retSnap.docs.map((d) => [
        d.id,
        {
          returnNumber: String(d.data().returnNumber || ''),
          loanRequestId: String(d.data().loanRequestId || ''),
          returnDate: toIso(d.data().returnDate),
          status: String(d.data().status || ''),
        },
      ])
    );
    const loanItemMap = new Map(
      loanItemsSnap.docs.map((d) => [d.id, mapLoanItemDoc(d.id, d.data())])
    );
    const loanReqMap = new Map(
      loanReqsSnap.docs.map((d) => [d.id, mapLoanRequestDoc(d.id, d.data())])
    );

    const rows = retItemsSnap.docs
      .map((d) => {
        const ri = d.data();
        const rtx = retTxMap.get(String(ri.returnTransactionId));
        const li = loanItemMap.get(String(ri.loanItemId));
        const lr = rtx ? loanReqMap.get(rtx.loanRequestId) : undefined;
        return { rtx, li, lr, ri };
      })
      .filter(({ rtx }) => {
        if (!rtx) return false;
        const dt = new Date(rtx.returnDate);
        if (startDate && dt < startDate) return false;
        if (endDate && dt > endDate) return false;
        return true;
      })
      .sort((a, b) => (b.rtx!.returnDate || '').localeCompare(a.rtx!.returnDate || ''))
      .slice(0, 500)
      .map(({ rtx, li, lr, ri }) => [
        rtx!.returnNumber,
        lr?.requestNumber || '-',
        lr?.borrowerName || '-',
        li?.snapshotKodeArsip || '-',
        li?.snapshotCategoryCode || '-',
        `${li?.snapshotDesa || '-'} / ${li?.snapshotKecamatan || '-'}`,
        new Date(rtx!.returnDate).toLocaleDateString('id-ID'),
        String(ri.condition || 'BAIK'),
        String(ri.completeness || 'LENGKAP'),
        rtx!.status,
      ]);

    return {
      title: 'LAPORAN PENGEMBALIAN ARSIP',
      headers: [
        'No. Pengembalian',
        'No. Permohonan',
        'Peminjam',
        'Kode Arsip',
        'Kategori',
        'Desa/Kecamatan',
        'Tanggal',
        'Kondisi',
        'Kelengkapan',
        'Status',
      ],
      rows,
    };
  }

  const [loanSnap, loanItemsSnap] = await Promise.all([
    fsGetDocs('loan_requests', query(collection(db, 'loan_requests'))),
    fsGetDocs('loan_items', query(collection(db, 'loan_items'))),
  ]);

  const loanMap = new Map(
    loanSnap.docs.map((d) => [d.id, mapLoanRequestDoc(d.id, d.data())])
  );
  const nowMs = Date.now();

  const filteredRows = loanItemsSnap.docs
    .map((d) => ({
      item: mapLoanItemDoc(d.id, d.data()),
      loan: loanMap.get(String(d.data().loanRequestId)),
    }))
    .filter(({ item, loan }) => {
      if (!loan) return false;
      if (loan.status === 'DRAFT' || loan.status === 'DIBATALKAN') return false;
      const reqDate = new Date(loan.requestDate);
      if (startDate && reqDate < startDate) return false;
      if (endDate && reqDate > endDate) return false;
      if (month && Number.isFinite(month) && reqDate.getMonth() + 1 !== month) return false;
      if (year && Number.isFinite(year) && reqDate.getFullYear() !== year) return false;
      if (borrowerId && loan.borrowerId !== borrowerId) return false;
      if (status && loan.status !== status) return false;
      if (desa && !item.snapshotDesa.toLowerCase().includes(desa)) return false;
      if (kecamatan && !item.snapshotKecamatan.toLowerCase().includes(kecamatan)) return false;

      if (reportType === 'BT_LOANS' && item.snapshotCategoryCode !== 'BT') return false;
      if (reportType === 'SU_LOANS' && item.snapshotCategoryCode !== 'SU') return false;
      if (reportType === 'WARKAH_LOANS' && item.snapshotCategoryCode !== 'WARKAH') return false;
      if (
        reportType === 'CUSTOM_LOANS' &&
        ['BT', 'SU', 'WARKAH'].includes(item.snapshotCategoryCode)
      ) {
        return false;
      }
      if (
        reportType === 'ALL_LOANS' &&
        catFilter &&
        item.snapshotCategoryCode !== catFilter
      ) {
        return false;
      }
      if (reportType === 'OVERDUE') {
        if (loan.status !== 'SEDANG_DIPINJAM' && loan.status !== 'MENUNGGU_PENGEMBALIAN') {
          return false;
        }
        if (new Date(loan.plannedReturnDate).getTime() >= nowMs) return false;
        if (item.itemStatus === 'DIKEMBALIKAN') return false;
      }
      return true;
    })
    .sort((a, b) => b.loan!.requestDate.localeCompare(a.loan!.requestDate))
    .slice(0, 500);

  const titles: Record<string, string> = {
    ALL_LOANS: 'LAPORAN SELURUH PEMINJAMAN ARSIP',
    BT_LOANS: 'LAPORAN PEMINJAMAN ARSIP BUKU TANAH',
    SU_LOANS: 'LAPORAN PEMINJAMAN ARSIP SURAT UKUR',
    WARKAH_LOANS: 'LAPORAN PEMINJAMAN ARSIP WARKAH',
    CUSTOM_LOANS: 'LAPORAN PEMINJAMAN ARSIP KATEGORI CUSTOM',
    OVERDUE: 'LAPORAN PEMINJAMAN ARSIP TERLAMBAT KEMBALI',
  };

  return {
    title: titles[reportType] || 'LAPORAN PEMINJAMAN ARSIP',
    headers: [
      'No. Permohonan',
      'Tgl Pinjam',
      'Batas Kembali',
      'Peminjam',
      'Unit Kerja',
      'Kode Arsip',
      'Kategori',
      'Desa/Kecamatan',
      'No. Hak',
      'Status Pinjaman',
    ],
    rows: filteredRows.map(({ item, loan }) => [
      loan!.requestNumber,
      new Date(loan!.requestDate).toLocaleDateString('id-ID'),
      new Date(loan!.plannedReturnDate).toLocaleDateString('id-ID'),
      loan!.borrowerName,
      loan!.borrowerUnitKerja,
      item.snapshotKodeArsip,
      item.snapshotCategoryCode,
      `${item.snapshotDesa} / ${item.snapshotKecamatan}`,
      item.snapshotNomorHak || '-',
      loan!.status,
    ]),
  };
}

export async function exportReportBlob(
  format: 'excel' | 'pdf',
  params: Record<string, string | undefined>
): Promise<Blob> {
  const report = await buildReport(params);
  const reportType = (params.type || 'ALL_LOANS').toLowerCase();

  if (format === 'excel') {
    const res = await fetch('/api/docs/export-excel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sheetName: 'Laporan_SIPAR',
        fileName: `laporan_${reportType}.xlsx`,
        headers: report.headers,
        rows: report.rows,
      }),
    });
    if (!res.ok) throw new Error('Gagal mengekspor laporan Excel.');
    return await res.blob();
  }

  const settings = await getOfficeSettings().catch(() => null);
  const res = await fetch('/api/docs/report-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: report.title,
      subtitle: `Total ${report.rows.length} baris data`,
      fileName: `laporan_${reportType}.pdf`,
      officeHeader: settings?.officeName,
      headers: report.headers,
      rows: report.rows,
    }),
  });
  if (!res.ok) throw new Error('Gagal mengekspor laporan PDF.');
  return await res.blob();
}

// =========================================================================
// ADMIN SYSTEM: AUDIT LOGS, DEMO DATA & BACKUP EXPORT
// =========================================================================

export async function listAuditLogs(params: {
  page?: number;
  limit?: number;
  action?: string;
  search?: string;
}) {
  const page = Math.max(1, Number(params.page) || 1);
  const pageLimit = Math.min(100, Math.max(1, Number(params.limit) || 25));

  const snap = await fsGetDocs(
    'audit_logs',
    query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(400))
  );

  let logs: AuditLogEntry[] = snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      userId: String(data.userId || ''),
      userName: String(data.userName || ''),
      userRole: data.userRole ?? null,
      action: String(data.action || ''),
      entityType: String(data.entityType || ''),
      entityId: data.entityId ?? null,
      description: String(data.description || ''),
      beforeData: (data.beforeData as Record<string, unknown>) ?? null,
      afterData: (data.afterData as Record<string, unknown>) ?? null,
      createdAt: toIso(data.createdAt),
    };
  });

  if (params.action && params.action !== 'ALL') {
    logs = logs.filter((l) => l.action === params.action);
  }
  if (params.search?.trim()) {
    const q = params.search.trim().toLowerCase();
    logs = logs.filter(
      (l) =>
        l.description.toLowerCase().includes(q) ||
        l.userName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q)
    );
  }

  const total = logs.length;
  const totalPages = Math.max(1, Math.ceil(total / pageLimit));
  const start = (page - 1) * pageLimit;

  return {
    logs: logs.slice(start, start + pageLimit),
    pagination: {
      page,
      limit: pageLimit,
      total,
      totalPages,
    },
  };
}

export async function getAdminSystemStatus() {
  const [settings, archSnap, usersSnap] = await Promise.all([
    getOfficeSettings(),
    fsGetDocs('archives', query(collection(db, 'archives'), where('isDemo', '==', true))),
    fsGetDocs('users', query(collection(db, 'users'), where('isDemo', '==', true))),
  ]);

  const demoArchives = archSnap.docs.filter((d) => !d.data().deletedAt).length;
  const demoUsers = usersSnap.size;

  return {
    settings,
    hasDemoData: demoArchives > 0 || demoUsers > 0,
    demoStats: { archives: demoArchives, users: demoUsers },
  };
}

export async function seedDemoData(actor: AuthUser) {
  await ensureBaseSeed(actor);

  const existingDemo = await fsGetDocs(
    'archives',
    query(collection(db, 'archives'), where('isDemo', '==', true), limit(1))
  );
  if (!existingDemo.empty) {
    throw new Error(
      'Data demo sudah dimuat sebelumnya. Hapus data demo terlebih dahulu jika ingin memuat ulang.'
    );
  }

  const categories = await listCategories();
  const btCat = categories.find((c) => c.code === 'BT');
  const suCat = categories.find((c) => c.code === 'SU');
  const wrkCat = categories.find((c) => c.code === 'WARKAH');

  if (!btCat || !suCat || !wrkCat) {
    throw new Error('Kategori arsip sistem belum tersedia.');
  }

  const bt001Id = newId('archives');
  const su001Id = newId('archives');
  const bt002Id = newId('archives');
  const wrk001Id = newId('archives');

  await fsSetDoc('archives', bt001Id, {
    kodeArsip: 'BT-001',
    categoryId: btCat.id,
    categoryCode: 'BT',
    desa: 'Bangunsari',
    kecamatan: 'Pamarican',
    namaPemegangHak: 'Budi Santoso',
    jenisHak: 'Hak Milik',
    nomorHak: 'Hak 123',
    nomorSuratUkur: 'SU 456/2019',
    tahunSu: 2019,
    nomorBerkas: null,
    jenisKegiatan: null,
    tahunKegiatan: null,
    namaPemohon: null,
    tahun: 2019,
    lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
    rak: 'R-01',
    lemari: 'L-02',
    nomorBoks: 'BOX-101',
    status: 'TERSEDIA',
    keterangan: 'Data demo Buku Tanah yang memiliki relasi Surat Ukur SU-001',
    customData: {},
    isDemo: true,
    createdById: actor.id,
    updatedById: actor.id,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await fsSetDoc('archives', su001Id, {
    kodeArsip: 'SU-001',
    categoryId: suCat.id,
    categoryCode: 'SU',
    desa: 'Bangunsari',
    kecamatan: 'Pamarican',
    namaPemegangHak: 'Budi Santoso',
    jenisHak: null,
    nomorHak: 'Hak 123',
    nomorSuratUkur: 'SU 456/2019',
    tahunSu: 2019,
    nomorBerkas: null,
    jenisKegiatan: null,
    tahunKegiatan: null,
    namaPemohon: null,
    tahun: 2019,
    lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
    rak: 'R-03',
    lemari: 'L-01',
    nomorBoks: 'BOX-204',
    status: 'TERSEDIA',
    keterangan: 'Data demo Surat Ukur yang terhubung dengan BT-001',
    customData: {},
    isDemo: true,
    createdById: actor.id,
    updatedById: actor.id,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await upsertBtSuRelation(bt001Id, su001Id, actor.id);

  await fsSetDoc('archives', bt002Id, {
    kodeArsip: 'BT-002',
    categoryId: btCat.id,
    categoryCode: 'BT',
    desa: 'Ciherang',
    kecamatan: 'Banjarsari',
    namaPemegangHak: 'Ahmad',
    jenisHak: 'Hak Milik',
    nomorHak: 'Hak 789',
    nomorSuratUkur: null,
    tahunSu: null,
    nomorBerkas: null,
    jenisKegiatan: null,
    tahunKegiatan: null,
    namaPemohon: null,
    tahun: 2014,
    lokasiPenyimpanan: 'Ruang Arsip Utama Lt. 1',
    rak: 'R-02',
    lemari: 'L-04',
    nomorBoks: 'BOX-118',
    status: 'TERSEDIA',
    keterangan: 'Data demo Buku Tanah tanpa Surat Ukur',
    customData: {},
    isDemo: true,
    createdById: actor.id,
    updatedById: actor.id,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await fsSetDoc('archives', wrk001Id, {
    kodeArsip: 'WRK-001',
    categoryId: wrkCat.id,
    categoryCode: 'WARKAH',
    desa: 'Bangunsari',
    kecamatan: 'Pamarican',
    namaPemegangHak: 'Budi Santoso',
    jenisHak: null,
    nomorHak: 'Hak 123',
    nomorSuratUkur: null,
    tahunSu: null,
    nomorBerkas: '1045/2025',
    jenisKegiatan: 'Peralihan Hak (Jual Beli)',
    tahunKegiatan: 2025,
    namaPemohon: 'Budi Santoso',
    tahun: 2025,
    lokasiPenyimpanan: 'Ruang Warkah Lt. 2',
    rak: 'W-05',
    lemari: 'LW-02',
    nomorBoks: 'BW-019',
    status: 'TERSEDIA',
    keterangan: 'Data demo Warkah permohonan balik nama',
    customData: {},
    isDemo: true,
    createdById: actor.id,
    updatedById: actor.id,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Optional demo user profile entries for testing & report filters
  const demoProfiles = [
    {
      id: 'demo_petugas_arsip',
      username: 'petugas_demo',
      email: 'petugas.demo@arsipmanis.local',
      fullName: 'Rina Marlina, S.H. (Demo)',
      nip: '198805122014032001',
      jabatan: 'Penata Pertanahan / Petugas Arsip',
      unitKerja: 'Seksi Penetapan Hak dan Pendaftaran',
      roleCode: 'PETUGAS_ARSIP' as RoleCode,
    },
    {
      id: 'demo_user_peminjam',
      username: 'peminjam_demo',
      email: 'peminjam.demo@arsipmanis.local',
      fullName: 'Dedi Kurniawan, S.T. (Demo)',
      nip: '199208172019031004',
      jabatan: 'Analis Survei Pengukuran dan Pemetaan',
      unitKerja: 'Seksi Survei dan Pemetaan',
      roleCode: 'USER_PEMINJAM' as RoleCode,
    },
  ];

  const createdAccounts: Array<{ username: string; roleCode: string }> = [];
  for (const dp of demoProfiles) {
    const uSnap = await fsGetDoc('users', dp.id);
    if (!uSnap.exists()) {
      await fsSetDoc('users', dp.id, {
        uid: dp.id,
        username: dp.username,
        email: dp.email,
        fullName: dp.fullName,
        nip: dp.nip,
        jabatan: dp.jabatan,
        unitKerja: dp.unitKerja,
        phone: null,
        photoUrl: null,
        roleCode: dp.roleCode,
        isActive: true,
        isDemo: true,
        lastLoginAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdAccounts.push({ username: dp.username, roleCode: dp.roleCode });
    }
  }

  invalidateArchiveCatalogCache();

  await writeAudit(actor, {
    action: 'DEMO_SEED',
    entityType: 'system',
    description:
      'Memuat data demo pengujian (BT-001, SU-001, BT-002, WRK-001 dan profil demo).',
    afterData: {
      archives: ['BT-001', 'SU-001', 'BT-002', 'WRK-001'],
      accounts: createdAccounts,
    },
  });

  return {
    archivesCreated: 4,
    accountsCreated: createdAccounts,
  };
}

export async function clearDemoData(actor: AuthUser) {
  const [demoArchSnap, demoUserSnap, demoLoanSnap, allLoanItemsSnap, allRelsSnap, allLoansSnap] =
    await Promise.all([
      fsGetDocs('archives', query(collection(db, 'archives'), where('isDemo', '==', true))),
      fsGetDocs('users', query(collection(db, 'users'), where('isDemo', '==', true))),
      fsGetDocs('loan_requests', query(collection(db, 'loan_requests'), where('isDemo', '==', true))),
      fsGetDocs('loan_items', query(collection(db, 'loan_items'))),
      fsGetDocs('archive_relations', query(collection(db, 'archive_relations'))),
      fsGetDocs('loan_requests', query(collection(db, 'loan_requests'))),
    ]);

  const demoArchiveIds = new Set(demoArchSnap.docs.map((d) => d.id));
  const demoUserIds = new Set(demoUserSnap.docs.map((d) => d.id));
  const demoLoanIds = new Set(demoLoanSnap.docs.map((d) => d.id));

  allLoanItemsSnap.docs.forEach((d) => {
    const data = d.data();
    if (demoArchiveIds.has(String(data.archiveId))) {
      demoLoanIds.add(String(data.loanRequestId));
    }
  });
  allLoansSnap.docs.forEach((d) => {
    if (demoUserIds.has(String(d.data().borrowerId))) {
      demoLoanIds.add(d.id);
    }
  });

  if (demoLoanIds.size > 0) {
    const [retTxSnap, retItemsSnap, loanDocsSnap, loanTxSnap] = await Promise.all([
      fsGetDocs('return_transactions', query(collection(db, 'return_transactions'))),
      fsGetDocs('return_items', query(collection(db, 'return_items'))),
      fsGetDocs('loan_documents', query(collection(db, 'loan_documents'))),
      fsGetDocs('loan_transactions', query(collection(db, 'loan_transactions'))),
    ]);

    for (const d of retItemsSnap.docs) {
      if (demoLoanIds.has(String(d.data().loanRequestId))) {
        await fsDeleteDoc('return_items', d.id);
      }
    }
    for (const d of retTxSnap.docs) {
      if (demoLoanIds.has(String(d.data().loanRequestId))) {
        await fsDeleteDoc('return_transactions', d.id);
      }
    }
    for (const d of loanDocsSnap.docs) {
      if (demoLoanIds.has(String(d.data().loanRequestId))) {
        const token = String(d.data().verificationToken || '');
        if (token) {
          await fsDeleteDoc('document_verifications', token).catch(() => {});
        }
        await fsDeleteDoc('loan_documents', d.id);
      }
    }
    for (const d of loanTxSnap.docs) {
      if (demoLoanIds.has(String(d.data().loanRequestId))) {
        await fsDeleteDoc('loan_transactions', d.id);
      }
    }
    for (const d of allLoanItemsSnap.docs) {
      if (demoLoanIds.has(String(d.data().loanRequestId))) {
        await fsDeleteDoc('loan_items', d.id);
      }
    }
    for (const lid of demoLoanIds) {
      await fsDeleteDoc('loan_requests', lid);
    }
  }

  for (const r of allRelsSnap.docs) {
    const rd = r.data();
    if (
      demoArchiveIds.has(String(rd.bukuTanahId)) ||
      demoArchiveIds.has(String(rd.suratUkurId))
    ) {
      await fsDeleteDoc('archive_relations', r.id);
    }
  }

  for (const aid of demoArchiveIds) {
    await fsDeleteDoc('archives', aid);
  }
  for (const uid of demoUserIds) {
    await fsDeleteDoc('officer_directory', uid).catch(() => {});
    await fsDeleteDoc('users', uid);
  }

  invalidateArchiveCatalogCache();

  await writeAudit(actor, {
    action: 'DEMO_CLEAR',
    entityType: 'system',
    description: `Menghapus data demo (${demoArchiveIds.size} arsip demo, ${demoLoanIds.size} transaksi demo, ${demoUserIds.size} akun demo).`,
  });

  return {
    removedArchives: demoArchiveIds.size,
    removedLoans: demoLoanIds.size,
    removedUsers: demoUserIds.size,
  };
}

export async function exportFullDatabaseBackup(actor: AuthUser): Promise<{
  fileName: string;
  blob: Blob;
  sizeBytes: number;
}> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `arsip_manis_backup_${timestamp}.json`;

  const [
    usersSnap,
    invitesSnap,
    catSnap,
    archSnap,
    relSnap,
    loanReqSnap,
    loanItemSnap,
    loanTxSnap,
    retTxSnap,
    retItemSnap,
    loanDocSnap,
    auditSnap,
    settings,
  ] = await Promise.all([
    fsGetDocs('users', query(collection(db, 'users'))),
    fsGetDocs('staff_invites', query(collection(db, 'staff_invites'))),
    fsGetDocs('archive_categories', query(collection(db, 'archive_categories'))),
    fsGetDocs('archives', query(collection(db, 'archives'))),
    fsGetDocs('archive_relations', query(collection(db, 'archive_relations'))),
    fsGetDocs('loan_requests', query(collection(db, 'loan_requests'))),
    fsGetDocs('loan_items', query(collection(db, 'loan_items'))),
    fsGetDocs('loan_transactions', query(collection(db, 'loan_transactions'))),
    fsGetDocs('return_transactions', query(collection(db, 'return_transactions'))),
    fsGetDocs('return_items', query(collection(db, 'return_items'))),
    fsGetDocs('loan_documents', query(collection(db, 'loan_documents'))),
    fsGetDocs('audit_logs', query(collection(db, 'audit_logs'))),
    getOfficeSettings(),
  ]);

  const mapRaw = (snap: Awaited<ReturnType<typeof fsGetDocs>>) =>
    snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const payload = {
    exportedAt: new Date().toISOString(),
    exportedBy: actor.fullName,
    version: '2.0-firestore',
    data: {
      users: mapRaw(usersSnap),
      staffInvites: mapRaw(invitesSnap),
      archiveCategories: mapRaw(catSnap),
      archives: mapRaw(archSnap),
      archiveRelations: mapRaw(relSnap),
      loanRequests: mapRaw(loanReqSnap),
      loanItems: mapRaw(loanItemSnap),
      loanTransactions: mapRaw(loanTxSnap),
      returnTransactions: mapRaw(retTxSnap),
      returnItems: mapRaw(retItemSnap),
      loanDocuments: mapRaw(loanDocSnap),
      auditLogs: mapRaw(auditSnap),
      officeSettings: settings,
    },
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });

  await fsUpdateDoc('office_settings', 'main', {
    lastBackupAt: serverTimestamp(),
    lastBackupStatus: 'BERHASIL',
    lastBackupMessage: `Backup manual ${fileName} berhasil diekspor (${blob.size} bytes). Simpan salinan di lokasi terpisah.`,
    updatedById: actor.id,
    updatedAt: serverTimestamp(),
  });

  await writeAudit(actor, {
    action: 'BACKUP_CREATE',
    entityType: 'system',
    description: `Mengekspor backup database JSON manual: ${fileName} (${blob.size} bytes).`,
  });

  return { fileName, blob, sizeBytes: blob.size };
}
