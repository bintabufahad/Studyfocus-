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
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { ConnectedAppSettings, DailyPlanRecord, GoalPlan, UserProfile } from '../types';
import {
  buildConnectedTimelineDigest,
  computeGoalProgressStats,
  normalizeAppSource,
  normalizeEffortLevel,
} from './connectedAppsSummary';
import { normalizeGoals, sanitizeStudyCardsForSync } from './profileStorage';

export const FIREBASE_PUBLIC_CONFIG = {
  projectId: firebaseConfig.projectId,
  appId: firebaseConfig.appId,
  apiKey: firebaseConfig.apiKey,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
};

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

type WorkspaceSectionId =
  | 'core'
  | 'dayLogs'
  | 'goalsAndCycle'
  | 'dailyPlans'
  | 'connectedApps';

const WORKSPACE_SECTIONS: WorkspaceSectionId[] = [
  'core',
  'dayLogs',
  'goalsAndCycle',
  'dailyPlans',
  'connectedApps',
];

export async function getFirebaseIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export function buildSharedHubIdForUser(uid: string): string {
  const safe = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return `hub_${safe}`;
}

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
      if (Array.isArray(payload.archivedCompletedTasks)) {
        patch.archivedCompletedTasks =
          payload.archivedCompletedTasks as UserProfile['archivedCompletedTasks'];
      }
      if (Array.isArray(payload.archivedSessionLogs)) {
        patch.archivedSessionLogs =
          payload.archivedSessionLogs as UserProfile['archivedSessionLogs'];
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
    } else if (sectionId === 'connectedApps') {
      patch.connectedApps = payload as unknown as ConnectedAppSettings;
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
      archivedCompletedTasks: profile.archivedCompletedTasks ?? [],
      archivedSessionLogs: profile.archivedSessionLogs ?? [],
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
    connectedApps: stripUndefinedDeep({
      sharedHubId: profile.connectedApps?.sharedHubId ?? buildSharedHubIdForUser(uid),
      collaboratorEmails: profile.connectedApps?.collaboratorEmails ?? [],
      allowedOrigins: profile.connectedApps?.allowedOrigins ?? [],
      mushafAppUrl: profile.connectedApps?.mushafAppUrl ?? '',
      studySiteUrl: profile.connectedApps?.studySiteUrl ?? '',
      updatedAt: profile.connectedApps?.updatedAt ?? Date.now(),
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

const lastHubDigestHash = new Map<string, string>();
const lastHubGoalHashes = new Map<string, string>();

function sanitizeFirestoreId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || `g_${Date.now()}`;
}

export async function syncSharedGoalHub(
  uid: string,
  ownerEmail: string,
  displayName: string,
  goals: GoalPlan[],
  activeDailyPlan: DailyPlanRecord | undefined,
  connectedApps?: ConnectedAppSettings
): Promise<string> {
  const hubId = sanitizeFirestoreId(
    connectedApps?.sharedHubId || buildSharedHubIdForUser(uid)
  );
  const safeOwnerEmail = (ownerEmail || 'user@example.com').trim().toLowerCase().slice(0, 160);
  const collaborators = Array.from(
    new Set(
      (connectedApps?.collaboratorEmails ?? [])
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes('@') && e !== safeOwnerEmail && e.length <= 160)
    )
  ).slice(0, 10);

  const digest = buildConnectedTimelineDigest(goals, activeDailyPlan);
  const aiSummaryText = digest.aiText.slice(0, 24000);
  const monthlySummary = stripUndefinedDeep(digest.compactSummaryMap);
  const hubTitle = `${(displayName || 'FocusPair').trim().slice(0, 90)} Connected Hub`;

  const hubSignature = JSON.stringify({
    collaborators,
    aiSummaryText,
    hubTitle,
  });

  const hubRef = doc(db, 'sharedHubs', hubId);
  const hubPath = `sharedHubs/${hubId}`;

  if (lastHubDigestHash.get(hubId) !== hubSignature) {
    let hubSnap;
    try {
      hubSnap = await getDoc(hubRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, hubPath);
    }

    if (!hubSnap.exists()) {
      try {
        await setDoc(hubRef, {
          ownerId: uid,
          ownerEmail: safeOwnerEmail,
          title: hubTitle,
          collaboratorEmails: collaborators,
          aiSummaryText,
          monthlySummary,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, hubPath);
      }
    } else {
      const existingData = hubSnap.data() as { ownerId?: string };
      try {
        await updateDoc(hubRef, {
          ...(existingData.ownerId === uid
            ? {
                title: hubTitle,
                collaboratorEmails: collaborators,
              }
            : {}),
          aiSummaryText,
          monthlySummary,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, hubPath);
      }
    }
    lastHubDigestHash.set(hubId, hubSignature);
  }

  // Upsert changed goals into sharedHubs/{hubId}/goals/{goalId}
  for (const goal of goals.slice(0, 100)) {
    const safeGoalId = sanitizeFirestoreId(goal.id);
    const stats = computeGoalProgressStats(goal);
    const appSource = normalizeAppSource(goal.appSource);
    const effortLevel = normalizeEffortLevel(goal.effortLevel);
    const cleanGoalData = stripUndefinedDeep(goal);
    const goalSig = JSON.stringify({
      title: goal.title,
      appSource,
      effortLevel,
      updatedAt: goal.updatedAt,
      progressPercent: stats.progressPercent,
    });
    const cacheKey = `${hubId}:${safeGoalId}`;
    if (lastHubGoalHashes.get(cacheKey) === goalSig) continue;

    const goalRef = doc(db, 'sharedHubs', hubId, 'goals', safeGoalId);
    const goalPath = `sharedHubs/${hubId}/goals/${safeGoalId}`;
    let goalSnap;
    try {
      goalSnap = await getDoc(goalRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, goalPath);
    }

    const commonFields = stripUndefinedDeep({
      title: goal.title.trim().slice(0, 200) || 'Untitled Goal',
      appSource,
      effortLevel,
      cadence: goal.cadence,
      ...(goal.startDate ? { startDate: goal.startDate.slice(0, 32) } : {}),
      ...(goal.endDate ? { endDate: goal.endDate.slice(0, 32) } : {}),
      ...(goal.startMonth ? { startMonth: goal.startMonth.slice(0, 16) } : {}),
      ...(goal.endMonth ? { endMonth: goal.endMonth.slice(0, 16) } : {}),
      totalSteps: Math.max(0, Math.min(1000, Math.trunc(stats.totalSteps))),
      completedSteps: Math.max(0, Math.min(1000, Math.trunc(stats.completedSteps))),
      progressPercent: Math.max(0, Math.min(100, Math.trunc(stats.progressPercent))),
      ...(goal.externalSummary
        ? { externalSummary: goal.externalSummary.trim().slice(0, 1000) }
        : {}),
      goalData: cleanGoalData,
      updatedByApp: 'focuspair',
    });

    if (!goalSnap.exists()) {
      try {
        await setDoc(goalRef, {
          ownerId: uid,
          hubId,
          goalId: safeGoalId,
          ...commonFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, goalPath);
      }
    } else {
      const existingGoal = goalSnap.data() as {
        updatedByApp?: string;
        goalData?: { updatedAt?: number };
      };
      const remoteUpdatedAt = existingGoal.goalData?.updatedAt ?? 0;
      const shouldPush =
        existingGoal.updatedByApp && existingGoal.updatedByApp !== 'focuspair'
          ? (goal.updatedAt ?? 0) > remoteUpdatedAt
          : (goal.updatedAt ?? 0) >= remoteUpdatedAt;
      if (shouldPush) {
        try {
          await updateDoc(goalRef, {
            ...commonFields,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, goalPath);
        }
      }
    }

    lastHubGoalHashes.set(cacheKey, goalSig);
  }

  return hubId;
}

export async function deleteSharedHubGoal(hubId: string, goalId: string): Promise<void> {
  if (!auth.currentUser || !hubId || !goalId) return;
  const safeHubId = sanitizeFirestoreId(hubId);
  const safeGoalId = sanitizeFirestoreId(goalId);
  const goalPath = `sharedHubs/${safeHubId}/goals/${safeGoalId}`;
  try {
    await deleteDoc(doc(db, 'sharedHubs', safeHubId, 'goals', safeGoalId));
    lastHubGoalHashes.delete(`${safeHubId}:${safeGoalId}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, goalPath);
  }
}

export async function discoverSharedHubIdsForCollaborator(email: string): Promise<string[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !auth.currentUser) return [];
  const path = 'sharedHubs';
  try {
    const q = query(
      collection(db, path),
      where('collaboratorEmails', 'array-contains', cleanEmail),
      limit(10)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function readTimestampMillis(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    try {
      return (val as { toMillis: () => number }).toMillis();
    } catch {
      return null;
    }
  }
  return null;
}

export function subscribeSharedHubGoals(
  hubId: string,
  onRemoteGoals: (goals: GoalPlan[]) => void
): () => void {
  if (!auth.currentUser || !hubId) return () => {};
  const path = `sharedHubs/${hubId}/goals`;
  const q = query(collection(db, 'sharedHubs', hubId, 'goals'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const incoming: GoalPlan[] = [];
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as {
          goalId?: string;
          title?: string;
          appSource?: GoalPlan['appSource'];
          effortLevel?: GoalPlan['effortLevel'];
          cadence?: GoalPlan['cadence'];
          startDate?: string;
          endDate?: string;
          startMonth?: string;
          endMonth?: string;
          totalSteps?: number;
          completedSteps?: number;
          externalSummary?: string;
          updatedByApp?: string;
          createdAt?: unknown;
          updatedAt?: unknown;
          goalData?: Partial<GoalPlan>;
        };
        const remoteTs = readTimestampMillis(data.updatedAt);
        const createdTs = readTimestampMillis(data.createdAt) ?? remoteTs ?? 0;

        if (data.goalData && typeof data.goalData === 'object' && data.goalData.id) {
          const mergedTs = Math.max(
            typeof data.goalData.updatedAt === 'number' ? data.goalData.updatedAt : 0,
            remoteTs ?? 0
          );
          const merged: GoalPlan = {
            ...(data.goalData as GoalPlan),
            ...(typeof data.title === 'string' && data.title.trim() ? { title: data.title } : {}),
            ...(data.appSource ? { appSource: data.appSource } : {}),
            ...(data.effortLevel ? { effortLevel: data.effortLevel } : {}),
            ...(data.startDate ? { startDate: data.startDate } : {}),
            ...(data.endDate ? { endDate: data.endDate } : {}),
            ...(data.startMonth ? { startMonth: data.startMonth } : {}),
            ...(data.endMonth ? { endMonth: data.endMonth } : {}),
            ...(typeof data.externalSummary === 'string'
              ? { externalSummary: data.externalSummary }
              : {}),
            updatedAt: mergedTs || Date.now(),
          };
          incoming.push(merged);
        } else if (data.goalId && data.title) {
          const totalSteps =
            typeof data.totalSteps === 'number' && data.totalSteps > 0
              ? Math.min(366, Math.trunc(data.totalSteps))
              : 1;
          const completedSteps =
            typeof data.completedSteps === 'number' && data.completedSteps >= 0
              ? Math.min(totalSteps, Math.trunc(data.completedSteps))
              : 0;
          const steps = Array.from({ length: totalSteps }, (_, idx) => ({
            stepNumber: idx + 1,
            dateLabel: data.startDate,
            monthKey: data.startMonth,
            priorities: [],
            todos: [],
            taskText: data.externalSummary ?? '',
            status: (idx < completedSteps ? 'done' : 'pending') as 'done' | 'pending',
            carryovers: [],
          }));
          incoming.push({
            id: data.goalId,
            title: data.title,
            cadence: data.cadence ?? 'month',
            unit: 'days',
            totalSteps,
            startDate: data.startDate,
            endDate: data.endDate,
            startMonth: data.startMonth,
            endMonth: data.endMonth,
            accent: data.appSource === 'quran_mushaf' ? 'emerald' : 'amber',
            appSource: data.appSource ?? 'quran_mushaf',
            effortLevel: data.effortLevel ?? 'moderate',
            externalSummary: data.externalSummary,
            steps,
            createdAt: createdTs || Date.now(),
            updatedAt: remoteTs || Date.now(),
          });
        }
      }
      if (incoming.length > 0) {
        const normalized = normalizeGoals(incoming);
        for (const g of normalized) {
          const stats = computeGoalProgressStats(g);
          const safeGoalId = sanitizeFirestoreId(g.id);
          lastHubGoalHashes.set(
            `${hubId}:${safeGoalId}`,
            JSON.stringify({
              title: g.title,
              appSource: normalizeAppSource(g.appSource),
              effortLevel: normalizeEffortLevel(g.effortLevel),
              updatedAt: g.updatedAt,
              progressPercent: stats.progressPercent,
            })
          );
        }
        onRemoteGoals(normalized);
      }
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

