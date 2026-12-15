import type { AppView } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  activeView: AppView;
  activeCardTitle: string | null;
  profileName: string;
  onSelectView: (view: AppView) => void;
  onOpenProfiles: () => void;
  isFocusRunning: boolean;
  sprintPhase: 'work' | 'break';
  onToggleFocus: () => void;
  logsCount: number;
}

export function TopBar({
  activeView,
  activeCardTitle,
  profileName,
  onSelectView,
  onOpenProfiles,
  isFocusRunning,
  sprintPhase,
  onToggleFocus,
  logsCount,
}: TopBarProps) {
  return (
    <header className="fp-topbar relative z-20 mx-auto flex w-full shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 sm:px-6 lg:px-8">
      {/* Left: Crisp FocusPair wordmark + compact icon-only install sign */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onSelectView('hub')}
          className="font-display cursor-pointer text-sm font-semibold tracking-tight text-slate-100 transition-colors hover:text-cyan-200 whitespace-nowrap shrink-0 sm:text-base focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300"
        >
          FocusPair
        </button>
        <PWAInstallButton />
      </div>

      {/* Right: Concise navigation links + workspace action */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-x-5">
        <nav aria-label="Primary" className="flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:gap-x-5">
          <button
            type="button"
            onClick={() => onSelectView('hub')}
            className={`cursor-pointer text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
              activeView === 'hub'
                ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                : 'text-slate-300/80 hover:text-cyan-100'
            }`}
          >
            Sessions
          </button>

          {activeCardTitle && (
            <button
              type="button"
              onClick={() => onSelectView('workspace')}
              className={`cursor-pointer max-w-[105px] truncate text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:max-w-[180px] sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
                activeView === 'workspace'
                  ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                  : 'text-slate-300/80 hover:text-cyan-100'
              }`}
            >
              {activeCardTitle}
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectView('goals')}
            className={`cursor-pointer text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
              activeView === 'goals'
                ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                : 'text-slate-300/80 hover:text-cyan-100'
            }`}
          >
            Goals
          </button>

          <button
            type="button"
            onClick={() => onSelectView('connected')}
            className={`cursor-pointer text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
              activeView === 'connected'
                ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                : 'text-slate-300/80 hover:text-cyan-100'
            }`}
          >
            Connected
          </button>

          <button
            type="button"
            onClick={() => onSelectView('printables')}
            className={`cursor-pointer text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
              activeView === 'printables'
                ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                : 'text-slate-300/80 hover:text-cyan-100'
            }`}
          >
            Printables
          </button>

          <button
            type="button"
            onClick={() => onSelectView('history')}
            className={`cursor-pointer text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
              activeView === 'history'
                ? 'text-cyan-300 underline decoration-cyan-300 decoration-2 underline-offset-4 sm:underline-offset-8 drop-shadow-[0_0_8px_rgba(103,232,249,0.5)]'
                : 'text-slate-300/80 hover:text-cyan-100'
            }`}
          >
            History{logsCount > 0 ? ` (${logsCount})` : ''}
          </button>

          <button
            type="button"
            onClick={onOpenProfiles}
            className="cursor-pointer max-w-[120px] truncate text-xs font-medium text-amber-200 transition-colors hover:text-amber-100 whitespace-nowrap shrink-0 sm:max-w-none sm:text-sm drop-shadow-[0_0_10px_rgba(251,191,36,0.35)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-300"
          >
            {profileName}
          </button>
        </nav>

        {activeView === 'workspace' && activeCardTitle ? (
          <button
            type="button"
            onClick={onToggleFocus}
            className={`cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold transition-all duration-150 whitespace-nowrap shrink-0 sm:px-4 sm:py-1.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${
              isFocusRunning
                ? 'bio-glow-chip border hover:brightness-110'
                : 'bio-btn-primary'
            }`}
          >
            {isFocusRunning
              ? 'Pause'
              : sprintPhase === 'break'
                ? 'Start Break'
                : 'Start Sprint'}
          </button>
        ) : activeCardTitle ? (
          <button
            type="button"
            onClick={() => onSelectView('workspace')}
            className="bio-btn-primary cursor-pointer rounded-lg px-3 py-1 text-[11px] font-semibold transition-all duration-150 whitespace-nowrap shrink-0 sm:px-3.5 sm:py-1.5 sm:text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
          >
            Resume
          </button>
        ) : null}
      </div>
    </header>
  );
}
