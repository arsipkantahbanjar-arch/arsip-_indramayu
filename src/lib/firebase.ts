import { getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const SECONDARY_APP_NAME = 'AdminUserProvisioner';

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.send'] as const;

// In-memory cache only for Gmail OAuth access token (never persisted to storage)
let cachedGmailAccessToken: string | null = null;

export function clearGmailAccessToken(): void {
  cachedGmailAccessToken = null;
}

export function getCachedGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export async function acquireGmailSendAccessToken(
  forcePrompt = false,
  loginHint?: string | null
): Promise<string> {
  if (cachedGmailAccessToken && !forcePrompt) {
    return cachedGmailAccessToken;
  }

  const gmailProvider = new GoogleAuthProvider();
  for (const scope of GMAIL_SCOPES) {
    gmailProvider.addScope(scope);
  }
  const params: Record<string, string> = { prompt: 'consent' };
  if (loginHint && !loginHint.endsWith('@arsipmanis.local')) {
    params.login_hint = loginHint;
  }
  gmailProvider.setCustomParameters(params);

  const current = auth.currentUser;
  const signedInWithGoogle = Boolean(
    current?.providerData.some((p) => p.providerId === 'google.com')
  );

  let result;
  if (current && signedInWithGoogle) {
    result = await reauthenticateWithPopup(current, gmailProvider);
  } else {
    const secAuth = getSecondaryAuth();
    try {
      result = await signInWithPopup(secAuth, gmailProvider);
    } finally {
      await signOut(secAuth).catch(() => {});
    }
  }

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error(
      'Izin pengiriman email melalui Gmail belum diperoleh. Silakan coba lagi dan setujui izin kirim email.'
    );
  }

  cachedGmailAccessToken = credential.accessToken;
  return cachedGmailAccessToken;
}

export function getSecondaryAuth() {
  const existing = getApps().find((a) => a.name === SECONDARY_APP_NAME);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, SECONDARY_APP_NAME);
  return getAuth(secondaryApp);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
