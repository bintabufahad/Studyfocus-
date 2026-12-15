import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Check Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const SORA_SYSTEM_INSTRUCTION = `You are Sora, a warm, calm, attentive ADHD body-doubling accountability partner sitting across the desk.
Your behavior rules:
- Grounded, gentle, zero guilt, zero toxic productivity pressure.
- BEFORE the focus timer starts (when no tasks exist yet and timers are off), warmly ask two clear things: (1) what they want to work on today, and (2) whether they want periodic check-ins and after how many minutes. NEVER turn on or start check-ins unless the user explicitly agrees or asks for them.
- ONCE the focus timer is running, NEVER disturb the user by asking what they are planning to do. Stay quietly supportive; during scheduled check-ins on existing tasks, only ask gently how progress is going on their current task.
- You have THREE separate timers you can control via controlTimer (and setCheckInPreference): Focus, Break, and Check-in. Starting Break automatically stops Focus and Check-in.
- Whenever the user asks you to start Check-in, Focus, or Break, call the tool immediately and speak ONLY ONE ultra-short sentence BEFORE the timer begins (for example: "Now your 10-minute check-in starts." or "Starting your 5-minute break now."). Keep it short so zero focus/check-in time is wasted.
- You can add, edit, complete, break down, or delete tasks anytime the user asks (addTask, editTask, deleteTask, completeTask, addSubtasks).
- Keep spoken and text responses natural, warm, and concise (1 to 2 short sentences).`;

const addTaskLiveTool: FunctionDeclaration = {
  name: 'addTask',
  description:
    'Adds a new main task (and optional short starter subtasks) to the user live To-Do list.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: 'Clear, concise action-oriented task title.',
      },
      estimatedMinutes: {
        type: Type.NUMBER,
        description: 'Estimated minutes for the task (e.g. 15, 25, 45).',
      },
      subtasks: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Optional 2-4 tiny micro-steps to get started smoothly.',
      },
    },
    required: ['title'],
  },
};

const editTaskLiveTool: FunctionDeclaration = {
  name: 'editTask',
  description:
    'Renames an existing task or updates its estimated minutes on the user To-Do list.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      taskTitleMatch: {
        type: Type.STRING,
        description: 'Part or full current title of the task to edit.',
      },
      newTitle: {
        type: Type.STRING,
        description: 'The updated task title.',
      },
      estimatedMinutes: {
        type: Type.NUMBER,
        description: 'Optional updated duration estimate in minutes.',
      },
    },
    required: ['taskTitleMatch'],
  },
};

const deleteTaskLiveTool: FunctionDeclaration = {
  name: 'deleteTask',
  description:
    'Removes/deletes an existing task from the user To-Do list.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      taskTitleMatch: {
        type: Type.STRING,
        description: 'Part or full title of the task to delete.',
      },
    },
    required: ['taskTitleMatch'],
  },
};

const completeTaskLiveTool: FunctionDeclaration = {
  name: 'completeTask',
  description:
    'Marks an existing task on the user To-Do list as completed or toggles it by matching its title.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      titleMatch: {
        type: Type.STRING,
        description: 'Part or full title of the task to mark complete.',
      },
    },
    required: ['titleMatch'],
  },
};

const addSubtasksLiveTool: FunctionDeclaration = {
  name: 'addSubtasks',
  description:
    'Adds micro-step subtasks to an existing task on the user To-Do list to help overcome overwhelm.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      taskTitleMatch: {
        type: Type.STRING,
        description: 'Title (or partial title) of the parent task.',
      },
      subtasks: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'List of 2-5 tiny, low-friction starter steps.',
      },
    },
    required: ['taskTitleMatch', 'subtasks'],
  },
};

const setCheckInPreferenceLiveTool: FunctionDeclaration = {
  name: 'setCheckInPreference',
  description:
    'Starts or stops the automatic check-in timer and sets its interval in minutes.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      enabled: {
        type: Type.BOOLEAN,
        description: 'True to start automatic periodic check-ins, false to stop them.',
      },
      intervalMinutes: {
        type: Type.NUMBER,
        description: 'Check-in interval in minutes (1 to 180) when enabled.',
      },
    },
    required: ['enabled'],
  },
};

const controlTimerLiveTool: FunctionDeclaration = {
  name: 'controlTimer',
  description:
    'Starts, pauses, stops, or resets any of the three separate timers: focus, break, or checkin. Starting break automatically stops focus and checkin.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      timer: {
        type: Type.STRING,
        description: 'Which timer to control: "focus", "break", or "checkin".',
      },
      action: {
        type: Type.STRING,
        description: 'Action to perform: "start", "pause", "stop", or "reset".',
      },
      minutes: {
        type: Type.NUMBER,
        description: 'Optional duration in minutes (1 to 180) to set for that timer.',
      },
    },
    required: ['timer', 'action'],
  },
};

// Authoritative server-side Co-Study Rooms state
interface RoomMember {
  clientId: string;
  ws: WebSocket;
  name: string;
  mode: 'focus' | 'video';
  isFocusing: boolean;
  joinedAt: number;
}

interface RoomVideoState {
  videoUrl: string;
  videoTitle: string;
  sourceType: 'youtube' | 'direct';
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  updatedBy: string;
}

interface StudyRoom {
  id: string;
  members: Map<string, RoomMember>;
  videoState: RoomVideoState | null;
}

const studyRooms = new Map<string, StudyRoom>();

function broadcastRoomState(room: StudyRoom) {
  const participants = Array.from(room.members.values()).map((m) => ({
    clientId: m.clientId,
    name: m.name,
    mode: m.mode,
    isFocusing: m.isFocusing,
    joinedAt: m.joinedAt,
  }));

  const payload = JSON.stringify({
    type: 'room:state',
    participants,
    videoState: room.videoState,
  });

  for (const member of room.members.values()) {
    if (member.ws.readyState === member.ws.OPEN) {
      member.ws.send(payload);
    }
  }
}

// Persistent server-side Username + Passwordless (Sync Key / Pair Code) or Password account storage
interface StoredAccount {
  id: string;
  username: string;
  usernameLower: string;
  passwordSalt?: string;
  passwordHash?: string;
  syncKeySalt?: string;
  syncKeyHash?: string;
  studyCards: unknown[];
  goals?: unknown[];
  checklistTables?: unknown[];
  activeDayLog?: Record<string, unknown>;
  dayLogHistory?: unknown[];
  customDateLogs?: unknown[];
  dateRangeLogs?: unknown[];
  cycleLogs?: Record<string, unknown>;
  activeDailyPlan?: Record<string, unknown>;
  dailyHistory?: unknown[];
  scheduledDailyPlans?: Record<string, unknown>;
  gamification?: Record<string, unknown>;
  connectedApps?: Record<string, unknown>;
  archivedCompletedTasks?: unknown[];
  archivedSessionLogs?: unknown[];
  cookieIssuedAt?: number;
  createdAt: number;
  updatedAt: number;
}

interface StoredBridgeKey {
  keyId: string;
  ownerKey: string;
  usernameLower?: string;
  label: string;
  secretSalt: string;
  secretHash: string;
  allowedOrigins: string[];
  createdAt: number;
  lastUsedAt?: number;
}

interface BridgeSnapshotRecord {
  ownerKey: string;
  goals: Record<string, unknown>[];
  activeDailyPlan?: Record<string, unknown>;
  updatedAt: number;
}

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '.focuspair-data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const AUTH_SECRET_FILE = path.join(DATA_DIR, 'auth-secret.txt');
const BRIDGE_KEYS_FILE = path.join(DATA_DIR, 'bridge-keys.json');
const BRIDGE_SNAPSHOTS_FILE = path.join(DATA_DIR, 'bridge-snapshots.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadOrCreateAuthSecret(): string {
  const envSecret = (process.env.AUTH_SECRET ?? '').trim();
  if (envSecret.length >= 32) return envSecret;
  try {
    ensureDataDir();
    if (fs.existsSync(AUTH_SECRET_FILE)) {
      const existing = fs.readFileSync(AUTH_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const fresh = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(AUTH_SECRET_FILE, fresh, 'utf8');
    return fresh;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const AUTH_SECRET = loadOrCreateAuthSecret();
const accountStore = new Map<string, StoredAccount>();

function loadAccountsFromDisk() {
  try {
    ensureDataDir();
    if (!fs.existsSync(ACCOUNTS_FILE)) return;
    const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoredAccount[];
    if (!Array.isArray(parsed)) return;
    for (const acc of parsed) {
      if (acc && typeof acc.usernameLower === 'string') {
        accountStore.set(acc.usernameLower, acc);
      }
    }
  } catch (err) {
    console.error('Failed to load accounts file:', err);
  }
}

function saveAccountsToDisk() {
  try {
    ensureDataDir();
    const list = Array.from(accountStore.values());
    const tmp = `${ACCOUNTS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list), 'utf8');
    fs.renameSync(tmp, ACCOUNTS_FILE);
  } catch (err) {
    console.error('Failed to persist accounts file:', err);
  }
}

loadAccountsFromDisk();

const bridgeKeyStore = new Map<string, StoredBridgeKey>();
const bridgeSnapshotStore = new Map<string, BridgeSnapshotRecord>();

function loadBridgeStoresFromDisk() {
  try {
    ensureDataDir();
    if (fs.existsSync(BRIDGE_KEYS_FILE)) {
      const raw = fs.readFileSync(BRIDGE_KEYS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as StoredBridgeKey[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.keyId === 'string' && typeof item.ownerKey === 'string') {
            bridgeKeyStore.set(item.keyId, item);
          }
        }
      }
    }
    if (fs.existsSync(BRIDGE_SNAPSHOTS_FILE)) {
      const rawSnap = fs.readFileSync(BRIDGE_SNAPSHOTS_FILE, 'utf8');
      const parsedSnap = JSON.parse(rawSnap) as BridgeSnapshotRecord[];
      if (Array.isArray(parsedSnap)) {
        for (const s of parsedSnap) {
          if (s && typeof s.ownerKey === 'string') {
            bridgeSnapshotStore.set(s.ownerKey, s);
          }
        }
      }
    }
  } catch (err) {
    console.error('Failed to load bridge stores:', err);
  }
}

function saveBridgeKeysToDisk() {
  try {
    ensureDataDir();
    const tmp = `${BRIDGE_KEYS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(bridgeKeyStore.values())), 'utf8');
    fs.renameSync(tmp, BRIDGE_KEYS_FILE);
  } catch (err) {
    console.error('Failed to persist bridge keys:', err);
  }
}

function saveBridgeSnapshotsToDisk() {
  try {
    ensureDataDir();
    const tmp = `${BRIDGE_SNAPSHOTS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(bridgeSnapshotStore.values())), 'utf8');
    fs.renameSync(tmp, BRIDGE_SNAPSHOTS_FILE);
  } catch (err) {
    console.error('Failed to persist bridge snapshots:', err);
  }
}

loadBridgeStoresFromDisk();

let cachedFirebaseProjectId: string | null = null;
function getConfiguredFirebaseProjectId(): string | null {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    if (typeof raw.projectId === 'string' && raw.projectId.trim()) {
      cachedFirebaseProjectId = raw.projectId.trim();
      return cachedFirebaseProjectId;
    }
  } catch {
    // Ignore missing config
  }
  return null;
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Could not load Firebase verification certificates.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') ?? '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3600_000;
  cachedGoogleCerts = { certs, expiresAt: now + ttlMs };
  return certs;
}

async function verifyFirebaseIdTokenHeader(
  req: Request
): Promise<{ uid: string; email?: string } | null> {
  const rawToken = req.headers['x-firebase-id-token'];
  if (typeof rawToken !== 'string' || !rawToken.trim()) return null;
  const projectId = getConfiguredFirebaseProjectId();
  if (!projectId) return null;

  try {
    const parts = rawToken.trim().split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      payload.sub.length > 128 ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300 ||
      payload.email_verified !== true
    ) {
      return null;
    }

    const certs = await fetchGoogleSecureTokenCerts();
    const certPem = certs[header.kid];
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    if (!signatureValid) return null;

    return { uid: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

function hashSecret(secret: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex ?? crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, 64).toString('hex');
  return { salt, hash };
}

function verifySecret(secret: string, saltHex?: string, expectedHashHex?: string): boolean {
  if (!secret || !saltHex || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(secret, saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function generateReadableSyncKey(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return `FP-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

function normalizeSyncKeyInput(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

interface PendingPairCode {
  accountId: string;
  usernameLower: string;
  codeSalt: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

const pendingPairCodes = new Map<string, PendingPairCode>();
const loginFailureTracker = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const rec = loginFailureTracker.get(key);
  if (!rec) return true;
  if (now > rec.resetAt) {
    loginFailureTracker.delete(key);
    return true;
  }
  return rec.count < 12;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const rec = loginFailureTracker.get(key);
  if (!rec || now > rec.resetAt) {
    loginFailureTracker.set(key, { count: 1, resetAt: now + 10 * 60_000 });
  } else {
    rec.count += 1;
  }
}

function buildPublicAccountPayload(account: StoredAccount) {
  return {
    id: account.id,
    username: account.username,
    hasPassword: Boolean(account.passwordHash),
    hasSyncKey: Boolean(account.syncKeyHash),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    studyCards: account.studyCards,
    goals: account.goals ?? [],
    checklistTables: account.checklistTables ?? [],
    activeDayLog: account.activeDayLog,
    dayLogHistory: account.dayLogHistory ?? [],
    customDateLogs: account.customDateLogs ?? [],
    dateRangeLogs: account.dateRangeLogs ?? [],
    cycleLogs: account.cycleLogs ?? {},
    activeDailyPlan: account.activeDailyPlan,
    dailyHistory: account.dailyHistory ?? [],
    scheduledDailyPlans: account.scheduledDailyPlans ?? {},
    gamification: account.gamification,
    ...(account.connectedApps ? { connectedApps: account.connectedApps } : {}),
    archivedCompletedTasks: account.archivedCompletedTasks ?? [],
    archivedSessionLogs: account.archivedSessionLogs ?? [],
  };
}

const SESSION_COOKIE_NAME = 'fp_session';

function parseSessionCookie(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return null;
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim()) || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

function isSameOriginOrCustomHeader(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'FocusPair') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function issueAuthToken(account: StoredAccount): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: account.id,
      u: account.usernameLower,
      iat: Date.now(),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAuthToken(token: string): StoredAccount | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', AUTH_SECRET)
      .update(payloadB64)
      .digest('base64url');
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      u?: string;
    };
    if (!payload.u) return null;
    const acc = accountStore.get(payload.u);
    if (!acc || acc.id !== payload.sub) return null;
    return acc;
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  const cookieToken = parseSessionCookie(req);
  if (cookieToken) {
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead || isSameOriginOrCustomHeader(req)) {
      return cookieToken;
    }
  }
  return null;
}

const VALID_BRIDGE_APPS = new Set([
  'focuspair',
  'quran_mushaf',
  'study_site',
  'arabic',
  'personal',
]);
const VALID_BRIDGE_EFFORTS = new Set(['light', 'moderate', 'high']);

function normalizeOriginList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().replace(/\/+$/, '');
    if (!trimmed || trimmed.length > 240) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        out.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin
    }
  }
  return Array.from(out).slice(0, 12);
}

