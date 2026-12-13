import { useState } from 'react';
import { Check, Copy, ExternalLink, MonitorDown, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Hide completely once launched as an installed standalone app
  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide((prev) => !prev);
  };

  const handleCopyUrl = async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 2000);
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Install FocusPair App"
        title={isInstallable ? 'Install FocusPair App' : 'Install FocusPair as standalone app'}
        className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-cyan-300/40 bg-cyan-400/12 text-cyan-200 shadow-[0_0_12px_rgba(56,225,248,0.18)] transition-colors hover:border-cyan-300/80 hover:bg-cyan-400/25 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
      >
        <MonitorDown className="h-4 w-4" />
        {isInstallable && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
          />
        )}
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-label="Install FocusPair App"
          className="glass-panel fixed left-4 top-14 z-50 w-76 rounded-xl p-4 text-xs text-slate-200 shadow-2xl sm:absolute sm:left-0 sm:top-10"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="font-display text-sm font-semibold text-cyan-100">
              Install FocusPair App
            </p>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              aria-label="Close install instructions"
              className="cursor-pointer rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {isInIframe ? (
            <div className="mt-2.5 space-y-2.5 text-[11px] leading-relaxed text-slate-300">
              <p>
                Chrome only allows 1-click app install when FocusPair is opened directly in its own Chrome tab (outside the preview frame).
              </p>
              <div className="flex flex-wrap gap-1.5">
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noreferrer"
                  className="bio-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
                >
                  <ExternalLink className="h-3 w-3" />
                  Open Direct Tab
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-cyan-200/20 bg-slate-950/60 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-cyan-300/45"
                >
                  {copiedUrl ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                  {copiedUrl ? 'Copied' : 'Copy Link'}
                </button>
              </div>
            </div>
          ) : isIOS ? (
            <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
              Tap the Safari <strong>Share</strong> button, then tap{' '}
              <strong>Add to Home Screen</strong> so FocusPair launches like a standalone app.
            </p>
          ) : (
            <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-300">
              <p>
                <strong>Desktop Chrome:</strong> Click the install icon on the right side of the address bar, or open{' '}
                <strong>⋮ → Cast, save, and share → Install FocusPair</strong>.
              </p>
              <p>
                <strong>Android Chrome:</strong> Tap <strong>⋮ → Install app</strong> (or <strong>Add to home screen</strong>).
              </p>
            </div>
          )}

          <p className="mt-2.5 border-t border-cyan-200/15 pt-2 text-[10px] leading-relaxed text-slate-400">
            Installs FocusPair as its own standalone app icon (no Chrome tabs or address bar). If you block Chrome in an app blocker on Android, keep Chrome enabled in the background and allow only FocusPair.
          </p>
        </div>
      )}
    </div>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-300/40 bg-[#04111b]/95 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
      <span>Offline Mode — Saved data stays available locally</span>
    </div>
  );
}
