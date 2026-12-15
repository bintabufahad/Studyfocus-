import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  ConnectedAppSettings,
  ConnectedAppSource,
  DailyPlanRecord,
  GoalPlan,
} from '../types';
import {
  ACTIVE_APP_SOURCES,
  APP_SOURCE_META,
  buildConnectedTimelineDigest,
  EFFORT_LEVEL_META,
} from '../utils/connectedAppsSummary';
import { FIREBASE_PUBLIC_CONFIG } from '../utils/firebaseClient';
import type { BridgeKeyMetadata } from '../utils/profileStorage';

interface ConnectedAppsViewProps {
  profileName: string;
  goals: GoalPlan[];
  activeDailyPlan: DailyPlanRecord;
  connectedApps: ConnectedAppSettings;
  isCloudAccountSignedIn: boolean;
  firebaseEmail: string | null;
  sharedHubId: string | null;
  bridgeKeys: BridgeKeyMetadata[];
  isSyncingHub: boolean;
  onUpdateConnectedApps: (
    updater: (prev: ConnectedAppSettings) => ConnectedAppSettings
  ) => void;
  onCreateBridgeKey: (label: string, allowedOrigins: string[]) => Promise<string>;
  onUpdateBridgeOrigins: (keyId: string, allowedOrigins: string[]) => Promise<void>;
  onDeleteBridgeKey: (keyId: string) => Promise<void>;
  onSyncBridgeAndHubNow: () => Promise<void>;
  onOpenGoalInGoalsTab: (goalId: string) => void;
  onOpenAccountModal: () => void;
  onConnectGoogleFirebase: () => Promise<void>;
}

const APP_FILTER_OPTIONS: Array<{ key: 'all' | ConnectedAppSource; label: string }> = [
  { key: 'all', label: 'All Apps' },
  { key: 'quran_mushaf', label: 'Quran Mushaf' },
  { key: 'study_site', label: 'Study Website' },
  { key: 'focuspair', label: 'FocusPair' },
  { key: 'personal', label: 'Personal' },
];

