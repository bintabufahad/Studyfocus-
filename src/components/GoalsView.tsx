import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BellRing,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CornerDownRight,
  Download,
  Edit3,
  GripVertical,
  History,
  Layers,
  Link2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Share2,
  Sparkles,
  Sun,
  Target,
  Trash2,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ConnectedAppSource,
  DailyPlanRecord,
  GoalCadence,
  GoalCarryoverItem,
  GoalEffortLevel,
  GoalPlan,
  GoalScopePlan,
  GoalStep,
  GoalTaskEntry,
  GoalUnit,
  PriorityDeadline,
  StudySessionCard,
} from '../types';
import {
  ACTIVE_APP_SOURCES,
  APP_SOURCE_META,
  buildConnectedTimelineDigest,
  EFFORT_LEVEL_META,
} from '../utils/connectedAppsSummary';
import {
  addDaysToDateKey,
  formatIsoWithWeekday,
  resolveStepDateIso,
} from '../utils/goalRewards';
import { playCueSound } from '../utils/soundCues';
import {
  hydrateDailyPlanWithGoalsAndSchedule,
  resolveMatchingStepIndexForDate,
  toLocalDateKey,
} from '../utils/profileStorage';
import {
  computeDueTimestampForDeadline,
  formatPriorityDeadline,
  isPriorityOverdue,
  PriorityDeadlinePicker,
} from './PriorityDeadlinePicker';

interface GoalsViewProps {
  profileName: string;
  goals: GoalPlan[];
  activeDailyPlan: DailyPlanRecord;
  dailyHistory: DailyPlanRecord[];
  scheduledDailyPlans: Record<string, DailyPlanRecord>;
  initialSelectedGoalId?: string | null;
  onUpdateGoals: (updater: (prev: GoalPlan[]) => GoalPlan[]) => void;
  onUpdateDailyPlan: (updater: (prev: DailyPlanRecord) => DailyPlanRecord) => void;
  onUpdateDailyHistory: (updater: (prev: DailyPlanRecord[]) => DailyPlanRecord[]) => void;
  onUpdateScheduledDailyPlans: (
    updater: (prev: Record<string, DailyPlanRecord>) => Record<string, DailyPlanRecord>
  ) => void;
  onOpenPrintablesTab?: () => void;
  onOpenConnectedTab?: () => void;
}

const ACCENT_OPTIONS: Array<{
  key: StudySessionCard['accent'];
  swatch: string;
  dot: string;
  label: string;
}> = [
  {
    key: 'sky',
    swatch: 'bg-cyan-200/95 shadow-[0_0_8px_rgba(165,243,252,0.7)]',
    dot: 'bg-cyan-300 shadow-[0_0_8px_rgba(56,189,248,0.75)]',
    label: 'Cyan',
  },
  {
    key: 'emerald',
    swatch: 'bg-emerald-100/90 shadow-[0_0_8px_rgba(167,243,208,0.65)]',
    dot: 'bg-teal-300 shadow-[0_0_8px_rgba(45,212,191,0.75)]',
    label: 'Seafoam',
  },
  {
    key: 'amber',
    swatch: 'bg-amber-200/95 shadow-[0_0_8px_rgba(253,230,138,0.65)]',
    dot: 'bg-amber-300 shadow-[0_0_8px_rgba(251,191,36,0.75)]',
    label: 'Gold',
  },
  {
    key: 'rose',
    swatch: 'bg-slate-300/85 shadow-[0_0_8px_rgba(226,232,240,0.55)]',
    dot: 'bg-sky-300 shadow-[0_0_8px_rgba(125,211,252,0.75)]',
    label: 'Starlight',
  },
];

function makeId(prefix = 'g'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeEmptyEntry(kind: 'priority' | 'todo'): GoalTaskEntry {
  return {
    id: makeId(kind === 'priority' ? 'pri' : 'todo'),
    kind,
    text: '',
    status: 'empty',
  };
}

function toInputDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function addMonthsToMonthKey(monthKey: string, deltaMonths: number): string {
  const [yRaw, mRaw] = monthKey.split('-');
  const y = Number.parseInt(yRaw, 10) || new Date().getFullYear();
  const m = Number.parseInt(mRaw, 10) || 1;
  const d = new Date(y, m - 1 + deltaMonths, 1);
  return toMonthKey(d);
}

function formatMonthLabel(monthKey: string): string {
  const [yRaw, mRaw] = monthKey.split('-');
  const y = Number.parseInt(yRaw, 10);
  const m = Number.parseInt(mRaw, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return monthKey;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

function buildCalendarMonthBreakdown(
  startMonth: string,
  endMonth: string
): {
  months: Array<{ monthKey: string; label: string; days: number }>;
  totalDays: number;
} {
  const [sy, sm] = startMonth.split('-').map((n) => Number.parseInt(n, 10));
  const [ey, em] = endMonth.split('-').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(sy) || !Number.isFinite(sm) || !Number.isFinite(ey) || !Number.isFinite(em)) {
    const now = new Date();
    const mk = toMonthKey(now);
    const days = getDaysInMonth(now.getFullYear(), now.getMonth() + 1);
    return {
      months: [{ monthKey: mk, label: formatMonthLabel(mk), days }],
      totalDays: days,
    };
  }

  const startIdx = sy * 12 + (sm - 1);
  const endIdx = Math.max(startIdx, Math.min(startIdx + 11, ey * 12 + (em - 1)));
  const months: Array<{ monthKey: string; label: string; days: number }> = [];
  let totalDays = 0;

  for (let idx = startIdx; idx <= endIdx; idx++) {
    const y = Math.floor(idx / 12);
    const m = (idx % 12) + 1;
    const mk = `${y}-${String(m).padStart(2, '0')}`;
    const days = getDaysInMonth(y, m);
    totalDays += days;
    months.push({ monthKey: mk, label: formatMonthLabel(mk), days });
  }

  return { months, totalDays };
}

function addDaysToIso(iso: string, offset: number): string {
  const base = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(base.getTime())) return iso;
  base.setDate(base.getDate() + offset);
  return toInputDateString(base);
}

function formatShortDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatFullDateHeading(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

function daysBetweenInclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 1;
  const diff = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return Math.max(1, Math.min(366, diff));
}

function daysBetweenExclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 28;
  return Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24));
}

function createFreshStep(
  stepNumber: number,
  options?: { dateLabel?: string; monthKey?: string }
): GoalStep {
  return {
    stepNumber,
    dateLabel: options?.dateLabel,
    monthKey: options?.monthKey,
    priorities: [makeEmptyEntry('priority')],
    todos: [makeEmptyEntry('todo'), makeEmptyEntry('todo'), makeEmptyEntry('todo')],
    taskText: '',
    status: 'empty',
    carryovers: [],
  };
}

