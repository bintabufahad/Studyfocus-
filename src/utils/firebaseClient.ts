import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { UserProfile } from '../types';
import { sanitizeStudyCardsForSync } from './profileStorage';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function createResilientAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createResilientAuth();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Guard against a known @firebase/auth 13.x internal race in PopupOperation.onAuthEvent
// where the 8s popup-close poller clears pendingPromise before the delayed auth event arrives.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const msg =
      event.reason instanceof Error
        ? event.reason.message
        : typeof event.reason === 'string'
          ? event.reason
          : '';
    if (msg.includes('Pending promise was never set')) {
      event.preventDefault();
    }
  });
  window.addEventListener('error', (event) => {
    if (typeof event.message === 'string' && event.message.includes('Pending promise was never set')) {
      event.preventDefault();
    }
  });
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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export function subscribeFirebaseAuth(
  callback: (user: User | null) => void
): () => void {
  return onAuthStateChanged(auth, callback);
}

let inFlightGoogleSignIn: Promise<User> | null = null;

export async function signInWithGoogleFirebase(): Promise<User> {
  if (inFlightGoogleSignIn) {
    return inFlightGoogleSignIn;
  }

  inFlightGoogleSignIn = (async () => {
    try {
      await auth.authStateReady();
      const cred = await signInWithPopup(
        auth,
        googleProvider,
        browserPopupRedirectResolver
      );
      return cred.user;
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      const message = error instanceof Error ? error.message : String(error);

      if (message.includes('Pending promise was never set')) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (auth.currentUser) {
          return auth.currentUser;
        }
        throw new Error(
          'Google sign-in timed out before completing. Please tap Continue with Google again.'
        );
      }
      if (code === 'auth/popup-blocked') {
        throw new Error(
          'Popup was blocked by your browser. Please allow popups for this site and try again.'
        );
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Google sign-in popup was closed before finishing. Please try again.');
      }
      if (code === 'auth/unauthorized-domain') {
        throw new Error(
          'This domain is not authorized in Firebase Authentication yet. Add it under Firebase Console > Authentication > Settings > Authorized domains.'
        );
      }
      throw error instanceof Error ? error : new Error('Google sign-in failed.');
    } finally {
      inFlightGoogleSignIn = null;
    }
  })();

  return inFlightGoogleSignIn;
}

