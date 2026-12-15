import { useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckSquare,
  Download,
  Droplets,
  Eraser,
  LayoutGrid,
  ListChecks,
  Minus,
  Plus,
  Printer,
  RotateCcw,
} from 'lucide-react';
import type { DailyPlanRecord, StudySessionCard } from '../types';

type PrintableTemplateId =
  | 'daylog'
  | 'current'
  | 'priorities35'
  | 'weekly_monthly'
  | 'menstrual';

interface PrintableStudioViewProps {
  activeDailyPlan: DailyPlanRecord;
  activeCard: StudySessionCard | null;
}

const TEMPLATE_OPTIONS: Array<{
  id: PrintableTemplateId;
  label: string;
  desc: string;
  icon: typeof CalendarDays;
}> = [
  {
    id: 'daylog',
    label: 'Day Log Grid',
    desc: 'A4 hourly B&W grid (custom hours, AM/PM, 1 or 2 stacked)',
    icon: CalendarDays,
  },
  {
    id: 'current',
    label: 'Current Checklist',
    desc: '# Notes column + Topic/Date + custom number of to-do lines (default 15)',
    icon: ListChecks,
  },
  {
    id: 'priorities35',
    label: '3 Priorities + 5 To-Do',
    desc: 'Divide A4 into any number of smaller cut-out cards',
    icon: LayoutGrid,
  },
  {
    id: 'weekly_monthly',
    label: 'Weekly / Monthly Checklist',
    desc: 'One unified B&W sheet: set any card count, columns, and lines/days',
    icon: CheckSquare,
  },
  {
    id: 'menstrual',
    label: 'Menstrual Checklist',
    desc: 'Divides cycle days into phases or equal groups on A4',
    icon: Droplets,
  },
];

function clampInt(raw: string | number, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function NumericInput({
  value,
  min,
  max,
  fallback,
  onCommit,
  ariaLabel,
  className = 'bio-input font-mono-tabular w-16 rounded px-2 py-1 text-center text-xs',
}: {
  value: number;
  min: number;
  max: number;
  fallback: number;
  onCommit: (next: number) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={ariaLabel}
      value={draft ?? String(value)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === '') return;
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onCommit(parsed);
        }
      }}
      onBlur={() => {
        if (draft !== null) {
          onCommit(clampInt(draft, min, max, fallback));
          setDraft(null);
        }
      }}
      className={className}
    />
  );
}

function buildHourlySlots(
  startHour12: number,
  startMeridiem: 'am' | 'pm',
  totalHours: number
): string[] {
  const safeHour = Math.max(1, Math.min(12, startHour12));
  const start24 =
    startMeridiem === 'am' ? (safeHour === 12 ? 0 : safeHour) : safeHour === 12 ? 12 : safeHour + 12;
  const out: string[] = [];
  for (let i = 0; i < totalHours; i++) {
    const h24 = (start24 + i) % 24;
    const mer = h24 < 12 ? 'am' : 'pm';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    out.push(`${h12} ${mer}`);
  }
  return out;
}

interface MenstrualGroup {
  title: string;
  subtitle: string;
  days: number[];
}

function buildMenstrualGroups(
  totalDays: number,
  periodDays: number,
  divideMode: 'phases' | 'equal',
  equalGroupCount: number
): MenstrualGroup[] {
  const safeTotal = clampInt(totalDays, 14, 60, 28);
  const safePeriod = clampInt(periodDays, 1, Math.min(15, safeTotal - 3), 6);

  if (divideMode === 'phases') {
    // Anchor ovulation ~14 days before cycle end, ensuring every phase gets sensible range
    const ovulationCenter = Math.max(safePeriod + 2, Math.min(safeTotal - 2, safeTotal - 14));
    const ovStart = Math.max(safePeriod + 1, ovulationCenter - 1);
    const ovEnd = Math.min(safeTotal - 1, ovulationCenter + 1);

    const groups: MenstrualGroup[] = [];

    groups.push({
      title: `Phase 1 · Menstrual (Days 1–${safePeriod})`,
      subtitle: `${safePeriod} days`,
      days: Array.from({ length: safePeriod }, (_, i) => i + 1),
    });

    if (ovStart > safePeriod + 1) {
      const fCount = ovStart - (safePeriod + 1);
      groups.push({
        title: `Phase 2 · Follicular (Days ${safePeriod + 1}–${ovStart - 1})`,
        subtitle: `${fCount} days`,
        days: Array.from({ length: fCount }, (_, i) => safePeriod + 1 + i),
      });
    }

    const ovCount = Math.max(1, ovEnd - ovStart + 1);
    groups.push({
      title: `Phase 3 · Ovulation Window (Days ${ovStart}–${ovEnd})`,
      subtitle: `${ovCount} days`,
      days: Array.from({ length: ovCount }, (_, i) => ovStart + i),
    });

    if (ovEnd < safeTotal) {
      const lCount = safeTotal - ovEnd;
      groups.push({
        title: `Phase 4 · Luteal (Days ${ovEnd + 1}–${safeTotal})`,
        subtitle: `${lCount} days`,
        days: Array.from({ length: lCount }, (_, i) => ovEnd + 1 + i),
      });
    }

    return groups;
  }

  // Divide cycle days evenly into N equal groups
  const safeParts = clampInt(equalGroupCount, 2, Math.min(10, safeTotal), 4);
  const baseSize = Math.floor(safeTotal / safeParts);
  const remainder = safeTotal % safeParts;
  const groups: MenstrualGroup[] = [];
  let cursor = 1;
  for (let g = 0; g < safeParts; g++) {
    const size = baseSize + (g < remainder ? 1 : 0);
    const start = cursor;
    const end = cursor + size - 1;
    cursor = end + 1;
    groups.push({
      title: `Part ${g + 1} · Days ${start}–${end}`,
      subtitle: `${size} days · ${start <= safePeriod ? 'Includes Menstrual' : 'Cycle Tracking'}`,
      days: Array.from({ length: size }, (_, i) => start + i),
    });
  }
  return groups;
}