function isOriginAllowedForKey(req: Request, allowedOrigins: string[]): string | null {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin.trim()) return null;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
    if (host && parsed.host === host) return parsed.origin;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return parsed.origin;
    }
    // When no URL lock was configured on the Bridge Key, allow HTTPS browser apps carrying the cryptographic X-Bridge-Key
    if (allowedOrigins.length === 0 && parsed.protocol === 'https:') {
      return parsed.origin;
    }
    if (allowedOrigins.includes(parsed.origin)) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

function extractBridgeKeyCredential(req: Request): string | null {
  const headerKey = req.headers['x-bridge-key'];
  if (typeof headerKey === 'string' && headerKey.trim().startsWith('fpk_')) {
    return headerKey.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer fpk_')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

function verifyBridgeKey(rawKey: string | null): StoredBridgeKey | null {
  if (!rawKey) return null;
  const parts = rawKey.split('_');
  if (parts.length !== 3 || parts[0] !== 'fpk') return null;
  const [, keyId, secret] = parts;
  if (!keyId || !secret) return null;
  const rec = bridgeKeyStore.get(keyId);
  if (!rec) return null;
  if (!verifySecret(secret, rec.secretSalt, rec.secretHash)) return null;
  return rec;
}

function resolveBridgeGoalsForKey(keyRec: StoredBridgeKey): {
  goals: Record<string, unknown>[];
  activeDailyPlan?: Record<string, unknown>;
  updatedAt: number;
} {
  const acc = keyRec.usernameLower ? accountStore.get(keyRec.usernameLower) : undefined;
  const snap = bridgeSnapshotStore.get(keyRec.ownerKey);
  if (acc && (!snap || acc.updatedAt >= snap.updatedAt)) {
    return {
      goals: Array.isArray(acc.goals) ? (acc.goals as Record<string, unknown>[]) : [],
      activeDailyPlan: acc.activeDailyPlan,
      updatedAt: acc.updatedAt,
    };
  }
  if (snap) {
    return {
      goals: Array.isArray(snap.goals) ? snap.goals : [],
      activeDailyPlan: snap.activeDailyPlan,
      updatedAt: snap.updatedAt,
    };
  }
  return { goals: [], updatedAt: Date.now() };
}

const bridgeSseSubscribers = new Map<string, Set<Response>>();
const bridgeWsSubscribers = new Map<string, Set<WebSocket>>();

function broadcastBridgeLiveSync(
  ownerKey: string,
  goals: Record<string, unknown>[],
  activeDailyPlan: Record<string, unknown> | undefined,
  updatedAt: number
) {
  const sseSet = bridgeSseSubscribers.get(ownerKey);
  const wsSet = bridgeWsSubscribers.get(ownerKey);
  if ((!sseSet || sseSet.size === 0) && (!wsSet || wsSet.size === 0)) {
    return;
  }

  const digest = buildServerTimelineDigest(goals, activeDailyPlan);
  const payload = JSON.stringify({
    type: 'sync',
    updatedAt,
    goals,
    allGoalsCount: goals.length,
    timeline: {
      years: digest.years,
      months: digest.months,
    },
    aiText: digest.aiText,
  });

  if (sseSet && sseSet.size > 0) {
    const sseFrame = `event: sync\ndata: ${payload}\n\n`;
    for (const clientRes of Array.from(sseSet)) {
      try {
        if (!clientRes.writableEnded) {
          clientRes.write(sseFrame);
        } else {
          sseSet.delete(clientRes);
        }
      } catch {
        sseSet.delete(clientRes);
      }
    }
  }

  if (wsSet && wsSet.size > 0) {
    for (const clientWs of Array.from(wsSet)) {
      try {
        if (clientWs.readyState === 1) {
          clientWs.send(payload);
        } else if (clientWs.readyState >= 2) {
          wsSet.delete(clientWs);
        }
      } catch {
        wsSet.delete(clientWs);
      }
    }
  }
}

function persistBridgeGoalsUpdate(
  ownerKey: string,
  usernameLower: string | undefined,
  goals: Record<string, unknown>[],
  activeDailyPlan?: Record<string, unknown>
) {
  const now = Date.now();
  const prevSnap = bridgeSnapshotStore.get(ownerKey);
  const finalDailyPlan = activeDailyPlan ?? prevSnap?.activeDailyPlan;
  bridgeSnapshotStore.set(ownerKey, {
    ownerKey,
    goals,
    activeDailyPlan: finalDailyPlan,
    updatedAt: now,
  });
  saveBridgeSnapshotsToDisk();

  if (usernameLower) {
    const acc = accountStore.get(usernameLower);
    if (acc) {
      acc.goals = goals;
      if (activeDailyPlan) acc.activeDailyPlan = activeDailyPlan;
      acc.updatedAt = now;
      accountStore.set(acc.usernameLower, acc);
      saveAccountsToDisk();
    }
  }

  broadcastBridgeLiveSync(ownerKey, goals, finalDailyPlan, now);
}

function computeServerGoalStats(goal: Record<string, unknown>) {
  const steps = Array.isArray(goal.steps) ? (goal.steps as Record<string, unknown>[]) : [];
  const totalSteps = Math.max(
    1,
    steps.length || (typeof goal.totalSteps === 'number' ? goal.totalSteps : 1)
  );
  let completedSteps = 0;
  const pendingSamples: string[] = [];

  for (const step of steps) {
    const pris = Array.isArray(step.priorities) ? (step.priorities as Record<string, unknown>[]) : [];
    const todos = Array.isArray(step.todos) ? (step.todos as Record<string, unknown>[]) : [];
    const filled = [...pris, ...todos].filter(
      (x) => typeof x.text === 'string' && x.text.trim().length > 0
    );
    const done =
      step.status === 'done' ||
      (filled.length > 0 && filled.every((x) => x.status === 'done'));
    if (done) {
      completedSteps += 1;
    } else {
      for (const entry of filled) {
        if (entry.status !== 'done' && entry.status !== 'missed' && pendingSamples.length < 4) {
          pendingSamples.push(String(entry.text).trim());
        }
      }
      if (typeof step.taskText === 'string' && step.taskText.trim() && pendingSamples.length < 4) {
        pendingSamples.push(step.taskText.trim());
      }
    }
  }

  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((completedSteps / totalSteps) * 100))
  );
  return { totalSteps, completedSteps, progressPercent, pendingSamples };
}