function buildMonthSteps(startMonth: string, endMonth: string): GoalStep[] {
  const { months } = buildCalendarMonthBreakdown(startMonth, endMonth);
  const steps: GoalStep[] = [];
  let runningNum = 1;

  for (const m of months) {
    const [y, mon] = m.monthKey.split('-').map((n) => Number.parseInt(n, 10));
    for (let day = 1; day <= m.days; day++) {
      const dateLabel = `${y}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      steps.push(
        createFreshStep(runningNum, {
          dateLabel,
          monthKey: m.monthKey,
        })
      );
      runningNum += 1;
    }
  }

  return steps;
}

function buildGoalSteps(
  count: number,
  cadence: Exclude<GoalCadence, 'daily'>,
  startDate: string,
  monthRange?: { startMonth: string; endMonth: string; useExactDays: boolean },
  assignWeekDates = false
): GoalStep[] {
  if (cadence === 'month' && monthRange && !monthRange.useExactDays) {
    return buildMonthSteps(monthRange.startMonth, monthRange.endMonth);
  }

  const safeCount = Math.max(1, Math.min(366, Math.round(count)));
  return Array.from({ length: safeCount }, (_, idx) => {
    const stepNum = idx + 1;
    const dateLabel =
      cadence === 'custom' ||
      (cadence === 'month' && monthRange?.useExactDays) ||
      (cadence === 'week' && assignWeekDates)
        ? addDaysToIso(startDate, idx)
        : undefined;
    const monthKey = dateLabel ? dateLabel.slice(0, 7) : undefined;
    return createFreshStep(stepNum, { dateLabel, monthKey });
  });
}

function computeChallengeDayProgress(
  goal: GoalPlan,
  todayIso: string
): {
  currentStepNumber: number;
  totalSteps: number;
  remainingSteps: number;
  label: string;
} {
  const total = Math.max(1, goal.steps.length);

  // Check if today matches a specific dateLabel on any step
  const datedIdx = goal.steps.findIndex((s) => s.dateLabel === todayIso);
  if (datedIdx !== -1) {
    const num = datedIdx + 1;
    return {
      currentStepNumber: num,
      totalSteps: total,
      remainingSteps: Math.max(0, total - num),
      label: `Day ${num} of ${total}`,
    };
  }

  // Otherwise calculate days since challenge creation/startDate
  const anchorIso = goal.startDate || toLocalDateKey(goal.createdAt);
  const diffDays = daysBetweenExclusive(anchorIso, todayIso);
  const currentNum =
    goal.unit === 'weeks'
      ? Math.max(1, Math.min(total, Math.floor(Math.max(0, diffDays) / 7) + 1))
      : Math.max(1, Math.min(total, Math.max(0, diffDays) + 1));

  const unitWord = goal.unit === 'weeks' ? 'Week' : 'Day';
  return {
    currentStepNumber: currentNum,
    totalSteps: total,
    remainingSteps: Math.max(0, total - currentNum),
    label: `${unitWord} ${currentNum} of ${total}`,
  };
}

interface StarterGoalPreset {
  id: string;
  label: string;
  subtitle: string;
  title: string;
  cadence: Exclude<GoalCadence, 'daily'>;
  unit: GoalUnit;
  accent: StudySessionCard['accent'];
  appSource: ConnectedAppSource;
  effortLevel: GoalEffortLevel;
  buildDayItems: () => Array<{ priority: string; todos: string[] }>;
}

const BAQARAH_SALAH_RANGES = [
  'Surah Al-Baqarah · vv. 1–20',
  'Surah Al-Baqarah · vv. 21–39',
  'Surah Al-Baqarah · vv. 40–61',
  'Surah Al-Baqarah · vv. 62–83',
  'Surah Al-Baqarah · vv. 84–105',
  'Surah Al-Baqarah · vv. 106–129',
  'Surah Al-Baqarah · vv. 130–152',
  'Surah Al-Baqarah · vv. 153–176',
  'Surah Al-Baqarah · vv. 177–196',
  'Surah Al-Baqarah · vv. 197–218',
  'Surah Al-Baqarah · vv. 219–237',
  'Surah Al-Baqarah · vv. 238–254',
  'Surah Al-Baqarah · vv. 255–271 (Ayat al-Kursi)',
  'Surah Al-Baqarah · vv. 272–286 (Last 2 Ayahs)',
];

const STARTER_GOAL_PRESETS: StarterGoalPreset[] = [
  {
    id: 'exercise-7d',
    label: 'Daily Exercise (7 Days)',
    subtitle: '20–25m daily workout + water & stretch',
    title: 'Daily Exercise — 7 Days',
    cadence: 'week',
    unit: 'days',
    accent: 'sky',
    appSource: 'focuspair',
    effortLevel: 'moderate',
    buildDayItems: () => [
      { priority: '20m Exercise (Warm-up + Brisk Walk)', todos: ['Drink 2 glasses of water', '5m cool-down stretch'] },
      { priority: '20m Exercise (Core & Posture)', todos: ['Drink 2 glasses of water', '5m light mobility'] },
      { priority: '25m Exercise (Cardio / Walk)', todos: ['Drink 2 glasses of water', 'Log effort after session'] },
      { priority: '20m Exercise (Light Strength)', todos: ['Drink 2 glasses of water', '5m breathing & stretch'] },
      { priority: '25m Exercise (Full Body Routine)', todos: ['Drink 2 glasses of water', '5m cool-down stretch'] },
      { priority: '20m Exercise (Active Walk)', todos: ['Drink 2 glasses of water', 'Shoulder & back stretch'] },
      { priority: '25m Exercise (Week Wrap-up Workout)', todos: ['Review week progress', '5m recovery stretch'] },
    ],
  },
  {
    id: 'baqarah-salah-14d',
    label: 'Surah Baqarah in Salah (14 Parts)',
    subtitle: 'Complete all 286 ayahs divided into Salah-sized parts',
    title: 'Surah Al-Baqarah in Salah',
    cadence: 'custom',
    unit: 'days',
    accent: 'emerald',
    appSource: 'quran_mushaf',
    effortLevel: 'moderate',
    buildDayItems: () =>
      BAQARAH_SALAH_RANGES.map((range) => ({
        priority: range,
        todos: [
          'Read first half in Sunnah / Duha rak’ahs',
          'Read second half in Maghrib / Isha / Qiyam',
        ],
      })),
  },
  {
    id: 'study-30d',
    label: '30-Day Study & Recall Sprint',
    subtitle: 'Focused daily topic block + recall review',
    title: '30-Day Study & Revision Sprint',
    cadence: 'month',
    unit: 'days',
    accent: 'amber',
    appSource: 'study_site',
    effortLevel: 'moderate',
    buildDayItems: () =>
      Array.from({ length: 30 }, (_, idx) => ({
        priority: `Day ${idx + 1} Core Study Block (45m)`,
        todos: ['Write short summary notes', '5m active recall check'],
      })),
  },
];

interface SharedGoalPayload {
  v: 1;
  title: string;
  cadence: GoalCadence;
  unit: GoalUnit;
  accent: StudySessionCard['accent'];
  appSource?: ConnectedAppSource;
  effortLevel?: GoalEffortLevel;
  steps: Array<{
    priorities: string[];
    todos: string[];
  }>;
}

function encodeShareableGoalCode(goal: GoalPlan): string {
  const payload: SharedGoalPayload = {
    v: 1,
    title: goal.title,
    cadence: goal.cadence,
    unit: goal.unit,
    accent: goal.accent,
    appSource: goal.appSource,
    effortLevel: goal.effortLevel,
    steps: goal.steps.slice(0, 90).map((s) => ({
      priorities: (s.priorities ?? []).map((p) => p.text.trim()).filter(Boolean),
      todos: (s.todos ?? []).map((t) => t.text.trim()).filter(Boolean),
    })),
  };
  const json = JSON.stringify(payload);
  const b64 = window.btoa(unescape(encodeURIComponent(json)));
  return `FOCUSPAIR-GOAL:${b64}`;
}

function decodeShareableGoalCode(raw: string, todayIso: string): GoalPlan | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const encoded = trimmed.startsWith('FOCUSPAIR-GOAL:')
    ? trimmed.slice('FOCUSPAIR-GOAL:'.length).trim()
    : trimmed;
  try {
    const json = decodeURIComponent(escape(window.atob(encoded)));
    const parsed = JSON.parse(json) as Partial<SharedGoalPayload>;
    if (!parsed || typeof parsed.title !== 'string' || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
      return null;
    }
    const now = Date.now();
    const safeSteps: GoalStep[] = parsed.steps.slice(0, 90).map((rawStep, idx) => {
      const dateLabel = addDaysToDateKey(todayIso, idx);
      const priTexts = Array.isArray(rawStep.priorities) ? rawStep.priorities.filter(Boolean) : [];
      const todoTexts = Array.isArray(rawStep.todos) ? rawStep.todos.filter(Boolean) : [];
      const priorities: GoalTaskEntry[] =
        priTexts.length > 0
          ? priTexts.map((text) => ({
              id: makeId('pri'),
              kind: 'priority',
              text: String(text),
              status: 'pending',
            }))
          : [makeEmptyEntry('priority')];
      const todos: GoalTaskEntry[] = todoTexts.map((text) => ({
        id: makeId('todo'),
        kind: 'todo',
        text: String(text),
        status: 'pending',
      }));
      while (todos.length < 3) todos.push(makeEmptyEntry('todo'));
      return {
        stepNumber: idx + 1,
        dateLabel,
        monthKey: dateLabel.slice(0, 7),
        priorities,
        todos,
        taskText: priorities[0]?.text ?? '',
        status: 'pending',
        carryovers: [],
      };
    });

    const cadence: GoalCadence =
      parsed.cadence === 'week' || parsed.cadence === 'month' || parsed.cadence === 'custom'
        ? parsed.cadence
        : 'custom';
    const unit: GoalUnit = parsed.unit === 'weeks' ? 'weeks' : 'days';
    return {
      id: makeId('goal'),
      title: parsed.title.trim() || 'Shared Friend Goal',
      cadence,
      unit,
      totalSteps: safeSteps.length,
      startDate: todayIso,
      endDate: safeSteps[safeSteps.length - 1]?.dateLabel ?? todayIso,
      accent: parsed.accent ?? 'sky',
      appSource: parsed.appSource ?? 'focuspair',
      effortLevel: parsed.effortLevel ?? 'moderate',
      steps: safeSteps,
      trailingCarryovers: [],
      createdAt: now,
      updatedAt: now,
    };
  } catch {
    return null;
  }
}

/* ============================================================================
 * Shared Priorities (3 Default + Infinite + Deadlines) & Separate To-Do Editor
 * ============================================================================ */

interface TaskEntriesEditorProps {
  scopeKey: string;
  priorities: GoalTaskEntry[];
  todos: GoalTaskEntry[];
  minPriorities: number;
  minTodos: number;
  isToday: boolean;
  referenceDateKey?: string;
  nowMs: number;
  allowTomorrowPush: boolean;
  onSaveEntry: (
    kind: 'priority' | 'todo',
    entryId: string,
    text: string,
    deadline?: PriorityDeadline
  ) => void;
  onDeleteEntry: (kind: 'priority' | 'todo', entryId: string) => void;
  onAddSlot: (kind: 'priority' | 'todo') => void;
  onTickEntry: (kind: 'priority' | 'todo', entryId: string) => void;
  onMissEntry: (kind: 'priority' | 'todo', entryId: string) => void;
  onRestoreEntry: (kind: 'priority' | 'todo', entryId: string) => void;
  onReschedulePriority: (entryId: string, nextDeadline: PriorityDeadline) => void;
  onMoveEntryToDate?: (entry: GoalTaskEntry, targetDateKey: string) => void;
  onCopyEntryToDates?: (entry: GoalTaskEntry, targetDateKeys: string[]) => void;
  missTooltip: string;
}

function TaskEntriesEditor({
  scopeKey,
  priorities,
  todos,
  minPriorities,
  minTodos,
  isToday,
  referenceDateKey,
  nowMs,
  allowTomorrowPush,
  onSaveEntry,
  onDeleteEntry,
  onAddSlot,
  onTickEntry,
  onMissEntry,
  onRestoreEntry,
  onReschedulePriority,
  onMoveEntryToDate,
  onCopyEntryToDates,
  missTooltip,
}: TaskEntriesEditorProps) {
  const baseDateKey =
    referenceDateKey && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateKey)
      ? referenceDateKey
      : toLocalDateKey(Date.now());
  const nextDayKey = addDaysToDateKey(baseDateKey, 1);

  const [draftTexts, setDraftTexts] = useState<Record<string, string>>({});
  const [draftDeadlines, setDraftDeadlines] = useState<Record<string, PriorityDeadline>>({});
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const [reschedulePickerId, setReschedulePickerId] = useState<string | null>(null);
  const [rescheduleDraftDeadline, setRescheduleDraftDeadline] = useState<PriorityDeadline>({
    mode: 'clock',
    clockTime: '17:00',
  });
  const [movePickerId, setMovePickerId] = useState<string | null>(null);
  const [moveCustomDate, setMoveCustomDate] = useState<string>(nextDayKey);
  const [copyPickerId, setCopyPickerId] = useState<string | null>(null);
  const [copySelectedDates, setCopySelectedDates] = useState<string[]>([]);
  const [copyCustomDate, setCopyCustomDate] = useState<string>(nextDayKey);

  const renderEntryRow = (entry: GoalTaskEntry, index: number) => {
    const fullKey = `${scopeKey}:${entry.id}`;
    const isSaved = Boolean(entry.text.trim());
    const isEditing = Boolean(editingIds[fullKey]) || !isSaved;
    const draftText = draftTexts[fullKey] ?? entry.text;
    const draftDeadline: PriorityDeadline =
      draftDeadlines[fullKey] ?? entry.deadline ?? { mode: 'none' };

    const isDone = entry.status === 'done';
    const isMissed = entry.status === 'missed';
    const isPriority = entry.kind === 'priority';
    const overdue = isPriority && isPriorityOverdue(entry, nowMs, isToday);
    const deadlineText = isPriority ? formatPriorityDeadline(entry.deadline) : null;
    const showingReschedulePicker = reschedulePickerId === entry.id;

    return (
      <div
        key={entry.id}
        className={`rounded-xl border px-3.5 py-2.5 transition-all ${
          isDone
            ? 'border-cyan-300/35 bg-cyan-400/10'
            : isMissed
              ? 'border-amber-300/30 bg-amber-400/[0.06] opacity-75'
              : overdue
                ? 'border-amber-300/60 bg-amber-400/12'
                : 'border-cyan-200/14 bg-[#04111b]/65'
        }`}
      >
        {isEditing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draftText.trim()) return;
              const normalizedDeadline = isPriority
                ? computeDueTimestampForDeadline(draftDeadline, referenceDateKey)
                : undefined;
              onSaveEntry(entry.kind, entry.id, draftText.trim(), normalizedDeadline);
              setEditingIds((prev) => {
                const next = { ...prev };
                delete next[fullKey];
                return next;
              });
              setDraftTexts((prev) => {
                const next = { ...prev };
                delete next[fullKey];
                return next;
              });
              setDraftDeadlines((prev) => {
                const next = { ...prev };
                delete next[fullKey];
                return next;
              });
            }}
            className="space-y-2.5"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-cyan-400/12 text-[11px] font-semibold text-cyan-200">
                {index + 1}
              </span>
              <input
                type="text"
                value={draftText}
                onChange={(e) =>
                  setDraftTexts((prev) => ({ ...prev, [fullKey]: e.target.value }))
                }
                placeholder={
                  isPriority
                    ? `Priority #${index + 1} — type & click Save...`
                    : `To-do item #${index + 1} — type & click Save...`
                }
                aria-label={isPriority ? `Priority ${index + 1}` : `To-Do ${index + 1}`}
                className="min-w-[160px] flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="submit"
                  disabled={!draftText.trim()}
                  className="bio-btn-primary flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save
                </button>

                {isSaved && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingIds((prev) => {
                        const next = { ...prev };
                        delete next[fullKey];
                        return next;
                      });
                    }}
                    className="h-8 cursor-pointer rounded-lg border border-slate-500/30 px-2.5 text-xs text-slate-300 hover:bg-slate-800/70"
                  >
                    Cancel
                  </button>
                )}

                {((isPriority && priorities.length > minPriorities) ||
                  (!isPriority && todos.length > minTodos)) && (
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.kind, entry.id)}
                    title="Remove empty slot"
                    aria-label="Remove slot"
                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Deadline selector ONLY on Priorities */}
            {isPriority && (
              <div className="pl-8">
                <PriorityDeadlinePicker
                  value={draftDeadline}
                  onChange={(nextDeadline) =>
                    setDraftDeadlines((prev) => ({ ...prev, [fullKey]: nextDeadline }))
                  }
                />
              </div>
            )}
          </form>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  className={`font-mono-tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold ${
                    isDone
                      ? 'bg-cyan-400/25 text-cyan-100'
                      : isMissed
                        ? 'bg-amber-400/20 text-amber-200'
                        : 'bg-cyan-400/12 text-cyan-200'
                  }`}
                >
                  {index + 1}
                </span>

                <div className="min-w-0 flex-1">
                  <p
                    className={`truncate text-sm font-medium ${
                      isDone
                        ? 'text-cyan-100/75 line-through decoration-cyan-300/70'
                        : isMissed
                          ? 'text-amber-100/65 line-through decoration-amber-400/60'
                          : 'text-slate-100'
                    }`}
                  >
                    {entry.text}
                  </p>

                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px]">
                    {deadlineText && (
                      <span
                        className={`flex items-center gap-1 ${
                          overdue ? 'font-semibold text-amber-200' : 'text-cyan-200/80'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {deadlineText}
                      </span>
                    )}
                    {isDone && (
                      <span className="font-medium text-cyan-300">Completed</span>
                    )}
                    {isMissed && (
                      <span className="font-medium text-amber-300/90">
                        {allowTomorrowPush
                          ? 'Not completed · Saved in history for tomorrow'
                          : 'Missed — moved to catch-up'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Saved Entry Action Buttons */}
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {isMissed ? (
                  <>
                    {isPriority && (
                      <button
                        type="button"
                        onClick={() => {
                          setReschedulePickerId((cur) => (cur === entry.id ? null : entry.id));
                          setRescheduleDraftDeadline(
                            entry.deadline ?? { mode: 'clock', clockTime: '17:00' }
                          );
                        }}
                        className="flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-cyan-300/35 bg-cyan-400/12 px-2.5 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Pick New Time
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReschedulePickerId((cur) => (cur === entry.id ? null : cur));
                        onRestoreEntry(entry.kind, entry.id);
                      }}
                      className="flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-amber-300/30 bg-amber-400/10 px-2.5 text-xs font-medium text-amber-200 hover:bg-amber-400/20"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore
                    </button>
                  </>
                ) : (
                  <>
                    {!isDone && (
                      <>
                        {onMoveEntryToDate && (
                          <>
                            <button
                              type="button"
                              onClick={() => onMoveEntryToDate(entry, nextDayKey)}
                              title={`Move to next day (${formatShortDate(nextDayKey) ?? nextDayKey})`}
                              aria-label="Move to next day"
                              className="flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-cyan-300/25 bg-cyan-400/[0.07] px-2 text-[11px] font-medium text-cyan-100 hover:border-cyan-300/55 hover:bg-cyan-400/18"
                            >
                              <ArrowRight className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">Next Day</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMovePickerId((cur) => (cur === entry.id ? null : entry.id));
                                setMoveCustomDate(nextDayKey);
                                setCopyPickerId(null);
                              }}
                              title="Move to custom date"
                              aria-label="Move to custom date"
                              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                                movePickerId === entry.id
                                  ? 'border-cyan-300/60 bg-cyan-400/20 text-cyan-100'
                                  : 'border-cyan-200/15 bg-slate-900/50 text-slate-300 hover:border-cyan-300/45 hover:text-cyan-100'
                              }`}
                            >
                              <Calendar className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {onCopyEntryToDates && (
                          <button
                            type="button"
                            onClick={() => {
                              setCopyPickerId((cur) => (cur === entry.id ? null : entry.id));
                              setCopySelectedDates([
                                addDaysToDateKey(baseDateKey, 1),
                                addDaysToDateKey(baseDateKey, 2),
                                addDaysToDateKey(baseDateKey, 3),
                              ]);
                              setCopyCustomDate(nextDayKey);
                              setMovePickerId(null);
                            }}
                            title="Copy to multiple selected dates"
                            aria-label="Copy to multiple dates"
                            className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                              copyPickerId === entry.id
                                ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                                : 'border-cyan-200/15 bg-slate-900/50 text-slate-300 hover:border-amber-300/45 hover:text-amber-100'
                            }`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setDraftTexts((prev) => ({ ...prev, [fullKey]: entry.text }));
                            setDraftDeadlines((prev) => ({
                              ...prev,
                              [fullKey]: entry.deadline ?? { mode: 'none' },
                            }));
                            setEditingIds((prev) => ({ ...prev, [fullKey]: true }));
                          }}
                          title="Edit"
                          aria-label="Edit task"
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-cyan-200/15 bg-slate-900/50 text-slate-300 hover:border-cyan-300/45 hover:text-cyan-100"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteEntry(entry.kind, entry.id)}
                          title="Delete task"
                          aria-label="Delete task"
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => onTickEntry(entry.kind, entry.id)}
                      aria-label={isDone ? 'Undo complete' : 'Mark complete'}
                      title={isDone ? 'Completed (click to undo)' : 'Mark complete'}
                      className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-all ${
                        isDone
                          ? 'border-cyan-300/70 bg-cyan-400/25 text-cyan-100 shadow-[0_0_14px_rgba(78,235,255,0.28)]'
                          : 'border-cyan-200/20 bg-cyan-400/[0.08] text-cyan-200 hover:border-cyan-300/60 hover:bg-cyan-400/20'
                      }`}
                    >
                      <Check className="h-4 w-4" />
                    </button>

                    {!isDone && (
                      <button
                        type="button"
                        onClick={() => onMissEntry(entry.kind, entry.id)}
                        aria-label="Mark not completed and save to history"
                        title={missTooltip}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-rose-300/25 bg-rose-500/[0.08] text-rose-200 transition-all hover:border-amber-300/55 hover:bg-amber-400/15 hover:text-amber-100"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Deadline Reached Prompt (Yes / No — No immediately cuts out & saves to history) */}
            {overdue && !isDone && !isMissed && (
              <div className="ml-8 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/35 bg-amber-400/10 px-3 py-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-amber-100">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  Past {deadlineText?.replace(/^By /, '') ?? 'target time'} — completed?
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onTickEntry(entry.kind, entry.id)}
                    className="flex cursor-pointer items-center gap-1 rounded-md border border-cyan-300/50 bg-cyan-400/20 px-2.5 py-1 font-semibold text-cyan-100 hover:bg-cyan-400/30"
                  >
                    <Check className="h-3 w-3" /> Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => onMissEntry(entry.kind, entry.id)}
                    className="flex cursor-pointer items-center gap-1 rounded-md border border-amber-300/40 bg-amber-400/15 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-400/25"
                  >
                    <X className="h-3 w-3" /> No
                  </button>
                </div>
              </div>
            )}

            {/* Move to Custom Date Popover */}
            {movePickerId === entry.id && onMoveEntryToDate && (
              <div className="ml-8 flex flex-wrap items-center gap-2 rounded-lg border border-cyan-300/30 bg-slate-950/80 p-2.5 text-xs">
                <span className="font-medium text-cyan-100">Move to date:</span>
                {[1, 2, 3].map((offset) => {
                  const target = addDaysToDateKey(baseDateKey, offset);
                  return (
                    <button
                      key={offset}
                      type="button"
                      onClick={() => {
                        onMoveEntryToDate(entry, target);
                        setMovePickerId(null);
                      }}
                      className="cursor-pointer rounded border border-cyan-300/30 bg-cyan-400/10 px-2 py-1 text-[11px] font-medium text-cyan-100 hover:bg-cyan-400/20"
                    >
                      {offset === 1 ? 'Next Day (+1d)' : `+${offset}d (${formatShortDate(target)})`}
                    </button>
                  );
                })}
                <input
                  type="date"
                  value={moveCustomDate}
                  onChange={(e) => setMoveCustomDate(e.target.value)}
                  className="bio-input h-7 rounded px-2 text-[11px] text-slate-100"
                />
                <button
                  type="button"
                  disabled={!/^\d{4}-\d{2}-\d{2}$/.test(moveCustomDate)}
                  onClick={() => {
                    onMoveEntryToDate(entry, moveCustomDate);
                    setMovePickerId(null);
                  }}
                  className="bio-btn-primary h-7 cursor-pointer rounded px-2.5 text-[11px] font-semibold disabled:opacity-40"
                >
                  Move
                </button>
                <button
                  type="button"
                  onClick={() => setMovePickerId(null)}
                  className="cursor-pointer px-1.5 text-[11px] text-slate-400 hover:text-slate-100"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Multi-Date Selective Copy Popover */}
            {copyPickerId === entry.id && onCopyEntryToDates && (
              <div className="ml-8 space-y-2 rounded-lg border border-amber-300/30 bg-slate-950/85 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-amber-100">
                    Copy &ldquo;{entry.text}&rdquo; to selected dates:
                  </span>
                  <div className="flex items-center gap-1">
                    {[3, 5, 7].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() =>
                          setCopySelectedDates(
                            Array.from({ length: days }, (_, idx) =>
                              addDaysToDateKey(baseDateKey, idx + 1)
                            )
                          )
                        }
                        className="cursor-pointer rounded border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-100 hover:bg-amber-400/20"
                      >
                        Next {days}d
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((offset) => {
                    const dk = addDaysToDateKey(baseDateKey, offset);
                    const picked = copySelectedDates.includes(dk);
                    return (
                      <button
                        key={dk}
                        type="button"
                        onClick={() =>
                          setCopySelectedDates((prev) =>
                            prev.includes(dk) ? prev.filter((d) => d !== dk) : [...prev, dk].sort()
                          )
                        }
                        className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                          picked
                            ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                            : 'border-cyan-200/15 bg-slate-900/60 text-slate-300 hover:text-white'
                        }`}
                      >
                        {formatIsoWithWeekday(dk)}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-cyan-200/[0.08] pt-2">
                  <input
                    type="date"
                    value={copyCustomDate}
                    onChange={(e) => setCopyCustomDate(e.target.value)}
                    className="bio-input h-7 rounded px-2 text-[11px] text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (/^\d{4}-\d{2}-\d{2}$/.test(copyCustomDate)) {
                        setCopySelectedDates((prev) =>
                          Array.from(new Set([...prev, copyCustomDate])).sort()
                        );
                      }
                    }}
                    className="h-7 cursor-pointer rounded border border-cyan-200/20 bg-cyan-400/10 px-2 text-[11px] text-cyan-100 hover:bg-cyan-400/20"
                  >
                    + Add Date
                  </button>

                  {copySelectedDates
                    .filter((d) => {
                      const diff =
                        Math.round(
                          (new Date(`${d}T00:00:00`).getTime() -
                            new Date(`${baseDateKey}T00:00:00`).getTime()) /
                            86400000
                        );
                      return diff < 1 || diff > 7;
                    })
                    .map((customD) => (
                      <button
                        key={customD}
                        type="button"
                        onClick={() =>
                          setCopySelectedDates((prev) => prev.filter((x) => x !== customD))
                        }
                        className="flex cursor-pointer items-center gap-1 rounded border border-amber-300/45 bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-100"
                      >
                        {formatShortDate(customD)} <X className="h-3 w-3" />
                      </button>
                    ))}

                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={copySelectedDates.length === 0}
                      onClick={() => {
                        onCopyEntryToDates(entry, copySelectedDates);
                        setCopyPickerId(null);
                      }}
                      className="bio-btn-primary h-7 cursor-pointer rounded px-3 text-[11px] font-semibold disabled:opacity-40"
                    >
                      Copy to {copySelectedDates.length}{' '}
                      {copySelectedDates.length === 1 ? 'Day' : 'Days'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCopyPickerId(null)}
                      className="cursor-pointer px-1.5 text-[11px] text-slate-400 hover:text-slate-100"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showingReschedulePicker && (
              <div className="ml-8 space-y-2 rounded-lg border border-cyan-300/30 bg-slate-950/75 p-2.5">
                <PriorityDeadlinePicker
                  value={rescheduleDraftDeadline}
                  onChange={setRescheduleDraftDeadline}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const computed =
                        computeDueTimestampForDeadline(
                          rescheduleDraftDeadline,
                          referenceDateKey
                        ) ?? { mode: 'none' };
                      onReschedulePriority(entry.id, computed);
                      setReschedulePickerId(null);
                    }}
                    className="bio-btn-primary cursor-pointer rounded-md px-3 py-1 text-xs font-semibold"
                  >
                    Save New Time
                  </button>
                  <button
                    type="button"
                    onClick={() => setReschedulePickerId(null)}
                    className="cursor-pointer rounded-md px-2.5 py-1 text-xs text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Section A: Priorities (3 default slots + infinite +, with Clock/Hours/Salah timer) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200/90">
            Priorities (with Time / Hours / Salah Target)
          </p>
          <button
            type="button"
            onClick={() => onAddSlot('priority')}
            className="flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-2.5 py-1 text-[11px] font-medium text-cyan-100 hover:border-cyan-300/45"
          >
            <Plus className="h-3 w-3" />
            Add Priority
          </button>
        </div>

        <div className="space-y-2">
          {priorities.map((p, idx) => renderEntryRow(p, idx))}
        </div>
      </div>

      {/* Section B: Separate To-Do List (Infinite +, NO timers) */}
      <div className="space-y-2 border-t border-cyan-200/[0.1] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            To-Do List
          </p>
          <button
            type="button"
            onClick={() => onAddSlot('todo')}
            className="flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-cyan-300/45"
          >
            <Plus className="h-3 w-3" />
            Add To-Do
          </button>
        </div>

        <div className="space-y-2">
          {todos.map((t, idx) => renderEntryRow(t, idx))}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * Main GoalsView
 * ============================================================================ */

export function GoalsView({
  profileName,
  goals,
  activeDailyPlan,
  dailyHistory,
  scheduledDailyPlans,
  initialSelectedGoalId,
  onUpdateGoals,
  onUpdateDailyPlan,
  onUpdateDailyHistory,
  onUpdateScheduledDailyPlans,
  onOpenPrintablesTab,
  onOpenConnectedTab,
}: GoalsViewProps) {
  const todayIso = toLocalDateKey(Date.now());
  const currentMonthKey = todayIso.slice(0, 7);

  // 'daily' = Today's Auto-Expiring Daily Plan; 'creator' = Build Challenge; or GoalPlan.id
  const [activeSelection, setActiveSelection] = useState<'daily' | 'creator' | string>(() =>
    initialSelectedGoalId && goals.some((g) => g.id === initialSelectedGoalId)
      ? initialSelectedGoalId
      : 'daily'
  );
  const lastAppliedJumpRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      initialSelectedGoalId &&
      initialSelectedGoalId !== lastAppliedJumpRef.current &&
      goals.some((g) => g.id === initialSelectedGoalId)
    ) {
      lastAppliedJumpRef.current = initialSelectedGoalId;
      setActiveSelection(initialSelectedGoalId);
    }
  }, [initialSelectedGoalId, goals]);

  const [showDailyHistory, setShowDailyHistory] = useState(false);
  const [showGoalImportDrawer, setShowGoalImportDrawer] = useState(false);
  const [showScheduledDays, setShowScheduledDays] = useState(false);
  const [selectedImportIds, setSelectedImportIds] = useState<Record<string, boolean>>({});
  const [showSplitter, setShowSplitter] = useState(false);
  const [showFriendJoinDrawer, setShowFriendJoinDrawer] = useState(false);
  const [friendGoalCodeInput, setFriendGoalCodeInput] = useState('');
  const [friendGoalError, setFriendGoalError] = useState<string | null>(null);
  const [sharedCodePreview, setSharedCodePreview] = useState<string | null>(null);

  // Live clock tick (every 30s) for Priority deadline checks
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Multi-day Challenge Builder State (NO default 7-day title!)
  const [goalTitle, setGoalTitle] = useState('');
  const [titleError, setTitleError] = useState(false);
  const [creatorCadence, setCreatorCadence] = useState<Exclude<GoalCadence, 'daily' | 'phase'>>('week');
  const [accent, setAccent] = useState<StudySessionCard['accent']>('sky');
  const [creatorAppSource, setCreatorAppSource] = useState<ConnectedAppSource>('focuspair');
  const [creatorEffortLevel, setCreatorEffortLevel] = useState<GoalEffortLevel>('moderate');

  // Custom Calendar (string-backed total days so user can erase, cut & type freely)
  const [startDate, setStartDate] = useState<string>(() => todayIso);
  const [endDate, setEndDate] = useState<string>(() => todayIso);
  const [customDaysInput, setCustomDaysInput] = useState<string>('1');

  // Week
  const [weekCountInput, setWeekCountInput] = useState<string>('1');
  const weekCount = useMemo(() => {
    const parsed = Number.parseInt(weekCountInput, 10);
    return Number.isFinite(parsed) ? Math.max(1, Math.min(52, parsed)) : 1;
  }, [weekCountInput]);
  const [weekTrackBy, setWeekTrackBy] = useState<'days' | 'weeks'>('days');

  // Month (Real Calendar Months + Optional Exact # of Days)
  const [monthUseExactDays, setMonthUseExactDays] = useState(false);
  const [monthStart, setMonthStart] = useState<string>(() => currentMonthKey);
  const [monthEnd, setMonthEnd] = useState<string>(() => currentMonthKey);
  const [monthExactDaysInput, setMonthExactDaysInput] = useState<string>('30');
  const monthExactDays = useMemo(() => {
    const parsed = Number.parseInt(monthExactDaysInput, 10);
    return Number.isFinite(parsed) ? Math.max(1, Math.min(365, parsed)) : 30;
  }, [monthExactDaysInput]);

  // Week / Month tab filters, Scope Master Plan, Drag-and-Drop & Expanded Bars
  const [selectedWeekTab, setSelectedWeekTab] = useState<'all' | number>('all');
  const [selectedMonthTab, setSelectedMonthTab] = useState<string>('all');
  const [showScopePlan, setShowScopePlan] = useState<boolean>(true);
  const [dragOverStep, setDragOverStep] = useState<number | null>(null);
  const [assignDayTargets, setAssignDayTargets] = useState<Record<string, number>>({});
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});

  // Smart Splitter
  const [splitTotalValue, setSplitTotalValue] = useState('');
  const [splitUnitLabel, setSplitUnitLabel] = useState('pages');

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const activeGoal = useMemo(() => {
    if (activeSelection === 'daily' || activeSelection === 'creator') {
      return null;
    }
    return goals.find((g) => g.id === activeSelection) ?? null;
  }, [activeSelection, goals]);

  const monthBreakdown = useMemo(
    () => buildCalendarMonthBreakdown(monthStart, monthEnd),
    [monthStart, monthEnd]
  );

  const showNotice = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3400);
  };

  const handleLaunchPresetGoal = (preset: StarterGoalPreset) => {
    const now = Date.now();
    const dayItems = preset.buildDayItems();
    const steps: GoalStep[] = dayItems.map((item, idx) => {
      const dateLabel = addDaysToDateKey(todayIso, idx);
      const priorities: GoalTaskEntry[] = [
        {
          id: makeId('pri'),
          kind: 'priority',
          text: item.priority,
          status: 'pending',
        },
      ];
      const todos: GoalTaskEntry[] = item.todos.map((t) => ({
        id: makeId('todo'),
        kind: 'todo',
        text: t,
        status: 'pending',
      }));
      while (todos.length < 3) todos.push(makeEmptyEntry('todo'));
      return {
        stepNumber: idx + 1,
        dateLabel,
        monthKey: dateLabel.slice(0, 7),
        priorities,
        todos,
        taskText: item.priority,
        status: 'pending',
        carryovers: [],
      };
    });

    const newGoal: GoalPlan = {
      id: makeId('goal'),
      title: preset.title,
      cadence: preset.cadence,
      unit: preset.unit,
      totalSteps: steps.length,
      startDate: todayIso,
      endDate: steps[steps.length - 1]?.dateLabel ?? todayIso,
      accent: preset.accent,
      appSource: preset.appSource,
      effortLevel: preset.effortLevel,
      steps,
      trailingCarryovers: [],
      createdAt: now,
      updatedAt: now,
    };

    onUpdateGoals((prev) => [newGoal, ...prev]);
    setActiveSelection(newGoal.id);
    setSelectedWeekTab('all');
    setSelectedMonthTab('all');
    setExpandedSteps({ [`${newGoal.id}:1`]: true });
    setSharedCodePreview(null);
    playCueSound('goal_tick');
    showNotice(`Started "${newGoal.title}" (${steps.length} days).`);
  };

  const handleJoinFriendGoal = (e: React.FormEvent) => {
    e.preventDefault();
    const decoded = decodeShareableGoalCode(friendGoalCodeInput, todayIso);
    if (!decoded) {
      setFriendGoalError('Please paste a valid FocusPair goal code starting with FOCUSPAIR-GOAL:.');
      return;
    }
    setFriendGoalError(null);
    onUpdateGoals((prev) => [decoded, ...prev]);
    setActiveSelection(decoded.id);
    setSelectedWeekTab('all');
    setSelectedMonthTab('all');
    setExpandedSteps({ [`${decoded.id}:1`]: true });
    setFriendGoalCodeInput('');
    setShowFriendJoinDrawer(false);
    setSharedCodePreview(null);
    playCueSound('goal_tick');
    showNotice(`Joined "${decoded.title}" starting Day 1 today!`);
  };

  const handleShareGoalWithFriend = async (goal: GoalPlan) => {
    const code = encodeShareableGoalCode(goal);
    setSharedCodePreview(code);
    try {
      await navigator.clipboard.writeText(code);
      showNotice(`Copied "${goal.title}" friend code — share it with your friend to start together!`);
    } catch {
      showNotice('Friend share code ready below — copy and send it to your friend.');
    }
  };

  // Unfinished tasks from Past Daily History
  const unfinishedImportPool = useMemo(() => {
    const list: Array<{
      historyDate: string;
      entry: GoalTaskEntry;
    }> = [];
    for (const day of dailyHistory) {
      for (const p of day.priorities) {
        if (p.text.trim() && (p.status === 'pending' || p.status === 'missed')) {
          list.push({ historyDate: day.dateKey, entry: p });
        }
      }
      for (const t of day.todos) {
        if (t.text.trim() && (t.status === 'pending' || t.status === 'missed')) {
          list.push({ historyDate: day.dateKey, entry: t });
        }
      }
    }
    return list;
  }, [dailyHistory]);

  const mostRecentImportDay = dailyHistory.find(
    (d) =>
      d.priorities.some((p) => p.text.trim() && (p.status === 'pending' || p.status === 'missed')) ||
      d.todos.some((t) => t.text.trim() && (t.status === 'pending' || t.status === 'missed'))
  );

  // ============================================================================
  // Daily Plan <-> Goals Live Auto-Sync Helpers
  // ============================================================================

  const syncedGoalIdSet = useMemo(
    () => new Set(activeDailyPlan.syncedGoalIds ?? []),
    [activeDailyPlan.syncedGoalIds]
  );
  const isAutoSyncOn = activeDailyPlan.autoSyncGoals !== false;

  const isStepSyncedWithPlan = (goal: GoalPlan, stepNumber: number, dateKey: string): boolean => {
    const idx = resolveMatchingStepIndexForDate(goal, dateKey);
    return idx !== -1 && goal.steps[idx]?.stepNumber === stepNumber;
  };

  const mirrorDailyMutationToSyncedGoals = (
    dateKey: string,
    op:
      | { type: 'upsert'; entry: GoalTaskEntry; prevText?: string }
      | { type: 'delete'; entry: GoalTaskEntry }
      | { type: 'status'; entry: GoalTaskEntry; status: 'pending' | 'done' | 'missed'; deadline?: PriorityDeadline }
  ) => {
    if (!isAutoSyncOn || syncedGoalIdSet.size === 0) return;

    onUpdateGoals((prevGoals) =>
      prevGoals.map((goal) => {
        if (!syncedGoalIdSet.has(goal.id)) return goal;
        const stepIdx = resolveMatchingStepIndexForDate(goal, dateKey);
        if (stepIdx === -1) return goal;

        const targetStep = goal.steps[stepIdx];
        const kind = op.entry.kind;
        const listKey = kind === 'priority' ? 'priorities' : 'todos';
        const minSlots = kind === 'priority' ? 1 : 3;
        const existingList = [...(targetStep[listKey] ?? [makeEmptyEntry(kind)])];
        const entrySyncKey = op.entry.syncKey;

        const matchIndex = existingList.findIndex((item) => {
          const generatedKey = `goal:${goal.id}:s${targetStep.stepNumber}:${kind === 'priority' ? 'pri' : 'todo'}:${item.id}`;
          if (entrySyncKey && (item.syncKey === entrySyncKey || generatedKey === entrySyncKey)) {
            return true;
          }
          if (op.type === 'upsert' && op.prevText && item.text.trim().toLowerCase() === op.prevText.trim().toLowerCase()) {
            return true;
          }
          return Boolean(op.entry.text.trim()) && item.text.trim().toLowerCase() === op.entry.text.trim().toLowerCase();
        });

        let nextList = existingList;
        if (op.type === 'delete') {
          if (matchIndex === -1) return goal;
          nextList = existingList.filter((_, idx) => idx !== matchIndex);
          while (nextList.length < minSlots) {
            nextList.push(makeEmptyEntry(kind));
          }
        } else if (op.type === 'status') {
          if (matchIndex === -1) return goal;
          nextList = existingList.map((item, idx) =>
            idx === matchIndex
              ? {
                  ...item,
                  status: op.status,
                  completedAt: op.status === 'done' ? Date.now() : undefined,
                  missedAt: op.status === 'missed' ? Date.now() : undefined,
                  ...(op.deadline !== undefined ? { deadline: op.deadline } : {}),
                  ...(entrySyncKey ? { syncKey: entrySyncKey } : {}),
                }
              : item
          );
        } else {
          // upsert
          const cleanText = op.entry.text.trim();
          if (!cleanText) return goal;
          if (matchIndex !== -1) {
            nextList = existingList.map((item, idx) =>
              idx === matchIndex
                ? {
                    ...item,
                    text: cleanText,
                    status: op.entry.status === 'empty' ? 'pending' : op.entry.status,
                    ...(kind === 'priority' ? { deadline: op.entry.deadline } : {}),
                    ...(entrySyncKey ? { syncKey: entrySyncKey } : {}),
                  }
                : item
            );
          } else {
            const newStepEntry: GoalTaskEntry = {
              id: makeId(kind === 'priority' ? 'pri' : 'todo'),
              kind,
              text: cleanText,
              status: op.entry.status === 'empty' ? 'pending' : op.entry.status,
              ...(kind === 'priority' && op.entry.deadline ? { deadline: op.entry.deadline } : {}),
              ...(entrySyncKey ? { syncKey: entrySyncKey } : {}),
            };
            const emptyIdx = nextList.findIndex((item) => !item.text.trim());
            if (emptyIdx !== -1) nextList[emptyIdx] = newStepEntry;
            else nextList.push(newStepEntry);
          }
        }

        const nextSteps = goal.steps.map((s, idx) =>
          idx === stepIdx ? { ...s, [listKey]: nextList } : s
        );
        return {
          ...goal,
          steps: nextSteps,
          updatedAt: Date.now(),
        };
      })
    );
  };

  const mirrorGoalStepMutationToDaily = (
    goal: GoalPlan,
    stepNumber: number,
    op:
      | { type: 'upsert'; entry: GoalTaskEntry; prevText?: string }
      | { type: 'delete'; entry: GoalTaskEntry }
      | { type: 'status'; entry: GoalTaskEntry; status: 'pending' | 'done' | 'missed'; deadline?: PriorityDeadline }
  ) => {
    if (!isAutoSyncOn || !syncedGoalIdSet.has(goal.id)) return;
    if (!isStepSyncedWithPlan(goal, stepNumber, activeDailyPlan.dateKey)) return;

    const kind = op.entry.kind;
    const listKey = kind === 'priority' ? 'priorities' : 'todos';
    const minSlots = kind === 'priority' ? 3 : 5;
    const stepSyncKey =
      op.entry.syncKey ??
      `goal:${goal.id}:s${stepNumber}:${kind === 'priority' ? 'pri' : 'todo'}:${op.entry.id}`;

    onUpdateDailyPlan((prev) => {
      const existingList = [...prev[listKey]];
      const matchIndex = existingList.findIndex((item) => {
        if (item.syncKey && item.syncKey === stepSyncKey) return true;
        if (op.type === 'upsert' && op.prevText && item.text.trim().toLowerCase() === op.prevText.trim().toLowerCase()) {
          return true;
        }
        return Boolean(op.entry.text.trim()) && item.text.trim().toLowerCase() === op.entry.text.trim().toLowerCase();
      });

      let nextList = existingList;
      if (op.type === 'delete') {
        if (matchIndex === -1) return prev;
        nextList = existingList.filter((_, idx) => idx !== matchIndex);
        while (nextList.length < minSlots) {
          nextList.push(makeEmptyEntry(kind));
        }
      } else if (op.type === 'status') {
        if (matchIndex === -1) return prev;
        nextList = existingList.map((item, idx) =>
          idx === matchIndex
            ? {
                ...item,
                status: op.status,
                completedAt: op.status === 'done' ? Date.now() : undefined,
                missedAt: op.status === 'missed' ? Date.now() : undefined,
                ...(op.deadline !== undefined ? { deadline: op.deadline } : {}),
                syncKey: stepSyncKey,
              }
            : item
        );
      } else {
        const cleanText = op.entry.text.trim();
        if (!cleanText) return prev;
        if (matchIndex !== -1) {
          nextList = existingList.map((item, idx) =>
            idx === matchIndex
              ? {
                  ...item,
                  text: cleanText,
                  status: op.entry.status === 'empty' ? 'pending' : op.entry.status,
                  ...(kind === 'priority' ? { deadline: op.entry.deadline } : {}),
                  syncKey: stepSyncKey,
                }
              : item
          );
        } else {
          const newDailyEntry: GoalTaskEntry = {
            id: makeId(kind === 'priority' ? 'pri' : 'todo'),
            kind,
            text: cleanText,
            status: op.entry.status === 'empty' ? 'pending' : op.entry.status,
            ...(kind === 'priority' && op.entry.deadline
              ? { deadline: computeDueTimestampForDeadline(op.entry.deadline, prev.dateKey) }
              : {}),
            syncKey: stepSyncKey,
          };
          const emptyIdx = nextList.findIndex((item) => !item.text.trim());
          if (emptyIdx !== -1) nextList[emptyIdx] = newDailyEntry;
          else nextList.push(newDailyEntry);
        }
      }

      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: nextList,
      };
    });
  };

  const handleToggleGoalSync = (goalId: string) => {
    const goalObj = goals.find((g) => g.id === goalId);
    const currentSynced = activeDailyPlan.syncedGoalIds ?? [];
    const enabling = !currentSynced.includes(goalId);
    const nextSyncedIds = enabling
      ? [...currentSynced, goalId]
      : currentSynced.filter((id) => id !== goalId);

    onUpdateDailyPlan((prev) => {
      const updatedPlan: DailyPlanRecord = {
        ...prev,
        syncedGoalIds: nextSyncedIds,
        autoSyncGoals: enabling ? true : prev.autoSyncGoals,
        updatedAt: Date.now(),
      };
      if (!enabling) return updatedPlan;
      return hydrateDailyPlanWithGoalsAndSchedule(
        updatedPlan,
        goals,
        scheduledDailyPlans,
        prev.dateKey
      ).dailyPlan;
    });

    if (goalObj) {
      showNotice(
        enabling
          ? `Live Auto-Sync ON with "${goalObj.title}". Changes sync both ways automatically.`
          : `Auto-Sync paused for "${goalObj.title}".`
      );
    }
  };

  const handleToggleAutoSyncGoals = () => {
    const nextAuto = !(activeDailyPlan.autoSyncGoals !== false);
    onUpdateDailyPlan((prev) => {
      const updatedPlan: DailyPlanRecord = {
        ...prev,
        autoSyncGoals: nextAuto,
        updatedAt: Date.now(),
      };
      if (!nextAuto) return updatedPlan;
      return hydrateDailyPlanWithGoalsAndSchedule(
        updatedPlan,
        goals,
        scheduledDailyPlans,
        prev.dateKey
      ).dailyPlan;
    });
    showNotice(
      nextAuto
        ? 'Automatic Goal syncing resumed for Today.'
        : 'Automatic Goal syncing paused.'
    );
  };

  const [showGoalSyncDrawer, setShowGoalSyncDrawer] = useState(false);

  // ============================================================================
  // Daily Plan Handlers (Today's Auto-Expiring Plan)
  // ============================================================================

  const handleDailySaveEntry = (
    kind: 'priority' | 'todo',
    entryId: string,
    text: string,
    deadline?: PriorityDeadline
  ) => {
    const list = kind === 'priority' ? activeDailyPlan.priorities : activeDailyPlan.todos;
    const existing = list.find((item) => item.id === entryId);
    const prevText = existing?.text ?? '';
    const sharedSyncKey =
      existing?.syncKey ?? (syncedGoalIdSet.size > 0 && isAutoSyncOn ? `daily:${entryId}` : undefined);

    const nextEntry: GoalTaskEntry = {
      id: entryId,
      kind,
      text,
      status: existing && existing.status !== 'empty' ? existing.status : 'pending',
      ...(kind === 'priority' ? { deadline } : {}),
      ...(sharedSyncKey ? { syncKey: sharedSyncKey } : {}),
    };

    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: prev[listKey].map((item) => (item.id === entryId ? nextEntry : item)),
      };
    });

    mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
      type: 'upsert',
      entry: nextEntry,
      prevText,
    });
  };

  const handleDailyDeleteEntry = (kind: 'priority' | 'todo', entryId: string) => {
    const list = kind === 'priority' ? activeDailyPlan.priorities : activeDailyPlan.todos;
    const target = list.find((item) => item.id === entryId);

    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      const minSlots = kind === 'priority' ? 3 : 5;
      const filtered = prev[listKey].filter((item) => item.id !== entryId);
      while (filtered.length < minSlots) {
        filtered.push(makeEmptyEntry(kind));
      }
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: filtered,
      };
    });

    if (target && target.text.trim()) {
      mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
        type: 'delete',
        entry: target,
      });
    }
  };

  const handleDailyAddSlot = (kind: 'priority' | 'todo') => {
    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: [...prev[listKey], makeEmptyEntry(kind)],
      };
    });
  };

  const handleDailyTickEntry = (kind: 'priority' | 'todo', entryId: string) => {
    const list = kind === 'priority' ? activeDailyPlan.priorities : activeDailyPlan.todos;
    const target = list.find((e) => e.id === entryId);
    if (!target || !target.text.trim()) return;

    const wasDone = target.status === 'done';
    const nextStatus: 'pending' | 'done' = wasDone ? 'pending' : 'done';
    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: prev[listKey].map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: nextStatus,
                completedAt: wasDone ? undefined : Date.now(),
                missedAt: undefined,
              }
            : item
        ),
      };
    });

    mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
      type: 'status',
      entry: target,
      status: nextStatus,
    });

    if (!wasDone) {
      playCueSound('goal_tick');
    }
  };

  const handleDailyMissEntry = (kind: 'priority' | 'todo', entryId: string) => {
    const list = kind === 'priority' ? activeDailyPlan.priorities : activeDailyPlan.todos;
    const target = list.find((e) => e.id === entryId);

    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: prev[listKey].map((item) =>
          item.id === entryId
            ? { ...item, status: 'missed', missedAt: Date.now() }
            : item
        ),
      };
    });
    if (target && target.text.trim()) {
      mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
        type: 'status',
        entry: target,
        status: 'missed',
      });
    }
    playCueSound('goal_carryover');
    showNotice('Saved to history for tomorrow.');
  };

  const handleDailyRestoreEntry = (kind: 'priority' | 'todo', entryId: string) => {
    const list = kind === 'priority' ? activeDailyPlan.priorities : activeDailyPlan.todos;
    const target = list.find((e) => e.id === entryId);

    onUpdateDailyPlan((prev) => {
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      return {
        ...prev,
        updatedAt: Date.now(),
        [listKey]: prev[listKey].map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: item.text.trim() ? 'pending' : 'empty',
                missedAt: undefined,
              }
            : item
        ),
      };
    });
    if (target && target.text.trim()) {
      mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
        type: 'status',
        entry: target,
        status: 'pending',
      });
    }
  };

  const handleDailyReschedulePriority = (entryId: string, nextDeadline: PriorityDeadline) => {
    const target = activeDailyPlan.priorities.find((p) => p.id === entryId);
    onUpdateDailyPlan((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      priorities: prev.priorities.map((item) =>
        item.id === entryId
          ? {
              ...item,
              status: 'pending',
              missedAt: undefined,
              deadline: nextDeadline,
            }
          : item
      ),
    }));
    if (target && target.text.trim()) {
      mirrorDailyMutationToSyncedGoals(activeDailyPlan.dateKey, {
        type: 'status',
        entry: target,
        status: 'pending',
        deadline: nextDeadline,
      });
    }
    showNotice('Priority deadline updated for today.');
  };

  // ============================================================================
  // Move (Next Day / Custom Date) & Multi-Date Selective Copy Handlers
  // ============================================================================

  const cloneEntryForDate = (entry: GoalTaskEntry, targetDateKey: string): GoalTaskEntry => ({
    id: makeId(entry.kind === 'priority' ? 'pri' : 'todo'),
    kind: entry.kind,
    text: entry.text.trim(),
    status: 'pending',
    ...(entry.kind === 'priority' && entry.deadline
      ? { deadline: computeDueTimestampForDeadline(entry.deadline, targetDateKey) }
      : {}),
  });

  const upsertEntriesIntoScheduledDates = (
    dateKeys: string[],
    entry: GoalTaskEntry,
    alsoUpdateGoals: boolean
  ) => {
    if (!entry.text.trim() || dateKeys.length === 0) return;
    const cleanTextLower = entry.text.trim().toLowerCase();

    const futureDates = dateKeys.filter((dk) => dk > activeDailyPlan.dateKey);
    const includesToday = dateKeys.some((dk) => dk === activeDailyPlan.dateKey);

    if (includesToday) {
      const cloned = cloneEntryForDate(entry, activeDailyPlan.dateKey);
      onUpdateDailyPlan((prev) => {
        const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
        const list = [...prev[listKey]];
        if (list.some((x) => x.text.trim().toLowerCase() === cleanTextLower)) return prev;
        const emptyIdx = list.findIndex((x) => !x.text.trim());
        if (emptyIdx !== -1) list[emptyIdx] = cloned;
        else list.push(cloned);
        return { ...prev, [listKey]: list, updatedAt: Date.now() };
      });
    }

    if (futureDates.length > 0) {
      onUpdateScheduledDailyPlans((prev) => {
        const next = { ...prev };
        for (const dk of futureDates) {
          const existing: DailyPlanRecord = next[dk] ?? {
            dateKey: dk,
            priorities: [],
            todos: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
          const list = [...existing[listKey]];
          if (!list.some((x) => x.text.trim().toLowerCase() === cleanTextLower)) {
            list.push(cloneEntryForDate(entry, dk));
            next[dk] = {
              ...existing,
              [listKey]: list,
              updatedAt: Date.now(),
            };
          }
        }
        return next;
      });
    }

    if (alsoUpdateGoals && isAutoSyncOn && syncedGoalIdSet.size > 0) {
      onUpdateGoals((prevGoals) =>
        prevGoals.map((goal) => {
          if (!syncedGoalIdSet.has(goal.id)) return goal;
          let changedGoal = false;
          const nextSteps = [...goal.steps];
          for (const dk of dateKeys) {
            const idx = resolveMatchingStepIndexForDate(goal, dk);
            if (idx === -1) continue;
            const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
            const baseList = [...(nextSteps[idx][listKey] ?? [makeEmptyEntry(entry.kind)])];
            if (baseList.some((x) => x.text.trim().toLowerCase() === cleanTextLower)) continue;
            const cloned = cloneEntryForDate(entry, dk);
            const emptyIdx = baseList.findIndex((x) => !x.text.trim());
            if (emptyIdx !== -1) baseList[emptyIdx] = cloned;
            else baseList.push(cloned);
            nextSteps[idx] = { ...nextSteps[idx], [listKey]: baseList };
            changedGoal = true;
          }
          return changedGoal ? { ...goal, steps: nextSteps, updatedAt: Date.now() } : goal;
        })
      );
    }
  };

  const handleMoveDailyEntryToDate = (entry: GoalTaskEntry, targetDateKey: string) => {
    if (!entry.text.trim() || targetDateKey === activeDailyPlan.dateKey) return;
    upsertEntriesIntoScheduledDates([targetDateKey], entry, true);
    handleDailyDeleteEntry(entry.kind, entry.id);
    playCueSound('goal_carryover');
    showNotice(
      `Moved "${entry.text.trim()}" to ${formatIsoWithWeekday(targetDateKey) ?? targetDateKey}.`
    );
  };

  const handleCopyDailyEntryToDates = (entry: GoalTaskEntry, targetDateKeys: string[]) => {
    const cleanDates = Array.from(new Set(targetDateKeys)).filter(Boolean).sort();
    if (!entry.text.trim() || cleanDates.length === 0) return;
    upsertEntriesIntoScheduledDates(cleanDates, entry, true);
    playCueSound('goal_tick');
    showNotice(
      `Copied "${entry.text.trim()}" to ${cleanDates.length} selected ${cleanDates.length === 1 ? 'date' : 'dates'}.`
    );
  };

  const handleBumpScheduledTaskNextDay = (dateKey: string, entry: GoalTaskEntry) => {
    const nextDate = addDaysToDateKey(dateKey, 1);
    upsertEntriesIntoScheduledDates([nextDate], entry, true);
    onUpdateScheduledDailyPlans((prev) => {
      const existing = prev[dateKey];
      if (!existing) return prev;
      const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
      const updatedList = existing[listKey].filter((item) => item.id !== entry.id);
      const next = { ...prev };
      if (
        updatedList.length === 0 &&
        (entry.kind === 'priority' ? existing.todos.length === 0 : existing.priorities.length === 0)
      ) {
        delete next[dateKey];
      } else {
        next[dateKey] = { ...existing, [listKey]: updatedList, updatedAt: Date.now() };
      }
      return next;
    });
    showNotice(`Pushed "${entry.text.trim()}" to ${formatIsoWithWeekday(nextDate) ?? nextDate}.`);
  };

  const handleDeleteScheduledTask = (
    dateKey: string,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    onUpdateScheduledDailyPlans((prev) => {
      const existing = prev[dateKey];
      if (!existing) return prev;
      const listKey = kind === 'priority' ? 'priorities' : 'todos';
      const updatedList = existing[listKey].filter((item) => item.id !== entryId);
      const next = { ...prev };
      if (
        updatedList.length === 0 &&
        (kind === 'priority' ? existing.todos.length === 0 : existing.priorities.length === 0)
      ) {
        delete next[dateKey];
      } else {
        next[dateKey] = { ...existing, [listKey]: updatedList, updatedAt: Date.now() };
      }
      return next;
    });
  };

  const handleImportEntriesToToday = (itemsToImport: Array<{ historyDate: string; entry: GoalTaskEntry }>) => {
    if (itemsToImport.length === 0) return;

    const importedIds = new Set(itemsToImport.map((i) => i.entry.id));

    onUpdateDailyPlan((prev) => {
      const nextPriorities = [...prev.priorities];
      const nextTodos = [...prev.todos];

      for (const { entry } of itemsToImport) {
        const cloned: GoalTaskEntry = {
          id: makeId(entry.kind === 'priority' ? 'pri' : 'todo'),
          kind: entry.kind,
          text: entry.text.trim(),
          status: 'pending',
          deadline: entry.deadline
            ? computeDueTimestampForDeadline(entry.deadline, todayIso)
            : undefined,
        };
        if (entry.kind === 'priority') {
          const emptyIdx = nextPriorities.findIndex((p) => !p.text.trim());
          if (emptyIdx !== -1) nextPriorities[emptyIdx] = cloned;
          else nextPriorities.push(cloned);
        } else {
          const emptyIdx = nextTodos.findIndex((t) => !t.text.trim());
          if (emptyIdx !== -1) nextTodos[emptyIdx] = cloned;
          else nextTodos.push(cloned);
        }
      }

      return {
        ...prev,
        priorities: nextPriorities,
        todos: nextTodos,
        dismissedImportBanner: true,
        updatedAt: Date.now(),
      };
    });

    // Mark imported items in dailyHistory as 'done' (resolved/imported) or remove from unfinished pool cleanly by marking status 'done'? Better: filter them or tag? Wait — keeping history accurate by marking a clean note or leaving completed vs imported: actually let's remove them from unfinished by filtering if missed/pending? Wait: users want to see history of what happened AND not be nagged twice! Let's filter imported items out of pending or keep them marked completed? Even cleaner: delete from past history? No, preserve past log by setting a non-unfinished state? `status` only allows `empty | pending | done | missed`, wait: removing just from re-import banner by dismissing banner handles yesterday! And in the Past History drawer users can always manually re-import anything anytime!
    void importedIds;
    setSelectedImportIds({});
    playCueSound('goal_tick');
    showNotice(`Imported ${itemsToImport.length} task${itemsToImport.length === 1 ? '' : 's'} to today.`);
  };

  const handleImportStepToDaily = (goal: GoalPlan, step: GoalStep) => {
    const savedPriorities = (step.priorities ?? []).filter((p) => p.text.trim());
    const savedTodos = (step.todos ?? []).filter((t) => t.text.trim());
    const allSaved = [...savedPriorities, ...savedTodos];
    if (allSaved.length === 0) {
      showNotice(`Bar #${step.stepNumber} has no saved tasks to import yet.`);
      return;
    }

    const existingKeys = new Set(
      [...activeDailyPlan.priorities, ...activeDailyPlan.todos]
        .filter((e) => e.text.trim())
        .map((e) => `${e.kind}:${e.text.trim().toLowerCase()}`)
    );

    const pendingToImport: GoalTaskEntry[] = [];
    for (const entry of allSaved) {
      const dedupeKey = `${entry.kind}:${entry.text.trim().toLowerCase()}`;
      if (existingKeys.has(dedupeKey)) continue;
      existingKeys.add(dedupeKey);
      pendingToImport.push(entry);
    }

    if (pendingToImport.length === 0) {
      showNotice(`Tasks from "${goal.title}" #${step.stepNumber} are already in Today's Daily Plan.`);
      return;
    }

    onUpdateDailyPlan((prev) => {
      const prevKeys = new Set(
        [...prev.priorities, ...prev.todos]
          .filter((e) => e.text.trim())
          .map((e) => `${e.kind}:${e.text.trim().toLowerCase()}`)
      );

      const nextPriorities = [...prev.priorities];
      const nextTodos = [...prev.todos];

      for (const entry of pendingToImport) {
        const dedupeKey = `${entry.kind}:${entry.text.trim().toLowerCase()}`;
        if (prevKeys.has(dedupeKey)) continue;
        prevKeys.add(dedupeKey);

        const cloned: GoalTaskEntry = {
          id: makeId(entry.kind === 'priority' ? 'pri' : 'todo'),
          kind: entry.kind,
          text: entry.text.trim(),
          status: entry.status === 'done' ? 'done' : 'pending',
          ...(entry.status === 'done' ? { completedAt: Date.now() } : {}),
          deadline:
            entry.kind === 'priority' && entry.deadline
              ? computeDueTimestampForDeadline(entry.deadline, todayIso)
              : undefined,
        };

        if (entry.kind === 'priority') {
          const emptyIdx = nextPriorities.findIndex((p) => !p.text.trim());
          if (emptyIdx !== -1) nextPriorities[emptyIdx] = cloned;
          else nextPriorities.push(cloned);
        } else {
          const emptyIdx = nextTodos.findIndex((t) => !t.text.trim());
          if (emptyIdx !== -1) nextTodos[emptyIdx] = cloned;
          else nextTodos.push(cloned);
        }
      }

      return {
        ...prev,
        priorities: nextPriorities,
        todos: nextTodos,
        updatedAt: Date.now(),
      };
    });

    playCueSound('goal_tick');
    showNotice(
      `Imported ${pendingToImport.length} task${pendingToImport.length === 1 ? '' : 's'} from "${goal.title}" (#${step.stepNumber}) into Today's Daily Plan.`
    );
  };

  // ============================================================================
  // Multi-Day Challenge Handlers (Custom / Week / Month)
  // ============================================================================

  const updateGoalById = (goalId: string, updater: (g: GoalPlan) => GoalPlan) => {
    onUpdateGoals((prev) =>
      prev.map((g) => (g.id === goalId ? { ...updater(g), updatedAt: Date.now() } : g))
    );
  };

  const plannedChallengeCount = useMemo(() => {
    if (creatorCadence === 'custom') return daysBetweenInclusive(startDate, endDate);
    if (creatorCadence === 'week') {
      const w = Math.max(1, Math.min(52, weekCount || 1));
      return weekTrackBy === 'days' ? w * 7 : w;
    }
    return monthUseExactDays
      ? Math.max(1, Math.min(365, monthExactDays || 30))
      : monthBreakdown.totalDays;
  }, [
    creatorCadence,
    endDate,
    monthBreakdown.totalDays,
    monthExactDays,
    monthUseExactDays,
    startDate,
    weekCount,
    weekTrackBy,
  ]);

  const handleCreateChallenge = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = goalTitle.trim();
    if (!trimmed) {
      setTitleError(true);
      return;
    }
    setTitleError(false);

    let unit: GoalUnit = 'days';
    if (creatorCadence === 'week') unit = weekTrackBy === 'weeks' ? 'weeks' : 'days';

    const steps = buildGoalSteps(
      plannedChallengeCount,
      creatorCadence,
      startDate,
      creatorCadence === 'month'
        ? {
            startMonth: monthStart,
            endMonth: monthEnd < monthStart ? monthStart : monthEnd,
            useExactDays: monthUseExactDays,
          }
        : undefined,
      creatorCadence === 'week' && weekTrackBy === 'days'
    );

    const now = Date.now();
    const newGoal: GoalPlan = {
      id: makeId('goal'),
      title: trimmed,
      cadence: creatorCadence,
      unit,
      totalSteps: steps.length,
      startDate:
        creatorCadence === 'custom'
          ? startDate
          : steps[0]?.dateLabel ?? todayIso,
      endDate:
        creatorCadence === 'custom'
          ? endDate
          : steps[steps.length - 1]?.dateLabel,
      startMonth: creatorCadence === 'month' && !monthUseExactDays ? monthStart : undefined,
      endMonth:
        creatorCadence === 'month' && !monthUseExactDays
          ? monthEnd < monthStart
            ? monthStart
            : monthEnd
          : undefined,
      accent,
      appSource: creatorAppSource,
      effortLevel: creatorEffortLevel,
      steps,
      trailingCarryovers: [],
      createdAt: now,
      updatedAt: now,
    };

    onUpdateGoals((prev) => [newGoal, ...prev]);
    setActiveSelection(newGoal.id);
    setSelectedWeekTab('all');
    setSelectedMonthTab('all');
    setExpandedSteps({ [`${newGoal.id}:1`]: true });
    setGoalTitle('');
    setSharedCodePreview(null);
    playCueSound('goal_tick');
    showNotice(`Created "${newGoal.title}".`);
  };

  const handleStepSaveEntry = (
    goal: GoalPlan,
    stepNumber: number,
    kind: 'priority' | 'todo',
    entryId: string,
    text: string,
    deadline?: PriorityDeadline
  ) => {
    const stepObj = goal.steps.find((s) => s.stepNumber === stepNumber);
    const list =
      kind === 'priority'
        ? stepObj?.priorities ?? []
        : stepObj?.todos ?? [];
    const existing = list.find((item) => item.id === entryId);
    const prevText = existing?.text ?? '';
    const sharedSyncKey =
      existing?.syncKey ??
      `goal:${goal.id}:s${stepNumber}:${kind === 'priority' ? 'pri' : 'todo'}:${entryId}`;
    const updatedEntry: GoalTaskEntry = {
      id: entryId,
      kind,
      text,
      status: existing && existing.status !== 'empty' ? existing.status : 'pending',
      ...(kind === 'priority' ? { deadline } : {}),
      syncKey: sharedSyncKey,
    };

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        const curList =
          kind === 'priority'
            ? [...(s.priorities ?? [makeEmptyEntry('priority')])]
            : [...(s.todos ?? [makeEmptyEntry('todo'), makeEmptyEntry('todo'), makeEmptyEntry('todo')])];
        const updatedList = curList.map((item) =>
          item.id === entryId ? updatedEntry : item
        );
        return {
          ...s,
          priorities: kind === 'priority' ? updatedList : s.priorities,
          todos: kind === 'todo' ? updatedList : s.todos,
        };
      }),
    }));

    mirrorGoalStepMutationToDaily(goal, stepNumber, {
      type: 'upsert',
      entry: updatedEntry,
      prevText,
    });
  };

  const handleStepDeleteEntry = (
    goal: GoalPlan,
    stepNumber: number,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    const stepObj = goal.steps.find((s) => s.stepNumber === stepNumber);
    const target = (kind === 'priority' ? stepObj?.priorities : stepObj?.todos)?.find(
      (item) => item.id === entryId
    );

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        const minSlots = kind === 'priority' ? 1 : 3;
        const raw = kind === 'priority' ? (s.priorities ?? []) : (s.todos ?? []);
        const filtered = raw.filter((item) => item.id !== entryId);
        while (filtered.length < minSlots) {
          filtered.push(makeEmptyEntry(kind));
        }
        return {
          ...s,
          priorities: kind === 'priority' ? filtered : s.priorities,
          todos: kind === 'todo' ? filtered : s.todos,
        };
      }),
    }));

    if (target && target.text.trim()) {
      mirrorGoalStepMutationToDaily(goal, stepNumber, {
        type: 'delete',
        entry: target,
      });
    }
  };

  const handleStepAddSlot = (goal: GoalPlan, stepNumber: number, kind: 'priority' | 'todo') => {
    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        const list = kind === 'priority' ? [...(s.priorities ?? [])] : [...(s.todos ?? [])];
        list.push(makeEmptyEntry(kind));
        return {
          ...s,
          priorities: kind === 'priority' ? list : s.priorities,
          todos: kind === 'todo' ? list : s.todos,
        };
      }),
    }));
  };

  const handleStepTickEntry = (
    goal: GoalPlan,
    stepNumber: number,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    const step = goal.steps.find((s) => s.stepNumber === stepNumber);
    if (!step) return;
    const list = kind === 'priority' ? (step.priorities ?? []) : (step.todos ?? []);
    const target = list.find((e) => e.id === entryId);
    if (!target || !target.text.trim()) return;
    const wasDone = target.status === 'done';
    const nextStatus: 'pending' | 'done' = wasDone ? 'pending' : 'done';

    const updatedGoal: GoalPlan = {
      ...goal,
      steps: goal.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        const curList = kind === 'priority' ? (s.priorities ?? []) : (s.todos ?? []);
        const nextList = curList.map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: nextStatus,
                completedAt: wasDone ? undefined : Date.now(),
                missedAt: undefined,
              }
            : item
        );
        return {
          ...s,
          priorities: kind === 'priority' ? nextList : s.priorities,
          todos: kind === 'todo' ? nextList : s.todos,
        };
      }),
    };

    updateGoalById(goal.id, () => updatedGoal);
    mirrorGoalStepMutationToDaily(goal, stepNumber, {
      type: 'status',
      entry: target,
      status: nextStatus,
    });
    if (!wasDone) {
      playCueSound('goal_tick');
    }
  };

  const handleStepMissEntry = (
    goal: GoalPlan,
    stepNumber: number,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    const currentIndex = goal.steps.findIndex((s) => s.stepNumber === stepNumber);
    if (currentIndex === -1) return;
    const step = goal.steps[currentIndex];
    const list = kind === 'priority' ? (step.priorities ?? []) : (step.todos ?? []);
    const target = list.find((e) => e.id === entryId);
    if (!target || !target.text.trim() || target.status === 'missed') return;

    const carryoverItem: GoalCarryoverItem = {
      id: makeId('co'),
      originStepNumber: step.stepNumber,
      kind,
      text: target.text.trim(),
      status: 'pending',
    };

    const nextStep = goal.steps[currentIndex + 1];

    updateGoalById(goal.id, (g) => {
      const updatedSteps = g.steps.map((s, idx) => {
        if (s.stepNumber === stepNumber) {
          const curList = kind === 'priority' ? (s.priorities ?? []) : (s.todos ?? []);
          const nextList = curList.map((item) =>
            item.id === entryId
              ? { ...item, status: 'missed' as const, missedAt: Date.now() }
              : item
          );
          return {
            ...s,
            priorities: kind === 'priority' ? nextList : s.priorities,
            todos: kind === 'todo' ? nextList : s.todos,
          };
        }
        if (idx === currentIndex + 1) {
          return { ...s, carryovers: [...s.carryovers, carryoverItem] };
        }
        return s;
      });

      const updatedTrailing = !nextStep
        ? [...(g.trailingCarryovers ?? []), carryoverItem]
        : g.trailingCarryovers ?? [];

      return {
        ...g,
        steps: updatedSteps,
        trailingCarryovers: updatedTrailing,
      };
    });

    mirrorGoalStepMutationToDaily(goal, stepNumber, {
      type: 'status',
      entry: target,
      status: 'missed',
    });

    showNotice(
      nextStep
        ? `"${carryoverItem.text}" placed below #${nextStep.stepNumber} for catch-up.`
        : `"${carryoverItem.text}" placed into catch-up below #${step.stepNumber}.`
    );

    playCueSound('goal_carryover');
  };

  const handleStepRestoreEntry = (
    goal: GoalPlan,
    stepNumber: number,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    const stepObj = goal.steps.find((s) => s.stepNumber === stepNumber);
    const target = (kind === 'priority' ? stepObj?.priorities : stepObj?.todos)?.find(
      (item) => item.id === entryId
    );

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        const curList = kind === 'priority' ? (s.priorities ?? []) : (s.todos ?? []);
        const nextList = curList.map((item) =>
          item.id === entryId
            ? {
                ...item,
                status: item.text.trim() ? ('pending' as const) : ('empty' as const),
                missedAt: undefined,
              }
            : item
        );
        return {
          ...s,
          priorities: kind === 'priority' ? nextList : s.priorities,
          todos: kind === 'todo' ? nextList : s.todos,
        };
      }),
    }));

    if (target && target.text.trim()) {
      mirrorGoalStepMutationToDaily(goal, stepNumber, {
        type: 'status',
        entry: target,
        status: 'pending',
      });
    }
  };

  const handleStepReschedulePriority = (
    goal: GoalPlan,
    stepNumber: number,
    entryId: string,
    nextDeadline: PriorityDeadline
  ) => {
    const stepObj = goal.steps.find((s) => s.stepNumber === stepNumber);
    const target = (stepObj?.priorities ?? []).find((item) => item.id === entryId);

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== stepNumber) return s;
        return {
          ...s,
          priorities: (s.priorities ?? []).map((item) =>
            item.id === entryId ? { ...item, deadline: nextDeadline } : item
          ),
        };
      }),
    }));

    if (target && target.text.trim()) {
      mirrorGoalStepMutationToDaily(goal, stepNumber, {
        type: 'status',
        entry: target,
        status: target.status === 'done' ? 'done' : 'pending',
        deadline: nextDeadline,
      });
    }
  };

  const handleMoveStepEntryToDate = (
    goal: GoalPlan,
    stepNumber: number,
    entry: GoalTaskEntry,
    targetDateKey: string
  ) => {
    if (!entry.text.trim()) return;
    const cleanLower = entry.text.trim().toLowerCase();
    const targetStepIdx = resolveMatchingStepIndexForDate(goal, targetDateKey);

    if (targetStepIdx !== -1 && goal.steps[targetStepIdx].stepNumber === stepNumber) {
      return;
    }

    if (targetStepIdx !== -1) {
      const targetStepNum = goal.steps[targetStepIdx].stepNumber;
      const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
      const minSlots = entry.kind === 'priority' ? 1 : 3;
      const cloned = cloneEntryForDate(entry, targetDateKey);

      updateGoalById(goal.id, (g) => ({
        ...g,
        steps: g.steps.map((s) => {
          if (s.stepNumber === stepNumber) {
            const filtered = (s[listKey] ?? []).filter((item) => item.id !== entry.id);
            while (filtered.length < minSlots) filtered.push(makeEmptyEntry(entry.kind));
            return { ...s, [listKey]: filtered };
          }
          if (s.stepNumber === targetStepNum) {
            const list = [...(s[listKey] ?? [makeEmptyEntry(entry.kind)])];
            if (!list.some((x) => x.text.trim().toLowerCase() === cleanLower)) {
              const emptyIdx = list.findIndex((x) => !x.text.trim());
              if (emptyIdx !== -1) list[emptyIdx] = cloned;
              else list.push(cloned);
            }
            return { ...s, [listKey]: list };
          }
          return s;
        }),
      }));

      setExpandedSteps((prev) => ({
        ...prev,
        [`${goal.id}:${targetStepNum}`]: true,
      }));
      mirrorGoalStepMutationToDaily(goal, stepNumber, { type: 'delete', entry });
      mirrorGoalStepMutationToDaily(goal, targetStepNum, { type: 'upsert', entry: cloned });
      playCueSound('goal_carryover');
      showNotice(
        `Moved "${entry.text.trim()}" to #${targetStepNum} (${formatIsoWithWeekday(targetDateKey) ?? targetDateKey}).`
      );
      return;
    }

    upsertEntriesIntoScheduledDates([targetDateKey], entry, false);
    handleStepDeleteEntry(goal, stepNumber, entry.kind, entry.id);
    playCueSound('goal_carryover');
    showNotice(
      `Moved "${entry.text.trim()}" to ${formatIsoWithWeekday(targetDateKey) ?? targetDateKey}.`
    );
  };

  const handleCopyStepEntryToDates = (
    goal: GoalPlan,
    _stepNumber: number,
    entry: GoalTaskEntry,
    targetDateKeys: string[]
  ) => {
    const cleanDates = Array.from(new Set(targetDateKeys)).filter(Boolean).sort();
    if (!entry.text.trim() || cleanDates.length === 0) return;
    const cleanLower = entry.text.trim().toLowerCase();

    const outsideDates: string[] = [];
    updateGoalById(goal.id, (g) => {
      const nextSteps = [...g.steps];
      let touched = false;
      for (const dk of cleanDates) {
        const idx = resolveMatchingStepIndexForDate(g, dk);
        if (idx === -1) {
          outsideDates.push(dk);
          continue;
        }
        const listKey = entry.kind === 'priority' ? 'priorities' : 'todos';
        const baseList = [...(nextSteps[idx][listKey] ?? [makeEmptyEntry(entry.kind)])];
        if (!baseList.some((x) => x.text.trim().toLowerCase() === cleanLower)) {
          const emptyIdx = baseList.findIndex((x) => !x.text.trim());
          const cloned = cloneEntryForDate(entry, dk);
          if (emptyIdx !== -1) baseList[emptyIdx] = cloned;
          else baseList.push(cloned);
          nextSteps[idx] = { ...nextSteps[idx], [listKey]: baseList };
          touched = true;
        }
      }
      return touched ? { ...g, steps: nextSteps } : g;
    });

    if (outsideDates.length > 0 || cleanDates.includes(activeDailyPlan.dateKey)) {
      const extraDates = cleanDates.filter((dk) => {
        const idx = resolveMatchingStepIndexForDate(goal, dk);
        return idx === -1 || (dk === activeDailyPlan.dateKey && syncedGoalIdSet.has(goal.id));
      });
      if (extraDates.length > 0) {
        upsertEntriesIntoScheduledDates(extraDates, entry, false);
      }
    }

    playCueSound('goal_tick');
    showNotice(
      `Copied "${entry.text.trim()}" to ${cleanDates.length} selected ${cleanDates.length === 1 ? 'date' : 'dates'}.`
    );
  };

  const handleTickCarryover = (
    goal: GoalPlan,
    holderStepNumber: number | null,
    carryoverId: string
  ) => {
    let wasUndoing = false;

    const updatedGoal: GoalPlan = {
      ...goal,
      steps: goal.steps.map((s) => {
        if (s.stepNumber !== holderStepNumber) return s;
        return {
          ...s,
          carryovers: s.carryovers.map((c) => {
            if (c.id !== carryoverId) return c;
            if (c.status === 'done') {
              wasUndoing = true;
              return { ...c, status: 'pending', completedAt: undefined };
            }
            return { ...c, status: 'done', completedAt: Date.now() };
          }),
        };
      }),
      trailingCarryovers:
        holderStepNumber === null
          ? (goal.trailingCarryovers ?? []).map((c) => {
              if (c.id !== carryoverId) return c;
              if (c.status === 'done') {
                wasUndoing = true;
                return { ...c, status: 'pending', completedAt: undefined };
              }
              return { ...c, status: 'done', completedAt: Date.now() };
            })
          : goal.trailingCarryovers,
    };

    updateGoalById(goal.id, () => updatedGoal);
    if (!wasUndoing) {
      playCueSound('goal_tick');
    }
  };

  const handlePushCarryoverForward = (
    goal: GoalPlan,
    holderStepNumber: number,
    carryover: GoalCarryoverItem
  ) => {
    const holderIdx = goal.steps.findIndex((s) => s.stepNumber === holderStepNumber);
    if (holderIdx === -1) return;
    const nextStep = goal.steps[holderIdx + 1];

    const forwardedItem: GoalCarryoverItem = {
      ...carryover,
      id: makeId('co'),
      status: 'pending',
    };

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s, idx) => {
        if (s.stepNumber === holderStepNumber) {
          return {
            ...s,
            carryovers: s.carryovers.filter((c) => c.id !== carryover.id),
          };
        }
        if (nextStep && idx === holderIdx + 1) {
          return { ...s, carryovers: [...s.carryovers, forwardedItem] };
        }
        return s;
      }),
      trailingCarryovers: !nextStep
        ? [...(g.trailingCarryovers ?? []), forwardedItem]
        : g.trailingCarryovers ?? [],
    }));

    playCueSound('goal_carryover');
  };

  const handleDeleteCarryover = (
    goalId: string,
    holderStepNumber: number | null,
    carryoverId: string
  ) => {
    updateGoalById(goalId, (g) => ({
      ...g,
      steps: g.steps.map((s) =>
        s.stepNumber === holderStepNumber
          ? { ...s, carryovers: s.carryovers.filter((c) => c.id !== carryoverId) }
          : s
      ),
      trailingCarryovers:
        holderStepNumber === null
          ? (g.trailingCarryovers ?? []).filter((c) => c.id !== carryoverId)
          : g.trailingCarryovers,
    }));
  };

  const handleAppendStep = (goal: GoalPlan) => {
    const nextNum = goal.steps.length + 1;
    const lastDate = goal.steps[goal.steps.length - 1]?.dateLabel;
    const nextDate = lastDate ? addDaysToIso(lastDate, 1) : undefined;

    updateGoalById(goal.id, (g) => ({
      ...g,
      totalSteps: nextNum,
      steps: [
        ...g.steps,
        createFreshStep(nextNum, {
          dateLabel: nextDate,
          monthKey: nextDate ? nextDate.slice(0, 7) : undefined,
        }),
      ],
    }));
  };

  const handleSmartSplit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGoal) return;
    const total = Number.parseInt(splitTotalValue, 10);
    if (!Number.isFinite(total) || total <= 0) return;

    const emptySteps = activeGoal.steps.filter(
      (s) => !(s.priorities ?? []).some((p) => p.text.trim())
    );
    const targetSteps = emptySteps.length > 0 ? emptySteps : activeGoal.steps;
    const n = targetSteps.length;
    const base = Math.floor(total / n);
    let rem = total % n;

    const mapAmounts = new Map<number, string>();
    for (const s of targetSteps) {
      const amount = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
      if (amount > 0) {
        mapAmounts.set(s.stepNumber, `${amount} ${splitUnitLabel.trim() || 'items'}`);
      }
    }

    updateGoalById(activeGoal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        const nextTxt = mapAmounts.get(s.stepNumber);
        if (!nextTxt) return s;
        const priList = [...(s.priorities ?? [makeEmptyEntry('priority')])];
        priList[0] = {
          ...priList[0],
          text: nextTxt,
          status: priList[0].status === 'empty' ? 'pending' : priList[0].status,
        };
        return { ...s, priorities: priList };
      }),
    }));
    setShowSplitter(false);
    setSplitTotalValue('');
    playCueSound('goal_tick');
    showNotice('Filled Priority #1 across empty bars.');
  };

  // ============================================================================
  // Scope-Level Master Priorities & To-Do List + Drag/Place Into Days
  // ============================================================================

  const getScopePlan = (goal: GoalPlan, scopeKey: string): GoalScopePlan => {
    const existing = goal.scopePlans?.[scopeKey];
    const priorities =
      existing && existing.priorities.length > 0
        ? existing.priorities
        : [makeEmptyEntry('priority')];
    const todos =
      existing && existing.todos.length >= 3
        ? existing.todos
        : [
            ...(existing?.todos ?? []),
            ...Array.from(
              { length: Math.max(0, 3 - (existing?.todos.length ?? 0)) },
              () => makeEmptyEntry('todo')
            ),
          ];
    return { priorities, todos };
  };

  const handleScopeSaveEntry = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo',
    entryId: string,
    text: string,
    deadline?: PriorityDeadline
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      const list = kind === 'priority' ? current.priorities : current.todos;
      const updatedList = list.map((item) =>
        item.id === entryId
          ? {
              ...item,
              text,
              status: item.status === 'empty' ? ('pending' as const) : item.status,
              ...(kind === 'priority' ? { deadline } : {}),
            }
          : item
      );
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            priorities: kind === 'priority' ? updatedList : current.priorities,
            todos: kind === 'todo' ? updatedList : current.todos,
          },
        },
      };
    });
  };

  const handleScopeDeleteEntry = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      const minSlots = kind === 'priority' ? 1 : 3;
      const raw = kind === 'priority' ? current.priorities : current.todos;
      const filtered = raw.filter((item) => item.id !== entryId);
      while (filtered.length < minSlots) {
        filtered.push(makeEmptyEntry(kind));
      }
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            priorities: kind === 'priority' ? filtered : current.priorities,
            todos: kind === 'todo' ? filtered : current.todos,
          },
        },
      };
    });
  };

  const handleScopeAddSlot = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo'
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      const list =
        kind === 'priority'
          ? [...current.priorities, makeEmptyEntry('priority')]
          : [...current.todos, makeEmptyEntry('todo')];
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            priorities: kind === 'priority' ? list : current.priorities,
            todos: kind === 'todo' ? list : current.todos,
          },
        },
      };
    });
  };

  const handleScopeTickEntry = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    const current = getScopePlan(goal, scopeKey);
    const list = kind === 'priority' ? current.priorities : current.todos;
    const target = list.find((e) => e.id === entryId);
    if (!target || !target.text.trim()) return;
    const wasDone = target.status === 'done';

    const updatedList = list.map((item) =>
      item.id === entryId
        ? {
            ...item,
            status: wasDone ? ('pending' as const) : ('done' as const),
            completedAt: wasDone ? undefined : Date.now(),
            missedAt: undefined,
          }
        : item
    );

    const updatedGoal: GoalPlan = {
      ...goal,
      scopePlans: {
        ...(goal.scopePlans ?? {}),
        [scopeKey]: {
          priorities: kind === 'priority' ? updatedList : current.priorities,
          todos: kind === 'todo' ? updatedList : current.todos,
        },
      },
    };

    updateGoalById(goal.id, () => updatedGoal);
    if (!wasDone) {
      playCueSound('goal_tick');
    }
  };

  const handleScopeMissEntry = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      const list = kind === 'priority' ? current.priorities : current.todos;
      const nextList = list.map((item) =>
        item.id === entryId ? { ...item, status: 'missed' as const, missedAt: Date.now() } : item
      );
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            priorities: kind === 'priority' ? nextList : current.priorities,
            todos: kind === 'todo' ? nextList : current.todos,
          },
        },
      };
    });
    playCueSound('goal_carryover');
  };

  const handleScopeRestoreEntry = (
    goal: GoalPlan,
    scopeKey: string,
    kind: 'priority' | 'todo',
    entryId: string
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      const list = kind === 'priority' ? current.priorities : current.todos;
      const nextList = list.map((item) =>
        item.id === entryId
          ? {
              ...item,
              status: item.text.trim() ? ('pending' as const) : ('empty' as const),
              missedAt: undefined,
            }
          : item
      );
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            priorities: kind === 'priority' ? nextList : current.priorities,
            todos: kind === 'todo' ? nextList : current.todos,
          },
        },
      };
    });
  };

  const handleScopeReschedulePriority = (
    goal: GoalPlan,
    scopeKey: string,
    entryId: string,
    nextDeadline: PriorityDeadline
  ) => {
    updateGoalById(goal.id, (g) => {
      const current = getScopePlan(g, scopeKey);
      return {
        ...g,
        scopePlans: {
          ...(g.scopePlans ?? {}),
          [scopeKey]: {
            ...current,
            priorities: current.priorities.map((item) =>
              item.id === entryId ? { ...item, deadline: nextDeadline } : item
            ),
          },
        },
      };
    });
  };

  const handlePlaceScopeTaskIntoStep = (
    goal: GoalPlan,
    entryData: {
      kind: 'priority' | 'todo';
      text: string;
      deadline?: PriorityDeadline;
    },
    targetStepNumber: number
  ) => {
    const cleanText = entryData.text.trim();
    if (!cleanText) return;
    const targetStep = goal.steps.find((s) => s.stepNumber === targetStepNumber);
    if (!targetStep) return;

    const existingList =
      entryData.kind === 'priority'
        ? targetStep.priorities ?? [makeEmptyEntry('priority')]
        : targetStep.todos ?? [
            makeEmptyEntry('todo'),
            makeEmptyEntry('todo'),
            makeEmptyEntry('todo'),
          ];
    const alreadyExists = existingList.some(
      (item) => item.text.trim().toLowerCase() === cleanText.toLowerCase()
    );

    if (alreadyExists) {
      setExpandedSteps((prev) => ({
        ...prev,
        [`${goal.id}:${targetStepNumber}`]: true,
      }));
      showNotice(`"${cleanText}" is already planned in #${targetStepNumber}.`);
      return;
    }

    const cloned: GoalTaskEntry = {
      id: makeId(entryData.kind === 'priority' ? 'pri' : 'todo'),
      kind: entryData.kind,
      text: cleanText,
      status: 'pending',
      deadline:
        entryData.kind === 'priority' && entryData.deadline
          ? computeDueTimestampForDeadline(
              entryData.deadline,
              targetStep.dateLabel ?? todayIso
            )
          : undefined,
    };

    updateGoalById(goal.id, (g) => ({
      ...g,
      steps: g.steps.map((s) => {
        if (s.stepNumber !== targetStepNumber) return s;
        const baseList =
          entryData.kind === 'priority'
            ? [...(s.priorities ?? [makeEmptyEntry('priority')])]
            : [
                ...(s.todos ?? [
                  makeEmptyEntry('todo'),
                  makeEmptyEntry('todo'),
                  makeEmptyEntry('todo'),
                ]),
              ];
        const emptyIdx = baseList.findIndex((item) => !item.text.trim());
        if (emptyIdx !== -1) baseList[emptyIdx] = cloned;
        else baseList.push(cloned);

        return {
          ...s,
          priorities: entryData.kind === 'priority' ? baseList : s.priorities,
          todos: entryData.kind === 'todo' ? baseList : s.todos,
        };
      }),
    }));

    setExpandedSteps((prev) => ({
      ...prev,
      [`${goal.id}:${targetStepNumber}`]: true,
    }));
    playCueSound('goal_tick');
    showNotice(`Placed "${cleanText}" into #${targetStepNumber}.`);
  };

  const goalStats = useMemo(() => {
    if (!activeGoal) {
      return {
        planned: 0,
        done: 0,
        missed: 0,
        pendingCarryovers: 0,
        doneCarryovers: 0,
        pct: 0,
        allClear: false,
      };
    }

    const allSavedEntries = activeGoal.steps.flatMap((s) => [
      ...(s.priorities ?? []).filter((e) => e.text.trim()),
      ...(s.todos ?? []).filter((e) => e.text.trim()),
    ]);
    const done = allSavedEntries.filter((e) => e.status === 'done').length;
    const missed = allSavedEntries.filter((e) => e.status === 'missed').length;

    const allCarryovers = [
      ...activeGoal.steps.flatMap((s) => s.carryovers),
      ...(activeGoal.trailingCarryovers ?? []),
    ];
    const pendingCarryovers = allCarryovers.filter((c) => c.status === 'pending').length;
    const doneCarryovers = allCarryovers.filter((c) => c.status === 'done').length;

    const denominator = allSavedEntries.length + allCarryovers.length;
    const numerator = done + doneCarryovers;
    const pct = denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
    const allClear = denominator > 0 && numerator === denominator;

    return {
      planned: allSavedEntries.length,
      done,
      missed,
      pendingCarryovers,
      doneCarryovers,
      pct,
      allClear,
    };
  }, [activeGoal]);

  const challengeDayInfo = useMemo(
    () => (activeGoal ? computeChallengeDayProgress(activeGoal, todayIso) : null),
    [activeGoal, todayIso]
  );

  const weekTabsForActiveGoal = useMemo(() => {
    if (!activeGoal || activeGoal.cadence !== 'week' || activeGoal.unit === 'weeks') {
      return [];
    }
    const totalWeeks = Math.ceil(activeGoal.steps.length / 7);
    if (totalWeeks <= 1) return [];
    return Array.from({ length: totalWeeks }, (_, idx) => {
      const weekNum = idx + 1;
      const startStep = idx * 7 + 1;
      const endStep = Math.min(activeGoal.steps.length, weekNum * 7);
      return {
        weekNum,
        startStep,
        endStep,
        count: endStep - startStep + 1,
      };
    });
  }, [activeGoal]);

  const monthTabsForActiveGoal = useMemo(() => {
    if (!activeGoal) return [];
    const map = new Map<string, number>();
    for (const s of activeGoal.steps) {
      if (s.monthKey) {
        map.set(s.monthKey, (map.get(s.monthKey) ?? 0) + 1);
      }
    }
    return Array.from(map.entries()).map(([monthKey, count]) => ({
      monthKey,
      label: formatMonthLabel(monthKey),
      count,
    }));
  }, [activeGoal]);

  const displayedSteps = useMemo(() => {
    if (!activeGoal) return [];
    let list = activeGoal.steps;
    if (weekTabsForActiveGoal.length > 0 && selectedWeekTab !== 'all') {
      const start = (selectedWeekTab - 1) * 7 + 1;
      const end = selectedWeekTab * 7;
      list = list.filter((s) => s.stepNumber >= start && s.stepNumber <= end);
    }
    if (
      monthTabsForActiveGoal.length > 1 &&
      selectedMonthTab !== 'all'
    ) {
      list = list.filter((s) => s.monthKey === selectedMonthTab);
    }
    return list;
  }, [
    activeGoal,
    monthTabsForActiveGoal.length,
    selectedMonthTab,
    selectedWeekTab,
    weekTabsForActiveGoal.length,
  ]);

  const activeScopeInfo = useMemo(() => {
    if (!activeGoal) {
      return { scopeKey: 'all', label: 'Goal Plan' };
    }
    if (weekTabsForActiveGoal.length > 0 && selectedWeekTab !== 'all') {
      return {
        scopeKey: `week:${selectedWeekTab}`,
        label: `Week ${selectedWeekTab}`,
      };
    }
    if (monthTabsForActiveGoal.length > 1 && selectedMonthTab !== 'all') {
      return {
        scopeKey: `month:${selectedMonthTab}`,
        label: formatMonthLabel(selectedMonthTab),
      };
    }
    const label =
      activeGoal.cadence === 'week'
        ? weekTabsForActiveGoal.length > 1
          ? `All ${weekTabsForActiveGoal.length} Weeks`
          : 'Whole Week Plan'
        : activeGoal.cadence === 'month'
          ? monthTabsForActiveGoal.length > 1
            ? 'All Months'
            : monthTabsForActiveGoal[0]?.label ?? 'Monthly Plan'
          : 'Entire Challenge';
    return { scopeKey: 'all', label };
  }, [
    activeGoal,
    monthTabsForActiveGoal,
    selectedMonthTab,
    selectedWeekTab,
    weekTabsForActiveGoal.length,
  ]);

  const activeScopePlan = useMemo(
    () =>
      activeGoal
        ? getScopePlan(activeGoal, activeScopeInfo.scopeKey)
        : { priorities: [], todos: [] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeGoal, activeScopeInfo.scopeKey]
  );

  const activeScopeSavedItems = useMemo(
    () => [
      ...activeScopePlan.priorities.filter((p) => p.text.trim()),
      ...activeScopePlan.todos.filter((t) => t.text.trim()),
    ],
    [activeScopePlan]
  );

  // Daily plan progress stats
  const dailySavedCount = useMemo(() => {
    const all = [...activeDailyPlan.priorities, ...activeDailyPlan.todos];
    const saved = all.filter((e) => e.text.trim());
    const done = saved.filter((e) => e.status === 'done').length;
    return { total: saved.length, done };
  }, [activeDailyPlan]);

  return (
    <main className="relative z-10 mx-auto flex w-full max-w-[1160px] flex-1 flex-col gap-4 overflow-y-auto px-3 py-4 sm:gap-5 sm:px-6 sm:py-6 lg:px-8 quiet-scroll">
      {toastMessage && (
        <div className="glass-panel flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs text-cyan-100">
          <span className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
            {toastMessage}
          </span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss message"
            className="cursor-pointer text-slate-400 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 1. Organized Goals, Starter Presets & Friend Sharing Shelf */}
      <section className="glass-panel rounded-2xl p-3.5 sm:p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Your Goals &amp; Daily Plan</h2>
            <p className="text-[11px] text-slate-400">
              Start a quick goal, join a friend&apos;s plan, or manage today&apos;s list.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenPrintablesTab && (
              <button
                type="button"
                onClick={onOpenPrintablesTab}
                className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-2.5 py-1.5 text-xs font-medium text-cyan-100 hover:border-cyan-300/45"
              >
                <Printer className="h-3.5 w-3.5 text-cyan-300" />
                Printables
              </button>
            )}
            {onOpenConnectedTab && (
              <button
                type="button"
                onClick={onOpenConnectedTab}
                className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-2.5 py-1.5 text-xs font-medium text-cyan-100 hover:border-cyan-300/45"
              >
                <Link2 className="h-3.5 w-3.5 text-cyan-300" />
                Connected Apps
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowFriendJoinDrawer((v) => !v);
                setFriendGoalError(null);
              }}
              className={`flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showFriendJoinDrawer
                  ? 'bio-glow-chip'
                  : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
              }`}
            >
              <Users className="h-3.5 w-3.5 text-amber-300" />
              Join Friend&apos;s Goal
            </button>
            <button
              type="button"
              onClick={() =>
                setActiveSelection((cur) => (cur === 'creator' ? 'daily' : 'creator'))
              }
              className="bio-btn-primary flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              {activeSelection === 'creator' ? (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  Back to Daily Plan
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  New Challenge
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick-Start Goal Presets */}
        <div className="mb-3.5 flex flex-wrap items-center gap-2 rounded-xl border border-cyan-200/12 bg-[#04111b]/60 p-2.5">
          <span className="text-[11px] font-semibold text-cyan-200/90 px-1">
            Quick Start:
          </span>
          {STARTER_GOAL_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleLaunchPresetGoal(preset)}
              title={preset.subtitle}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/18 bg-cyan-400/[0.05] px-2.5 py-1 text-[11px] font-medium text-slate-100 transition-colors hover:border-cyan-300/45 hover:bg-cyan-400/[0.12]"
            >
              <Plus className="h-3 w-3 text-cyan-300" />
              {preset.label}
            </button>
          ))}
        </div>

        {/* Friend Goal Join Drawer */}
        {showFriendJoinDrawer && (
          <form
            onSubmit={handleJoinFriendGoal}
            className="mb-3.5 space-y-2 rounded-xl border border-amber-300/30 bg-[#04111b]/80 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-amber-100">
                Paste a friend&apos;s shared goal code to start together from Day 1 today:
              </span>
              <button
                type="button"
                onClick={() => setShowFriendJoinDrawer(false)}
                className="cursor-pointer text-slate-400 hover:text-slate-100"
              >
                Close
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={friendGoalCodeInput}
                onChange={(e) => {
                  setFriendGoalCodeInput(e.target.value);
                  if (friendGoalError) setFriendGoalError(null);
                }}
                placeholder="Paste FOCUSPAIR-GOAL:... code from your friend"
                className="bio-input min-w-0 flex-1 rounded-lg px-3 py-2 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="bio-btn-primary cursor-pointer whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-semibold"
              >
                Start Together
              </button>
            </div>
            {friendGoalError && (
              <p className="text-[11px] text-rose-300">{friendGoalError}</p>
            )}
          </form>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {/* Today's Daily Plan Card (Always Present & Auto-Dated) */}
          <button
            type="button"
            onClick={() => setActiveSelection('daily')}
            className={`flex cursor-pointer flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
              activeSelection === 'daily'
                ? 'bio-glow-chip'
                : 'border-cyan-200/15 bg-[#04111b]/65 hover:border-cyan-300/40'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sun className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="text-xs font-semibold text-slate-100">
                  Today&apos;s Daily Plan
                </span>
              </div>
              {unfinishedImportPool.length > 0 && !activeDailyPlan.dismissedImportBanner && (
                <span className="font-mono-tabular rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100">
                  {unfinishedImportPool.length} import
                </span>
              )}
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-300/80">
              <span>{formatShortDate(todayIso)} · Resets midnight</span>
              <span className="font-mono-tabular text-cyan-200">
                {dailySavedCount.done}/{dailySavedCount.total} cleared
              </span>
            </div>
          </button>

          {/* Created Multi-Day Challenge Cards with Instant Delete */}
          {goals.map((g) => {
            const isSelected = activeSelection === g.id;
            const dotClass =
              ACCENT_OPTIONS.find((a) => a.key === g.accent)?.dot ?? ACCENT_OPTIONS[0].dot;
            const dayProg = computeChallengeDayProgress(g, todayIso);
            const allEntries = g.steps.flatMap((s) => [
              ...(s.priorities ?? []).filter((e) => e.text.trim()),
              ...(s.todos ?? []).filter((e) => e.text.trim()),
            ]);
            const doneCount = allEntries.filter((e) => e.status === 'done').length;
            const pct =
              allEntries.length > 0 ? Math.round((doneCount / allEntries.length) * 100) : 0;

            return (
              <div
                key={g.id}
                onClick={() => {
                  setActiveSelection(g.id);
                  setSelectedWeekTab('all');
                  setSelectedMonthTab('all');
                  setSharedCodePreview(null);
                  setExpandedSteps((prev) => ({
                    ...prev,
                    [`${g.id}:${dayProg.currentStepNumber}`]: true,
                  }));
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveSelection(g.id);
                    setSelectedWeekTab('all');
                    setSelectedMonthTab('all');
                    setSharedCodePreview(null);
                  }
                }}
                className={`group flex cursor-pointer flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
                  isSelected
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-[#04111b]/65 hover:border-cyan-300/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} />
                    <span className="truncate text-xs font-semibold text-slate-100">
                      {g.title}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateGoals((prev) => prev.filter((item) => item.id !== g.id));
                      if (activeSelection === g.id) {
                        setActiveSelection('daily');
                      }
                      showNotice(`Deleted "${g.title}"`);
                    }}
                    title={`Delete ${g.title}`}
                    aria-label={`Delete ${g.title}`}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-slate-400 transition-colors hover:border-rose-400/35 hover:bg-rose-500/15 hover:text-rose-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-2 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-medium ${
                        APP_SOURCE_META[g.appSource ?? 'focuspair'].badgeClass
                      }`}
                    >
                      {APP_SOURCE_META[g.appSource ?? 'focuspair'].shortLabel}
                    </span>
                    {g.effortLevel && (
                      <span
                        className={`rounded border px-1.5 py-0.5 font-medium ${
                          EFFORT_LEVEL_META[g.effortLevel].badgeClass
                        }`}
                      >
                        {EFFORT_LEVEL_META[g.effortLevel].shortLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-300/80">
                    <span className="capitalize">
                      {g.cadence} · {dayProg.label}
                    </span>
                    <span className="font-mono-tabular text-cyan-200">
                      {allEntries.length > 0 ? `${doneCount}/${allEntries.length} (${pct}%)` : `${g.steps.length} bars`}
                    </span>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-950/75">
                    <div
                      className="bio-progress h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ====================================================================
       * VIEW A: TODAY'S AUTO-EXPIRING DAILY PLAN (3 Priorities + 5 To-Dos)
       * ==================================================================== */}
      {activeSelection === 'daily' && (
        <section className="glass-panel space-y-5 rounded-2xl p-3.5 sm:p-6">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cyan-200/[0.1] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-cyan-200/85">
                <Sun className="h-3.5 w-3.5 text-amber-300" />
                <span>Auto-resets daily at midnight · 3 Priorities + 5 To-Dos</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {dailySavedCount.done}/{dailySavedCount.total} cleared
                </span>
              </div>
              <h2 className="font-display mt-1 text-lg font-semibold text-slate-100 sm:text-2xl">
                {formatFullDateHeading(activeDailyPlan.dateKey)}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {goals.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowGoalSyncDrawer((v) => !v);
                    setShowGoalImportDrawer(false);
                  }}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    showGoalSyncDrawer || (isAutoSyncOn && syncedGoalIdSet.size > 0)
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
                  }`}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Sync Goals ({syncedGoalIdSet.size})
                </button>
              )}

              {goals.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setShowGoalImportDrawer((v) => !v);
                    setShowGoalSyncDrawer(false);
                  }}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    showGoalImportDrawer
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
                  }`}
                >
                  <Download className="h-3.5 w-3.5" />
                  Import Goals
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowScheduledDays((v) => !v)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  showScheduledDays
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
                }`}
              >
                <Calendar className="h-3.5 w-3.5" />
                Upcoming ({Object.keys(scheduledDailyPlans).filter((d) => d > activeDailyPlan.dateKey).length})
              </button>

              <button
                type="button"
                onClick={() => setShowDailyHistory((v) => !v)}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  showDailyHistory
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Past Days ({dailyHistory.length})
              </button>

              {dailySavedCount.total > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const snapshot: DailyPlanRecord = {
                      ...activeDailyPlan,
                      priorities: activeDailyPlan.priorities.filter((p) => p.text.trim()),
                      todos: activeDailyPlan.todos.filter((t) => t.text.trim()),
                    };
                    onUpdateDailyHistory((prev) => {
                      const others = prev.filter((h) => h.dateKey !== snapshot.dateKey);
                      return [snapshot, ...others].slice(0, 60);
                    });
                    onUpdateDailyPlan((prev) => ({
                      dateKey: todayIso,
                      priorities: [
                        makeEmptyEntry('priority'),
                        makeEmptyEntry('priority'),
                        makeEmptyEntry('priority'),
                      ],
                      todos: [
                        makeEmptyEntry('todo'),
                        makeEmptyEntry('todo'),
                        makeEmptyEntry('todo'),
                        makeEmptyEntry('todo'),
                        makeEmptyEntry('todo'),
                      ],
                      dismissedImportBanner: false,
                      syncedGoalIds: prev.syncedGoalIds ?? [],
                      autoSyncGoals: prev.autoSyncGoals ?? true,
                      createdAt: Date.now(),
                      updatedAt: Date.now(),
                    }));
                    showNotice("Archived today's list to history & opened a fresh slate.");
                  }}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/20 bg-slate-900/50 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-300/45"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Archive &amp; Clear
                </button>
              )}
            </div>
          </div>

          {/* Live Bidirectional Sync Goals Drawer */}
          {showGoalSyncDrawer && goals.length > 0 && (
            <div className="space-y-3 rounded-xl border border-cyan-300/35 bg-[#04111b]/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cyan-200">
                    <Link2 className="h-3.5 w-3.5" />
                    Auto-Sync Today&apos;s Daily Plan with Any Goals
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    When enabled, tasks for each date in synced Goals load into Daily automatically, and changes here mirror straight back to your Goal!
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleAutoSyncGoals}
                    className={`cursor-pointer rounded-lg border px-3 py-1 text-xs font-semibold ${
                      isAutoSyncOn
                        ? 'border-emerald-300/55 bg-emerald-400/20 text-emerald-100'
                        : 'border-slate-500/35 bg-slate-900/60 text-slate-300'
                    }`}
                  >
                    Auto-Sync: {isAutoSyncOn ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGoalSyncDrawer(false)}
                    className="cursor-pointer text-xs text-slate-400 hover:text-slate-100"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {goals.map((g) => {
                  const isSynced = syncedGoalIdSet.has(g.id);
                  const stepIdx = resolveMatchingStepIndexForDate(g, activeDailyPlan.dateKey);
                  const matchStep = stepIdx !== -1 ? g.steps[stepIdx] : null;
                  const matchTaskCount = matchStep
                    ? (matchStep.priorities ?? []).filter((p) => p.text.trim()).length +
                      (matchStep.todos ?? []).filter((t) => t.text.trim()).length
                    : 0;

                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => handleToggleGoalSync(g.id)}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                        isSynced
                          ? 'bio-glow-chip'
                          : 'border-cyan-200/15 bg-slate-950/60 text-slate-300 hover:border-cyan-300/40'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-100">{g.title}</p>
                        <p className="text-[11px] text-slate-400">
                          {matchStep
                            ? `Step #${matchStep.stepNumber} today (${matchTaskCount} tasks)`
                            : `Future / ${g.cadence} steps`}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold ${
                          isSynced
                            ? 'bg-cyan-400/25 text-cyan-100'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {isSynced ? 'Synced' : 'Sync'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Upcoming Scheduled Days Drawer */}
          {showScheduledDays && (
            <div className="space-y-3 rounded-xl border border-cyan-300/30 bg-[#04111b]/85 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200">
                  Upcoming Scheduled Days (Auto-appears on each date)
                </p>
                <button
                  type="button"
                  onClick={() => setShowScheduledDays(false)}
                  className="cursor-pointer text-xs text-slate-400 hover:text-slate-100"
                >
                  Close
                </button>
              </div>

              {(() => {
                const futureKeys = Object.keys(scheduledDailyPlans)
                  .filter((dk) => dk > activeDailyPlan.dateKey)
                  .sort((a, b) => a.localeCompare(b));
                if (futureKeys.length === 0) {
                  return (
                    <p className="text-xs text-slate-400">
                      No tasks moved or copied to future dates yet. Use the &ldquo;Next Day&rdquo;, Calendar Move, or Copy buttons on any task below!
                    </p>
                  );
                }
                return (
                  <div className="max-h-72 space-y-2.5 overflow-y-auto quiet-scroll">
                    {futureKeys.map((dk) => {
                      const plan = scheduledDailyPlans[dk];
                      const entries = [
                        ...(plan?.priorities ?? []).filter((p) => p.text.trim()),
                        ...(plan?.todos ?? []).filter((t) => t.text.trim()),
                      ];
                      if (entries.length === 0) return null;
                      return (
                        <div
                          key={dk}
                          className="rounded-xl border border-cyan-200/15 bg-slate-950/60 p-3"
                        >
                          <div className="mb-2 flex items-center justify-between text-xs">
                            <span className="font-semibold text-cyan-100">
                              {formatIsoWithWeekday(dk) ?? dk} ({dk})
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-400">
                              {entries.length} {entries.length === 1 ? 'task' : 'tasks'}
                            </span>
                          </div>
                          <div className="space-y-1.5">
                            {entries.map((item) => (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-cyan-200/[0.08] bg-slate-900/50 px-2.5 py-1.5 text-xs"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                      item.kind === 'priority'
                                        ? 'bg-amber-400/20 text-amber-200'
                                        : 'bg-cyan-400/15 text-cyan-200'
                                    }`}
                                  >
                                    {item.kind === 'priority' ? 'Priority' : 'To-Do'}
                                  </span>
                                  <span className="truncate text-slate-100">{item.text}</span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleBumpScheduledTaskNextDay(dk, item)}
                                    title="Push forward +1 day"
                                    className="flex cursor-pointer items-center gap-1 rounded border border-cyan-300/25 bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-100 hover:bg-cyan-400/20"
                                  >
                                    <ArrowRight className="h-3 w-3" /> +1d
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteScheduledTask(dk, item.kind, item.id)}
                                    aria-label="Delete scheduled task"
                                    className="cursor-pointer rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Unfinished Tasks Import Notification Banner */}
          {unfinishedImportPool.length > 0 && !activeDailyPlan.dismissedImportBanner && (
            <div className="rounded-xl border border-amber-300/45 bg-gradient-to-r from-amber-400/14 via-cyan-400/10 to-amber-400/12 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div>
                    <p className="text-sm font-semibold text-amber-100">
                      {unfinishedImportPool.length} unfinished task
                      {unfinishedImportPool.length === 1 ? '' : 's'} waiting from{' '}
                      {mostRecentImportDay
                        ? formatShortDate(mostRecentImportDay.dateKey)
                        : 'past days'}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-200/85">
                      Select which tasks you want to bring into today&apos;s plan, or dismiss.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleImportEntriesToToday(unfinishedImportPool)}
                    className="bio-btn-primary flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Import All ({unfinishedImportPool.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateDailyPlan((prev) => ({
                        ...prev,
                        dismissedImportBanner: true,
                      }))
                    }
                    className="cursor-pointer rounded-lg border border-slate-400/25 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="mt-3 space-y-1.5">
                {unfinishedImportPool.slice(0, 8).map(({ historyDate, entry }) => {
                  const checked = selectedImportIds[entry.id] ?? true;
                  return (
                    <label
                      key={entry.id}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-amber-200/20 bg-slate-950/55 px-3 py-2 text-xs"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedImportIds((prev) => ({
                              ...prev,
                              [entry.id]: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 accent-cyan-400"
                        />
                        <span className="truncate font-medium text-slate-100">
                          {entry.text}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                        <span className="capitalize">
                          {entry.kind === 'priority' ? 'Priority' : 'To-Do'}
                        </span>
                        <span>· {formatShortDate(historyDate)}</span>
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    const chosen = unfinishedImportPool.filter(
                      ({ entry }) => selectedImportIds[entry.id] ?? true
                    );
                    handleImportEntriesToToday(chosen);
                  }}
                  className="cursor-pointer rounded-lg border border-cyan-300/45 bg-cyan-400/15 px-3.5 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-400/25"
                >
                  Import Selected
                </button>
              </div>
            </div>
          )}

          {/* Import From Goals & Monthly Phases Drawer */}
          {showGoalImportDrawer && (
            <div className="space-y-3 rounded-xl border border-cyan-300/25 bg-[#04111b]/75 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200">
                  Import Tasks from Active Goals &amp; Cycle Phases
                </p>
                <button
                  type="button"
                  onClick={() => setShowGoalImportDrawer(false)}
                  className="cursor-pointer text-xs text-slate-400 hover:text-slate-100"
                >
                  Close
                </button>
              </div>

              {(() => {
                const importableRows = goals.flatMap((g) => {
                  const prog = computeChallengeDayProgress(g, todayIso);
                  return g.steps
                    .filter((s) => {
                      const hasSaved =
                        (s.priorities ?? []).some((p) => p.text.trim()) ||
                        (s.todos ?? []).some((t) => t.text.trim());
                      return hasSaved;
                    })
                    .map((s) => ({
                      goal: g,
                      step: s,
                      isTodayMatch: s.stepNumber === prog.currentStepNumber,
                    }));
                });

                if (importableRows.length === 0) {
                  return (
                    <p className="text-xs text-slate-400">
                      Save some Priorities or To-Dos inside any Goal or Monthly Phase day first, and they will appear here to import straight into Today&apos;s Daily Plan!
                    </p>
                  );
                }

                // Sort today's steps to the top
                importableRows.sort((a, b) => Number(b.isTodayMatch) - Number(a.isTodayMatch));

                return (
                  <div className="max-h-72 space-y-2.5 overflow-y-auto quiet-scroll">
                    {importableRows.map(({ goal, step, isTodayMatch }) => {
                      const items = [
                        ...(step.priorities ?? []).filter((p) => p.text.trim()),
                        ...(step.todos ?? []).filter((t) => t.text.trim()),
                      ];
                      return (
                        <div
                          key={`${goal.id}-${step.stepNumber}`}
                          className="rounded-xl border border-cyan-200/15 bg-slate-950/60 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-100">{goal.title}</span>
                              <span className="font-mono-tabular rounded bg-cyan-400/15 px-1.5 py-0.5 text-[11px] text-cyan-100">
                                #{step.stepNumber}
                              </span>
                              {isTodayMatch && (
                                <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-100">
                                  Today&apos;s Step
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleImportStepToDaily(goal, step)}
                              className="bio-btn-primary flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                            >
                              <Download className="h-3 w-3" />
                              Import ({items.length})
                            </button>
                          </div>

                          <p className="mt-1.5 truncate text-[11px] text-slate-300/80">
                            {items.map((i) => i.text).join(' · ')}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Past Days History Drawer */}
          {showDailyHistory && (
            <div className="space-y-3 rounded-xl border border-cyan-200/15 bg-[#04111b]/70 p-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200">
                  Archived Past Days
                </p>
                <button
                  type="button"
                  onClick={() => setShowDailyHistory(false)}
                  className="cursor-pointer text-xs text-slate-400 hover:text-slate-100"
                >
                  Close
                </button>
              </div>

              {dailyHistory.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No past days archived yet — each day&apos;s plan saves here automatically at midnight.
                </p>
              ) : (
                <div className="max-h-72 space-y-2.5 overflow-y-auto quiet-scroll">
                  {dailyHistory.map((day) => {
                    const dayItems = [
                      ...day.priorities.filter((p) => p.text.trim()),
                      ...day.todos.filter((t) => t.text.trim()),
                    ];
                    const doneCount = dayItems.filter((i) => i.status === 'done').length;
                    return (
                      <div
                        key={day.dateKey}
                        className="rounded-xl border border-cyan-200/12 bg-slate-950/60 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-100">
                            {formatFullDateHeading(day.dateKey)}
                          </span>
                          <span className="font-mono-tabular text-slate-400">
                            {doneCount}/{dayItems.length} completed
                          </span>
                        </div>

                        <div className="space-y-1.5">
                          {dayItems.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <span
                                className={`flex min-w-0 items-center gap-2 ${
                                  item.status === 'done'
                                    ? 'text-cyan-200/80 line-through'
                                    : 'text-amber-100'
                                }`}
                              >
                                {item.status === 'done' ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                                ) : (
                                  <X className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                )}
                                <span className="truncate">{item.text}</span>
                              </span>

                              <button
                                type="button"
                                onClick={() =>
                                  handleImportEntriesToToday([
                                    { historyDate: day.dateKey, entry: item },
                                  ])
                                }
                                className="shrink-0 cursor-pointer rounded-md border border-cyan-200/20 bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-100 hover:bg-cyan-400/20"
                              >
                                + Import
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Priorities (3 default + infinite) + To-Do List (5 default + infinite) */}
          <TaskEntriesEditor
            scopeKey={`daily:${activeDailyPlan.dateKey}`}
            priorities={activeDailyPlan.priorities}
            todos={activeDailyPlan.todos}
            minPriorities={3}
            minTodos={5}
            isToday={true}
            referenceDateKey={activeDailyPlan.dateKey}
            nowMs={nowMs}
            allowTomorrowPush={true}
            onSaveEntry={handleDailySaveEntry}
            onDeleteEntry={handleDailyDeleteEntry}
            onAddSlot={handleDailyAddSlot}
            onTickEntry={handleDailyTickEntry}
            onMissEntry={handleDailyMissEntry}
            onRestoreEntry={handleDailyRestoreEntry}
            onReschedulePriority={handleDailyReschedulePriority}
            onMoveEntryToDate={handleMoveDailyEntryToDate}
            onCopyEntryToDates={handleCopyDailyEntryToDates}
            missTooltip="Cut off & save to history for tomorrow"
          />
        </section>
      )}

      {/* ====================================================================
       * VIEW B: CREATE MULTI-DAY CHALLENGE (Custom / Week / Month)
       * ==================================================================== */}
      {activeSelection === 'creator' && (
        <section className="glass-panel rounded-2xl p-4 sm:p-6">
          <form onSubmit={handleCreateChallenge} className="space-y-6">
            <div>
              <p className="text-xs font-medium text-cyan-200/85">
                Step 1 · What challenge do you want to plan, {profileName}?
              </p>
              <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={goalTitle}
                  onChange={(e) => {
                    setGoalTitle(e.target.value);
                    if (titleError && e.target.value.trim()) setTitleError(false);
                  }}
                  placeholder="Enter your challenge name (e.g. Finish Tafsir Volume 1, Memorize Juz Amma...)"
                  aria-label="Challenge name"
                  className={`bio-input min-w-0 flex-1 rounded-xl px-4 py-3 text-sm placeholder:text-slate-400/75 ${
                    titleError ? 'border-rose-400/70 ring-2 ring-rose-400/20' : ''
                  }`}
                />

                <div className="fp-dot-picker flex shrink-0 items-center gap-1.5 self-start rounded-full px-3 py-2 sm:self-auto">
                  {ACCENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAccent(opt.key)}
                      aria-label={`Color ${opt.label}`}
                      className={`h-4 w-4 cursor-pointer rounded-full transition-transform ${
                        opt.swatch
                      } ${
                        accent === opt.key
                          ? 'scale-115 ring-2 ring-white/90 ring-offset-1 ring-offset-slate-900'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
              {titleError && (
                <p className="mt-1.5 text-xs text-rose-300">
                  Please type what this challenge is about before creating it.
                </p>
              )}
            </div>

            <div className="border-t border-cyan-200/[0.1] pt-5">
              <p className="mb-3 text-xs font-medium text-cyan-200/85">
                Step 2 · Choose Challenge Format (Looking for today only? Use{' '}
                <button
                  type="button"
                  onClick={() => setActiveSelection('daily')}
                  className="cursor-pointer underline text-amber-200 hover:text-amber-100"
                >
                  Today&apos;s Daily Plan
                </button>
                )
              </p>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {(
                  [
                    {
                      key: 'custom' as const,
                      label: 'Custom Calendar',
                      sub: 'Pick exact dates',
                      icon: Calendar,
                    },
                    {
                      key: 'week' as const,
                      label: 'Week',
                      sub: '1, 2, 3, or 7 weeks',
                      icon: Target,
                    },
                    {
                      key: 'month' as const,
                      label: 'Month',
                      sub: 'Real calendar days & range',
                      icon: Calendar,
                    },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = creatorCadence === mode.key;
                  return (
                    <button
                      key={mode.key}
                      type="button"
                      onClick={() => setCreatorCadence(mode.key)}
                      className={`flex cursor-pointer flex-col items-start rounded-xl border p-3.5 text-left transition-all ${
                        active
                          ? 'bio-glow-chip'
                          : 'border-cyan-200/14 bg-[#04111b]/55 text-slate-200 hover:border-cyan-300/40'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        <Icon className="h-4 w-4 shrink-0 text-cyan-300" />
                        <span>{mode.label}</span>
                      </div>
                      <span className="mt-1 text-[11px] text-slate-300/75">{mode.sub}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-cyan-200/14 bg-[#04111b]/65 p-4 sm:p-5">
              {creatorCadence === 'custom' && (
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        setStartDate(nextStart);
                        const nextEnd = nextStart > endDate ? nextStart : endDate;
                        if (nextStart > endDate) setEndDate(nextStart);
                        setCustomDaysInput(String(daysBetweenInclusive(nextStart, nextEnd)));
                      }}
                      className="bio-input rounded-lg px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      End Date
                    </label>
                    <input
                      type="date"
                      value={endDate}
                      min={startDate}
                      onChange={(e) => {
                        const nextEnd = e.target.value;
                        setEndDate(nextEnd);
                        setCustomDaysInput(String(daysBetweenInclusive(startDate, nextEnd)));
                      }}
                      className="bio-input rounded-lg px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-300">
                      Total Days
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={customDaysInput}
                      onChange={(e) => {
                        const cleaned = e.target.value.replace(/[^0-9]/g, '');
                        setCustomDaysInput(cleaned);
                        const parsed = Number.parseInt(cleaned, 10);
                        if (Number.isFinite(parsed) && parsed >= 1) {
                          const clamped = Math.min(365, parsed);
                          setEndDate(addDaysToIso(startDate, clamped - 1));
                        }
                      }}
                      onBlur={() => {
                        setCustomDaysInput(String(daysBetweenInclusive(startDate, endDate)));
                      }}
                      className="bio-input font-mono-tabular w-24 rounded-lg px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                </div>
              )}

              {creatorCadence === 'week' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-slate-200">Quick Week Shortcuts</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {[1, 2, 3, 7].map((w) => (
                          <button
                            key={w}
                            type="button"
                            onClick={() => setWeekCountInput(String(w))}
                            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                              weekCount === w
                                ? 'bio-glow-chip'
                                : 'border-cyan-200/15 bg-slate-950/50 text-slate-300 hover:border-cyan-300/40'
                            }`}
                          >
                            {w} {w === 1 ? 'Week' : 'Weeks'} ({w * 7} days)
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-slate-300">
                          Number of Weeks
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={weekCountInput}
                          onChange={(e) =>
                            setWeekCountInput(e.target.value.replace(/[^0-9]/g, ''))
                          }
                          onBlur={() => setWeekCountInput(String(weekCount))}
                          className="bio-input font-mono-tabular w-20 rounded-lg px-2.5 py-1.5 text-center text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] text-slate-300">
                          Show Bars As
                        </label>
                        <div className="flex rounded-lg border border-cyan-200/15 bg-slate-950/60 p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setWeekTrackBy('days')}
                            className={`cursor-pointer rounded-md px-2.5 py-1 ${
                              weekTrackBy === 'days'
                                ? 'bg-cyan-400/20 text-cyan-100'
                                : 'text-slate-400'
                            }`}
                          >
                            Days ({weekCount * 7})
                          </button>
                          <button
                            type="button"
                            onClick={() => setWeekTrackBy('weeks')}
                            className={`cursor-pointer rounded-md px-2.5 py-1 ${
                              weekTrackBy === 'weeks'
                                ? 'bg-cyan-400/20 text-cyan-100'
                                : 'text-slate-400'
                            }`}
                          >
                            Weeks ({weekCount})
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {creatorCadence === 'month' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-200">
                      Month Challenge Planner (uses real 28/29/30/31 calendar days per month!)
                    </p>
                    <div className="flex rounded-lg border border-cyan-200/15 bg-slate-950/60 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setMonthUseExactDays(false)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 ${
                          !monthUseExactDays
                            ? 'bg-cyan-400/20 text-cyan-100'
                            : 'text-slate-400'
                        }`}
                      >
                        By Calendar Month(s)
                      </button>
                      <button
                        type="button"
                        onClick={() => setMonthUseExactDays(true)}
                        className={`cursor-pointer rounded-md px-2.5 py-1 ${
                          monthUseExactDays
                            ? 'bg-cyan-400/20 text-cyan-100'
                            : 'text-slate-400'
                        }`}
                      >
                        Custom # of Days
                      </button>
                    </div>
                  </div>

                  {!monthUseExactDays ? (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        {[1, 3, 6, 12].map((m) => {
                          const selectedMatch =
                            monthBreakdown.months.length === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setMonthEnd(addMonthsToMonthKey(monthStart, m - 1))}
                              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                                selectedMatch
                                  ? 'bio-glow-chip'
                                  : 'border-cyan-200/15 bg-slate-950/50 text-slate-300 hover:border-cyan-300/40'
                              }`}
                            >
                              {m} {m === 1 ? 'Month' : 'Months'}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-end gap-4">
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-300">
                            From Month (which month does this start?)
                          </label>
                          <input
                            type="month"
                            value={monthStart}
                            onChange={(e) => {
                              const next = e.target.value;
                              if (!next) return;
                              const span = Math.max(0, monthBreakdown.months.length - 1);
                              setMonthStart(next);
                              setMonthEnd(addMonthsToMonthKey(next, span));
                            }}
                            className="bio-input rounded-lg px-3 py-2 text-xs text-slate-100"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-300">
                            To Month (up to 12 months)
                          </label>
                          <input
                            type="month"
                            value={monthEnd}
                            min={monthStart}
                            max={addMonthsToMonthKey(monthStart, 11)}
                            onChange={(e) => {
                              if (e.target.value) setMonthEnd(e.target.value);
                            }}
                            className="bio-input rounded-lg px-3 py-2 text-xs text-slate-100"
                          />
                        </div>

                        <div className="rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-3 py-2 text-xs text-cyan-100">
                          <span className="font-mono-tabular font-semibold">
                            {monthBreakdown.totalDays}
                          </span>{' '}
                          real calendar days (
                          {monthBreakdown.months
                            .slice(0, 4)
                            .map((m) => `${m.label}: ${m.days}d`)
                            .join(' + ')}
                          {monthBreakdown.months.length > 4
                            ? ` + ${monthBreakdown.months.length - 4} more`
                            : ''}
                          )
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-slate-300">Exact number of days:</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={monthExactDaysInput}
                        onChange={(e) =>
                          setMonthExactDaysInput(e.target.value.replace(/[^0-9]/g, ''))
                        }
                        onBlur={() => setMonthExactDaysInput(String(monthExactDays))}
                        className="bio-input font-mono-tabular w-24 rounded-lg px-3 py-1.5 text-center text-xs"
                      />
                    </div>
                  )}
                </div>
              )}

            </div>

            {/* App Source & Effort Load (Synced across Quran Mushaf & Study Website) */}
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-cyan-200/14 bg-[#04111b]/65 p-4 sm:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-medium text-cyan-200/85">
                  Connect to App
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ACTIVE_APP_SOURCES.map((key) => {
                    const meta = APP_SOURCE_META[key];
                    const active = creatorAppSource === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setCreatorAppSource(key);
                          if (key === 'quran_mushaf') setAccent('emerald');
                          else if (key === 'study_site') setAccent('amber');
                        }}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bio-glow-chip'
                            : 'border-cyan-200/15 bg-slate-950/55 text-slate-300 hover:border-cyan-300/40'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-medium text-cyan-200/85">
                  Effort / Monthly Load
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(EFFORT_LEVEL_META) as GoalEffortLevel[]).map((eff) => {
                    const meta = EFFORT_LEVEL_META[eff];
                    const active = creatorEffortLevel === eff;
                    return (
                      <button
                        key={eff}
                        type="button"
                        onClick={() => setCreatorEffortLevel(eff)}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bio-glow-chip'
                            : 'border-cyan-200/15 bg-slate-950/55 text-slate-300 hover:border-cyan-300/40'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(() => {
                const targetMonthKey =
                  creatorCadence === 'month'
                    ? monthStart
                    : creatorCadence === 'custom'
                      ? startDate.slice(0, 7)
                      : currentMonthKey;
                const digest = buildConnectedTimelineDigest(goals, activeDailyPlan);
                const existingBucket = digest.monthsMap[targetMonthKey];
                if (!existingBucket) return null;
                const isHeavy =
                  existingBucket.loadStatus === 'heavy' ||
                  existingBucket.loadStatus === 'busy';
                return (
                  <div
                    className={`sm:col-span-2 rounded-lg border px-3 py-2 text-[11px] ${
                      isHeavy
                        ? 'border-amber-300/35 bg-amber-400/10 text-amber-100'
                        : 'border-cyan-200/15 bg-slate-950/50 text-slate-300'
                    }`}
                  >
                    <strong className="font-semibold">
                      {existingBucket.monthLabel} Capacity Check:
                    </strong>{' '}
                    {existingBucket.advisoryText}
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-300/80">
                Builds{' '}
                <strong className="font-mono-tabular text-cyan-200">
                  {plannedChallengeCount}
                </strong>{' '}
                numbered {creatorCadence === 'week' && weekTrackBy === 'weeks' ? 'weeks' : 'days'}{' '}
                — each bar starts with 1 Priority (with Time/Hours/Salah target) + 3 To-Dos.
              </p>
              <button
                type="submit"
                className="bio-btn-primary cursor-pointer rounded-xl px-5 py-2.5 text-sm font-semibold"
              >
                Create Challenge
              </button>
            </div>
          </form>
        </section>
      )}

      {/* ====================================================================
       * VIEW C: MULTI-DAY CHALLENGE WORKSPACE (Day X of Y + Bars 1..N)
       * ==================================================================== */}
      {activeGoal && challengeDayInfo && (
        <section className="glass-panel rounded-2xl p-3.5 sm:p-6">
          {/* Header with Live "Day X of Y" Counter */}
          <div className="flex flex-col gap-4 border-b border-cyan-200/[0.1] pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300/80">
                  <span className="rounded-md border border-cyan-300/40 bg-cyan-400/15 px-2 py-0.5 font-mono-tabular font-semibold text-cyan-100">
                    {challengeDayInfo.label}
                  </span>
                  {challengeDayInfo.remainingSteps > 0 && (
                    <span className="font-mono-tabular text-amber-200">
                      {challengeDayInfo.remainingSteps} remaining
                    </span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="capitalize text-cyan-200">{activeGoal.cadence}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    {activeGoal.steps.length}{' '}
                    {activeGoal.unit === 'weeks' ? 'weeks' : 'days total'}
                  </span>
                  {activeGoal.startDate && activeGoal.endDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatShortDate(activeGoal.startDate)} –{' '}
                        {formatShortDate(activeGoal.endDate)}
                      </span>
                    </>
                  )}
                </div>

                <h2 className="font-display mt-1.5 text-lg font-semibold text-slate-100 sm:text-2xl">
                  {activeGoal.title}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Connected app source"
                  value={activeGoal.appSource ?? 'focuspair'}
                  onChange={(e) => {
                    const nextApp = e.target.value as ConnectedAppSource;
                    onUpdateGoals((prev) =>
                      prev.map((item) =>
                        item.id === activeGoal.id
                          ? { ...item, appSource: nextApp, updatedAt: Date.now() }
                          : item
                      )
                    );
                  }}
                  className="bio-input cursor-pointer rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
                >
                  {ACTIVE_APP_SOURCES.map((key) => (
                    <option key={key} value={key} className="bg-slate-950">
                      App: {APP_SOURCE_META[key].label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Goal effort level"
                  value={activeGoal.effortLevel ?? 'moderate'}
                  onChange={(e) => {
                    const nextEff = e.target.value as GoalEffortLevel;
                    onUpdateGoals((prev) =>
                      prev.map((item) =>
                        item.id === activeGoal.id
                          ? { ...item, effortLevel: nextEff, updatedAt: Date.now() }
                          : item
                      )
                    );
                  }}
                  className="bio-input cursor-pointer rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
                >
                  {(Object.keys(EFFORT_LEVEL_META) as GoalEffortLevel[]).map((eff) => (
                    <option key={eff} value={eff} className="bg-slate-950">
                      Load: {EFFORT_LEVEL_META[eff].shortLabel}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => handleShareGoalWithFriend(activeGoal)}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300/30 bg-amber-400/[0.08] px-2.5 py-1.5 text-xs font-medium text-amber-100 hover:border-amber-300/60 hover:bg-amber-400/15"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Share w/ Friend
                </button>

                <button
                  type="button"
                  onClick={() => handleToggleGoalSync(activeGoal.id)}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    syncedGoalIdSet.has(activeGoal.id)
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/20 bg-cyan-400/[0.06] text-cyan-100 hover:border-cyan-300/45'
                  }`}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {syncedGoalIdSet.has(activeGoal.id) ? 'Synced w/ Daily' : 'Sync w/ Daily'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowSplitter((v) => !v)}
                  className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-2.5 py-1.5 text-xs font-medium text-cyan-100 hover:border-cyan-300/45"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Auto-Divide
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateGoals((prev) => prev.filter((g) => g.id !== activeGoal.id));
                    setActiveSelection('daily');
                    setSharedCodePreview(null);
                  }}
                  aria-label={`Delete ${activeGoal.title}`}
                  className="cursor-pointer rounded-lg border border-rose-400/20 bg-rose-500/[0.07] p-2 text-rose-200/80 hover:bg-rose-500/20 hover:text-rose-100"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            {sharedCodePreview && (
              <div className="flex flex-col gap-2 rounded-xl border border-amber-300/35 bg-amber-400/[0.07] p-3 text-xs sm:flex-row sm:items-center">
                <span className="shrink-0 font-semibold text-amber-100">
                  Friend Goal Code:
                </span>
                <input
                  type="text"
                  readOnly
                  value={sharedCodePreview}
                  onFocus={(e) => e.currentTarget.select()}
                  className="bio-input min-w-0 flex-1 rounded-lg px-2.5 py-1 text-[11px] font-mono text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => setSharedCodePreview(null)}
                  className="shrink-0 cursor-pointer text-[11px] text-slate-400 hover:text-slate-100"
                >
                  Hide
                </button>
              </div>
            )}

            {/* Week Tabs when Weekly Goal spans multiple weeks */}
            {weekTabsForActiveGoal.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedWeekTab('all')}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    selectedWeekTab === 'all'
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/15 bg-slate-950/40 text-slate-300 hover:text-slate-100'
                  }`}
                >
                  All Weeks ({activeGoal.steps.length}d)
                </button>
                {weekTabsForActiveGoal.map((wk) => (
                  <button
                    key={wk.weekNum}
                    type="button"
                    onClick={() => setSelectedWeekTab(wk.weekNum)}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      selectedWeekTab === wk.weekNum
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/40 text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    Week {wk.weekNum} (Days {wk.startStep}–{wk.endStep})
                  </button>
                ))}
              </div>
            )}

            {/* Month Tabs when Goal spans multiple calendar months */}
            {monthTabsForActiveGoal.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedMonthTab('all')}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    selectedMonthTab === 'all'
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/15 bg-slate-950/40 text-slate-300 hover:text-slate-100'
                  }`}
                >
                  All Days ({activeGoal.steps.length})
                </button>
                {monthTabsForActiveGoal.map((m) => (
                  <button
                    key={m.monthKey}
                    type="button"
                    onClick={() => setSelectedMonthTab(m.monthKey)}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      selectedMonthTab === m.monthKey
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/40 text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    {m.label} ({m.count}d)
                  </button>
                ))}
              </div>
            )}

            {/* Horizon Milestone Progress Track */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300/80">
                  Horizon Progress ({goalStats.done}/{goalStats.planned} saved tasks)
                </span>
                <span className="font-mono-tabular font-semibold text-cyan-200">
                  {goalStats.pct}%
                </span>
              </div>
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-950/75">
                <div
                  className="bio-progress h-full rounded-full transition-all duration-300"
                  style={{ width: `${goalStats.pct}%` }}
                />
              </div>
              <div className="flex justify-between font-mono-tabular text-[11px] text-slate-400">
                {[25, 50, 75, 100].map((mark) => (
                  <span
                    key={mark}
                    className={
                      goalStats.pct >= mark ? 'font-semibold text-amber-200' : 'text-slate-500'
                    }
                  >
                    {mark === 100 ? '100% Clear' : `${mark}%`}
                  </span>
                ))}
              </div>
            </div>

            {goalStats.allClear && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/45 bg-gradient-to-r from-cyan-400/15 to-amber-400/15 px-4 py-3">
                <div className="flex items-center gap-2.5 text-sm font-semibold text-amber-100">
                  <Check className="h-5 w-5 text-amber-300" />
                  Challenge Completed! Every saved item in &ldquo;{activeGoal.title}&rdquo; is cleared.
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSelection('creator')}
                  className="bio-btn-primary cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                >
                  Create Another Challenge
                </button>
              </div>
            )}

            {showSplitter && (
              <form
                onSubmit={handleSmartSplit}
                className="flex flex-wrap items-center gap-2.5 rounded-xl border border-cyan-200/15 bg-[#04111b]/75 p-3.5 text-xs"
              >
                <span className="text-slate-300">
                  Auto-fill Priority #1 across bars (you can customize any bar freely):
                </span>
                <input
                  type="number"
                  min={1}
                  value={splitTotalValue}
                  onChange={(e) => setSplitTotalValue(e.target.value)}
                  placeholder="e.g. 200"
                  className="bio-input font-mono-tabular w-24 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={splitUnitLabel}
                  onChange={(e) => setSplitUnitLabel(e.target.value)}
                  placeholder="pages / mins / verses"
                  className="bio-input w-32 rounded-lg px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="bio-btn-primary cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  Fill Priority #1
                </button>
              </form>
            )}
          </div>

          {/* Scope-Level Master Priorities & To-Do List + Drag into Days */}
          <div className="mt-5 rounded-xl border border-cyan-300/25 bg-[#04111b]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-300/35 bg-cyan-400/12 text-cyan-200">
                  <Layers className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {activeScopeInfo.label} — Master Priorities &amp; To-Do List
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Plan overarching goals for {activeScopeInfo.label.toLowerCase()}, then drag or send any saved item straight onto a numbered day bar below.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowScopePlan((v) => !v)}
                className="flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-200/20 bg-slate-950/50 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:border-cyan-300/45"
              >
                {showScopePlan ? (
                  <>
                    Hide <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    Open ({activeScopeSavedItems.length}) <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </div>

            {showScopePlan && (
              <div className="mt-4 space-y-4 border-t border-cyan-200/[0.1] pt-3.5">
                <TaskEntriesEditor
                  scopeKey={`${activeGoal.id}:scope:${activeScopeInfo.scopeKey}`}
                  priorities={activeScopePlan.priorities}
                  todos={activeScopePlan.todos}
                  minPriorities={1}
                  minTodos={3}
                  isToday={false}
                  referenceDateKey={todayIso}
                  nowMs={nowMs}
                  allowTomorrowPush={false}
                  onSaveEntry={(kind, entryId, text, deadline) =>
                    handleScopeSaveEntry(
                      activeGoal,
                      activeScopeInfo.scopeKey,
                      kind,
                      entryId,
                      text,
                      deadline
                    )
                  }
                  onDeleteEntry={(kind, entryId) =>
                    handleScopeDeleteEntry(activeGoal, activeScopeInfo.scopeKey, kind, entryId)
                  }
                  onAddSlot={(kind) =>
                    handleScopeAddSlot(activeGoal, activeScopeInfo.scopeKey, kind)
                  }
                  onTickEntry={(kind, entryId) =>
                    handleScopeTickEntry(activeGoal, activeScopeInfo.scopeKey, kind, entryId)
                  }
                  onMissEntry={(kind, entryId) =>
                    handleScopeMissEntry(activeGoal, activeScopeInfo.scopeKey, kind, entryId)
                  }
                  onRestoreEntry={(kind, entryId) =>
                    handleScopeRestoreEntry(activeGoal, activeScopeInfo.scopeKey, kind, entryId)
                  }
                  onReschedulePriority={(entryId, nextDeadline) =>
                    handleScopeReschedulePriority(
                      activeGoal,
                      activeScopeInfo.scopeKey,
                      entryId,
                      nextDeadline
                    )
                  }
                  missTooltip="Mark as not done"
                />

                {activeScopeSavedItems.length > 0 && displayedSteps.length > 0 && (
                  <div className="rounded-xl border border-cyan-200/15 bg-slate-950/55 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-cyan-200">
                        Drag onto any bar below (or pick a day to place):
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Drops into matching Priorities or To-Do List
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {activeScopeSavedItems.map((item) => {
                        const defaultTarget =
                          assignDayTargets[item.id] ?? displayedSteps[0].stepNumber;
                        const safeTarget = displayedSteps.some(
                          (s) => s.stepNumber === defaultTarget
                        )
                          ? defaultTarget
                          : displayedSteps[0].stepNumber;

                        return (
                          <div
                            key={item.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.effectAllowed = 'copy';
                              e.dataTransfer.setData(
                                'application/focuspair-task',
                                JSON.stringify({
                                  kind: item.kind,
                                  text: item.text,
                                  deadline: item.deadline,
                                })
                              );
                            }}
                            className="flex cursor-grab items-center gap-2 rounded-lg border border-cyan-300/25 bg-[#061826]/90 px-2.5 py-1.5 text-xs active:cursor-grabbing hover:border-cyan-300/55"
                          >
                            <GripVertical className="h-3.5 w-3.5 shrink-0 text-cyan-300/75" />
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                item.kind === 'priority'
                                  ? 'bg-amber-400/20 text-amber-200'
                                  : 'bg-cyan-400/15 text-cyan-200'
                              }`}
                            >
                              {item.kind === 'priority' ? 'Priority' : 'To-Do'}
                            </span>
                            <span className="max-w-[180px] truncate font-medium text-slate-100">
                              {item.text}
                            </span>

                            <div className="ml-1 flex items-center gap-1 border-l border-cyan-200/15 pl-2">
                              <select
                                aria-label={`Target day for ${item.text}`}
                                value={safeTarget}
                                onChange={(e) =>
                                  setAssignDayTargets((prev) => ({
                                    ...prev,
                                    [item.id]: Number.parseInt(e.target.value, 10),
                                  }))
                                }
                                className="bio-input font-mono-tabular h-6 rounded px-1.5 text-[11px] text-slate-100"
                              >
                                {displayedSteps.map((st) => (
                                  <option key={st.stepNumber} value={st.stepNumber}>
                                    #{st.stepNumber}
                                    {st.dateLabel ? ` (${formatShortDate(st.dateLabel)})` : ''}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  handlePlaceScopeTaskIntoStep(activeGoal, item, safeTarget)
                                }
                                title={`Add into #${safeTarget}`}
                                className="flex h-6 cursor-pointer items-center gap-1 rounded bg-cyan-400/20 px-2 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-400/35"
                              >
                                <Send className="h-3 w-3" />
                                Place
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Numbered Day / Step Bars Arena (1, 2, 3...) */}
          <div className="mt-6 space-y-3">
            {displayedSteps.map((step, idx) => {
              const priorities =
                step.priorities && step.priorities.length > 0
                  ? step.priorities
                  : [makeEmptyEntry('priority')];
              const todos =
                step.todos && step.todos.length > 0
                  ? step.todos
                  : [makeEmptyEntry('todo'), makeEmptyEntry('todo'), makeEmptyEntry('todo')];

              const savedItems = [
                ...priorities.filter((p) => p.text.trim()),
                ...todos.filter((t) => t.text.trim()),
              ];
              const doneItems = savedItems.filter((i) => i.status === 'done').length;
              const missedItems = savedItems.filter((i) => i.status === 'missed').length;
              const allStepDone = savedItems.length > 0 && doneItems === savedItems.length;
              const isTodayStep = step.stepNumber === challengeDayInfo.currentStepNumber;
              const stepExpandKey = `${activeGoal.id}:${step.stepNumber}`;
              const isExpanded =
                expandedSteps[stepExpandKey] ?? (isTodayStep || idx === 0);

              const stepIso = resolveStepDateIso(activeGoal, step);
              const formattedDate =
                formatIsoWithWeekday(stepIso) ?? formatShortDate(stepIso);
              const nextStepNum = activeGoal.steps[step.stepNumber]?.stepNumber;
              const isDropActive = dragOverStep === step.stepNumber;

              return (
                <div
                  key={step.stepNumber}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('application/focuspair-task')) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                      if (dragOverStep !== step.stepNumber) {
                        setDragOverStep(step.stepNumber);
                      }
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverStep((cur) => (cur === step.stepNumber ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    const raw = e.dataTransfer.getData('application/focuspair-task');
                    setDragOverStep(null);
                    if (!raw) return;
                    e.preventDefault();
                    try {
                      const parsed = JSON.parse(raw) as {
                        kind: 'priority' | 'todo';
                        text: string;
                        deadline?: PriorityDeadline;
                      };
                      handlePlaceScopeTaskIntoStep(activeGoal, parsed, step.stepNumber);
                    } catch {
                      // Ignore malformed drag payload
                    }
                  }}
                  className="space-y-2"
                >
                  <div className="flex items-stretch gap-3 sm:gap-4">
                    {/* Number Node ONLY (1, 2, 3...) */}
                    <div
                      className={`font-mono-tabular flex w-12 shrink-0 items-center justify-center rounded-xl text-base font-bold transition-all sm:w-14 sm:text-lg ${
                        isDropActive
                          ? 'goal-number-node-done ring-2 ring-cyan-300 text-cyan-50 scale-105'
                          : allStepDone
                            ? 'goal-number-node-done text-cyan-100'
                            : isTodayStep
                              ? 'goal-number-node ring-2 ring-cyan-300/75 text-cyan-100'
                              : 'goal-number-node text-slate-100'
                      }`}
                    >
                      {step.stepNumber}
                    </div>

                    {/* Rectangular Expandable Container */}
                    <div
                      className={`flex-1 rounded-xl px-4 py-3 transition-all ${
                        isDropActive
                          ? 'goal-rect-bar ring-2 ring-cyan-300 bg-cyan-400/15'
                          : allStepDone
                            ? 'goal-rect-bar-done'
                            : 'goal-rect-bar'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSteps((prev) => ({
                              ...prev,
                              [stepExpandKey]: !isExpanded,
                            }))
                          }
                          className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 text-left text-xs"
                        >
                          {isDropActive && (
                            <span className="rounded bg-cyan-300/30 px-2 py-0.5 font-semibold text-cyan-50">
                              Drop here to add to #{step.stepNumber}
                            </span>
                          )}
                          {isTodayStep && (
                            <span className="rounded bg-cyan-400/20 px-2 py-0.5 font-semibold text-cyan-100">
                              Today
                            </span>
                          )}
                          {formattedDate && (
                            <span className="font-mono-tabular font-medium text-slate-200">
                              {formattedDate}
                            </span>
                          )}

                          <span className="text-slate-300/80">
                            {savedItems.length === 0
                              ? 'Click to add Priorities & To-Dos'
                              : `${doneItems}/${savedItems.length} cleared${
                                  missedItems > 0 ? ` · ${missedItems} catch-up` : ''
                                }`}
                          </span>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {savedItems.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleImportStepToDaily(activeGoal, step)}
                              title="Copy this bar's tasks into Today's Daily Plan"
                              className="flex cursor-pointer items-center gap-1 rounded-lg border border-amber-300/30 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-400/20"
                            >
                              <Download className="h-3 w-3" />
                              To Today&apos;s Daily
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSteps((prev) => ({
                                ...prev,
                                [stepExpandKey]: !isExpanded,
                              }))
                            }
                            className="flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-200/15 bg-slate-950/50 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:border-cyan-300/45"
                          >
                            {isExpanded ? (
                              <>
                                Hide <ChevronUp className="h-3.5 w-3.5" />
                              </>
                            ) : (
                              <>
                                Plan <ChevronDown className="h-3.5 w-3.5" />
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mt-4 border-t border-cyan-200/[0.1] pt-3.5">
                          <TaskEntriesEditor
                            scopeKey={stepExpandKey}
                            priorities={priorities}
                            todos={todos}
                            minPriorities={1}
                            minTodos={3}
                            isToday={
                              Boolean(stepIso && stepIso === todayIso) ||
                              isTodayStep
                            }
                            referenceDateKey={stepIso ?? todayIso}
                            nowMs={nowMs}
                            allowTomorrowPush={false}
                            onSaveEntry={(kind, entryId, text, deadline) =>
                              handleStepSaveEntry(
                                activeGoal,
                                step.stepNumber,
                                kind,
                                entryId,
                                text,
                                deadline
                              )
                            }
                            onDeleteEntry={(kind, entryId) =>
                              handleStepDeleteEntry(activeGoal, step.stepNumber, kind, entryId)
                            }
                            onAddSlot={(kind) =>
                              handleStepAddSlot(activeGoal, step.stepNumber, kind)
                            }
                            onTickEntry={(kind, entryId) =>
                              handleStepTickEntry(activeGoal, step.stepNumber, kind, entryId)
                            }
                            onMissEntry={(kind, entryId) =>
                              handleStepMissEntry(activeGoal, step.stepNumber, kind, entryId)
                            }
                            onRestoreEntry={(kind, entryId) =>
                              handleStepRestoreEntry(activeGoal, step.stepNumber, kind, entryId)
                            }
                            onReschedulePriority={(entryId, nextDeadline) =>
                              handleStepReschedulePriority(
                                activeGoal,
                                step.stepNumber,
                                entryId,
                                nextDeadline
                              )
                            }
                            onMoveEntryToDate={(entry, targetDateKey) =>
                              handleMoveStepEntryToDate(
                                activeGoal,
                                step.stepNumber,
                                entry,
                                targetDateKey
                              )
                            }
                            onCopyEntryToDates={(entry, targetDateKeys) =>
                              handleCopyStepEntryToDates(
                                activeGoal,
                                step.stepNumber,
                                entry,
                                targetDateKeys
                              )
                            }
                            missTooltip={
                              nextStepNum
                                ? `Missed — move below #${nextStepNum}`
                                : 'Missed — move to catch-up below'
                            }
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Separate Space BELOW bar i (between bar i and bar i+1): Missed Carryover Tasks */}
                  {step.carryovers.length > 0 && (
                    <div className="ml-15 space-y-2 sm:ml-18">
                      {step.carryovers.map((co) => {
                        const coDone = co.status === 'done';
                        return (
                          <div
                            key={co.id}
                            className={`flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 transition-all ${
                              coDone ? 'goal-rect-bar-done opacity-80' : 'goal-carryover-slot'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <CornerDownRight
                                className={`h-4 w-4 shrink-0 ${
                                  coDone ? 'text-cyan-300' : 'text-amber-300'
                                }`}
                              />
                              <div className="min-w-0">
                                <p
                                  className={`truncate text-sm font-medium ${
                                    coDone
                                      ? 'text-cyan-100/70 line-through decoration-cyan-300/70'
                                      : 'text-amber-50'
                                  }`}
                                >
                                  {co.text}
                                </p>
                                <p className="text-[11px] text-amber-200/75">
                                  Missed {co.kind === 'todo' ? 'To-Do' : 'Priority'} from #
                                  {co.originStepNumber}
                                  {coDone ? ' · Completed' : ' · Catch-up slot'}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleTickCarryover(activeGoal, step.stepNumber, co.id)
                                }
                                title={
                                  coDone
                                    ? 'Completed! (click to undo)'
                                    : 'Complete Catch-Up'
                                }
                                className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition-all ${
                                  coDone
                                    ? 'border-cyan-300/65 bg-cyan-400/25 text-cyan-100'
                                    : 'border-cyan-200/25 bg-cyan-400/12 text-cyan-100 hover:border-cyan-300/60 hover:bg-cyan-400/25'
                                }`}
                              >
                                <Check className="h-4 w-4" />
                              </button>

                              {!coDone && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePushCarryoverForward(activeGoal, step.stepNumber, co)
                                  }
                                  title={
                                    nextStepNum
                                      ? `Still missed — push below #${nextStepNum}`
                                      : 'Push to catch-up after final bar'
                                  }
                                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-amber-300/25 bg-amber-400/[0.08] text-amber-200 hover:border-amber-300/60 hover:bg-amber-400/20"
                                >
                                  <ChevronDown className="h-4 w-4" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  handleDeleteCarryover(activeGoal.id, step.stepNumber, co.id)
                                }
                                title="Remove catch-up item"
                                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {(activeGoal.trailingCarryovers ?? []).length > 0 && (
              <div className="ml-15 space-y-2 pt-1 sm:ml-18">
                {(activeGoal.trailingCarryovers ?? []).map((co) => {
                  const coDone = co.status === 'done';
                  return (
                    <div
                      key={co.id}
                      className={`flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 transition-all ${
                        coDone ? 'goal-rect-bar-done opacity-80' : 'goal-carryover-slot'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <CornerDownRight
                          className={`h-4 w-4 shrink-0 ${
                            coDone ? 'text-cyan-300' : 'text-amber-300'
                          }`}
                        />
                        <div className="min-w-0">
                          <p
                            className={`truncate text-sm font-medium ${
                              coDone
                                ? 'text-cyan-100/70 line-through decoration-cyan-300/70'
                                : 'text-amber-50'
                            }`}
                          >
                            {co.text}
                          </p>
                          <p className="text-[11px] text-amber-200/75">
                            Missed from #{co.originStepNumber}
                            {coDone ? ' · Completed' : ' · Final Catch-Up slot'}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleTickCarryover(activeGoal, null, co.id)}
                          className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition-all ${
                            coDone
                              ? 'border-cyan-300/65 bg-cyan-400/25 text-cyan-100'
                              : 'border-cyan-200/25 bg-cyan-400/12 text-cyan-100 hover:border-cyan-300/60 hover:bg-cyan-400/25'
                          }`}
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCarryover(activeGoal.id, null, co.id)}
                          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => handleAppendStep(activeGoal)}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-cyan-200/20 px-4 py-2 text-xs font-medium text-cyan-200/80 transition-colors hover:border-cyan-300/45 hover:bg-cyan-400/[0.06] hover:text-cyan-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Add #{activeGoal.steps.length + 1}
              </button>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