export function ConnectedAppsView({
  profileName,
  goals,
  activeDailyPlan,
  connectedApps,
  isCloudAccountSignedIn,
  firebaseEmail,
  sharedHubId,
  bridgeKeys,
  isSyncingHub,
  onUpdateConnectedApps,
  onCreateBridgeKey,
  onUpdateBridgeOrigins,
  onDeleteBridgeKey,
  onSyncBridgeAndHubNow,
  onOpenGoalInGoalsTab,
  onOpenAccountModal,
  onConnectGoogleFirebase,
}: ConnectedAppsViewProps) {
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedAppFilter, setSelectedAppFilter] = useState<'all' | ConnectedAppSource>('all');
  const [mushafUrlInput, setMushafUrlInput] = useState(connectedApps.mushafAppUrl ?? '');
  const [studyUrlInput, setStudyUrlInput] = useState(connectedApps.studySiteUrl ?? '');
  const [extraOriginInput, setExtraOriginInput] = useState('');
  const [collaboratorInput, setCollaboratorInput] = useState('');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [publicBaseUrl, setPublicBaseUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.origin : ''
  );

  useEffect(() => {
    setMushafUrlInput(connectedApps.mushafAppUrl ?? '');
    setStudyUrlInput(connectedApps.studySiteUrl ?? '');
  }, [connectedApps.mushafAppUrl, connectedApps.studySiteUrl]);

  useEffect(() => {
    let active = true;
    fetch('/api/public-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { appUrl?: string | null } | null) => {
        if (active && data?.appUrl) {
          setPublicBaseUrl(data.appUrl);
        }
      })
      .catch(() => {
        // Keep window.location.origin
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredGoalsForDigest = useMemo(() => {
    if (selectedAppFilter === 'all') return goals;
    return goals.filter((g) => (g.appSource ?? 'focuspair') === selectedAppFilter);
  }, [goals, selectedAppFilter]);

  const fullDigest = useMemo(
    () => buildConnectedTimelineDigest(goals, activeDailyPlan),
    [goals, activeDailyPlan]
  );

  const filteredDigest = useMemo(
    () => buildConnectedTimelineDigest(filteredGoalsForDigest, activeDailyPlan),
    [filteredGoalsForDigest, activeDailyPlan]
  );

  const visibleMonths = useMemo(() => {
    if (selectedYear === 'all') return filteredDigest.months;
    return filteredDigest.months.filter((m) => m.year === selectedYear);
  }, [filteredDigest.months, selectedYear]);

  const appCounts = useMemo(() => {
    const counts: Record<ConnectedAppSource, number> = {
      focuspair: 0,
      quran_mushaf: 0,
      study_site: 0,
      arabic: 0,
      personal: 0,
    };
    for (const g of goals) {
      const src = g.appSource ?? 'focuspair';
      counts[src] = (counts[src] ?? 0) + 1;
    }
    return counts;
  }, [goals]);

  const copyToClipboard = async (id: string, text: string, label?: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(id);
    if (label) setStatusNotice(label);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
  };

  const collectOriginsList = (
    mushafVal: string,
    studyVal: string,
    extras: string[]
  ): string[] => {
    const combined = [mushafVal, studyVal, ...extras];
    const clean = new Set<string>();
    for (const raw of combined) {
      const t = raw.trim().replace(/\/+$/, '');
      if (!t) continue;
      try {
        const parsed = new URL(t);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          clean.add(parsed.origin);
        }
      } catch {
        // Ignore invalid URL
      }
    }
    return Array.from(clean).slice(0, 12);
  };

  const handleSaveUrls = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    const nextAllowed = collectOriginsList(
      mushafUrlInput,
      studyUrlInput,
      connectedApps.allowedOrigins
    );
    onUpdateConnectedApps((prev) => ({
      ...prev,
      mushafAppUrl: mushafUrlInput.trim(),
      studySiteUrl: studyUrlInput.trim(),
      allowedOrigins: nextAllowed,
      updatedAt: Date.now(),
    }));

    if (bridgeKeys.length > 0 && isCloudAccountSignedIn) {
      setBusyAction(true);
      try {
        await Promise.all(
          bridgeKeys.map((k) => onUpdateBridgeOrigins(k.keyId, nextAllowed))
        );
        setStatusNotice('Saved connected app URLs & updated Bridge CORS permissions.');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not update allowed origins.');
      } finally {
        setBusyAction(false);
      }
    } else {
      setStatusNotice('Saved connected app URLs.');
    }
  };

  const handleAddExtraOrigin = async () => {
    setErrorMsg(null);
    const raw = extraOriginInput.trim();
    if (!raw) return;
    let parsedOrigin = '';
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
      parsedOrigin = u.origin;
    } catch {
      setErrorMsg('Please enter a full URL starting with https:// or http://');
      return;
    }

    const nextAllowed = Array.from(
      new Set([...connectedApps.allowedOrigins, parsedOrigin])
    ).slice(0, 12);
    onUpdateConnectedApps((prev) => ({
      ...prev,
      allowedOrigins: nextAllowed,
      updatedAt: Date.now(),
    }));
    setExtraOriginInput('');
    if (bridgeKeys.length > 0 && isCloudAccountSignedIn) {
      await Promise.all(bridgeKeys.map((k) => onUpdateBridgeOrigins(k.keyId, nextAllowed)));
    }
    setStatusNotice(`Added ${parsedOrigin} to allowed apps.`);
  };

  const handleGenerateKey = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    if (!isCloudAccountSignedIn && !firebaseEmail) {
      onOpenAccountModal();
      return;
    }
    setBusyAction(true);
    try {
      const origins = collectOriginsList(
        mushafUrlInput,
        studyUrlInput,
        connectedApps.allowedOrigins
      );
      const key = await onCreateBridgeKey('Quran Mushaf & Study Site', origins);
      setNewlyCreatedKey(key);
      setStatusNotice('Bridge Key generated! Copy and save it to connect your other apps.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not generate Bridge Key.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddCollaborator = () => {
    setErrorMsg(null);
    const email = collaboratorInput.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setErrorMsg('Enter a valid Google email address for your collaborator account.');
      return;
    }
    onUpdateConnectedApps((prev) => ({
      ...prev,
      collaboratorEmails: Array.from(
        new Set([...(prev.collaboratorEmails ?? []), email])
      ).slice(0, 10),
      updatedAt: Date.now(),
    }));
    setCollaboratorInput('');
    setStatusNotice(`Added ${email} as an authorized Firestore collaborator.`);
  };

  const handleDownloadAiText = () => {
    const blob = new Blob([fullDigest.aiText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `focuspair-ai-goals-context.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice('Downloaded AI-readable goals report.');
  };

  const bridgeBase = publicBaseUrl || 'https://YOUR-FOCUSPAIR-RENDER-URL';
  const wsBridgeBase = bridgeBase.replace(/^http/, 'ws');
  const keyPlaceholder = newlyCreatedKey || 'PASTE_YOUR_FOCUSPAIR_BRIDGE_KEY_HERE';

  const quranMushafPrompt = `Connect this Quran Mushaf app with my main FocusPair hub (${bridgeBase}) for INSTANT REAL-TIME two-way Quran goal sync — NO extra Google Sign-In or Firebase setup needed here:
1. Store FocusPair URL (${bridgeBase}) and Bridge Key (${keyPlaceholder}) in app config/localStorage/env and send header: X-Bridge-Key: ${keyPlaceholder}.
2. Live Sync Listener (Real-Time): Subscribe immediately on load using fetch("${bridgeBase}/api/bridge/stream", { headers: { "X-Bridge-Key": "${keyPlaceholder}" } }) reading the SSE stream (each "data: {...}" JSON frame contains { updatedAt, goals, timeline, aiText }) OR connect WebSocket ${wsBridgeBase}/api/bridge-ws sending { "type": "auth", "bridgeKey": "${keyPlaceholder}" } as the first message. Update the UI immediately whenever FocusPair pushes a change!
3. Two-Way Sync Actions:
   - Initial load fallback: GET ${bridgeBase}/api/bridge/goals
   - Create/upsert Quran goal: POST ${bridgeBase}/api/bridge/goals with { id?, title, appSource: "quran_mushaf", effortLevel: "light"|"moderate"|"high", cadence: "month"|"week"|"custom", startMonth: "YYYY-MM", endMonth: "YYYY-MM", externalSummary, totalSteps, completedSteps }
   - Update progress: PATCH ${bridgeBase}/api/bridge/goals/:goalId with { completedSteps, externalSummary, effortLevel }
   - Delete goal: DELETE ${bridgeBase}/api/bridge/goals/:goalId
4. Show my Quran Mushaf goals (appSource === "quran_mushaf") plus a compact Monthly/Yearly overview of all my synced goals from timeline.months.`;

  const studyWebsitePrompt = `Connect this Study Website with my main FocusPair hub (${bridgeBase}) for INSTANT REAL-TIME two-way sync + AI workload awareness — NO extra Google Sign-In or Firebase setup needed here:
1. Store FocusPair URL (${bridgeBase}) and Bridge Key (${keyPlaceholder}) in app config/localStorage/env and send header: X-Bridge-Key: ${keyPlaceholder}.
2. Live Sync Listener (Real-Time): On load, connect to the SSE stream fetch("${bridgeBase}/api/bridge/stream", { headers: { "X-Bridge-Key": "${keyPlaceholder}" } }) (each "data: {...}" JSON frame holds live { updatedAt, goals, timeline, aiText }) OR WebSocket ${wsBridgeBase}/api/bridge-ws sending { "type": "auth", "bridgeKey": "${keyPlaceholder}" }. Keep local state + AI context updated live whenever goals change in FocusPair or Quran Mushaf!
3. AI Workload Context: Before the AI generates or recommends any study plan or daily/monthly target, ensure the latest aiText & timeline (from the live stream or GET ${bridgeBase}/api/bridge/ai-context) are injected into the AI prompt so the AI sees busy/heavy Quran Mushaf or personal months and never recommends unrealistic study loads during busy months.
4. Show a "Monthly & Yearly Capacity" widget using timeline.months (open / balanced / busy / heavy) and sync Study goals two-way via POST ${bridgeBase}/api/bridge/goals (appSource: "study_site"), PATCH ${bridgeBase}/api/bridge/goals/:goalId, and DELETE ${bridgeBase}/api/bridge/goals/:goalId.`;

  const firebaseConfigJson = JSON.stringify(FIREBASE_PUBLIC_CONFIG, null, 2);
  const hubIdToken = sharedHubId || 'YOUR_FOCUSPAIR_SHARED_HUB_ID';

  const firebaseMushafPrompt = `Connect this Quran Mushaf app directly to my FocusPair Firebase Firestore Shared Hub (${hubIdToken}) for real-time two-way Quran goal sync:
1. Initialize Firebase with this exact config and pass firestoreDatabaseId explicitly:
const firebaseConfig = ${firebaseConfigJson};
const db = getFirestore(app, "${FIREBASE_PUBLIC_CONFIG.firestoreDatabaseId}");
2. Enable Google Sign-In (signInWithPopup). Because this app uses the same Google account as FocusPair, wait for emailVerified === true.
3. Read and subscribe (onSnapshot with limit(100)) to:
   - Hub doc: sharedHubs/${hubIdToken}
   - Goals subcollection: sharedHubs/${hubIdToken}/goals
   Display my Quran Mushaf goals (appSource === "quran_mushaf") alongside a monthly/yearly overview of all my synced goals.
4. When creating a new Quran goal in this app, call setDoc on sharedHubs/${hubIdToken}/goals/{goalId} with:
   { ownerId: user.uid, hubId: "${hubIdToken}", goalId, title, appSource: "quran_mushaf", effortLevel: "light"|"moderate"|"high", cadence: "month"|"week"|"custom", startMonth: "YYYY-MM", endMonth: "YYYY-MM", totalSteps, completedSteps, progressPercent, externalSummary, goalData: { id: goalId, title, cadence, unit: "days", totalSteps, startMonth, endMonth, accent: "emerald", appSource: "quran_mushaf", effortLevel, externalSummary, steps, createdAt: Date.now(), updatedAt: Date.now() }, updatedByApp: "quran_mushaf", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }.
5. When updating an existing goal's progress or summary, call updateDoc (never overwrite ownerId or createdAt) setting completedSteps, progressPercent, externalSummary, effortLevel, goalData, updatedByApp: "quran_mushaf", and updatedAt: serverTimestamp().`;

  const firebaseStudyWebsitePrompt = `Connect this Study Website directly to my FocusPair Firebase Firestore Shared Hub (${hubIdToken}) so the AI here sees ALL my goals across Quran Mushaf, Study Website, and FocusPair by month & year, and syncs study goals two-way:
1. Initialize Firebase with this exact config and pass firestoreDatabaseId explicitly:
const firebaseConfig = ${firebaseConfigJson};
const db = getFirestore(app, "${FIREBASE_PUBLIC_CONFIG.firestoreDatabaseId}");
2. Enable Google Sign-In (signInWithPopup). Note: Make sure this app's Google email is listed in FocusPair > Connected > Authorized Collaborator Google Emails so Firestore permits access.
3. Read the shared hub document sharedHubs/${hubIdToken} (via getDoc / onSnapshot):
   - Use doc.aiSummaryText (pre-built plain Markdown text) and doc.monthlySummary (per-month load levels: open / balanced / busy / heavy) directly inside every AI study-planning prompt so the AI never recommends overly heavy study targets during months that already have heavy Quran Mushaf or personal commitments.
   - Show a "Monthly & Yearly Capacity Radar" panel using monthlySummary + sharedHubs/${hubIdToken}/goals.
4. Subscribe (onSnapshot with limit(100)) to sharedHubs/${hubIdToken}/goals for two-way study goal sync:
   - On new study goal creation: call setDoc on sharedHubs/${hubIdToken}/goals/{goalId} with ownerId: user.uid, hubId: "${hubIdToken}", goalId, title, appSource: "study_site", effortLevel ("light"|"moderate"|"high"), cadence, startMonth, endMonth, totalSteps, completedSteps, progressPercent, externalSummary, goalData, updatedByApp: "study_site", createdAt: serverTimestamp(), updatedAt: serverTimestamp().
   - On updating any existing goal: call updateDoc (preserving ownerId & createdAt) updating title, effortLevel, completedSteps, progressPercent, externalSummary, goalData, updatedByApp: "study_site", and updatedAt: serverTimestamp().`;

  const handleQuickFirebaseConnect = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    setBusyAction(true);
    try {
      await onConnectGoogleFirebase();
      setStatusNotice('Connected to Google Firebase Cloud Hub!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In did not complete.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-3 pb-10 pt-2 sm:gap-5 sm:px-6 lg:px-8">
      {/* Hero Header */}
      <section className="glass-panel rounded-2xl p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-cyan-200/85 sm:text-xs">
              <Link2 className="h-3.5 w-3.5 text-cyan-300" />
              <span>Central Productivity Command Hub · {profileName}</span>
            </div>
            <h1 className="font-display mt-1 text-lg font-semibold text-slate-100 sm:text-2xl">
              Connected Apps &amp; Month/Year Goal Radar
            </h1>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-300/85 sm:text-sm">
              Connect your <strong className="text-emerald-200">Quran Mushaf</strong> and{' '}
              <strong className="text-amber-200">Study Website</strong> to FocusPair. Every goal across all your apps rolls into one monthly &amp; yearly balance map — plus an AI-ready text feed so your Study Website AI knows your real workload.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncingHub || busyAction}
              onClick={() => void onSyncBridgeAndHubNow()}
              className="bio-btn-primary flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isSyncingHub ? 'animate-spin' : ''}`} />
              {isSyncingHub ? 'Syncing Hub...' : 'Sync Hub Now'}
            </button>
          </div>
        </div>

        {/* App Breakdown Strip */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {ACTIVE_APP_SOURCES.map((key) => {
            const meta = APP_SOURCE_META[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() =>
                  setSelectedAppFilter((cur) => (cur === key ? 'all' : key))
                }
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
                  selectedAppFilter === key
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/12 bg-[#04111b]/65 hover:border-cyan-300/35'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`} />
                  <span className="truncate text-xs font-medium text-slate-200">
                    {meta.shortLabel}
                  </span>
                </div>
                <span className="font-mono-tabular text-xs font-semibold text-cyan-200">
                  {appCounts[key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        {(statusNotice || errorMsg) && (
          <div className="mt-3 space-y-1.5">
            {statusNotice && (
              <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                {statusNotice}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Section 1: Year & Month Goal Load Map */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-200/[0.1] pb-4">
          <div>
            <h2 className="font-display flex items-center gap-2 text-base font-semibold text-slate-100 sm:text-lg">
              <Calendar className="h-4 w-4 text-cyan-300" />
              Year &amp; Month Timing Overview
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              See all Quran Mushaf, Study Website, and personal commitments by month &amp; year before adding heavy goals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedYear('all')}
              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium ${
                selectedYear === 'all'
                  ? 'bio-glow-chip'
                  : 'border-cyan-200/15 bg-slate-950/60 text-slate-300 hover:border-cyan-300/35'
              }`}
            >
              All Years
            </button>
            {filteredDigest.years.map((yb) => (
              <button
                key={yb.year}
                type="button"
                onClick={() => setSelectedYear(yb.year)}
                className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium font-mono-tabular ${
                  selectedYear === yb.year
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/60 text-slate-300 hover:border-cyan-300/35'
                }`}
              >
                {yb.year} ({yb.totalGoals})
              </button>
            ))}
          </div>
        </div>

        {/* Filter Chips by App */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {APP_FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setSelectedAppFilter(opt.key)}
              className={`cursor-pointer rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                selectedAppFilter === opt.key
                  ? 'bio-glow-chip'
                  : 'border-cyan-200/15 bg-[#04111b]/60 text-slate-300 hover:border-cyan-300/35'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {visibleMonths.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-cyan-200/20 bg-[#04111b]/50 p-6 text-center text-xs text-slate-400">
            No goals found for this filter yet. Tag any goal in the <strong>Goals</strong> tab as{' '}
            <strong>Quran Mushaf</strong> or <strong>Study Website</strong> to map its months &amp; effort here.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {visibleMonths.map((bucket) => {
              const loadBadge =
                bucket.loadStatus === 'heavy'
                  ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                  : bucket.loadStatus === 'busy'
                    ? 'border-amber-300/45 bg-amber-400/15 text-amber-200'
                    : 'border-emerald-300/35 bg-emerald-400/10 text-emerald-200';
              return (
                <div
                  key={bucket.monthKey}
                  className="flex flex-col justify-between rounded-xl border border-cyan-200/15 bg-[#04111b]/75 p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono-tabular text-[11px] text-cyan-300/80">
                          {bucket.monthKey}
                        </span>
                        <h3 className="font-display text-sm font-semibold text-slate-100">
                          {bucket.monthLabel}
                        </h3>
                      </div>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase ${loadBadge}`}
                      >
                        {bucket.loadStatus} · {bucket.totalGoals}{' '}
                        {bucket.totalGoals === 1 ? 'goal' : 'goals'}
                      </span>
                    </div>

                    <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-300/90">
                      {bucket.loadStatus === 'heavy' ? (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                      ) : (
                        <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
                      )}
                      <span>{bucket.advisoryText}</span>
                    </p>

                    <div className="mt-3 space-y-2">
                      {bucket.goals.map((g) => {
                        const appMeta = APP_SOURCE_META[g.appSource];
                        const effMeta = EFFORT_LEVEL_META[g.effortLevel];
                        return (
                          <button
                            key={`${bucket.monthKey}:${g.id}`}
                            type="button"
                            onClick={() => onOpenGoalInGoalsTab(g.id)}
                            className="w-full cursor-pointer rounded-lg border border-cyan-200/12 bg-slate-950/60 p-2.5 text-left transition-colors hover:border-cyan-300/40"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-100">
                                {g.title}
                              </span>
                              <span className="font-mono-tabular text-[11px] text-cyan-200">
                                {g.progressPercent}%
                              </span>
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className={`rounded border px-1.5 py-0.5 ${appMeta.badgeClass}`}>
                                {appMeta.shortLabel}
                              </span>
                              <span className={`rounded border px-1.5 py-0.5 ${effMeta.badgeClass}`}>
                                {effMeta.shortLabel}
                              </span>
                              <span className="text-slate-400">{g.dateWindow}</span>
                            </div>
                            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-900">
                              <div
                                className="bio-progress h-full rounded-full"
                                style={{ width: `${g.progressPercent}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: AI-Accessible Text Feed */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display flex items-center gap-2 text-base font-semibold text-slate-100 sm:text-lg">
              <Sparkles className="h-4 w-4 text-amber-300" />
              AI-Readable Goals &amp; Monthly Capacity Text
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Structured plain-text &amp; Markdown feed built for your Study Website&apos;s AI so it always respects your other heavy months.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                void copyToClipboard('aiText', fullDigest.aiText, 'Copied AI-ready text!')
              }
              className="bio-btn-primary flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              {copiedId === 'aiText' ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Copied AI Text
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy AI Text
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadAiText}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-300/45"
            >
              <Download className="h-3.5 w-3.5" />
              Download .txt
            </button>
          </div>
        </div>

        <pre className="quiet-scroll mt-3 max-h-60 overflow-auto rounded-xl border border-cyan-200/15 bg-[#030914]/90 p-3.5 font-mono text-[11px] leading-relaxed text-cyan-100/90 whitespace-pre-wrap">
          {fullDigest.aiText}
        </pre>
      </section>

      {/* Section 3: Two-Way Connection Setup (Universal API + Firebase Collaborator Hub) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Card A: Instant Live-Sync Bridge (Easiest — Zero Extra Google Sign-Ins) */}
        <section className="glass-panel flex flex-col justify-between rounded-2xl border-cyan-300/35 p-5 sm:p-6">
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display flex items-center gap-2 text-base font-semibold text-slate-100">
                  <KeyRound className="h-4 w-4 text-cyan-300" />
                  1. Instant Live-Sync Bridge
                </h2>
                <span className="rounded border border-cyan-300/40 bg-cyan-400/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-100">
                  Easiest · Live Real-Time
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-300/90">
                <strong className="text-cyan-200">Only 2 clicks, no extra logins:</strong> No Google Sign-In, no second email allowlist, and no Firebase Authorized Domains needed in your other two apps. Uses a live stream so changes sync instantly across all 3 apps.
              </p>
            </div>

            {!isCloudAccountSignedIn && !firebaseEmail && (
              <div className="rounded-xl border border-amber-300/35 bg-amber-400/10 p-3 text-xs text-amber-100">
                <p>Sign in inside FocusPair first (just once!) to generate your Live Sync Key.</p>
                <button
                  type="button"
                  onClick={onOpenAccountModal}
                  className="bio-btn-primary mt-2 cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  Open Account &amp; Sign In
                </button>
              </div>
            )}

            {/* Bridge Key Issue & List */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  Step 1 · Live Sync Key ({bridgeKeys.length})
                </span>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleGenerateKey()}
                  className="bio-btn-primary flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  1-Click Generate Live Key
                </button>
              </div>

              {newlyCreatedKey && (
                <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                    <ShieldCheck className="h-4 w-4 text-emerald-300" />
                    Live Sync Key Ready (automatically filled in the prompts below!)
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-300/30 bg-[#040814]/90 px-3 py-2">
                    <code className="min-w-0 break-all select-all font-mono text-xs text-emerald-200">
                      {newlyCreatedKey}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboard('newKey', newlyCreatedKey, 'Bridge Key copied!')
                      }
                      className="flex shrink-0 cursor-pointer items-center gap-1 rounded border border-emerald-300/35 bg-emerald-400/15 px-2.5 py-1 text-[11px] font-medium text-emerald-100"
                    >
                      {copiedId === 'newKey' ? (
                        <>
                          <Check className="h-3 w-3" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {bridgeKeys.length > 0 && (
                <div className="space-y-1.5">
                  {bridgeKeys.map((k) => (
                    <div
                      key={k.keyId}
                      className="flex items-center justify-between gap-2 rounded-lg border border-cyan-200/12 bg-slate-950/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-200">{k.label}</p>
                        <p className="font-mono text-[10px] text-slate-400">
                          ID: fpk_{k.keyId}_•••• ·{' '}
                          {k.allowedOrigins.length === 0
                            ? 'Works from any HTTPS app URL'
                            : `${k.allowedOrigins.length} locked URL(s)`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteBridgeKey(k.keyId)}
                        aria-label={`Revoke key ${k.keyId}`}
                        className="cursor-pointer rounded p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Optional URL Lock & Shortcuts */}
            <details className="rounded-xl border border-cyan-200/12 bg-[#04111b]/55 p-3">
              <summary className="cursor-pointer text-xs font-medium text-cyan-200/90 select-none">
                Optional: Save quick app links or lock to specific URLs
              </summary>
              <div className="mt-3 space-y-2.5">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Quran Mushaf App URL (optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={mushafUrlInput}
                      onChange={(e) => setMushafUrlInput(e.target.value)}
                      placeholder="https://your-mushaf-app.onrender.com"
                      className="bio-input min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                    {mushafUrlInput.trim().startsWith('http') && (
                      <a
                        href={mushafUrlInput.trim()}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Open Quran Mushaf App"
                        className="flex items-center justify-center rounded-lg border border-cyan-200/20 bg-slate-950/60 px-2.5 text-cyan-200 hover:border-cyan-300/45"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Study Website URL (optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={studyUrlInput}
                      onChange={(e) => setStudyUrlInput(e.target.value)}
                      placeholder="https://your-study-website.onrender.com"
                      className="bio-input min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                    />
                    {studyUrlInput.trim().startsWith('http') && (
                      <a
                        href={studyUrlInput.trim()}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Open Study Website"
                        className="flex items-center justify-center rounded-lg border border-cyan-200/20 bg-slate-950/60 px-2.5 text-cyan-200 hover:border-cyan-300/45"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleSaveUrls()}
                    className="cursor-pointer rounded-lg border border-cyan-300/35 bg-cyan-400/15 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-50"
                  >
                    Save App URLs
                  </button>
                  <div className="flex flex-1 items-center gap-1.5 min-w-[180px]">
                    <input
                      type="url"
                      value={extraOriginInput}
                      onChange={(e) => setExtraOriginInput(e.target.value)}
                      placeholder="+ Another app URL"
                      className="bio-input min-w-0 flex-1 rounded-lg px-2.5 py-1 text-[11px] text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddExtraOrigin()}
                      className="cursor-pointer rounded-lg border border-cyan-200/20 bg-slate-950/70 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-300/45"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </details>
          </div>

          {/* One-Click Copy Setup Prompts */}
          <div className="mt-4 space-y-2 border-t border-cyan-200/[0.1] pt-4">
            <p className="text-[11px] font-medium text-cyan-200/90">
              Step 2 · Paste Into Your Other Two AI Studio Chats (Live Sync Ready):
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    'promptMushaf',
                    quranMushafPrompt,
                    'Copied live-sync Quran Mushaf prompt!'
                  )
                }
                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-emerald-300/35 bg-emerald-400/15 px-3 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-400/25"
              >
                {copiedId === 'promptMushaf' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied Mushaf Prompt
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy Quran Mushaf Prompt
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    'promptStudy',
                    studyWebsitePrompt,
                    'Copied live-sync Study Website prompt!'
                  )
                }
                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
              >
                {copiedId === 'promptStudy' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied Study Prompt
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy Study Website Prompt
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Card B: Direct Firebase Firestore Shared Hub (Serverless Backup) */}
        <section className="glass-panel flex flex-col justify-between rounded-2xl border-emerald-300/30 p-5 sm:p-6">
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display flex items-center gap-2 text-base font-semibold text-slate-100">
                  <Cloud className="h-4 w-4 text-emerald-300" />
                  2. Direct Firebase Cloud Hub
                </h2>
                <span className="rounded border border-emerald-300/35 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                  Serverless · Works if Render Sleeps
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                Use Option 1 on the left for the easiest 2-click setup. Use this option only if you want your other two apps to sync straight to Firestore even while FocusPair&apos;s Render server is asleep (sign in with your same Google email in all 3 apps to skip collaborator emails).
              </p>
            </div>

            {firebaseEmail ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-300/30 bg-emerald-400/[0.08] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-emerald-100">
                      Google Cloud Active: <strong className="text-white">{firebaseEmail}</strong>
                    </p>
                    <span className="rounded border border-emerald-300/35 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-100">
                      {goals.length} goal(s) synced
                    </span>
                  </div>
                  {sharedHubId && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-emerald-300/25 bg-[#040814]/85 px-3 py-1.5">
                      <span className="truncate font-mono text-[11px] text-emerald-200">
                        Hub ID: {sharedHubId}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyToClipboard('hubId', sharedHubId, 'Shared Hub ID copied!')
                        }
                        className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-emerald-200 hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedId === 'hubId' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                    <span className="font-mono text-[10px] text-slate-400">
                      DB: {FIREBASE_PUBLIC_CONFIG.firestoreDatabaseId.slice(0, 26)}...
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void copyToClipboard(
                          'fbConfig',
                          firebaseConfigJson,
                          'Copied Firebase project config JSON!'
                        )
                      }
                      className="flex cursor-pointer items-center gap-1 rounded border border-cyan-300/30 bg-cyan-400/10 px-2 py-0.5 text-[11px] font-medium text-cyan-100 hover:bg-cyan-400/20"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedId === 'fbConfig' ? 'Copied Config' : 'Copy Firebase Config'}
                    </button>
                  </div>
                </div>

                {/* Collaborator Email Allowlist (Optional — only if using a 2nd Google email) */}
                <details
                  open={(connectedApps.collaboratorEmails ?? []).length > 0}
                  className="rounded-xl border border-cyan-200/12 bg-[#04111b]/65 p-3.5"
                >
                  <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-cyan-100 select-none">
                    <Users className="h-3.5 w-3.5 text-cyan-300" />
                    Optional: Add a 2nd Google Email (Collaborator)
                  </summary>
                  <div className="mt-2.5 space-y-2.5">
                    <p className="text-[11px] text-slate-400">
                      Only needed if you sign in with a <em>different</em> Google email on your Study Website. If you use the same Google login across all apps, skip this!
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="email"
                        value={collaboratorInput}
                        onChange={(e) => setCollaboratorInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCollaborator();
                          }
                        }}
                        placeholder="second-account@gmail.com"
                        className="bio-input min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={handleAddCollaborator}
                        className="bio-btn-primary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold"
                      >
                        Add Email
                      </button>
                    </div>

                    {(connectedApps.collaboratorEmails ?? []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {connectedApps.collaboratorEmails.map((email) => (
                          <span
                            key={email}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-2.5 py-1 text-[11px] text-cyan-100"
                          >
                            {email}
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateConnectedApps((prev) => ({
                                  ...prev,
                                  collaboratorEmails: (prev.collaboratorEmails ?? []).filter(
                                    (e) => e !== email
                                  ),
                                  updatedAt: Date.now(),
                                }))
                              }
                              aria-label={`Remove collaborator ${email}`}
                              className="cursor-pointer text-slate-300 hover:text-rose-200"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </details>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-300/30 bg-emerald-400/[0.08] p-4">
                <p className="text-xs leading-relaxed text-emerald-100">
                  Connect your Google account (<strong>bintabufahad@outlook.com</strong> or your Google login) to activate your permanent real-time Firebase Shared Hub.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleQuickFirebaseConnect()}
                    className="bio-btn-primary cursor-pointer rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    {busyAction ? 'Connecting Google...' : 'Connect with Google Now'}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAccountModal}
                    className="cursor-pointer rounded-lg border border-cyan-200/25 bg-slate-950/60 px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-300/45"
                  >
                    Account Settings
                  </button>
                </div>
              </div>
            )}

            {/* Quick Setup Note for Other App Domains */}
            <div className="rounded-xl border border-cyan-200/12 bg-[#04111b]/55 p-3 text-[11px] leading-relaxed text-slate-400">
              <p className="font-semibold text-slate-200">
                Quick Note for Your Other Apps:
              </p>
              <p className="mt-1">
                If your Quran Mushaf or Study Website shows an &ldquo;unauthorized domain&rdquo; message on Google Sign-In, add that app&apos;s domain once under{' '}
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_PUBLIC_CONFIG.projectId}/authentication/settings`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline hover:text-cyan-200"
                >
                  Firebase Auth Authorized Domains
                </a>
                .
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2 border-t border-cyan-200/[0.1] pt-4">
            <p className="text-[11px] font-medium text-emerald-200/90">
              1-Click Firebase Prompts — Paste into Your Other AI Studio App Chats:
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!sharedHubId}
                onClick={() =>
                  void copyToClipboard(
                    'fbPromptMushaf',
                    firebaseMushafPrompt,
                    'Copied Firebase prompt for Quran Mushaf!'
                  )
                }
                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-emerald-300/35 bg-emerald-400/15 px-3 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {copiedId === 'fbPromptMushaf' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied Mushaf (Firebase)
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Quran Mushaf (Firebase)
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!sharedHubId}
                onClick={() =>
                  void copyToClipboard(
                    'fbPromptStudy',
                    firebaseStudyWebsitePrompt,
                    'Copied Firebase + AI prompt for Study Website!'
                  )
                }
                className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-amber-300/35 bg-amber-400/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-400/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {copiedId === 'fbPromptStudy' ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied Study (Firebase + AI)
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Study Website (Firebase + AI)
                  </>
                )}
              </button>
            </div>
            {!sharedHubId && (
              <p className="text-[11px] text-amber-200/80">
                Click &ldquo;Connect with Google Now&rdquo; above first to unlock your Hub ID and Firebase setup prompts.
              </p>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