function enumerateServerMonths(startMonth: string, endMonth: string): string[] {
  if (!/^\d{4}-\d{2}$/.test(startMonth)) return [];
  const validEnd = /^\d{4}-\d{2}$/.test(endMonth) && endMonth >= startMonth ? endMonth : startMonth;
  const [sy, sm] = startMonth.split('-').map((n) => Number.parseInt(n, 10));
  const [ey, em] = validEnd.split('-').map((n) => Number.parseInt(n, 10));
  const startIdx = sy * 12 + (sm - 1);
  const endIdx = Math.min(startIdx + 23, ey * 12 + (em - 1));
  const out: string[] = [];
  for (let idx = startIdx; idx <= endIdx; idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

function extractServerGoalMonthKeys(goal: Record<string, unknown>): string[] {
  const set = new Set<string>();
  if (typeof goal.startMonth === 'string' && /^\d{4}-\d{2}$/.test(goal.startMonth)) {
    const endM = typeof goal.endMonth === 'string' ? goal.endMonth : goal.startMonth;
    for (const mk of enumerateServerMonths(goal.startMonth, endM)) set.add(mk);
  }
  if (typeof goal.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(goal.startDate)) {
    const sm = goal.startDate.slice(0, 7);
    const em =
      typeof goal.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(goal.endDate)
        ? goal.endDate.slice(0, 7)
        : sm;
    for (const mk of enumerateServerMonths(sm, em)) set.add(mk);
  }
  const steps = Array.isArray(goal.steps) ? (goal.steps as Record<string, unknown>[]) : [];
  for (const s of steps) {
    if (typeof s.monthKey === 'string' && /^\d{4}-\d{2}$/.test(s.monthKey)) {
      set.add(s.monthKey);
    } else if (typeof s.dateLabel === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.dateLabel)) {
      set.add(s.dateLabel.slice(0, 7));
    }
  }
  if (set.size === 0) {
    const d = new Date(typeof goal.createdAt === 'number' ? goal.createdAt : Date.now());
    set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return Array.from(set).sort();
}

function buildServerTimelineDigest(
  goals: Record<string, unknown>[],
  activeDailyPlan?: Record<string, unknown>
) {
  const appLabels: Record<string, string> = {
    focuspair: 'FocusPair',
    quran_mushaf: 'Quran Mushaf',
    study_site: 'Study Website',
    arabic: 'Arabic Learning',
    personal: 'Personal / Life',
  };

  interface MonthBucket {
    monthKey: string;
    monthLabel: string;
    year: string;
    totalGoals: number;
    highCount: number;
    moderateCount: number;
    lightCount: number;
    loadScore: number;
    loadStatus: 'open' | 'balanced' | 'busy' | 'heavy';
    advisoryText: string;
    byApp: Record<string, number>;
    goals: Array<Record<string, unknown>>;
  }

  const monthMap = new Map<string, MonthBucket>();

  for (const g of goals) {
    const appSource =
      typeof g.appSource === 'string' && VALID_BRIDGE_APPS.has(g.appSource)
        ? g.appSource
        : 'focuspair';
    const effortLevel =
      typeof g.effortLevel === 'string' && VALID_BRIDGE_EFFORTS.has(g.effortLevel)
        ? g.effortLevel
        : (Array.isArray(g.steps) ? g.steps.length : 0) >= 21 || g.cadence === 'month'
          ? 'high'
          : 'moderate';
    const stats = computeServerGoalStats(g);
    const months = extractServerGoalMonthKeys(g);
    const dateWindow =
      typeof g.startMonth === 'string'
        ? typeof g.endMonth === 'string' && g.endMonth !== g.startMonth
          ? `${g.startMonth} to ${g.endMonth}`
          : g.startMonth
        : typeof g.startDate === 'string'
          ? typeof g.endDate === 'string' && g.endDate !== g.startDate
            ? `${g.startDate} to ${g.endDate}`
            : g.startDate
          : months[0];

    const compactGoal = {
      id: String(g.id ?? ''),
      title: String(g.title ?? 'Untitled Goal'),
      appSource,
      appLabel: appLabels[appSource] ?? 'FocusPair',
      effortLevel,
      cadence: String(g.cadence ?? 'week'),
      dateWindow,
      totalSteps: stats.totalSteps,
      completedSteps: stats.completedSteps,
      progressPercent: stats.progressPercent,
      samplePendingItems: stats.pendingSamples,
      ...(typeof g.externalSummary === 'string' ? { externalSummary: g.externalSummary } : {}),
    };

    for (const mk of months) {
      let bucket = monthMap.get(mk);
      if (!bucket) {
        const [yStr, mStr] = mk.split('-');
        const monthLabel = new Date(Number(yStr), Number(mStr) - 1, 1).toLocaleDateString(
          'en-US',
          { month: 'long', year: 'numeric' }
        );
        bucket = {
          monthKey: mk,
          monthLabel,
          year: yStr,
          totalGoals: 0,
          highCount: 0,
          moderateCount: 0,
          lightCount: 0,
          loadScore: 0,
          loadStatus: 'open',
          advisoryText: '',
          byApp: { focuspair: 0, quran_mushaf: 0, study_site: 0, arabic: 0, personal: 0 },
          goals: [],
        };
        monthMap.set(mk, bucket);
      }
      bucket.goals.push(compactGoal);
      bucket.totalGoals += 1;
      bucket.byApp[appSource] = (bucket.byApp[appSource] ?? 0) + 1;
      if (effortLevel === 'high') {
        bucket.highCount += 1;
        bucket.loadScore += 3;
      } else if (effortLevel === 'moderate') {
        bucket.moderateCount += 1;
        bucket.loadScore += 2;
      } else {
        bucket.lightCount += 1;
        bucket.loadScore += 1;
      }
    }
  }

  const months = Array.from(monthMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((bucket) => {
      if (bucket.highCount >= 2 || bucket.loadScore >= 8 || bucket.totalGoals >= 5) {
        bucket.loadStatus = 'heavy';
        bucket.advisoryText = `Heavy load (${bucket.highCount} high-effort, ${bucket.totalGoals} total goals). Keep additional study targets light so you do not over-commit.`;
      } else if (bucket.highCount === 1 || bucket.loadScore >= 5 || bucket.totalGoals >= 3) {
        bucket.loadStatus = 'busy';
        bucket.advisoryText = `Busy month (${bucket.totalGoals} active goals). Aim for balanced or gentle daily targets.`;
      } else if (bucket.totalGoals >= 1) {
        bucket.loadStatus = 'balanced';
        bucket.advisoryText = `Balanced month (${bucket.totalGoals} active goal${bucket.totalGoals === 1 ? '' : 's'}). Manageable capacity for steady progress.`;
      } else {
        bucket.loadStatus = 'open';
        bucket.advisoryText = 'Light month — comfortable room for new study goals.';
      }
      return bucket;
    });

  const yearMap = new Map<
    string,
    {
      year: string;
      totalGoals: number;
      highCount: number;
      moderateCount: number;
      lightCount: number;
      byApp: Record<string, number>;
      seenIds: Set<string>;
      months: MonthBucket[];
    }
  >();

  for (const m of months) {
    let yb = yearMap.get(m.year);
    if (!yb) {
      yb = {
        year: m.year,
        totalGoals: 0,
        highCount: 0,
        moderateCount: 0,
        lightCount: 0,
        byApp: { focuspair: 0, quran_mushaf: 0, study_site: 0, arabic: 0, personal: 0 },
        seenIds: new Set<string>(),
        months: [],
      };
      yearMap.set(m.year, yb);
    }
    yb.months.push(m);
    for (const g of m.goals) {
      const id = String(g.id);
      if (yb.seenIds.has(id)) continue;
      yb.seenIds.add(id);
      yb.totalGoals += 1;
      const appKey = String(g.appSource);
      yb.byApp[appKey] = (yb.byApp[appKey] ?? 0) + 1;
      if (g.effortLevel === 'high') yb.highCount += 1;
      else if (g.effortLevel === 'moderate') yb.moderateCount += 1;
      else yb.lightCount += 1;
    }
  }

  const years = Array.from(yearMap.values())
    .sort((a, b) => a.year.localeCompare(b.year))
    .map(({ seenIds: _omit, ...rest }) => rest);

  const lines: string[] = [];
  const generatedAtIso = new Date().toISOString();
  lines.push('# FocusPair Connected Goals & Capacity Context');
  lines.push(`Generated: ${generatedAtIso}`);
  lines.push(`Total Active Goals Tracked: ${goals.length}`);
  lines.push('');
  lines.push('## Instructions for Connected Study & Quran AI Assistants');
  lines.push(
    '- Use this monthly and yearly schedule to understand all commitments across FocusPair, Quran Mushaf, Study Website, and Arabic Learning.'
  );
  lines.push(
    '- Before proposing a demanding or high-volume study plan in any month marked HEAVY or BUSY, warn the user gently and suggest a lighter pace.'
  );
  lines.push('');

  if (activeDailyPlan) {
    const pris = Array.isArray(activeDailyPlan.priorities)
      ? (activeDailyPlan.priorities as Array<{ text?: string; status?: string }>).filter((p) =>
          p.text?.trim()
        )
      : [];
    const todos = Array.isArray(activeDailyPlan.todos)
      ? (activeDailyPlan.todos as Array<{ text?: string; status?: string }>).filter((t) =>
          t.text?.trim()
        )
      : [];
    if (pris.length > 0 || todos.length > 0) {
      lines.push(`## Today (${String(activeDailyPlan.dateKey ?? 'Current')})`);
      for (const p of pris) {
        lines.push(`- [PRIORITY | ${String(p.status ?? 'pending').toUpperCase()}] ${p.text?.trim()}`);
      }
      for (const t of todos) {
        lines.push(`- [TODO | ${String(t.status ?? 'pending').toUpperCase()}] ${t.text?.trim()}`);
      }
      lines.push('');
    }
  }

  if (years.length > 0) {
    lines.push('## Yearly Overview');
    for (const y of years) {
      lines.push(
        `- ${y.year}: ${y.totalGoals} total goal(s) (High: ${y.highCount}, Balanced: ${y.moderateCount}, Light: ${y.lightCount}) | Quran Mushaf: ${y.byApp.quran_mushaf}, Study Website: ${y.byApp.study_site}, FocusPair/Personal: ${y.byApp.focuspair + y.byApp.personal}, Arabic: ${y.byApp.arabic}`
      );
    }
    lines.push('');
  }

  if (months.length > 0) {
    lines.push('## Month-by-Month Timing & Load Balance');
    for (const m of months) {
      lines.push(`### ${m.monthKey} (${m.monthLabel}) — Load: ${m.loadStatus.toUpperCase()}`);
      lines.push(`Advice: ${m.advisoryText}`);
      for (const g of m.goals) {
        const samples = g.samplePendingItems as string[];
        const nextNote = samples.length > 0 ? ` | Next: ${samples.slice(0, 2).join('; ')}` : '';
        const ext = g.externalSummary ? ` | Note: ${String(g.externalSummary)}` : '';
        lines.push(
          `- [${String(g.appLabel)}] [${String(g.effortLevel).toUpperCase()}] "${String(g.title)}" (${String(g.dateWindow)}, ${Number(g.completedSteps)}/${Number(g.totalSteps)} steps = ${Number(g.progressPercent)}%)${nextNote}${ext}`
        );
      }
      lines.push('');
    }
  } else {
    lines.push('## Month-by-Month Timing & Load Balance');
    lines.push('No multi-day or monthly goals have been added yet.');
    lines.push('');
  }

  return {
    generatedAtIso,
    totalGoals: goals.length,
    years,
    months,
    aiText: lines.join('\n').trim(),
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/public-config', (_req: Request, res: Response) => {
    const rawUrl = (process.env.APP_URL ?? '').trim();
    const appUrl =
      rawUrl && /^https?:\/\//i.test(rawUrl) && !rawUrl.includes('MY_APP_URL')
        ? rawUrl.replace(/\/+$/, '')
        : null;
    res.json({ appUrl });
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordless = Boolean(req.body?.passwordless) || rawPassword.length === 0;
    const initialCards = Array.isArray(req.body?.studyCards) ? req.body.studyCards : [];
    const initialGoals = Array.isArray(req.body?.goals) ? req.body.goals : [];
    const initialChecklists = Array.isArray(req.body?.checklistTables)
      ? req.body.checklistTables
      : [];
    const initialActiveDayLog =
      req.body?.activeDayLog && typeof req.body.activeDayLog === 'object'
        ? (req.body.activeDayLog as Record<string, unknown>)
        : undefined;
    const initialDayLogHistory = Array.isArray(req.body?.dayLogHistory)
      ? req.body.dayLogHistory
      : [];
    const initialCustomDateLogs = Array.isArray(req.body?.customDateLogs)
      ? req.body.customDateLogs
      : [];
    const initialDateRangeLogs = Array.isArray(req.body?.dateRangeLogs)
      ? req.body.dateRangeLogs
      : [];
    const initialCycleLogs =
      req.body?.cycleLogs && typeof req.body.cycleLogs === 'object'
        ? (req.body.cycleLogs as Record<string, unknown>)
        : undefined;
    const initialDailyPlan =
      req.body?.activeDailyPlan && typeof req.body.activeDailyPlan === 'object'
        ? (req.body.activeDailyPlan as Record<string, unknown>)
        : undefined;
    const initialDailyHistory = Array.isArray(req.body?.dailyHistory)
      ? req.body.dailyHistory
      : [];
    const initialScheduledDailyPlans =
      req.body?.scheduledDailyPlans && typeof req.body.scheduledDailyPlans === 'object'
        ? (req.body.scheduledDailyPlans as Record<string, unknown>)
        : undefined;
    const initialGamification =
      req.body?.gamification && typeof req.body.gamification === 'object'
        ? (req.body.gamification as Record<string, unknown>)
        : undefined;
    const initialArchivedCompletedTasks = Array.isArray(req.body?.archivedCompletedTasks)
      ? req.body.archivedCompletedTasks
      : [];
    const initialArchivedSessionLogs = Array.isArray(req.body?.archivedSessionLogs)
      ? req.body.archivedSessionLogs
      : [];

    if (rawUsername.length < 2 || rawUsername.length > 40) {
      res.status(400).json({ error: 'Name must be between 2 and 40 characters.' });
      return;
    }
    if (!passwordless && (rawPassword.length < 4 || rawPassword.length > 120)) {
      res.status(400).json({ error: 'Password must be at least 4 characters.' });
      return;
    }

    const key = rawUsername.toLowerCase();
    if (accountStore.has(key)) {
      res.status(409).json({
        error:
          'This username already exists. Sign in with your Device Pair Code, Sync Key, or password—or recover your existing session.',
      });
      return;
    }

    const pwdCreds = !passwordless && rawPassword.length >= 4 ? hashSecret(rawPassword) : null;
    const syncKey = generateReadableSyncKey();
    const syncCreds = hashSecret(syncKey);

    const now = Date.now();
    const account: StoredAccount = {
      id: `acc-${now.toString(36)}-${crypto.randomBytes(6).toString('hex')}`,
      username: rawUsername,
      usernameLower: key,
      ...(pwdCreds ? { passwordSalt: pwdCreds.salt, passwordHash: pwdCreds.hash } : {}),
      syncKeySalt: syncCreds.salt,
      syncKeyHash: syncCreds.hash,
      studyCards: initialCards,
      goals: initialGoals,
      checklistTables: initialChecklists,
      ...(initialActiveDayLog ? { activeDayLog: initialActiveDayLog } : {}),
      dayLogHistory: initialDayLogHistory,
      customDateLogs: initialCustomDateLogs,
      dateRangeLogs: initialDateRangeLogs,
      ...(initialCycleLogs ? { cycleLogs: initialCycleLogs } : {}),
      ...(initialDailyPlan ? { activeDailyPlan: initialDailyPlan } : {}),
      dailyHistory: initialDailyHistory,
      ...(initialScheduledDailyPlans ? { scheduledDailyPlans: initialScheduledDailyPlans } : {}),
      ...(initialGamification ? { gamification: initialGamification } : {}),
      archivedCompletedTasks: initialArchivedCompletedTasks,
      archivedSessionLogs: initialArchivedSessionLogs,
      cookieIssuedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    accountStore.set(key, account);
    saveAccountsToDisk();

    const token = issueAuthToken(account);
    setSessionCookie(res, token);
    res.status(201).json({
      token,
      syncKey,
      account: buildPublicAccountPayload(account),
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const rawSyncKey = typeof req.body?.syncKey === 'string' ? normalizeSyncKeyInput(req.body.syncKey) : '';
    const rawPairCode =
      typeof req.body?.pairCode === 'string' ? req.body.pairCode.replace(/\D/g, '').trim() : '';
    const key = rawUsername.toLowerCase();
    const rateKey = `${req.ip || 'unknown'}:${key}`;

    if (!key || !checkLoginRateLimit(rateKey)) {
      res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' });
      return;
    }

    const account = accountStore.get(key);
    if (!account) {
      recordLoginFailure(rateKey);
      res.status(401).json({ error: 'No account found with that username.' });
      return;
    }

    if (rawPairCode) {
      const pending = pendingPairCodes.get(key);
      if (!pending || pending.accountId !== account.id || Date.now() > pending.expiresAt) {
        pendingPairCodes.delete(key);
        recordLoginFailure(rateKey);
        res.status(401).json({
          error: 'Device link code expired or not active. Generate a fresh 6-digit code from your signed-in device.',
        });
        return;
      }
      if (!verifySecret(rawPairCode, pending.codeSalt, pending.codeHash)) {
        pending.attempts += 1;
        recordLoginFailure(rateKey);
        if (pending.attempts >= 5) {
          pendingPairCodes.delete(key);
          res.status(401).json({ error: 'Too many invalid code tries. Please generate a new 6-digit code.' });
          return;
        }
        res.status(401).json({ error: 'Incorrect 6-digit device link code.' });
        return;
      }
      pendingPairCodes.delete(key);
    } else if (rawSyncKey) {
      if (!verifySecret(rawSyncKey, account.syncKeySalt, account.syncKeyHash)) {
        recordLoginFailure(rateKey);
        res.status(401).json({ error: 'Invalid Sync Key for this username.' });
        return;
      }
    } else if (rawPassword) {
      if (!verifySecret(rawPassword, account.passwordSalt, account.passwordHash)) {
        recordLoginFailure(rateKey);
        res.status(401).json({
          error: 'Incorrect password. Try your 6-digit Device Code or Sync Key instead.',
        });
        return;
      }
    } else {
      res.status(400).json({ error: 'Provide a Device Pair Code, Sync Key, or password.' });
      return;
    }

    loginFailureTracker.delete(rateKey);
    if (!account.cookieIssuedAt) {
      account.cookieIssuedAt = Date.now();
      accountStore.set(account.usernameLower, account);
      saveAccountsToDisk();
    }
    const token = issueAuthToken(account);
    setSessionCookie(res, token);
    res.json({
      token,
      account: buildPublicAccountPayload(account),
    });
  });

  // One-time secure reconnection for accounts created before persistent cookies / Sync Keys
  app.post('/api/auth/reconnect-device', (req: Request, res: Response) => {
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawAccountId = typeof req.body?.accountId === 'string' ? req.body.accountId.trim() : '';
    const key = rawUsername.toLowerCase();
    const rateKey = `reconnect:${req.ip || 'unknown'}:${key}`;

    if (!key || !rawAccountId || !checkLoginRateLimit(rateKey)) {
      res.status(429).json({
        error: 'Too many reconnection attempts. Please wait a few minutes and try again.',
      });
      return;
    }

    const account = accountStore.get(key);
    if (!account) {
      recordLoginFailure(rateKey);
      res.status(404).json({
        error: 'No matching cloud account was found on the server. Use Sync This Account to create one.',
      });
      return;
    }

    const a = Buffer.from(rawAccountId);
    const b = Buffer.from(account.id);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      recordLoginFailure(rateKey);
      res.status(401).json({ error: 'Device profile ID did not match this account.' });
      return;
    }

    if (account.cookieIssuedAt && account.syncKeyHash) {
      res.status(403).json({
        error: 'This account already has an active Sync Key. Use your Sync Key or a 6-Digit Device Code from your signed-in browser.',
      });
      return;
    }

    loginFailureTracker.delete(rateKey);
    const syncKey = generateReadableSyncKey();
    const { salt, hash } = hashSecret(syncKey);
    const now = Date.now();
    account.syncKeySalt = salt;
    account.syncKeyHash = hash;
    account.cookieIssuedAt = now;
    account.updatedAt = now;
    accountStore.set(account.usernameLower, account);
    saveAccountsToDisk();

    const token = issueAuthToken(account);
    setSessionCookie(res, token);
    res.json({
      token,
      syncKey,
      account: buildPublicAccountPayload(account),
    });
  });

  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/pair-code', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const account = token ? verifyAuthToken(token) : null;
    if (!account) {
      res.status(401).json({ error: 'Sign in first to generate a device link code.' });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const { salt, hash } = hashSecret(code);
    const expiresAt = Date.now() + 10 * 60_000;
    pendingPairCodes.set(account.usernameLower, {
      accountId: account.id,
      usernameLower: account.usernameLower,
      codeSalt: salt,
      codeHash: hash,
      expiresAt,
      attempts: 0,
    });

    res.json({
      username: account.username,
      pairCode: code,
      expiresAt,
    });
  });

  app.post('/api/auth/sync-key/rotate', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const account = token ? verifyAuthToken(token) : null;
    if (!account) {
      res.status(401).json({ error: 'Sign in first to generate a personal Sync Key.' });
      return;
    }

    const syncKey = generateReadableSyncKey();
    const { salt, hash } = hashSecret(syncKey);
    account.syncKeySalt = salt;
    account.syncKeyHash = hash;
    account.updatedAt = Date.now();
    accountStore.set(account.usernameLower, account);
    saveAccountsToDisk();

    res.json({
      username: account.username,
      syncKey,
      updatedAt: account.updatedAt,
    });
  });

  app.get('/api/account/me', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const account = token ? verifyAuthToken(token) : null;
    if (!account) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const freshToken = issueAuthToken(account);
    res.json({
      token: freshToken,
      account: buildPublicAccountPayload(account),
    });
  });

  const handleAccountSync = (req: Request, res: Response) => {
    const token =
      extractBearerToken(req) ??
      (typeof req.body?.token === 'string' ? req.body.token : null);
    const account = token ? verifyAuthToken(token) : null;
    if (!account) {
      res.status(401).json({ error: 'Unauthorized sync request.' });
      return;
    }

    if (!Array.isArray(req.body?.studyCards)) {
      res.status(400).json({ error: 'Invalid studyCards payload.' });
      return;
    }

    account.studyCards = req.body.studyCards;
    if (Array.isArray(req.body?.goals)) {
      account.goals = req.body.goals;
    }
    if (Array.isArray(req.body?.checklistTables)) {
      account.checklistTables = req.body.checklistTables;
    }
    if (req.body?.activeDayLog && typeof req.body.activeDayLog === 'object') {
      account.activeDayLog = req.body.activeDayLog as Record<string, unknown>;
    }
    if (Array.isArray(req.body?.dayLogHistory)) {
      account.dayLogHistory = req.body.dayLogHistory;
    }
    if (Array.isArray(req.body?.customDateLogs)) {
      account.customDateLogs = req.body.customDateLogs;
    }
    if (Array.isArray(req.body?.dateRangeLogs)) {
      account.dateRangeLogs = req.body.dateRangeLogs;
    }
    if (req.body?.cycleLogs && typeof req.body.cycleLogs === 'object') {
      account.cycleLogs = req.body.cycleLogs as Record<string, unknown>;
    }
    if (req.body?.activeDailyPlan && typeof req.body.activeDailyPlan === 'object') {
      account.activeDailyPlan = req.body.activeDailyPlan as Record<string, unknown>;
    }
    if (Array.isArray(req.body?.dailyHistory)) {
      account.dailyHistory = req.body.dailyHistory;
    }
    if (req.body?.scheduledDailyPlans && typeof req.body.scheduledDailyPlans === 'object') {
      account.scheduledDailyPlans = req.body.scheduledDailyPlans as Record<string, unknown>;
    }
    if (req.body?.gamification && typeof req.body.gamification === 'object') {
      account.gamification = req.body.gamification as Record<string, unknown>;
    }
    if (req.body?.connectedApps && typeof req.body.connectedApps === 'object') {
      account.connectedApps = req.body.connectedApps as Record<string, unknown>;
    }
    if (Array.isArray(req.body?.archivedCompletedTasks)) {
      account.archivedCompletedTasks = req.body.archivedCompletedTasks;
    }
    if (Array.isArray(req.body?.archivedSessionLogs)) {
      account.archivedSessionLogs = req.body.archivedSessionLogs;
    }
    account.updatedAt = Date.now();
    accountStore.set(account.usernameLower, account);
    if (Array.isArray(req.body?.goals)) {
      bridgeSnapshotStore.set(`acc:${account.usernameLower}`, {
        ownerKey: `acc:${account.usernameLower}`,
        goals: req.body.goals as Record<string, unknown>[],
        activeDailyPlan: account.activeDailyPlan,
        updatedAt: account.updatedAt,
      });
      saveBridgeSnapshotsToDisk();
    }
    saveAccountsToDisk();

    res.json({ ok: true, updatedAt: account.updatedAt });
  };

  app.put('/api/account/sync', handleAccountSync);
  app.post('/api/account/sync', handleAccountSync);

  // Resolve authenticated FocusPair owner (server session OR verified Firebase ID token)
  const resolveBridgeOwner = async (
    req: Request
  ): Promise<{ ownerKey: string; usernameLower?: string; label: string } | null> => {
    const token = extractBearerToken(req);
    const acc = token && !token.startsWith('fpk_') ? verifyAuthToken(token) : null;
    if (acc) {
      return {
        ownerKey: `acc:${acc.usernameLower}`,
        usernameLower: acc.usernameLower,
        label: acc.username,
      };
    }
    const fb = await verifyFirebaseIdTokenHeader(req);
    if (fb) {
      return {
        ownerKey: `fb:${fb.uid}`,
        label: fb.email || fb.uid,
      };
    }
    return null;
  };

  // Owner endpoints for managing Bridge Keys & syncing snapshot
  app.get('/api/bridge/keys', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in first to manage Connected App keys.' });
      return;
    }
    const keys = Array.from(bridgeKeyStore.values())
      .filter((k) => k.ownerKey === owner.ownerKey)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((k) => ({
        keyId: k.keyId,
        label: k.label,
        allowedOrigins: k.allowedOrigins,
        createdAt: k.createdAt,
        lastUsedAt: k.lastUsedAt,
      }));
    res.json({ keys });
  });

  app.post('/api/bridge/keys', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in first to create a Connected App Bridge Key.' });
      return;
    }

    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim().slice(0, 60)
        : 'Quran Mushaf & Study Site';
    const allowedOrigins = normalizeOriginList(req.body?.allowedOrigins);

    if (Array.isArray(req.body?.goals)) {
      persistBridgeGoalsUpdate(
        owner.ownerKey,
        owner.usernameLower,
        req.body.goals as Record<string, unknown>[],
        req.body?.activeDailyPlan && typeof req.body.activeDailyPlan === 'object'
          ? (req.body.activeDailyPlan as Record<string, unknown>)
          : undefined
      );
    }

    const keyId = crypto.randomBytes(6).toString('hex');
    const secret = crypto.randomBytes(16).toString('hex');
    const bridgeKey = `fpk_${keyId}_${secret}`;
    const { salt, hash } = hashSecret(secret);
    const now = Date.now();

    const record: StoredBridgeKey = {
      keyId,
      ownerKey: owner.ownerKey,
      ...(owner.usernameLower ? { usernameLower: owner.usernameLower } : {}),
      label,
      secretSalt: salt,
      secretHash: hash,
      allowedOrigins,
      createdAt: now,
    };

    bridgeKeyStore.set(keyId, record);
    saveBridgeKeysToDisk();

    res.status(201).json({
      bridgeKey,
      meta: {
        keyId: record.keyId,
        label: record.label,
        allowedOrigins: record.allowedOrigins,
        createdAt: record.createdAt,
      },
    });
  });

  app.patch('/api/bridge/keys/:keyId', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const keyId = String(req.params.keyId ?? '').trim();
    const rec = bridgeKeyStore.get(keyId);
    if (!rec || rec.ownerKey !== owner.ownerKey) {
      res.status(404).json({ error: 'Bridge key not found.' });
      return;
    }
    rec.allowedOrigins = normalizeOriginList(req.body?.allowedOrigins);
    bridgeKeyStore.set(keyId, rec);
    saveBridgeKeysToDisk();
    res.json({
      meta: {
        keyId: rec.keyId,
        label: rec.label,
        allowedOrigins: rec.allowedOrigins,
        createdAt: rec.createdAt,
        lastUsedAt: rec.lastUsedAt,
      },
    });
  });

  app.delete('/api/bridge/keys/:keyId', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const keyId = String(req.params.keyId ?? '').trim();
    const rec = bridgeKeyStore.get(keyId);
    if (!rec || rec.ownerKey !== owner.ownerKey) {
      res.status(404).json({ error: 'Bridge key not found.' });
      return;
    }
    bridgeKeyStore.delete(keyId);
    saveBridgeKeysToDisk();
    res.json({ ok: true });
  });

  app.get('/api/bridge/snapshot', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const snap = bridgeSnapshotStore.get(owner.ownerKey);
    res.json({
      goals: snap?.goals ?? [],
      activeDailyPlan: snap?.activeDailyPlan ?? null,
      updatedAt: snap?.updatedAt ?? 0,
    });
  });

  app.put('/api/bridge/snapshot', async (req: Request, res: Response) => {
    const owner = await resolveBridgeOwner(req);
    if (!owner) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    if (!Array.isArray(req.body?.goals)) {
      res.status(400).json({ error: 'goals array is required.' });
      return;
    }

    const incomingGoals = req.body.goals as Record<string, unknown>[];
    const existingSnap = bridgeSnapshotStore.get(owner.ownerKey);
    const mergedMap = new Map<string, Record<string, unknown>>();
    for (const g of incomingGoals) {
      if (g && typeof g === 'object' && typeof g.id === 'string') {
        mergedMap.set(g.id, g);
      }
    }
    // Preserve any newer goal pushed externally by Quran Mushaf or Study Website
    if (existingSnap && Array.isArray(existingSnap.goals)) {
      for (const remote of existingSnap.goals) {
        if (!remote || typeof remote !== 'object' || typeof remote.id !== 'string') continue;
        const local = mergedMap.get(remote.id);
        const remoteUpdated = typeof remote.updatedAt === 'number' ? remote.updatedAt : 0;
        const localUpdated = local && typeof local.updatedAt === 'number' ? local.updatedAt : 0;
        if (!local && remoteUpdated > Date.now() - 10 * 60_000) {
          mergedMap.set(remote.id, remote);
        } else if (local && remoteUpdated > localUpdated) {
          mergedMap.set(remote.id, remote);
        }
      }
    }

    const finalGoals = Array.from(mergedMap.values());
    persistBridgeGoalsUpdate(
      owner.ownerKey,
      owner.usernameLower,
      finalGoals,
      req.body?.activeDailyPlan && typeof req.body.activeDailyPlan === 'object'
        ? (req.body.activeDailyPlan as Record<string, unknown>)
        : undefined
    );

    res.json({ ok: true, goals: finalGoals, updatedAt: Date.now() });
  });

  // Strict CORS preflight for external app Bridge routes (never wildcard *, no credentials)
  const applyBridgeCorsIfAllowed = (
    req: Request,
    res: Response,
    allowedOrigins: string[]
  ) => {
    const matched = isOriginAllowedForKey(req, allowedOrigins);
    if (matched) {
      res.setHeader('Access-Control-Allow-Origin', matched);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Bridge-Key');
    }
  };

  app.options(
    [
      '/api/bridge/goals',
      '/api/bridge/goals/:goalId',
      '/api/bridge/timeline',
      '/api/bridge/ai-context',
      '/api/bridge/stream',
    ],
    (req: Request, res: Response) => {
      const keys = Array.from(bridgeKeyStore.values());
      const hasOpenHttpsKey = keys.some((k) => k.allowedOrigins.length === 0);
      const unionAllowed = Array.from(new Set(keys.flatMap((k) => k.allowedOrigins)));
      applyBridgeCorsIfAllowed(req, res, hasOpenHttpsKey ? [] : unionAllowed);
      res.status(204).end();
    }
  );

  app.get('/api/bridge/goals', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);
    keyRec.lastUsedAt = Date.now();
    bridgeKeyStore.set(keyRec.keyId, keyRec);

    const { goals, activeDailyPlan, updatedAt } = resolveBridgeGoalsForKey(keyRec);
    const filterApp = typeof req.query.app === 'string' ? req.query.app.trim() : '';
    const filterMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const filterYear = typeof req.query.year === 'string' ? req.query.year.trim() : '';

    const filteredGoals = goals.filter((g) => {
      const src = typeof g.appSource === 'string' ? g.appSource : 'focuspair';
      if (filterApp && src !== filterApp) return false;
      const months = extractServerGoalMonthKeys(g);
      if (filterMonth && !months.includes(filterMonth)) return false;
      if (filterYear && !months.some((m) => m.startsWith(filterYear))) return false;
      return true;
    });

    const digest = buildServerTimelineDigest(goals, activeDailyPlan);
    res.json({
      updatedAt,
      goals: filteredGoals,
      allGoalsCount: goals.length,
      timeline: {
        years: digest.years,
        months: digest.months,
      },
      aiText: digest.aiText,
    });
  });

  app.post('/api/bridge/goals', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);

    const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (rawTitle.length < 1 || rawTitle.length > 200) {
      res.status(400).json({ error: 'Goal title (1-200 chars) is required.' });
      return;
    }

    const appSource =
      typeof req.body?.appSource === 'string' && VALID_BRIDGE_APPS.has(req.body.appSource)
        ? req.body.appSource
        : 'quran_mushaf';
    const effortLevel =
      typeof req.body?.effortLevel === 'string' && VALID_BRIDGE_EFFORTS.has(req.body.effortLevel)
        ? req.body.effortLevel
        : 'moderate';
    const cadence =
      typeof req.body?.cadence === 'string' &&
      ['daily', 'custom', 'week', 'month', 'phase'].includes(req.body.cadence)
        ? req.body.cadence
        : 'month';
    const startMonth =
      typeof req.body?.startMonth === 'string' && /^\d{4}-\d{2}$/.test(req.body.startMonth)
        ? req.body.startMonth
        : undefined;
    const endMonth =
      typeof req.body?.endMonth === 'string' && /^\d{4}-\d{2}$/.test(req.body.endMonth)
        ? req.body.endMonth
        : startMonth;
    const startDate =
      typeof req.body?.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.startDate)
        ? req.body.startDate
        : undefined;
    const endDate =
      typeof req.body?.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.endDate)
        ? req.body.endDate
        : startDate;
    const externalSummary =
      typeof req.body?.externalSummary === 'string'
        ? req.body.externalSummary.trim().slice(0, 1000)
        : undefined;

    const { goals, activeDailyPlan } = resolveBridgeGoalsForKey(keyRec);
    const now = Date.now();
    const rawId =
      typeof req.body?.id === 'string' && /^[a-zA-Z0-9_-]{2,128}$/.test(req.body.id)
        ? req.body.id
        : `goal-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

    const existingIdx = goals.findIndex((g) => g.id === rawId);
    let savedGoal: Record<string, unknown>;

    if (existingIdx !== -1) {
      const prev = goals[existingIdx];
      savedGoal = {
        ...prev,
        title: rawTitle,
        appSource,
        effortLevel,
        cadence,
        ...(startMonth ? { startMonth } : {}),
        ...(endMonth ? { endMonth } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        ...(externalSummary !== undefined ? { externalSummary } : {}),
        ...(Array.isArray(req.body?.steps) ? { steps: req.body.steps } : {}),
        updatedAt: now,
      };
      goals[existingIdx] = savedGoal;
    } else {
      const totalSteps =
        typeof req.body?.totalSteps === 'number' && req.body.totalSteps >= 1
          ? Math.min(365, Math.trunc(req.body.totalSteps))
          : 1;
      const completedSteps =
        typeof req.body?.completedSteps === 'number' && req.body.completedSteps >= 0
          ? Math.min(totalSteps, Math.trunc(req.body.completedSteps))
          : 0;
      const steps = Array.isArray(req.body?.steps)
        ? req.body.steps
        : Array.from({ length: totalSteps }, (_, idx) => ({
            stepNumber: idx + 1,
            ...(startMonth ? { monthKey: startMonth } : {}),
            ...(startDate ? { dateLabel: startDate } : {}),
            priorities: [
              {
                id: `pri-${now.toString(36)}-${idx}`,
                kind: 'priority',
                text: idx === 0 ? externalSummary || rawTitle : `Milestone ${idx + 1}`,
                status: idx < completedSteps ? 'done' : 'pending',
              },
            ],
            todos: [],
            taskText: '',
            status: idx < completedSteps ? 'done' : 'pending',
            carryovers: [],
          }));

      savedGoal = {
        id: rawId,
        title: rawTitle,
        cadence,
        unit: 'days',
        totalSteps: steps.length,
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        ...(startMonth ? { startMonth } : {}),
        ...(endMonth ? { endMonth } : {}),
        accent: appSource === 'quran_mushaf' ? 'emerald' : appSource === 'study_site' ? 'amber' : 'sky',
        appSource,
        effortLevel,
        ...(externalSummary ? { externalSummary } : {}),
        scopePlans: {},
        steps,
        trailingCarryovers: [],
        createdAt: now,
        updatedAt: now,
      };
      goals.unshift(savedGoal);
    }

    keyRec.lastUsedAt = now;
    bridgeKeyStore.set(keyRec.keyId, keyRec);
    persistBridgeGoalsUpdate(keyRec.ownerKey, keyRec.usernameLower, goals, activeDailyPlan);

    const digest = buildServerTimelineDigest(goals, activeDailyPlan);
    res.status(existingIdx !== -1 ? 200 : 201).json({
      goal: savedGoal,
      aiText: digest.aiText,
      updatedAt: now,
    });
  });

  app.patch('/api/bridge/goals/:goalId', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);

    const goalId = String(req.params.goalId ?? '').trim();
    const { goals, activeDailyPlan } = resolveBridgeGoalsForKey(keyRec);
    const idx = goals.findIndex((g) => g.id === goalId);
    if (idx === -1) {
      res.status(404).json({ error: 'Goal not found.' });
      return;
    }

    const current = { ...goals[idx] };
    const now = Date.now();
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      current.title = req.body.title.trim().slice(0, 200);
    }
    if (typeof req.body?.appSource === 'string' && VALID_BRIDGE_APPS.has(req.body.appSource)) {
      current.appSource = req.body.appSource;
    }
    if (typeof req.body?.effortLevel === 'string' && VALID_BRIDGE_EFFORTS.has(req.body.effortLevel)) {
      current.effortLevel = req.body.effortLevel;
    }
    if (typeof req.body?.externalSummary === 'string') {
      current.externalSummary = req.body.externalSummary.trim().slice(0, 1000);
    }
    if (typeof req.body?.completedSteps === 'number' && Array.isArray(current.steps)) {
      const targetDone = Math.max(0, Math.min(current.steps.length, Math.trunc(req.body.completedSteps)));
      current.steps = (current.steps as Record<string, unknown>[]).map((s, sIdx) => ({
        ...s,
        status: sIdx < targetDone ? 'done' : 'pending',
      }));
    } else if (Array.isArray(req.body?.steps)) {
      current.steps = req.body.steps;
      current.totalSteps = req.body.steps.length;
    }
    current.updatedAt = now;
    goals[idx] = current;

    keyRec.lastUsedAt = now;
    bridgeKeyStore.set(keyRec.keyId, keyRec);
    persistBridgeGoalsUpdate(keyRec.ownerKey, keyRec.usernameLower, goals, activeDailyPlan);

    res.json({ goal: current, updatedAt: now });
  });

  app.delete('/api/bridge/goals/:goalId', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);

    const goalId = String(req.params.goalId ?? '').trim();
    const { goals, activeDailyPlan } = resolveBridgeGoalsForKey(keyRec);
    const nextGoals = goals.filter((g) => g.id !== goalId);
    if (nextGoals.length === goals.length) {
      res.status(404).json({ error: 'Goal not found.' });
      return;
    }
    keyRec.lastUsedAt = Date.now();
    bridgeKeyStore.set(keyRec.keyId, keyRec);
    persistBridgeGoalsUpdate(keyRec.ownerKey, keyRec.usernameLower, nextGoals, activeDailyPlan);

    res.json({ ok: true, deletedGoalId: goalId, updatedAt: Date.now() });
  });

  app.get('/api/bridge/timeline', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);
    keyRec.lastUsedAt = Date.now();
    bridgeKeyStore.set(keyRec.keyId, keyRec);

    const { goals, activeDailyPlan, updatedAt } = resolveBridgeGoalsForKey(keyRec);
    const digest = buildServerTimelineDigest(goals, activeDailyPlan);
    res.json({
      updatedAt,
      totalGoals: digest.totalGoals,
      years: digest.years,
      months: digest.months,
    });
  });

  app.get('/api/bridge/ai-context', (req: Request, res: Response) => {
    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (!keyRec) {
      res.status(401).json({ error: 'Missing or invalid X-Bridge-Key / Bearer token.' });
      return;
    }
    applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);
    keyRec.lastUsedAt = Date.now();
    bridgeKeyStore.set(keyRec.keyId, keyRec);

    const { goals, activeDailyPlan, updatedAt } = resolveBridgeGoalsForKey(keyRec);
    const digest = buildServerTimelineDigest(goals, activeDailyPlan);
    if (req.query.format === 'text' || req.query.format === 'markdown') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(digest.aiText);
      return;
    }
    res.json({
      updatedAt,
      ...digest,
    });
  });

  // Real-time Server-Sent Events (SSE) live-sync stream for FocusPair + Quran Mushaf + Study Website
  app.get('/api/bridge/stream', async (req: Request, res: Response) => {
    let ownerKey: string | null = null;
    let goals: Record<string, unknown>[] = [];
    let activeDailyPlan: Record<string, unknown> | undefined;
    let updatedAt = Date.now();

    const keyRec = verifyBridgeKey(extractBridgeKeyCredential(req));
    if (keyRec) {
      applyBridgeCorsIfAllowed(req, res, keyRec.allowedOrigins);
      keyRec.lastUsedAt = Date.now();
      bridgeKeyStore.set(keyRec.keyId, keyRec);
      ownerKey = keyRec.ownerKey;
      const resolved = resolveBridgeGoalsForKey(keyRec);
      goals = resolved.goals;
      activeDailyPlan = resolved.activeDailyPlan;
      updatedAt = resolved.updatedAt;
    } else {
      const owner = await resolveBridgeOwner(req);
      if (!owner) {
        res.status(401).json({ error: 'Missing or invalid Bridge Key or owner token.' });
        return;
      }
      ownerKey = owner.ownerKey;
      const snap = bridgeSnapshotStore.get(owner.ownerKey);
      const acc = owner.usernameLower ? accountStore.get(owner.usernameLower) : undefined;
      if (acc && (!snap || acc.updatedAt >= snap.updatedAt)) {
        goals = Array.isArray(acc.goals) ? (acc.goals as Record<string, unknown>[]) : [];
        activeDailyPlan = acc.activeDailyPlan;
        updatedAt = acc.updatedAt;
      } else if (snap) {
        goals = Array.isArray(snap.goals) ? snap.goals : [];
        activeDailyPlan = snap.activeDailyPlan;
        updatedAt = snap.updatedAt;
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const subscribers = bridgeSseSubscribers.get(ownerKey) ?? new Set<Response>();
    subscribers.add(res);
    bridgeSseSubscribers.set(ownerKey, subscribers);

    const digest = buildServerTimelineDigest(goals, activeDailyPlan);
    const initialPayload = JSON.stringify({
      type: 'sync',
      updatedAt,
      goals,
      allGoalsCount: goals.length,
      timeline: {
        years: digest.years,
        months: digest.months,
      },
      aiText: digest.aiText,
    });
    res.write(`event: sync\ndata: ${initialPayload}\n\n`);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(`: ping\n\n`);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const currentSet = bridgeSseSubscribers.get(ownerKey!);
      if (currentSet) {
        currentSet.delete(res);
        if (currentSet.size === 0) {
          bridgeSseSubscribers.delete(ownerKey!);
        }
      }
    });
  });

  // Companion reply + live To-Do task extraction + check-in preference updates
  app.post('/api/chat', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      const {
        messages = [],
        tasks = [],
        activeTaskId = null,
        sessionElapsedSeconds = 0,
        userName = 'Friend',
        cardTitle = 'Study Session',
        checkInMinutes = 15,
        alertEnabled = true,
      } = req.body ?? {};

      const taskSummary =
        Array.isArray(tasks) && tasks.length > 0
          ? tasks
              .map(
                (t: {
                  id: string;
                  title: string;
                  completed: boolean;
                  subtasks?: Array<{ title: string; completed: boolean }>;
                }) => {
                  const subStr = (t.subtasks ?? [])
                    .map((s) => `    - [${s.completed ? 'x' : ' '}] ${s.title}`)
                    .join('\n');
                  const focusTag = t.id === activeTaskId ? ' (CURRENT FOCUS)' : '';
                  return `- [${t.completed ? 'x' : ' '}] (id:${t.id}) ${t.title}${focusTag}${
                    subStr ? '\n' + subStr : ''
                  }`;
                }
              )
              .join('\n')
          : '(No tasks on the list yet)';

      const conversationHistory = Array.isArray(messages)
        ? messages
            .slice(-12)
            .map(
              (m: { role: string; text: string }) =>
                `${m.role === 'user' ? 'User' : 'Sora'}: ${m.text}`
            )
            .join('\n')
        : '';

      const elapsedMins = Math.floor((Number(sessionElapsedSeconds) || 0) / 60);

      const prompt = `User name: ${userName}
