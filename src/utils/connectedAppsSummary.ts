import type {
  ConnectedAppSource,
  DailyPlanRecord,
  GoalEffortLevel,
  GoalPlan,
} from '../types';

export const ACTIVE_APP_SOURCES: ConnectedAppSource[] = [
  'focuspair',
  'quran_mushaf',
  'study_site',
  'personal',
];

export const APP_SOURCE_META: Record<
  ConnectedAppSource,
  {
    key: ConnectedAppSource;
    label: string;
    shortLabel: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  focuspair: {
    key: 'focuspair',
    label: 'FocusPair',
    shortLabel: 'FocusPair',
    badgeClass: 'border-cyan-300/35 bg-cyan-400/15 text-cyan-100',
    dotClass: 'bg-cyan-300',
  },
  quran_mushaf: {
    key: 'quran_mushaf',
    label: 'Quran Mushaf',
    shortLabel: 'Quran Mushaf',
    badgeClass: 'border-emerald-300/35 bg-emerald-400/15 text-emerald-100',
    dotClass: 'bg-emerald-300',
  },
  study_site: {
    key: 'study_site',
    label: 'Study Website',
    shortLabel: 'Study Site',
    badgeClass: 'border-amber-300/35 bg-amber-400/15 text-amber-100',
    dotClass: 'bg-amber-300',
  },
  arabic: {
    key: 'arabic',
    label: 'Arabic Learning',
    shortLabel: 'Arabic',
    badgeClass: 'border-sky-300/35 bg-sky-400/15 text-sky-100',
    dotClass: 'bg-sky-300',
  },
  personal: {
    key: 'personal',
    label: 'Personal / Life',
    shortLabel: 'Personal',
    badgeClass: 'border-slate-300/35 bg-slate-400/15 text-slate-100',
    dotClass: 'bg-slate-300',
  },
};

export const EFFORT_LEVEL_META: Record<
  GoalEffortLevel,
  {
    key: GoalEffortLevel;
    label: string;
    shortLabel: string;
    weight: number;
    badgeClass: string;
  }
> = {
  light: {
    key: 'light',
    label: 'Light Pace',
    shortLabel: 'Light',
    weight: 1,
    badgeClass: 'border-teal-300/30 bg-teal-400/10 text-teal-200',
  },
  moderate: {
    key: 'moderate',
    label: 'Balanced',
    shortLabel: 'Balanced',
    weight: 2,
    badgeClass: 'border-cyan-300/30 bg-cyan-400/10 text-cyan-200',
  },
  high: {
    key: 'high',
    label: 'Heavy / High Focus',
    shortLabel: 'High',
    weight: 3,
    badgeClass: 'border-rose-300/40 bg-rose-400/15 text-rose-200',
  },
};

export interface GoalProgressSnapshot {
  totalSteps: number;
  completedSteps: number;
  progressPercent: number;
  samplePendingItems: string[];
}

export interface CompactTimelineGoal {
  id: string;
  title: string;
  appSource: ConnectedAppSource;
  appLabel: string;
  effortLevel: GoalEffortLevel;
  cadence: GoalPlan['cadence'];
  dateWindow: string;
  totalSteps: number;
  completedSteps: number;
  progressPercent: number;
  samplePendingItems: string[];
  externalSummary?: string;
}

export interface MonthLoadBucket {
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
  byApp: Record<ConnectedAppSource, number>;
  goals: CompactTimelineGoal[];
}

export interface YearLoadBucket {
  year: string;
  totalGoals: number;
  highCount: number;
  moderateCount: number;
  lightCount: number;
  byApp: Record<ConnectedAppSource, number>;
  months: MonthLoadBucket[];
}

export interface ConnectedTimelineDigest {
  generatedAtIso: string;
  totalGoals: number;
  years: YearLoadBucket[];
  months: MonthLoadBucket[];
  monthsMap: Record<string, MonthLoadBucket>;
  compactSummaryMap: Record<
    string,
    {
      monthLabel: string;
      totalGoals: number;
      highCount: number;
      loadStatus: MonthLoadBucket['loadStatus'];
      advisoryText: string;
      goalTitles: string[];
    }
  >;
  aiText: string;
}