export function PrintableStudioView({
  activeDailyPlan,
  activeCard,
}: PrintableStudioViewProps) {
  const [template, setTemplate] = useState<PrintableTemplateId>('daylog');

  // 1. Day Log Grid (Image 3)
  const [blocksPerPage, setBlocksPerPage] = useState<1 | 2>(2);
  const [startHour, setStartHour] = useState<number>(3);
  const [startMeridiem, setStartMeridiem] = useState<'am' | 'pm'>('am');
  const [dayHoursCount, setDayHoursCount] = useState<number>(24);
  const [showDayDateHeader, setShowDayDateHeader] = useState<boolean>(false);
  const [dayDateText, setDayDateText] = useState<string>('Date: ______________');
  const [daySlots, setDaySlots] = useState<string[]>(() => buildHourlySlots(3, 'am', 24));
  const [dayNotes, setDayNotes] = useState<Record<number, string>>({});

  // 2. Current Checklist (Basic To-Do List + # Notes Sidebar)
  const [currentTitle, setCurrentTitle] = useState<string>('CURRENT CHECKLIST');
  const [currentTopic, setCurrentTopic] = useState<string>('Topic:');
  const [currentDate, setCurrentDate] = useState<string>('Date: ______________');
  const [currentNotesHeader, setCurrentNotesHeader] = useState<string>('# Notes');
  const [currentNotesBody, setCurrentNotesBody] = useState<string>('');
  const [showCurrentNotesSidebar, setShowCurrentNotesSidebar] = useState<boolean>(true);
  const [currentPerPage, setCurrentPerPage] = useState<1 | 2>(1);
  const [currentLineCount, setCurrentLineCount] = useState<number>(15);
  const [currentLines, setCurrentLines] = useState<string[]>(() =>
    Array.from({ length: 15 }, () => '')
  );

  // 3. Priorities + To-Do Mini Cards (Image 2 — divide A4 into ANY smaller count)
  const [p35CardsCount, setP35CardsCount] = useState<number>(10);
  const [p35Columns, setP35Columns] = useState<number>(2);
  const [p35PriorityCount, setP35PriorityCount] = useState<number>(3);
  const [p35TodoCount, setP35TodoCount] = useState<number>(5);
  const [p35LayoutStyle, setP35LayoutStyle] = useState<'stacked' | 'split'>('stacked');
  const [p35PriorityHeading, setP35PriorityHeading] = useState<string>('Priorities');
  const [p35TodoHeading, setP35TodoHeading] = useState<string>('To-Do');
  const [p35ShowLabels, setP35ShowLabels] = useState<boolean>(false);
  const [p35PrefillPriorities, setP35PrefillPriorities] = useState<string[]>(['', '', '']);
  const [p35PrefillTodos, setP35PrefillTodos] = useState<string[]>(['', '', '', '', '']);

  // 4. Weekly / Monthly Checklist (Renamed from Mini Checklists & merged Weekly+Monthly into ONE unified feature!)
  const [wmTitle, setWmTitle] = useState<string>('WEEKLY / MONTHLY CHECKLIST');
  const [wmSubline, setWmSubline] = useState<string>('Topic / Dates:');
  const [wmShowSubline, setWmShowSubline] = useState<boolean>(false);
  const [wmCardsCount, setWmCardsCount] = useState<number>(12);
  const [wmColumns, setWmColumns] = useState<number>(3);
  const [wmLinesPerCard, setWmLinesPerCard] = useState<number>(7);
  const [wmCheckboxShape, setWmCheckboxShape] = useState<'square' | 'circle'>('circle');
  const [wmLineNumbering, setWmLineNumbering] = useState<'blank' | 'numbers' | 'days'>('blank');
  const [wmPrefillLines, setWmPrefillLines] = useState<string[]>(() =>
    Array.from({ length: 7 }, () => '')
  );

  // 5. Menstrual Checklist (Divides cycle days into phases or equal groups on A4)
  const [menstrualTitle, setMenstrualTitle] = useState<string>('MENSTRUAL / CYCLE CHECKLIST');
  const [menstrualStartLine, setMenstrualStartLine] = useState<string>('Cycle Start Date: ______________');
  const [menstrualTotalDays, setMenstrualTotalDays] = useState<number>(28);
  const [menstrualPeriodDays, setMenstrualPeriodDays] = useState<number>(6);
  const [menstrualDivideMode, setMenstrualDivideMode] = useState<'phases' | 'equal'>('phases');
  const [menstrualEqualParts, setMenstrualEqualParts] = useState<number>(4);
  const [menstrualShowNotes, setMenstrualShowNotes] = useState<boolean>(true);
  const [menstrualNotesText, setMenstrualNotesText] = useState<string>('');
  const [menstrualDayLabels, setMenstrualDayLabels] = useState<Record<number, string>>({});

  const menstrualGroups = useMemo(
    () =>
      buildMenstrualGroups(
        menstrualTotalDays,
        menstrualPeriodDays,
        menstrualDivideMode,
        menstrualEqualParts
      ),
    [menstrualDivideMode, menstrualEqualParts, menstrualPeriodDays, menstrualTotalDays]
  );

  const updateDayGridConfig = (h12: number, mer: 'am' | 'pm', totalHrs: number) => {
    const safeTotal = clampInt(totalHrs, 2, 48, 24);
    setStartHour(h12);
    setStartMeridiem(mer);
    setDayHoursCount(safeTotal);
    setDaySlots(buildHourlySlots(h12, mer, safeTotal));
  };

  const applyCurrentLineCount = (nextCountRaw: number) => {
    const safe = clampInt(nextCountRaw, 1, 45, 15);
    setCurrentLineCount(safe);
    setCurrentLines((prev) => Array.from({ length: safe }, (_, i) => prev[i] ?? ''));
  };

  const applyP35PriorityCount = (nextRaw: number) => {
    const safe = clampInt(nextRaw, 0, 10, 3);
    setP35PriorityCount(safe);
    setP35PrefillPriorities((prev) => Array.from({ length: safe }, (_, i) => prev[i] ?? ''));
  };

  const applyP35TodoCount = (nextRaw: number) => {
    const safe = clampInt(nextRaw, 1, 15, 5);
    setP35TodoCount(safe);
    setP35PrefillTodos((prev) => Array.from({ length: safe }, (_, i) => prev[i] ?? ''));
  };

  const applyWmLinesCount = (nextRaw: number) => {
    const safe = clampInt(nextRaw, 1, 62, 7);
    setWmLinesPerCard(safe);
    setWmPrefillLines((prev) => Array.from({ length: safe }, (_, i) => prev[i] ?? ''));
  };

  const handleFillFromActive = () => {
    const dailyTexts = [
      ...activeDailyPlan.priorities.map((p) => p.text.trim()).filter(Boolean),
      ...activeDailyPlan.todos.map((t) => t.text.trim()).filter(Boolean),
    ];
    const cardTexts = (activeCard?.tasks ?? []).map((t) => t.title.trim()).filter(Boolean);
    const merged = Array.from(new Set([...dailyTexts, ...cardTexts]));

    if (template === 'current') {
      setCurrentLines(Array.from({ length: currentLineCount }, (_, idx) => merged[idx] ?? ''));
    } else if (template === 'priorities35') {
      const pris = activeDailyPlan.priorities.map((p) => p.text.trim()).filter(Boolean);
      const todos = activeDailyPlan.todos.map((t) => t.text.trim()).filter(Boolean);
      setP35PrefillPriorities(
        Array.from({ length: p35PriorityCount }, (_, idx) => pris[idx] ?? '')
      );
      setP35PrefillTodos(
        Array.from({ length: p35TodoCount }, (_, idx) => todos[idx] ?? cardTexts[idx] ?? '')
      );
    } else if (template === 'weekly_monthly') {
      setWmPrefillLines(Array.from({ length: wmLinesPerCard }, (_, idx) => merged[idx] ?? ''));
    }
  };

  const handleClearEdits = () => {
    if (template === 'daylog') {
      setDayNotes({});
      setDaySlots(buildHourlySlots(startHour, startMeridiem, dayHoursCount));
    } else if (template === 'current') {
      setCurrentNotesBody('');
      setCurrentLines(Array.from({ length: currentLineCount }, () => ''));
    } else if (template === 'priorities35') {
      setP35PrefillPriorities(Array.from({ length: p35PriorityCount }, () => ''));
      setP35PrefillTodos(Array.from({ length: p35TodoCount }, () => ''));
    } else if (template === 'weekly_monthly') {
      setWmPrefillLines(Array.from({ length: wmLinesPerCard }, () => ''));
    } else if (template === 'menstrual') {
      setMenstrualDayLabels({});
      setMenstrualNotesText('');
    }
  };

  const renderDayLogBlock = (blockIndex: number) => {
    const half = Math.ceil(daySlots.length / 2);
    const leftSlots = daySlots.slice(0, half);
    const rightSlots = daySlots.slice(half);
    const rowCount = Math.max(leftSlots.length, rightSlots.length);

    return (
      <div
        key={blockIndex}
        className="w-full border-[2px] border-black bg-white text-black print-avoid-break"
      >
        {showDayDateHeader && (
          <div className="border-b-[1.5px] border-black px-2.5 py-1 text-[11px] font-semibold">
            <input
              type="text"
              value={dayDateText}
              onChange={(e) => setDayDateText(e.target.value)}
              aria-label="Day log date header"
              className="w-full bg-transparent text-[11px] font-semibold text-black focus:outline-none"
            />
          </div>
        )}
        <table className="w-full border-collapse table-fixed text-black">
          <tbody>
            {Array.from({ length: rowCount }).map((_, rIdx) => {
              const leftIdx = rIdx;
              const rightIdx = half + rIdx;
              const leftSlot = leftSlots[rIdx];
              const rightSlot = rightSlots[rIdx];
              const isLast = rIdx === rowCount - 1;
              const rowHeight =
                blocksPerPage === 2
                  ? rowCount > 12
                    ? 'h-[24px]'
                    : 'h-[28px]'
                  : rowCount > 12
                    ? 'h-[40px]'
                    : 'h-[52px]';

              return (
                <tr key={rIdx} className={!isLast ? 'border-b border-black' : ''}>
                  <td
                    className={`w-[12%] border-r-[2px] border-black px-1 text-center align-middle ${rowHeight}`}
                  >
                    {leftSlot !== undefined && (
                      <input
                        type="text"
                        value={leftSlot}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDaySlots((prev) =>
                            prev.map((s, i) => (i === leftIdx ? val : s))
                          );
                        }}
                        aria-label={`Left slot ${leftIdx + 1}`}
                        className="w-full bg-transparent text-center text-[11px] font-medium text-black focus:outline-none"
                      />
                    )}
                  </td>
                  <td
                    className={`w-[38%] border-r-[2px] border-black px-2 align-middle ${rowHeight}`}
                  >
                    {leftSlot !== undefined && (
                      <input
                        type="text"
                        value={dayNotes[blockIndex * 100 + leftIdx] ?? ''}
                        onChange={(e) =>
                          setDayNotes((prev) => ({
                            ...prev,
                            [blockIndex * 100 + leftIdx]: e.target.value,
                          }))
                        }
                        aria-label={`Note for ${leftSlot}`}
                        className="w-full bg-transparent text-[11px] text-black focus:outline-none"
                      />
                    )}
                  </td>
                  <td
                    className={`w-[12%] border-r-[2px] border-black px-1 text-center align-middle ${rowHeight}`}
                  >
                    {rightSlot !== undefined && (
                      <input
                        type="text"
                        value={rightSlot}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDaySlots((prev) =>
                            prev.map((s, i) => (i === rightIdx ? val : s))
                          );
                        }}
                        aria-label={`Right slot ${rightIdx + 1}`}
                        className="w-full bg-transparent text-center text-[11px] font-medium text-black focus:outline-none"
                      />
                    )}
                  </td>
                  <td className={`w-[38%] px-2 align-middle ${rowHeight}`}>
                    {rightSlot !== undefined && (
                      <input
                        type="text"
                        value={dayNotes[blockIndex * 100 + rightIdx] ?? ''}
                        onChange={(e) =>
                          setDayNotes((prev) => ({
                            ...prev,
                            [blockIndex * 100 + rightIdx]: e.target.value,
                          }))
                        }
                        aria-label={`Note for ${rightSlot}`}
                        className="w-full bg-transparent text-[11px] text-black focus:outline-none"
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderCurrentChecklistBlock = (blockIdx: number) => {
    const compact = currentPerPage === 2 || currentLineCount > 20;
    return (
      <div
        key={blockIdx}
        className={`flex border-[1.75px] border-black bg-white text-black print-avoid-break ${
          currentPerPage === 2 ? 'min-h-[380px]' : 'min-h-[930px]'
        }`}
      >
        {showCurrentNotesSidebar && (
          <div className="flex w-[27%] shrink-0 flex-col border-r-[1.5px] border-black p-3 sm:p-4">
            <input
              type="text"
              value={currentNotesHeader}
              onChange={(e) => setCurrentNotesHeader(e.target.value)}
              aria-label="Notes column heading"
              className="mb-2 w-full bg-transparent text-sm font-bold text-black sm:text-base focus:outline-none"
            />
            <textarea
              value={currentNotesBody}
              onChange={(e) => setCurrentNotesBody(e.target.value)}
              placeholder="Write any notes here"
              aria-label="Notes column body"
              className="flex-1 resize-none bg-transparent text-xs leading-relaxed text-black placeholder:text-neutral-500 focus:outline-none"
            />
          </div>
        )}

        <div className={`flex min-w-0 flex-1 flex-col ${compact ? 'p-3.5' : 'p-5'}`}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b-[1.5px] border-black pb-2">
            <div className="min-w-0 flex-1 space-y-1">
              <input
                type="text"
                value={currentTitle}
                onChange={(e) => setCurrentTitle(e.target.value)}
                aria-label="Current checklist title"
                className="w-full bg-transparent text-sm font-bold tracking-wide uppercase text-black sm:text-base focus:outline-none"
              />
              <input
                type="text"
                value={currentTopic}
                onChange={(e) => setCurrentTopic(e.target.value)}
                aria-label="Current checklist topic"
                className="w-full border-b border-dotted border-black bg-transparent pb-0.5 text-xs text-black focus:outline-none"
              />
            </div>
            <input
              type="text"
              value={currentDate}
              onChange={(e) => setCurrentDate(e.target.value)}
              aria-label="Current checklist date"
              className="w-36 bg-transparent text-right text-xs font-medium text-black focus:outline-none"
            />
          </div>

          <div
            className={`flex flex-1 flex-col justify-between ${
              compact ? 'gap-1.5' : 'gap-2.5'
            }`}
          >
            {currentLines.map((lineText, idx) => (
              <div key={idx} className="flex items-end gap-2.5">
                <span className="w-5 shrink-0 text-right font-mono-tabular text-[11px] font-semibold text-black">
                  {idx + 1}.
                </span>
                <span
                  className={`shrink-0 border-[1.75px] border-black bg-white ${
                    compact ? 'h-4 w-4' : 'h-5 w-5'
                  }`}
                />
                <input
                  type="text"
                  value={lineText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCurrentLines((prev) => prev.map((v, i) => (i === idx ? val : v)));
                  }}
                  aria-label={`Checklist line ${idx + 1}`}
                  className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                    compact ? 'h-5 text-xs' : 'h-6 text-sm'
                  }`}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // Auto-scale density for Priorities + To-Do cards inside A4
  const p35Cols = clampInt(p35Columns, 1, 5, 2);
  const p35Total = clampInt(p35CardsCount, 1, 36, 10);
  const p35Rows = Math.ceil(p35Total / p35Cols);
  const p35Dense = p35Rows >= 6 || p35Cols >= 3 || p35PriorityCount + p35TodoCount > 9;
  const p35UltraDense = p35Rows >= 8 || p35Cols >= 4;

  // Auto-scale density for Weekly / Monthly Checklist cards inside A4
  const wmCols = clampInt(wmColumns, 1, 6, 3);
  const wmTotal = clampInt(wmCardsCount, 1, 36, 12);
  const wmRows = Math.ceil(wmTotal / wmCols);
  const wmDense = wmRows >= 5 || wmCols >= 4 || wmLinesPerCard >= 14;

  return (
    <main className="print-root relative z-10 mx-auto flex w-full max-w-[1160px] flex-1 flex-col gap-4 overflow-y-auto px-3 py-4 sm:px-6 lg:px-8 quiet-scroll">
      {/* Controls & Template Picker (Hidden automatically when printing) */}
      <section className="no-print glass-panel rounded-2xl p-3.5 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-cyan-200/12 pb-3.5">
          <div>
            <h1 className="font-display text-base font-semibold text-slate-100 sm:text-xl">
              Pure Black &amp; White A4 Print Studio
            </h1>
            <p className="mt-0.5 text-xs text-slate-300/80">
              Sized for A4 paper (210 × 297 mm). Type any number of lines, cards, or cycle days below, edit directly on the sheet, and print in pure B&amp;W ink.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(template === 'current' ||
              template === 'priorities35' ||
              template === 'weekly_monthly') && (
              <button
                type="button"
                onClick={handleFillFromActive}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/20 bg-cyan-400/[0.06] px-3 py-1.5 text-xs font-medium text-cyan-100 hover:border-cyan-300/45"
              >
                <Download className="h-3.5 w-3.5" />
                Fill from Active Tasks
              </button>
            )}
            <button
              type="button"
              onClick={handleClearEdits}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-cyan-200/20 bg-slate-950/50 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-300/40"
            >
              <Eraser className="h-3.5 w-3.5" />
              Blank Sheet
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="bio-btn-primary flex cursor-pointer items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold"
            >
              <Printer className="h-3.5 w-3.5" />
              Print A4 (B&amp;W)
            </button>
          </div>
        </div>

        {/* Template Selector Grid */}
        <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {TEMPLATE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = template === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTemplate(opt.id)}
                className={`flex cursor-pointer flex-col items-start rounded-xl border p-2.5 text-left transition-all ${
                  active
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/14 bg-[#04111b]/65 text-slate-200 hover:border-cyan-300/40'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                  <span className="leading-tight">{opt.label}</span>
                </div>
                <span className="mt-1 text-[10px] leading-snug text-slate-400">
                  {opt.desc}
                </span>
              </button>
            );
          })}
        </div>

        {/* Per-Template Controls */}
        <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-cyan-200/10 pt-3 text-xs text-slate-200">
          {template === 'daylog' && (
            <>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">On A4 Page:</span>
                {([2, 1] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setBlocksPerPage(cnt)}
                    className={`cursor-pointer rounded border px-2.5 py-1 text-xs font-medium ${
                      blocksPerPage === cnt
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {cnt === 2 ? '2 Stacked (Half-A4 each)' : '1 Full A4'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">Start Time:</span>
                <select
                  aria-label="Start hour"
                  value={startHour}
                  onChange={(e) =>
                    updateDayGridConfig(
                      Number.parseInt(e.target.value, 10) || 3,
                      startMeridiem,
                      dayHoursCount
                    )
                  }
                  className="bio-input rounded px-2 py-1 text-xs"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
                <div className="flex rounded border border-cyan-200/15 bg-slate-950/60 p-0.5">
                  {(['am', 'pm'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateDayGridConfig(startHour, m, dayHoursCount)}
                      className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold uppercase ${
                        startMeridiem === m ? 'bg-cyan-400/25 text-cyan-100' : 'text-slate-400'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Hours shown:</span>
                <NumericInput
                  ariaLabel="Hours shown"
                  min={2}
                  max={48}
                  fallback={24}
                  value={dayHoursCount}
                  onCommit={(val) => updateDayGridConfig(startHour, startMeridiem, val)}
                />
              </label>

              <button
                type="button"
                onClick={() => setShowDayDateHeader((v) => !v)}
                className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                  showDayDateHeader
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/50 text-slate-300'
                }`}
              >
                {showDayDateHeader ? 'Hide Date Line' : '+ Date Line'}
              </button>
              <button
                type="button"
                onClick={() => updateDayGridConfig(3, 'am', 24)}
                className="flex cursor-pointer items-center gap-1 rounded border border-cyan-200/15 bg-slate-950/50 px-2.5 py-1 text-xs text-slate-300 hover:text-cyan-100"
              >
                <RotateCcw className="h-3 w-3" /> Reset 3am–2am
              </button>
            </>
          )}

          {template === 'current' && (
            <>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Number of Lines:</span>
                <NumericInput
                  ariaLabel="Number of lines"
                  min={1}
                  max={45}
                  fallback={15}
                  value={currentLineCount}
                  onCommit={applyCurrentLineCount}
                />
              </label>
              <button
                type="button"
                onClick={() => applyCurrentLineCount(currentLineCount + 1)}
                className="flex cursor-pointer items-center gap-1 rounded border border-cyan-200/20 bg-cyan-400/10 px-2.5 py-1 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20"
              >
                <Plus className="h-3 w-3" /> Add Line
              </button>
              <button
                type="button"
                onClick={() => applyCurrentLineCount(currentLineCount - 1)}
                disabled={currentLineCount <= 1}
                className="flex cursor-pointer items-center gap-1 rounded border border-cyan-200/15 bg-slate-950/50 px-2.5 py-1 text-xs text-slate-300 disabled:opacity-40"
              >
                <Minus className="h-3 w-3" /> Remove Line
              </button>
              <button
                type="button"
                onClick={() => applyCurrentLineCount(15)}
                className="cursor-pointer rounded border border-cyan-200/15 bg-slate-950/50 px-2.5 py-1 text-xs text-slate-300"
              >
                Default 15
              </button>
              <button
                type="button"
                onClick={() => setShowCurrentNotesSidebar((v) => !v)}
                className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                  showCurrentNotesSidebar
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                }`}
              >
                {showCurrentNotesSidebar ? '# Notes Column: On' : '# Notes Column: Off'}
              </button>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-400">On A4:</span>
                {([1, 2] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setCurrentPerPage(cnt)}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                      currentPerPage === cnt
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {cnt === 1 ? '1 Full A4' : '2 Stacked'}
                  </button>
                ))}
              </div>
            </>
          )}

          {template === 'priorities35' && (
            <>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Cards on A4:</span>
                <NumericInput
                  ariaLabel="Cards on A4 page"
                  min={1}
                  max={36}
                  fallback={10}
                  value={p35CardsCount}
                  onCommit={setP35CardsCount}
                />
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {[8, 10, 12, 16, 20, 24].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setP35CardsCount(preset);
                      if (preset >= 16 && p35Columns < 3) setP35Columns(4);
                    }}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                      p35CardsCount === preset
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Columns:</span>
                <NumericInput
                  ariaLabel="Columns across A4"
                  min={1}
                  max={5}
                  fallback={2}
                  value={p35Columns}
                  onCommit={setP35Columns}
                  className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Priorities:</span>
                <NumericInput
                  ariaLabel="Priority lines per card"
                  min={0}
                  max={10}
                  fallback={3}
                  value={p35PriorityCount}
                  onCommit={applyP35PriorityCount}
                  className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">To-Dos:</span>
                <NumericInput
                  ariaLabel="To-Do lines per card"
                  min={1}
                  max={15}
                  fallback={5}
                  value={p35TodoCount}
                  onCommit={applyP35TodoCount}
                  className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                />
              </label>

              <div className="flex items-center gap-1">
                {(['stacked', 'split'] as const).map((style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={() => setP35LayoutStyle(style)}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                      p35LayoutStyle === style
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {style === 'stacked' ? 'Top / Bottom' : 'Side-by-Side'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setP35ShowLabels((v) => !v)}
                className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                  p35ShowLabels
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                }`}
              >
                {p35ShowLabels ? 'Labels: On' : 'Lines Only'}
              </button>
            </>
          )}

          {template === 'weekly_monthly' && (
            <>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Cards on A4:</span>
                <NumericInput
                  ariaLabel="Weekly or monthly cards on A4"
                  min={1}
                  max={36}
                  fallback={12}
                  value={wmCardsCount}
                  onCommit={(next) => {
                    setWmCardsCount(next);
                    if (next === 1) setWmColumns(1);
                    else if (next <= 4 && wmColumns > 2) setWmColumns(2);
                  }}
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Columns:</span>
                <NumericInput
                  ariaLabel="Weekly or monthly columns"
                  min={1}
                  max={6}
                  fallback={3}
                  value={wmColumns}
                  onCommit={setWmColumns}
                  className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Lines / Days per Card:</span>
                <NumericInput
                  ariaLabel="Lines or days per card"
                  min={1}
                  max={62}
                  fallback={7}
                  value={wmLinesPerCard}
                  onCommit={applyWmLinesCount}
                />
              </label>

              <div className="flex items-center gap-1">
                {[7, 14, 30, 31].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyWmLinesCount(preset)}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                      wmLinesPerCard === preset
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                {(['blank', 'numbers', 'days'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setWmLineNumbering(mode)}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                      wmLineNumbering === mode
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {mode === 'blank' ? 'Blank' : mode === 'numbers' ? '1, 2, 3…' : 'Day 1…'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                {(['circle', 'square'] as const).map((shape) => (
                  <button
                    key={shape}
                    type="button"
                    onClick={() => setWmCheckboxShape(shape)}
                    className={`cursor-pointer rounded border px-2 py-0.5 text-xs capitalize ${
                      wmCheckboxShape === shape
                        ? 'bio-glow-chip'
                        : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                    }`}
                  >
                    {shape}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setWmShowSubline((v) => !v)}
                className={`cursor-pointer rounded border px-2 py-0.5 text-xs ${
                  wmShowSubline
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                }`}
              >
                {wmShowSubline ? 'Topic Line: On' : '+ Topic Line'}
              </button>
            </>
          )}

          {template === 'menstrual' && (
            <>
              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Total Cycle Days:</span>
                <NumericInput
                  ariaLabel="Total cycle days"
                  min={14}
                  max={60}
                  fallback={28}
                  value={menstrualTotalDays}
                  onCommit={setMenstrualTotalDays}
                />
              </label>

              <label className="flex items-center gap-1.5">
                <span className="text-slate-400">Period Days:</span>
                <NumericInput
                  ariaLabel="Period days"
                  min={1}
                  max={15}
                  fallback={6}
                  value={menstrualPeriodDays}
                  onCommit={setMenstrualPeriodDays}
                  className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                />
              </label>

              <div className="flex items-center gap-1">
                <span className="text-slate-400">Divide Days:</span>
                <button
                  type="button"
                  onClick={() => setMenstrualDivideMode('phases')}
                  className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                    menstrualDivideMode === 'phases'
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                  }`}
                >
                  By 4 Cycle Phases
                </button>
                <button
                  type="button"
                  onClick={() => setMenstrualDivideMode('equal')}
                  className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                    menstrualDivideMode === 'equal'
                      ? 'bio-glow-chip'
                      : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                  }`}
                >
                  Equal Parts
                </button>
              </div>

              {menstrualDivideMode === 'equal' && (
                <label className="flex items-center gap-1.5">
                  <span className="text-slate-400">Divide Into Parts:</span>
                  <NumericInput
                    ariaLabel="Divide cycle days into parts"
                    min={2}
                    max={10}
                    fallback={4}
                    value={menstrualEqualParts}
                    onCommit={setMenstrualEqualParts}
                    className="bio-input font-mono-tabular w-14 rounded px-2 py-1 text-center text-xs"
                  />
                </label>
              )}

              <button
                type="button"
                onClick={() => setMenstrualShowNotes((v) => !v)}
                className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                  menstrualShowNotes
                    ? 'bio-glow-chip'
                    : 'border-cyan-200/15 bg-slate-950/60 text-slate-300'
                }`}
              >
                {menstrualShowNotes ? '# Notes Box: On' : '# Notes Box: Off'}
              </button>
            </>
          )}
        </div>
      </section>

      {/* A4 Canvas Metadata Line */}
      <section className="no-print flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
        <span>
          Click any heading, hour, AM/PM, or line on the A4 sheet below to edit before printing.
        </span>
        <span className="font-mono-tabular">A4 Portrait · 210 × 297 mm · Pure B&amp;W Ink</span>
      </section>

      {/* Printable Pure Black & White A4 Sheet */}
      <div className="printable-sheet mx-auto w-full max-w-[794px] rounded-sm border border-slate-300 bg-white p-4 text-black shadow-2xl sm:min-h-[1060px] sm:p-6">
        {/* 1. DAY LOG GRID */}
        {template === 'daylog' && (
          <div className="flex flex-col gap-3">
            {Array.from({ length: blocksPerPage }).map((_, bIdx) => renderDayLogBlock(bIdx))}
          </div>
        )}

        {/* 2. CURRENT CHECKLIST (BASIC TO-DO + # NOTES SIDEBAR) */}
        {template === 'current' && (
          <div className="flex flex-col gap-3">
            {Array.from({ length: currentPerPage }).map((_, bIdx) =>
              renderCurrentChecklistBlock(bIdx)
            )}
          </div>
        )}

        {/* 3. 3 PRIORITIES + 5 TO-DO CUT-OUT CARDS (DIVIDE A4 INTO ANY COUNT) */}
        {template === 'priorities35' && (
          <div
            className="grid border-[2px] border-black bg-white text-black"
            style={{
              gridTemplateColumns: `repeat(${p35Cols}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: p35Total }).map((_, cardIdx) => {
              const colIdx = cardIdx % p35Cols;
              const rowIdx = Math.floor(cardIdx / p35Cols);
              const isLastCol = colIdx === p35Cols - 1;
              const isLastRow = rowIdx === p35Rows - 1;

              return (
                <div
                  key={cardIdx}
                  className={`print-avoid-break flex flex-col justify-between ${
                    p35UltraDense ? 'p-1.5' : p35Dense ? 'p-2.5' : 'p-3.5'
                  } ${!isLastCol ? 'border-r-[1.75px] border-black' : ''} ${
                    !isLastRow ? 'border-b-[1.75px] border-black' : ''
                  }`}
                >
                  {p35LayoutStyle === 'split' ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        {p35ShowLabels && (
                          <input
                            type="text"
                            value={p35TodoHeading}
                            onChange={(e) => setP35TodoHeading(e.target.value)}
                            aria-label="To-Do heading"
                            className="mb-1 w-full bg-transparent text-[9px] font-bold tracking-wider uppercase text-black focus:outline-none"
                          />
                        )}
                        <div className={p35UltraDense ? 'space-y-1' : 'space-y-1.5'}>
                          {Array.from({ length: p35TodoCount }).map((__, tIdx) => (
                            <div key={tIdx} className="flex items-end gap-1.5">
                              <span
                                className={`mb-0.5 shrink-0 border border-black bg-white ${
                                  p35UltraDense ? 'h-2.5 w-2.5' : 'h-3 w-3'
                                }`}
                              />
                              <input
                                type="text"
                                value={p35PrefillTodos[tIdx] ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setP35PrefillTodos((prev) => {
                                    const next = [...prev];
                                    next[tIdx] = val;
                                    return next;
                                  });
                                }}
                                aria-label={`To-Do line ${tIdx + 1}`}
                                className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                                  p35UltraDense ? 'h-3 text-[10px]' : 'h-3.5 text-[11px]'
                                }`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>

                      <div>
                        {p35ShowLabels && (
                          <input
                            type="text"
                            value={p35PriorityHeading}
                            onChange={(e) => setP35PriorityHeading(e.target.value)}
                            aria-label="Priorities heading"
                            className="mb-1 w-full bg-transparent text-[9px] font-bold tracking-wider uppercase text-black focus:outline-none"
                          />
                        )}
                        <div className={p35UltraDense ? 'space-y-1.5' : 'space-y-2'}>
                          {Array.from({ length: p35PriorityCount }).map((__, pIdx) => (
                            <div key={pIdx} className="flex items-end gap-1">
                              <span className="text-[9px] font-bold text-black">{pIdx + 1}.</span>
                              <input
                                type="text"
                                value={p35PrefillPriorities[pIdx] ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setP35PrefillPriorities((prev) => {
                                    const next = [...prev];
                                    next[pIdx] = val;
                                    return next;
                                  });
                                }}
                                aria-label={`Priority line ${pIdx + 1}`}
                                className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                                  p35UltraDense ? 'h-3 text-[10px]' : 'h-3.5 text-[11px]'
                                }`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {p35PriorityCount > 0 && (
                        <div>
                          {p35ShowLabels && (
                            <input
                              type="text"
                              value={p35PriorityHeading}
                              onChange={(e) => setP35PriorityHeading(e.target.value)}
                              aria-label="Priorities heading"
                              className="mb-1 w-full bg-transparent text-[9px] font-bold tracking-wider uppercase text-black focus:outline-none"
                            />
                          )}
                          <div className={p35UltraDense ? 'space-y-1' : 'space-y-2'}>
                            {Array.from({ length: p35PriorityCount }).map((__, pIdx) => (
                              <div key={pIdx} className="flex items-end gap-1.5">
                                <span className="text-[9px] font-bold text-black">{pIdx + 1}.</span>
                                <input
                                  type="text"
                                  value={p35PrefillPriorities[pIdx] ?? ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setP35PrefillPriorities((prev) => {
                                      const next = [...prev];
                                      next[pIdx] = val;
                                      return next;
                                    });
                                  }}
                                  aria-label={`Priority line ${pIdx + 1}`}
                                  className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                                    p35UltraDense ? 'h-3 text-[10px]' : 'h-4 text-[11px]'
                                  }`}
                                />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className={p35UltraDense ? 'mt-1.5' : 'mt-2.5 pt-0.5'}>
                        {p35ShowLabels && (
                          <input
                            type="text"
                            value={p35TodoHeading}
                            onChange={(e) => setP35TodoHeading(e.target.value)}
                            aria-label="To-Do heading"
                            className="mb-1 w-full bg-transparent text-[9px] font-bold tracking-wider uppercase text-black focus:outline-none"
                          />
                        )}
                        <div className={p35UltraDense ? 'space-y-1' : 'space-y-1.5'}>
                          {Array.from({ length: p35TodoCount }).map((__, tIdx) => (
                            <div key={tIdx} className="flex items-end gap-1.5">
                              <span
                                className={`mb-0.5 shrink-0 border border-black bg-white ${
                                  p35UltraDense ? 'h-2.5 w-2.5' : 'h-3 w-3'
                                }`}
                              />
                              <input
                                type="text"
                                value={p35PrefillTodos[tIdx] ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setP35PrefillTodos((prev) => {
                                    const next = [...prev];
                                    next[tIdx] = val;
                                    return next;
                                  });
                                }}
                                aria-label={`To-Do line ${tIdx + 1}`}
                                className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                                  p35UltraDense ? 'h-3 text-[10px]' : 'h-4 text-[11px]'
                                }`}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 4. WEEKLY / MONTHLY CHECKLIST (UNIFIED A4 GRID — ANY CARDS & ANY LINES) */}
        {template === 'weekly_monthly' && (
          <div
            className="grid gap-2.5 bg-white text-black"
            style={{
              gridTemplateColumns: `repeat(${wmCols}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: wmTotal }).map((_, cIdx) => {
              const singleLargeMonthly = wmTotal === 1 && wmLinesPerCard > 16;
              return (
                <div
                  key={cIdx}
                  className={`print-avoid-break border-[1.5px] border-black bg-white text-black ${
                    wmDense ? 'p-2.5' : 'p-3.5'
                  }`}
                >
                  <input
                    type="text"
                    value={wmTitle}
                    onChange={(e) => setWmTitle(e.target.value)}
                    aria-label="Weekly or monthly checklist heading"
                    className={`w-full bg-transparent text-center font-bold tracking-[0.12em] uppercase text-black focus:outline-none ${
                      wmTotal === 1 ? 'mb-2 text-base' : 'mb-1.5 text-[11px]'
                    }`}
                  />
                  {wmShowSubline && (
                    <input
                      type="text"
                      value={wmSubline}
                      onChange={(e) => setWmSubline(e.target.value)}
                      aria-label="Weekly or monthly topic subline"
                      className="mb-2 w-full border-b border-dotted border-black bg-transparent pb-0.5 text-center text-[10px] text-black focus:outline-none"
                    />
                  )}

                  <div
                    className={
                      singleLargeMonthly
                        ? 'grid grid-cols-2 gap-x-6 gap-y-2.5 pt-2'
                        : wmDense
                          ? 'space-y-1.5'
                          : 'space-y-2'
                    }
                  >
                    {Array.from({ length: wmLinesPerCard }).map((__, lIdx) => {
                      const rawPrefill = wmPrefillLines[lIdx] ?? '';
                      const defaultLabel =
                        wmLineNumbering === 'numbers'
                          ? `${lIdx + 1}. `
                          : wmLineNumbering === 'days'
                            ? `Day ${lIdx + 1}`
                            : '';
                      const displayedValue = rawPrefill !== '' ? rawPrefill : defaultLabel;

                      return (
                        <div key={lIdx} className="flex items-end gap-2">
                          <span
                            className={`mb-0.5 shrink-0 border-[1.25px] border-black bg-white ${
                              wmDense ? 'h-2.5 w-2.5' : 'h-3.5 w-3.5'
                            } ${wmCheckboxShape === 'circle' ? 'rounded-full' : ''}`}
                          />
                          <input
                            type="text"
                            value={displayedValue}
                            onChange={(e) => {
                              const val = e.target.value;
                              setWmPrefillLines((prev) => {
                                const next = [...prev];
                                next[lIdx] = val;
                                return next;
                              });
                            }}
                            aria-label={`Checklist item ${lIdx + 1}`}
                            className={`min-w-0 flex-1 border-b border-black bg-transparent text-black focus:outline-none ${
                              wmDense ? 'h-3.5 text-[10px]' : 'h-4 text-[11px]'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 5. MENSTRUAL CHECKLIST (DIVIDES CYCLE DAYS INTO PHASES OR EQUAL GROUPS ON A4) */}
        {template === 'menstrual' && (
          <div className="flex flex-col gap-3 border-[2px] border-black bg-white p-4 text-black">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b-[1.75px] border-black pb-2">
              <div className="min-w-0 flex-1">
                <input
                  type="text"
                  value={menstrualTitle}
                  onChange={(e) => setMenstrualTitle(e.target.value)}
                  aria-label="Menstrual checklist heading"
                  className="w-full bg-transparent text-base font-bold tracking-wide uppercase text-black focus:outline-none"
                />
                <p className="font-mono-tabular mt-0.5 text-[11px] font-medium text-black">
                  {menstrualTotalDays} Total Cycle Days · {menstrualPeriodDays} Period Days ·{' '}
                  {menstrualDivideMode === 'phases'
                    ? 'Divided by Cycle Phases'
                    : `Divided into ${menstrualEqualParts} Equal Parts`}
                </p>
              </div>
              <input
                type="text"
                value={menstrualStartLine}
                onChange={(e) => setMenstrualStartLine(e.target.value)}
                aria-label="Menstrual cycle start date"
                className="w-56 bg-transparent text-right text-xs font-medium text-black focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2">
              {menstrualGroups.map((group) => (
                <div
                  key={group.title}
                  className="print-avoid-break border-[1.5px] border-black bg-white p-2.5"
                >
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-black pb-1">
                    <span className="text-[11px] font-bold uppercase text-black">
                      {group.title}
                    </span>
                    <span className="font-mono-tabular text-[10px] font-medium text-black">
                      {group.subtitle}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {group.days.map((dayNum) => {
                      const isPeriodDay = dayNum <= menstrualPeriodDays;
                      return (
                        <div key={dayNum} className="flex items-end gap-2">
                          <span className="mb-0.5 h-3.5 w-3.5 shrink-0 border-[1.5px] border-black bg-white" />
                          <span className="font-mono-tabular w-12 shrink-0 text-[11px] font-semibold text-black">
                            Day {dayNum}
                          </span>
                          <span className="w-4 shrink-0 text-center text-[10px] font-bold text-black">
                            {isPeriodDay ? 'P' : ''}
                          </span>
                          <input
                            type="text"
                            value={menstrualDayLabels[dayNum] ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setMenstrualDayLabels((prev) => ({
                                ...prev,
                                [dayNum]: val,
                              }));
                            }}
                            aria-label={`Day ${dayNum} note`}
                            className="h-4 min-w-0 flex-1 border-b border-black bg-transparent text-[11px] text-black focus:outline-none"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {menstrualShowNotes && (
              <div className="print-avoid-break border-[1.5px] border-black bg-white p-2.5">
                <p className="mb-1 text-xs font-bold uppercase text-black"># Notes / Symptoms</p>
                <textarea
                  rows={3}
                  value={menstrualNotesText}
                  onChange={(e) => setMenstrualNotesText(e.target.value)}
                  placeholder="Write any cycle notes or reminders here"
                  aria-label="Menstrual checklist notes"
                  className="w-full resize-none bg-transparent text-xs text-black placeholder:text-neutral-500 focus:outline-none"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
}
