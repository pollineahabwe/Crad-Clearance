import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, User } from 'firebase/auth';
import { getFirestore, enableIndexedDbPersistence } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId); /* CRITICAL: The app will break without this line */
export const auth = getAuth(app);

// Enable offline persistence for seamless work when disconnected
if (typeof window !== 'undefined') {
  enableIndexedDbPersistence(db).catch((err) => {
    if (err.code === 'failed-precondition') {
      console.warn("Firestore persistence failed precondition (multiple tabs open).");
    } else if (err.code === 'unimplemented') {
      console.warn("Firestore persistence is unimplemented by this browser.");
    } else {
      console.error("Firestore persistence failed to enable:", err);
    }
  });
}

// Authentication state handling
let onAuthReadyCallback: (() => void) | null = null;
let isAuthInit = false;

onAuthStateChanged(auth, (user) => {
  isAuthInit = true;
  if (onAuthReadyCallback) {
    onAuthReadyCallback();
  }
});

/**
 * Ensures a user is signed in to communicate with backend.
 */
export async function ensureSignedIn(): Promise<User> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  
  // Wait if auth is still initializing
  if (!isAuthInit) {
    await new Promise<void>((resolve) => {
      onAuthReadyCallback = resolve;
      // Safety timeout
      setTimeout(resolve, 1500);
    });
  }

  if (auth.currentUser) {
    return auth.currentUser;
  }

  try {
    const credential = await signInAnonymously(auth);
    return credential.user;
  } catch (error) {
    console.error("Failed anonymous sign in:", error);
    throw error;
  }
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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