export function normalizeAppSource(raw: unknown): ConnectedAppSource {
  if (
    raw === 'quran_mushaf' ||
    raw === 'study_site' ||
    raw === 'arabic' ||
    raw === 'personal' ||
    raw === 'focuspair'
  ) {
    return raw;
  }
  return 'focuspair';
}

export function normalizeEffortLevel(raw: unknown): GoalEffortLevel {
  if (raw === 'light' || raw === 'moderate' || raw === 'high') {
    return raw;
  }
  return 'moderate';
}

export function inferEffortLevel(goal: GoalPlan): GoalEffortLevel {
  if (goal.effortLevel) return normalizeEffortLevel(goal.effortLevel);
  if ((goal.steps?.length ?? goal.totalSteps ?? 0) >= 21 || goal.cadence === 'month') {
    return 'high';
  }
  return 'moderate';
}

export function computeGoalProgressStats(goal: GoalPlan): GoalProgressSnapshot {
  const steps = Array.isArray(goal.steps) ? goal.steps : [];
  const totalSteps = Math.max(1, steps.length || goal.totalSteps || 1);
  let completedSteps = 0;
  const samplePendingItems: string[] = [];

  for (const step of steps) {
    const filledEntries = [
      ...(step.priorities ?? []),
      ...(step.todos ?? []),
    ].filter((item) => item.text && item.text.trim().length > 0);

    const stepDone =
      step.status === 'done' ||
      (filledEntries.length > 0 && filledEntries.every((item) => item.status === 'done'));

    if (stepDone) {
      completedSteps += 1;
    } else {
      for (const entry of filledEntries) {
        if (entry.status !== 'done' && entry.status !== 'missed' && samplePendingItems.length < 4) {
          samplePendingItems.push(entry.text.trim());
        }
      }
      if (step.taskText && step.taskText.trim() && samplePendingItems.length < 4) {
        samplePendingItems.push(step.taskText.trim());
      }
    }
  }

  const progressPercent = Math.min(
    100,
    Math.max(0, Math.round((completedSteps / totalSteps) * 100))
  );

  return {
    totalSteps,
    completedSteps,
    progressPercent,
    samplePendingItems,
  };
}

function enumerateMonthsInclusive(startMonth: string, endMonth: string): string[] {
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

export function extractGoalMonthKeys(goal: GoalPlan): string[] {
  const monthSet = new Set<string>();

  if (goal.startMonth && /^\d{4}-\d{2}$/.test(goal.startMonth)) {
    for (const mk of enumerateMonthsInclusive(
      goal.startMonth,
      goal.endMonth ?? goal.startMonth
    )) {
      monthSet.add(mk);
    }
  }

  if (goal.startDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.startDate)) {
    const sm = goal.startDate.slice(0, 7);
    const em =
      goal.endDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.endDate)
        ? goal.endDate.slice(0, 7)
        : sm;
    for (const mk of enumerateMonthsInclusive(sm, em)) {
      monthSet.add(mk);
    }
  }

  for (const step of goal.steps ?? []) {
    if (step.monthKey && /^\d{4}-\d{2}$/.test(step.monthKey)) {
      monthSet.add(step.monthKey);
    } else if (step.dateLabel && /^\d{4}-\d{2}-\d{2}$/.test(step.dateLabel)) {
      monthSet.add(step.dateLabel.slice(0, 7));
    }
  }

  if (monthSet.size === 0) {
    const d = new Date(goal.createdAt || Date.now());
    monthSet.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }

  return Array.from(monthSet).sort();
}