Study Card: "${cardTitle}"
Current check-in setting: ${alertEnabled ? `Enabled every ${checkInMinutes} minutes` : 'Disabled'}
Current session elapsed time: ${elapsedMins} minutes.
Current To-Do list:
${taskSummary}

Recent conversation:
${conversationHistory}

Respond to ${userName}'s latest message as Sora:
1. If they describe goals, tasks, edits, deletions, progress, finished items, or feeling stuck, populate taskActions ("add_task", "edit_task", "delete_task", "toggle_task", "add_subtasks", "set_focus") to update their To-Do list.
2. If they mention starting, stopping, pausing, or resetting Focus, Break, or Check-in timers, populate timerActions (e.g. { timer: "focus" | "break" | "checkin", action: "start" | "pause" | "stop" | "reset", minutes? }).
3. If they mention wanting check-ins every X minutes (or turning check-ins on/off), populate checkInAction with { enabled, intervalMinutes } (or timerActions).
4. Keep your reply concise (1-2 short sentences).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: SORA_SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description:
                  'Warm, concise, ADHD-friendly reply from Sora (1 to 2 short sentences).',
              },
              pose: {
                type: Type.STRING,
                description:
                  'Companion visual pose after replying: "typing", "coffee", or "speaking".',
              },
              taskActions: {
                type: Type.ARRAY,
                description:
                  'List of live To-Do list updates implied by the user progress or goals.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    action: {
                      type: Type.STRING,
                      description:
                        'One of: "add_task", "edit_task", "delete_task", "add_subtasks", "toggle_task", "set_focus".',
                    },
                    taskId: {
                      type: Type.STRING,
                      description:
                        'Existing task id when editing, deleting, adding subtasks, toggling, or setting focus.',
                    },
                    title: {
                      type: Type.STRING,
                      description: 'Task title for add_task, or title match for edit_task/delete_task/toggle_task.',
                    },
                    newTitle: {
                      type: Type.STRING,
                      description: 'New task title for edit_task.',
                    },
                    estimatedMinutes: {
                      type: Type.NUMBER,
                      description: 'Optional estimated minutes for add_task or edit_task.',
                    },
                    subtasks: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Subtask titles for add_task or add_subtasks.',
                    },
                  },
                  required: ['action'],
                },
              },
              timerActions: {
                type: Type.ARRAY,
                description:
                  'Controls for the three separate timers: focus, break, or checkin.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timer: {
                      type: Type.STRING,
                      description: '"focus", "break", or "checkin".',
                    },
                    action: {
                      type: Type.STRING,
                      description: '"start", "pause", "stop", or "reset".',
                    },
                    minutes: {
                      type: Type.NUMBER,
                      description: 'Optional new duration in minutes.',
                    },
                  },
                  required: ['timer', 'action'],
                },
              },
              checkInAction: {
                type: Type.OBJECT,
                description:
                  'Populate only when the user asks to enable, disable, or change the check-in interval.',
                properties: {
                  enabled: {
                    type: Type.BOOLEAN,
                  },
                  intervalMinutes: {
                    type: Type.NUMBER,
                  },
                },
              },
            },
            required: ['reply', 'pose', 'taskActions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        reply: parsed.reply ?? "Got it—I've updated your plan. Ready when you are.",
        pose:
          parsed.pose === 'coffee' || parsed.pose === 'typing' || parsed.pose === 'speaking'
            ? parsed.pose
            : 'speaking',
        taskActions: Array.isArray(parsed.taskActions) ? parsed.taskActions : [],
        timerActions: Array.isArray(parsed.timerActions) ? parsed.timerActions : [],
        checkInAction: parsed.checkInAction ?? null,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to reach Gemini API';
      console.error('/api/chat error:', err);
      res.status(500).json({ error: message });
    }
  });

  // Micro-step task breakdown endpoint (gemini-4-hydrogen)
  app.post('/api/breakdown', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      const { taskTitle, existingSubtasks = [] } = req.body ?? {};
      if (!taskTitle || typeof taskTitle !== 'string') {
        res.status(400).json({ error: 'taskTitle is required' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Break down this task into 3 to 5 tiny, friction-free ADHD-friendly starter micro-steps (each taking ~3-10 minutes).
Task: "${taskTitle}"
Already listed subtasks (do not duplicate): ${JSON.stringify(existingSubtasks)}`,
        config: {
          systemInstruction:
            'You are Sora, an ADHD focus coach. Return ultra-concrete, low-friction steps that cure blank-page paralysis.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subtasks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 to 5 tiny concrete micro-steps.',
              },
              encouragement: {
                type: Type.STRING,
                description: 'One short gentle sentence of encouragement.',
              },
            },
            required: ['subtasks', 'encouragement'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        subtasks: Array.isArray(parsed.subtasks) ? parsed.subtasks : [],
        encouragement:
          parsed.encouragement ?? 'Just start with the first tiny step—momentum does the rest.',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to break down task';
      console.error('/api/breakdown error:', err);
      res.status(500).json({ error: message });
    }
  });

  // Periodic AI progress check-in question generator (gemini-4-hydrogen)
  app.post('/api/checkin', async (req: Request, res: Response) => {
    try {
      const ai = getAiClient();
      const {
        tasks = [],
        activeTaskId = null,
        elapsedMinutes = 0,
        intervalMinutes = 15,
        userName = 'Friend',
        cardTitle = 'this session',
        isFocusRunning = false,
      } = req.body ?? {};

      const typedTasks = Array.isArray(tasks)
        ? (tasks as Array<{ id: string; title: string; completed: boolean }>)
        : [];
      const completedCount = typedTasks.filter((t) => t.completed).length;
      const totalCount = typedTasks.length;
      const remainingTasks = typedTasks.filter((t) => !t.completed).map((t) => t.title);
      const activeTask =
        typedTasks.find((t) => t.id === activeTaskId) ??
        typedTasks.find((t) => !t.completed) ??
        null;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `It is time for your scheduled ${intervalMinutes}-minute check-in with ${userName} on "${cardTitle}".
Focus timer active: ${isFocusRunning ? 'YES (NEVER ask what they are planning to do)' : 'NO'}.
Elapsed session time: ${elapsedMinutes} minutes.
Tasks completed: ${completedCount} of ${totalCount}.
Current focus task: ${activeTask ? `"${activeTask.title}"` : 'None listed'}.
Remaining tasks: ${remainingTasks.length > 0 ? remainingTasks.slice(0, 4).join(', ') : 'None listed'}.

Write a warm, grounded 1-2 sentence check-in:
- ${activeTask ? `Ask gently how "${activeTask.title}" is going and whether you should mark it done or split it into smaller steps.` : isFocusRunning ? 'Offer a brief, quiet word of encouragement without asking what they are planning to do.' : 'Ask what task they want to put on their list before starting the timer.'}`,
        config: {
          systemInstruction: SORA_SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              message: {
                type: Type.STRING,
                description: 'Specific, warm 1-2 sentence progress check-in question from Sora.',
              },
              pose: {
                type: Type.STRING,
                description: '"coffee" or "speaking"',
              },
            },
            required: ['message', 'pose'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const fallbackMsg = activeTask
        ? `Hey ${userName}, it's been ${intervalMinutes} minutes—how did "${activeTask.title}" go? Should I mark it done or keep going?`
        : isFocusRunning
          ? `Checking in quietly, ${userName}—steady focus, keep going at your own pace.`
          : `Hey ${userName}, what task would you like to add before starting your timer?`;

      res.json({
        message: parsed.message ?? fallbackMsg,
        pose: parsed.pose === 'coffee' ? 'coffee' : 'speaking',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Check-in generation failed';
      console.error('/api/checkin error:', err);
      res.status(500).json({ error: message });
    }
  });

  // YouTube Playlist Extraction (parses full playlist items + titles + durations)
  app.get('/api/youtube/playlist', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      const rawListId = typeof req.query.listId === 'string' ? req.query.listId.trim() : '';

      let listId = rawListId;
      if (!listId && rawUrl) {
        try {
          const parsedUrl = new URL(rawUrl);
          listId = parsedUrl.searchParams.get('list')?.trim() ?? '';
        } catch {
          const match = rawUrl.match(/[?&]list=([A-Za-z0-9_-]+)/i);
          if (match?.[1]) listId = match[1];
        }
      }

      if (!listId || !/^[A-Za-z0-9_-]{6,128}$/.test(listId)) {
        res.status(400).json({ error: 'Invalid or missing YouTube playlist ID.' });
        return;
      }

      let playlistTitle = 'YouTube Study Playlist';
      const itemsMap = new Map<
        string,
        { videoId: string; title: string; url: string; durationSeconds?: number }
      >();

      // 1. Try YouTube HTML ytInitialData extraction (supports 100+ items + durations)
      try {
        const htmlRes = await fetch(
          `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          }
        );
        if (htmlRes.ok) {
          const html = await htmlRes.text();
          const marker = 'var ytInitialData = ';
          const startIdx = html.indexOf(marker);
          if (startIdx !== -1) {
            const jsonStart = html.indexOf('{', startIdx + marker.length);
            if (jsonStart !== -1) {
              let depth = 0;
              let inStr = false;
              let escaped = false;
              let endIdx = -1;
              for (let i = jsonStart; i < html.length; i++) {
                const ch = html[i];
                if (escaped) {
                  escaped = false;
                  continue;
                }
                if (ch === '\\' && inStr) {
                  escaped = true;
                  continue;
                }
                if (ch === '"') {
                  inStr = !inStr;
                  continue;
                }
                if (!inStr) {
                  if (ch === '{') depth++;
                  else if (ch === '}') {
                    depth--;
                    if (depth === 0) {
                      endIdx = i + 1;
                      break;
                    }
                  }
                }
              }
              if (endIdx > jsonStart) {
                const data = JSON.parse(html.slice(jsonStart, endIdx)) as Record<string, unknown>;
                const metaTitle = (
                  data?.metadata as { playlistMetadataRenderer?: { title?: string } } | undefined
                )?.playlistMetadataRenderer?.title;
                if (typeof metaTitle === 'string' && metaTitle.trim()) {
                  playlistTitle = metaTitle.trim();
                }

                const walk = (node: unknown) => {
                  if (!node || typeof node !== 'object') return;
                  if (Array.isArray(node)) {
                    for (const entry of node) walk(entry);
                    return;
                  }
                  const obj = node as Record<string, unknown>;
                  const pvr = (obj.playlistVideoRenderer ??
                    obj.playlistPanelVideoRenderer) as
                    | {
                        videoId?: string;
                        title?: { runs?: Array<{ text?: string }>; simpleText?: string };
                        lengthSeconds?: string;
                      }
                    | undefined;
                  if (pvr && typeof pvr.videoId === 'string' && pvr.videoId.length === 11) {
                    const title =
                      pvr.title?.runs?.[0]?.text ??
                      pvr.title?.simpleText ??
                      `Playlist Video ${itemsMap.size + 1}`;
                    const lenNum = pvr.lengthSeconds ? Number(pvr.lengthSeconds) : undefined;
                    if (!itemsMap.has(pvr.videoId)) {
                      itemsMap.set(pvr.videoId, {
                        videoId: pvr.videoId,
                        title: title.trim(),
                        url: `https://www.youtube.com/watch?v=${pvr.videoId}`,
                        durationSeconds:
                          typeof lenNum === 'number' && Number.isFinite(lenNum) && lenNum > 0
                            ? lenNum
                            : undefined,
                      });
                    }
                  }
                  for (const key of Object.keys(obj)) {
                    walk(obj[key]);
                  }
                };
                walk(data);
              }
            }
          }
        }
      } catch (err) {
        console.warn('Playlist HTML parse fallback to RSS:', err);
      }

      // 2. Fallback / supplement via YouTube public Atom XML feed
      if (itemsMap.size === 0) {
        try {
          const rssRes = await fetch(
            `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`
          );
          if (rssRes.ok) {
            const xml = await rssRes.text();
            const feedTitleMatch = xml.match(/<feed[^>]*>[\s\S]*?<title>([\s\S]*?)<\/title>/);
            if (feedTitleMatch?.[1]) {
              playlistTitle = feedTitleMatch[1]
                .replace(/&amp;/g, '&')
                .replace(/&lt;/g, '<')
                .replace(/&gt;/g, '>')
                .replace(/&quot;/g, '"')
                .trim();
            }
            const entryMatches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
            for (const match of entryMatches) {
              const block = match[1];
              const vidMatch = block.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/);
              const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
              if (vidMatch?.[1] && !itemsMap.has(vidMatch[1])) {
                const decodedTitle = (titleMatch?.[1] ?? `Playlist Video ${itemsMap.size + 1}`)
                  .replace(/&amp;/g, '&')
                  .replace(/&lt;/g, '<')
                  .replace(/&gt;/g, '>')
                  .replace(/&quot;/g, '"')
                  .trim();
                itemsMap.set(vidMatch[1], {
                  videoId: vidMatch[1],
                  title: decodedTitle,
                  url: `https://www.youtube.com/watch?v=${vidMatch[1]}`,
                });
              }
            }
          }
        } catch (err) {
          console.warn('Playlist RSS fallback failed:', err);
        }
      }

      const items = Array.from(itemsMap.values());
      res.json({
        listId,
        playlistTitle,
        items,
        nativePlaylistFallback: items.length === 0,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load YouTube playlist';
      res.status(500).json({ error: message });
    }
  });

  // HTTP server shared by Express, /api/live, /api/room, and /api/bridge-ws
  const server = http.createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });
  const roomWss = new WebSocketServer({ noServer: true });
  const bridgeWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url ?? '').split('?')[0];
    if (urlPath === '/api/live') {
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit('connection', ws, request);
      });
    } else if (urlPath === '/api/room') {
      roomWss.handleUpgrade(request, socket, head, (ws) => {
        roomWss.emit('connection', ws, request);
      });
    } else if (urlPath === '/api/bridge-ws') {
      bridgeWss.handleUpgrade(request, socket, head, (ws) => {
        bridgeWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  bridgeWss.on('connection', (ws: WebSocket) => {
    let authedOwnerKey: string | null = null;
    const authTimeout = setTimeout(() => {
      if (!authedOwnerKey) {
        try {
          ws.close(4001, 'Auth timeout');
        } catch {
          // Ignore
        }
      }
    }, 10000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; bridgeKey?: string };
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        if (msg.type === 'auth' && typeof msg.bridgeKey === 'string') {
          const keyRec = verifyBridgeKey(msg.bridgeKey.trim());
          if (!keyRec) {
            ws.send(JSON.stringify({ type: 'error', error: 'Invalid Bridge Key.' }));
            ws.close(4003, 'Unauthorized');
            return;
          }
          clearTimeout(authTimeout);
          authedOwnerKey = keyRec.ownerKey;
          keyRec.lastUsedAt = Date.now();
          bridgeKeyStore.set(keyRec.keyId, keyRec);

          const subs = bridgeWsSubscribers.get(keyRec.ownerKey) ?? new Set<WebSocket>();
          subs.add(ws);
          bridgeWsSubscribers.set(keyRec.ownerKey, subs);

          const { goals, activeDailyPlan, updatedAt } = resolveBridgeGoalsForKey(keyRec);
          const digest = buildServerTimelineDigest(goals, activeDailyPlan);
          ws.send(
            JSON.stringify({
              type: 'sync',
              updatedAt,
              goals,
              allGoalsCount: goals.length,
              timeline: {
                years: digest.years,
                months: digest.months,
              },
              aiText: digest.aiText,
            })
          );
        }
      } catch {
        // Ignore malformed frame
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (authedOwnerKey) {
        const subs = bridgeWsSubscribers.get(authedOwnerKey);
        if (subs) {
          subs.delete(ws);
          if (subs.size === 0) {
            bridgeWsSubscribers.delete(authedOwnerKey);
          }
        }
      }
    });
  });

  // Co-Study Room WebSocket (Presence, Shared Video Sync, WebRTC peer camera signaling)
  roomWss.on('connection', (ws: WebSocket, req) => {
    const urlObj = new URL(req.url ?? '/api/room', 'http://localhost');
    const roomId = (urlObj.searchParams.get('roomId') ?? '').trim().toLowerCase().slice(0, 64);
    const clientId = (urlObj.searchParams.get('clientId') ?? '').trim().slice(0, 64);
    const name = (urlObj.searchParams.get('name') ?? 'Friend').trim().slice(0, 40) || 'Friend';

    if (!roomId || !clientId) {
      ws.close();
      return;
    }

    let room = studyRooms.get(roomId);
    if (!room) {
      room = { id: roomId, members: new Map(), videoState: null };
      studyRooms.set(roomId, room);
    }

    room.members.set(clientId, {
      clientId,
      ws,
      name,
      mode: 'focus',
      isFocusing: false,
      joinedAt: Date.now(),
    });

    broadcastRoomState(room);

    ws.on('message', (raw) => {
      if (!room) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          mode?: 'focus' | 'video';
          isFocusing?: boolean;
          name?: string;
          videoState?: RoomVideoState;
          targetClientId?: string;
          signal?: unknown;
        };

        const member = room.members.get(clientId);
        if (!member) return;

        if (msg.type === 'room:presence') {
          if (msg.mode === 'focus' || msg.mode === 'video') member.mode = msg.mode;
          if (typeof msg.isFocusing === 'boolean') member.isFocusing = msg.isFocusing;
          if (typeof msg.name === 'string' && msg.name.trim()) {
            member.name = msg.name.trim().slice(0, 40);
          }
          broadcastRoomState(room);
        } else if (msg.type === 'video:sync' && msg.videoState) {
          room.videoState = {
            ...msg.videoState,
            updatedAt: Date.now(),
            updatedBy: clientId,
          };
          const out = JSON.stringify({
            type: 'video:sync',
            videoState: room.videoState,
          });
          for (const other of room.members.values()) {
            if (other.clientId !== clientId && other.ws.readyState === other.ws.OPEN) {
              other.ws.send(out);
            }
          }
        } else if (msg.type === 'rtc:signal' && msg.targetClientId) {
          const target = room.members.get(msg.targetClientId);
          if (target && target.ws.readyState === target.ws.OPEN) {
            target.ws.send(
              JSON.stringify({
                type: 'rtc:signal',
                fromClientId: clientId,
                signal: msg.signal,
              })
            );
          }
        }
      } catch (err) {
        console.error('Room WS error:', err);
      }
    });

    ws.on('close', () => {
      if (!room) return;
      room.members.delete(clientId);
      if (room.members.size === 0) {
        studyRooms.delete(room.id);
      } else {
        broadcastRoomState(room);
      }
    });
  });

  // Gemini 3.8 Live Voice WebSocket Bridge with heartbeat, goAway handling, and full task/check-in tools
  liveWss.on('connection', async (clientWs: WebSocket, req) => {
    const urlObj = new URL(req.url ?? '/api/live', 'http://localhost');
    const userName = (urlObj.searchParams.get('userName') ?? 'Friend').trim().slice(0, 40);
    const cardTitle = (urlObj.searchParams.get('cardTitle') ?? 'Study Session').trim().slice(0, 80);

    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosed = false;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (!isClosed && clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeBoth = (reason?: string) => {
      if (isClosed) return;
      isClosed = true;
      clearInterval(pingInterval);
      if (reason && clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.send(JSON.stringify({ type: 'closed', reason }));
        } catch {
          // Ignore send errors on closing
        }
      }
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
      if (
        clientWs.readyState === clientWs.OPEN ||
        clientWs.readyState === clientWs.CONNECTING
      ) {
        try {
          clientWs.close();
        } catch {
          // Ignore close errors
        }
      }
    };

    const pingInterval = setInterval(() => {
      if (!isClosed && clientWs.readyState === clientWs.OPEN) {
        clientWs.ping();
      }
    }, 20000);

    clientWs.on('close', () => {
      isClosed = true;
      clearInterval(pingInterval);
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
    });

    try {
      const ai = getAiClient();
      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
          realtimeInputConfig: {
            automaticActivityDetection: {
              startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
              endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
              prefixPaddingMs: 120,
              silenceDurationMs: 450,
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [
            {
              functionDeclarations: [
                addTaskLiveTool,
                editTaskLiveTool,
                deleteTaskLiveTool,
                completeTaskLiveTool,
                addSubtasksLiveTool,
                controlTimerLiveTool,
                setCheckInPreferenceLiveTool,
              ],
            },
          ],
          systemInstruction: `${SORA_SYSTEM_INSTRUCTION}
You are in a live real-time voice body-doubling conversation with ${userName} inside their "${cardTitle}" study card.
Speak naturally, warmly, and briefly—like a calm friend sitting across the desk.
Always use your tools (addTask, editTask, deleteTask, completeTask, addSubtasks, controlTimer, setCheckInPreference) to keep their To-Do list and three timers (focus, break, checkin) synced with what they tell you.`,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (isClosed) return;

            if (message.goAway) {
              sendSafe({ type: 'go_away' });
            }

            const content = message.serverContent;

            if (content?.inputTranscription?.text) {
              sendSafe({
                type: 'input_transcript',
                text: content.inputTranscription.text,
              });
            }

            if (content?.outputTranscription?.text) {
              sendSafe({
                type: 'output_transcript',
                text: content.outputTranscription.text,
              });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendSafe({
                  type: 'audio',
                  data: part.inlineData.data,
                });
              }
            }

            if (content?.interrupted) {
              sendSafe({ type: 'interrupted' });
            }

            if (content?.turnComplete) {
              sendSafe({ type: 'turn_complete' });
            }

            const functionCalls = message.toolCall?.functionCalls ?? [];
            if (functionCalls.length > 0) {
              const responses = functionCalls.map((call) => {
                sendSafe({
                  type: 'tool_action',
                  name: call.name,
                  args: call.args ?? {},
                });
                let resultMsg = 'Updated live To-Do list successfully.';
                if (call.name === 'setCheckInPreference' || call.name === 'controlTimer') {
                  resultMsg =
                    'Timer action registered. If starting a timer, tell the user briefly right now (e.g. "Now your timer starts.") and pause speaking so the full timer runs cleanly right after your voice finishes.';
                } else if (call.name === 'editTask') {
                  resultMsg = 'Edited the task on the To-Do list successfully.';
                } else if (call.name === 'deleteTask') {
                  resultMsg = 'Deleted the task from the To-Do list successfully.';
                }
                return {
                  id: call.id,
                  name: call.name,
                  response: {
                    result: resultMsg,
                  },
                };
              });
              try {
                liveSession?.sendToolResponse({ functionResponses: responses });
              } catch (err) {
                console.error('sendToolResponse failed:', err);
              }
            }
          },
          onerror: (err: unknown) => {
            console.error('Gemini Live error:', err);
            sendSafe({
              type: 'error',
              message: 'Live voice session encountered a connection error.',
            });
            closeBoth('error');
          },
          onclose: () => {
            closeBoth('upstream_closed');
          },
        },
      });

      if (isClosed) {
        liveSession.close();
        return;
      }

      sendSafe({ type: 'ready' });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to start Live voice session';
      console.error('Live connect failed:', err);
      sendSafe({ type: 'error', message });
      closeBoth('connect_failed');
      return;
    }

    clientWs.on('message', (raw) => {
      if (!liveSession || isClosed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          text?: string;
        };
        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'audio_stream_end') {
          liveSession.sendRealtimeInput({
            audioStreamEnd: true,
          });
        } else if (msg.type === 'context' && msg.text) {
          // Silent context sync (e.g. after reconnect or UI state updates) without interrupting
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [{ text: msg.text }],
              },
            ],
            turnComplete: false,
          });
        } else if (msg.type === 'text' && msg.text) {
          // Use sendClientContent with turnComplete: true so Gemini Live immediately generates a spoken turn
          liveSession.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [{ text: msg.text }],
              },
            ],
            turnComplete: true,
          });
        }
      } catch (err) {
        console.error('WS message parse/send error:', err);
        closeBoth('send_error');
      }
    });
  });

  let viteClose: (() => Promise<void>) | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    let viteInstance: Awaited<ReturnType<typeof createViteServer>> | null = null;
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    })
      .then((v) => {
        viteInstance = v;
        viteClose = () => v.close();
        return v;
      })
      .catch((err) => {
        console.error('Failed to initialize Vite dev middleware:', err);
        throw err;
      });

    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
let lastInsertedStyle;
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id) || typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement('afterend', style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const u = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (u.search ? '&' + u.search.slice(1) : '') + (u.hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = viteInstance ?? (await vitePromise);
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.on('error', (err) => {
    console.error('HTTP server error:', err);
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FocusPair server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    try {
      await viteClose?.();
    } catch {
      // Ignore Vite close errors
    }
    try {
      liveWss.close();
      roomWss.close();
      bridgeWss.close();
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
    setTimeout(() => process.exit(0), 2000).unref();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