export async function signOutGoogleFirebase(): Promise<void> {
  await signOut(auth);
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

type WorkspaceSectionId = 'core' | 'dayLogs' | 'goalsAndCycle' | 'dailyPlans';

const WORKSPACE_SECTIONS: WorkspaceSectionId[] = [
  'core',
  'dayLogs',
  'goalsAndCycle',
  'dailyPlans',
];

export interface LoadedFirebaseWorkspace {
  hasSavedData: boolean;
  name?: string;
  profilePatch?: Partial<UserProfile>;
}

export async function loadFirebaseUserWorkspace(
  uid: string
): Promise<LoadedFirebaseWorkspace> {
  const userPath = `users/${uid}`;
  let userSnap;
  try {
    userSnap = await getDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  const sectionSnaps = await Promise.all(
    WORKSPACE_SECTIONS.map(async (sectionId) => {
      const sectionPath = `users/${uid}/workspace/${sectionId}`;
      try {
        const snap = await getDoc(doc(db, 'users', uid, 'workspace', sectionId));
        return { sectionId, snap };
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, sectionPath);
      }
    })
  );

  const hasAnySection = sectionSnaps.some((item) => item.snap.exists());
  if (!userSnap.exists() && !hasAnySection) {
    return { hasSavedData: false };
  }

  const userData = userSnap.exists() ? (userSnap.data() as { name?: string }) : {};
  const patch: Partial<UserProfile> = {};

  for (const { sectionId, snap } of sectionSnaps) {
    if (!snap.exists()) continue;
    const raw = snap.data() as { payload?: Record<string, unknown> };
    const payload = raw.payload ?? {};
    if (sectionId === 'core') {
      if (typeof payload.name === 'string') patch.name = payload.name;
      if (Array.isArray(payload.studyCards)) {
        patch.studyCards = payload.studyCards as UserProfile['studyCards'];
      }
      if (Array.isArray(payload.checklistTables)) {
        patch.checklistTables = payload.checklistTables as UserProfile['checklistTables'];
      }
      if (payload.gamification && typeof payload.gamification === 'object') {
        patch.gamification = payload.gamification as UserProfile['gamification'];
      }
    } else if (sectionId === 'dayLogs') {
      if (payload.activeDayLog && typeof payload.activeDayLog === 'object') {
        patch.activeDayLog = payload.activeDayLog as UserProfile['activeDayLog'];
      }
      if (Array.isArray(payload.dayLogHistory)) {
        patch.dayLogHistory = payload.dayLogHistory as UserProfile['dayLogHistory'];
      }
      if (Array.isArray(payload.customDateLogs)) {
        patch.customDateLogs = payload.customDateLogs as UserProfile['customDateLogs'];
      }
      if (Array.isArray(payload.dateRangeLogs)) {
        patch.dateRangeLogs = payload.dateRangeLogs as UserProfile['dateRangeLogs'];
      }
    } else if (sectionId === 'goalsAndCycle') {
      if (Array.isArray(payload.goals)) {
        patch.goals = payload.goals as UserProfile['goals'];
      }
      if (payload.cycleLogs && typeof payload.cycleLogs === 'object') {
        patch.cycleLogs = payload.cycleLogs as UserProfile['cycleLogs'];
      }
    } else if (sectionId === 'dailyPlans') {
      if (payload.activeDailyPlan && typeof payload.activeDailyPlan === 'object') {
        patch.activeDailyPlan = payload.activeDailyPlan as UserProfile['activeDailyPlan'];
      }
      if (Array.isArray(payload.dailyHistory)) {
        patch.dailyHistory = payload.dailyHistory as UserProfile['dailyHistory'];
      }
      if (payload.scheduledDailyPlans && typeof payload.scheduledDailyPlans === 'object') {
        patch.scheduledDailyPlans =
          payload.scheduledDailyPlans as UserProfile['scheduledDailyPlans'];
      }
    }
  }

  return {
    hasSavedData: hasAnySection,
    name: userData.name ?? patch.name,
    profilePatch: patch,
  };
}

export async function saveFirebaseUserWorkspace(
  uid: string,
  displayName: string,
  profile: UserProfile
): Promise<void> {
  const safeName = (profile.name || displayName || 'FocusPair User').trim().slice(0, 120) || 'FocusPair User';
  const userRef = doc(db, 'users', uid);
  const userPath = `users/${uid}`;

  let existingUserSnap;
  try {
    existingUserSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!existingUserSnap.exists()) {
    try {
      await setDoc(userRef, {
        ownerId: uid,
        name: safeName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  } else {
    const prevName = (existingUserSnap.data() as { name?: string }).name;
    if (prevName !== safeName) {
      try {
        await updateDoc(userRef, {
          name: safeName,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    }
  }

  const sectionPayloads: Record<WorkspaceSectionId, Record<string, unknown>> = {
    core: stripUndefinedDeep({
      name: safeName,
      studyCards: sanitizeStudyCardsForSync(profile.studyCards),
      checklistTables: profile.checklistTables ?? [],
      gamification: profile.gamification ?? {},
    }),
    dayLogs: stripUndefinedDeep({
      activeDayLog: profile.activeDayLog
        ? { ...profile.activeDayLog, previewDataUrl: undefined }
        : {},
      dayLogHistory: (profile.dayLogHistory ?? []).map((d) => ({
        ...d,
        previewDataUrl: undefined,
      })),
      customDateLogs: profile.customDateLogs ?? [],
      dateRangeLogs: profile.dateRangeLogs ?? [],
    }),
    goalsAndCycle: stripUndefinedDeep({
      goals: profile.goals ?? [],
      cycleLogs: profile.cycleLogs ?? {},
    }),
    dailyPlans: stripUndefinedDeep({
      activeDailyPlan: profile.activeDailyPlan ?? {},
      dailyHistory: profile.dailyHistory ?? [],
      scheduledDailyPlans: profile.scheduledDailyPlans ?? {},
    }),
  };

  await Promise.all(
    WORKSPACE_SECTIONS.map(async (sectionId) => {
      const sectionRef = doc(db, 'users', uid, 'workspace', sectionId);
      const sectionPath = `users/${uid}/workspace/${sectionId}`;
      let snap;
      try {
        snap = await getDoc(sectionRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, sectionPath);
      }

      if (!snap.exists()) {
        try {
          await setDoc(sectionRef, {
            ownerId: uid,
            section: sectionId,
            payload: sectionPayloads[sectionId],
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, sectionPath);
        }
      } else {
        try {
          await updateDoc(sectionRef, {
            payload: sectionPayloads[sectionId],
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, sectionPath);
        }
      }
    })
  );
}