export function formatMonthKeyFull(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function buildDateWindowLabel(goal: GoalPlan, fallbackMonths: string[]): string {
  if (goal.startMonth) {
    return goal.endMonth && goal.endMonth !== goal.startMonth
      ? `${goal.startMonth} to ${goal.endMonth}`
      : goal.startMonth;
  }
  if (goal.startDate) {
    return goal.endDate && goal.endDate !== goal.startDate
      ? `${goal.startDate} to ${goal.endDate}`
      : goal.startDate;
  }
  return fallbackMonths[0] ?? 'Ongoing';
}

function emptyAppCounts(): Record<ConnectedAppSource, number> {
  return {
    focuspair: 0,
    quran_mushaf: 0,
    study_site: 0,
    arabic: 0,
    personal: 0,
  };
}

export function buildConnectedTimelineDigest(
  goals: GoalPlan[],
  activeDailyPlan?: DailyPlanRecord
): ConnectedTimelineDigest {
  const monthBucketsRaw = new Map<string, MonthLoadBucket>();

  for (const goal of goals) {
    const appSource = normalizeAppSource(goal.appSource);
    const effortLevel = inferEffortLevel(goal);
    const progress = computeGoalProgressStats(goal);
    const monthKeys = extractGoalMonthKeys(goal);
    const compactGoal: CompactTimelineGoal = {
      id: goal.id,
      title: goal.title,
      appSource,
      appLabel: APP_SOURCE_META[appSource].label,
      effortLevel,
      cadence: goal.cadence,
      dateWindow: buildDateWindowLabel(goal, monthKeys),
      totalSteps: progress.totalSteps,
      completedSteps: progress.completedSteps,
      progressPercent: progress.progressPercent,
      samplePendingItems: progress.samplePendingItems,
      ...(goal.externalSummary ? { externalSummary: goal.externalSummary } : {}),
    };

    for (const monthKey of monthKeys) {
      let bucket = monthBucketsRaw.get(monthKey);
      if (!bucket) {
        bucket = {
          monthKey,
          monthLabel: formatMonthKeyFull(monthKey),
          year: monthKey.slice(0, 4),
          totalGoals: 0,
          highCount: 0,
          moderateCount: 0,
          lightCount: 0,
          loadScore: 0,
          loadStatus: 'open',
          advisoryText: '',
          byApp: emptyAppCounts(),
          goals: [],
        };
        monthBucketsRaw.set(monthKey, bucket);
      }

      bucket.goals.push(compactGoal);
      bucket.totalGoals += 1;
      bucket.byApp[appSource] += 1;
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

  const months = Array.from(monthBucketsRaw.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((bucket) => {
      let loadStatus: MonthLoadBucket['loadStatus'] = 'open';
      let advisoryText = 'Light month — comfortable room for new study goals.';
      if (bucket.highCount >= 2 || bucket.loadScore >= 8 || bucket.totalGoals >= 5) {
        loadStatus = 'heavy';
        advisoryText = `Heavy load (${bucket.highCount} high-effort, ${bucket.totalGoals} total goals). Keep additional study targets light so you do not over-commit.`;
      } else if (bucket.highCount === 1 || bucket.loadScore >= 5 || bucket.totalGoals >= 3) {
        loadStatus = 'busy';
        advisoryText = `Busy month (${bucket.totalGoals} active goals). Aim for balanced or gentle daily targets.`;
      } else if (bucket.totalGoals >= 1) {
        loadStatus = 'balanced';
        advisoryText = `Balanced month (${bucket.totalGoals} active goal${bucket.totalGoals === 1 ? '' : 's'}). Manageable capacity for steady progress.`;
      }
      return {
        ...bucket,
        loadStatus,
        advisoryText,
      };
    });

  const monthsMap: Record<string, MonthLoadBucket> = {};
  const compactSummaryMap: ConnectedTimelineDigest['compactSummaryMap'] = {};
  for (const m of months) {
    monthsMap[m.monthKey] = m;
    compactSummaryMap[m.monthKey] = {
      monthLabel: m.monthLabel,
      totalGoals: m.totalGoals,
      highCount: m.highCount,
      loadStatus: m.loadStatus,
      advisoryText: m.advisoryText,
      goalTitles: m.goals.map((g) => `[${g.appLabel}] ${g.title}`).slice(0, 12),
    };
  }

  const yearMap = new Map<string, YearLoadBucket>();
  for (const m of months) {
    let yb = yearMap.get(m.year);
    if (!yb) {
      yb = {
        year: m.year,
        totalGoals: 0,
        highCount: 0,
        moderateCount: 0,
        lightCount: 0,
        byApp: emptyAppCounts(),
        months: [],
      };
      yearMap.set(m.year, yb);
    }
    yb.months.push(m);
  }

  // Deduplicate goal counts at the year level so multi-month goals count once per year
  for (const yb of yearMap.values()) {
    const seenGoalIds = new Set<string>();
    for (const m of yb.months) {
      for (const g of m.goals) {
        if (seenGoalIds.has(g.id)) continue;
        seenGoalIds.add(g.id);
        yb.totalGoals += 1;
        yb.byApp[g.appSource] += 1;
        if (g.effortLevel === 'high') yb.highCount += 1;
        else if (g.effortLevel === 'moderate') yb.moderateCount += 1;
        else yb.lightCount += 1;
      }
    }
  }

  const years = Array.from(yearMap.values()).sort((a, b) => a.year.localeCompare(b.year));

  // Build LLM-friendly Markdown/plain-text digest
  const lines: string[] = [];
  const nowIso = new Date().toISOString();
  lines.push('# FocusPair Connected Goals & Capacity Context');
  lines.push(`Generated: ${nowIso}`);
  lines.push(`Total Active Goals Tracked: ${goals.length}`);
  lines.push('');
  lines.push('## Instructions for Connected Study & Quran AI Assistants');
  lines.push(
    '- Use this monthly and yearly schedule to understand all commitments across FocusPair, Quran Mushaf, Study Website, and Personal goals.'
  );
  lines.push(
    '- Before proposing a demanding or high-volume study plan in any month marked HEAVY or BUSY, warn the user gently and suggest a lighter pace.'
  );
  lines.push('');

  if (activeDailyPlan) {
    const dailyPriorities = (activeDailyPlan.priorities ?? []).filter((p) => p.text.trim());
    const dailyTodos = (activeDailyPlan.todos ?? []).filter((t) => t.text.trim());
    if (dailyPriorities.length > 0 || dailyTodos.length > 0) {
      lines.push(`## Today (${activeDailyPlan.dateKey})`);
      for (const p of dailyPriorities) {
        lines.push(`- [PRIORITY | ${p.status.toUpperCase()}] ${p.text.trim()}`);
      }
      for (const t of dailyTodos) {
        lines.push(`- [TODO | ${t.status.toUpperCase()}] ${t.text.trim()}`);
      }
      lines.push('');
    }
  }

  if (years.length > 0) {
    lines.push('## Yearly Overview');
    for (const y of years) {
      const arabicNote = y.byApp.arabic > 0 ? `, Arabic: ${y.byApp.arabic}` : '';
      lines.push(
        `- ${y.year}: ${y.totalGoals} total goal(s) (High: ${y.highCount}, Balanced: ${y.moderateCount}, Light: ${y.lightCount}) | Quran Mushaf: ${y.byApp.quran_mushaf}, Study Website: ${y.byApp.study_site}, FocusPair/Personal: ${y.byApp.focuspair + y.byApp.personal}${arabicNote}`
      );
    }
    lines.push('');
  }

  if (months.length > 0) {
    lines.push('## Month-by-Month Timing & Load Balance');
    for (const m of months) {
      lines.push(
        `### ${m.monthKey} (${m.monthLabel}) — Load: ${m.loadStatus.toUpperCase()}`
      );
      lines.push(`Advice: ${m.advisoryText}`);
      for (const g of m.goals) {
        const pendingNote =
          g.samplePendingItems.length > 0
            ? ` | Next: ${g.samplePendingItems.slice(0, 2).join('; ')}`
            : '';
        const extNote = g.externalSummary ? ` | Note: ${g.externalSummary}` : '';
        lines.push(
          `- [${g.appLabel}] [${g.effortLevel.toUpperCase()}] "${g.title}" (${g.dateWindow}, ${g.completedSteps}/${g.totalSteps} steps = ${g.progressPercent}%)${pendingNote}${extNote}`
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
    generatedAtIso: nowIso,
    totalGoals: goals.length,
    years,
    months,
    monthsMap,
    compactSummaryMap,
    aiText: lines.join('\n').trim(),
  };
}
