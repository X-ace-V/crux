import { useState, useCallback, memo } from 'react';
import ExcelIcon from '../../assets/Excel.svg';
import WordIcon from '../../assets/word.png';
import PowerPointIcon from '../../assets/powerpoint.png';

export type OfficeVariant = 'word' | 'excel' | 'powerpoint';

interface OpenInOfficePillProps {
  absolutePath: string | null;
  variant: OfficeVariant;
  /** Compact sizing for message-bubble action rows; default for centered file-viewer placement. */
  size?: 'sm' | 'md';
  /** Called before the open attempt — use to resolve an absolutePath lazily. */
  onBeforeOpen?: () => Promise<string | null> | string | null;
  /**
   * Cloud mode: the file lives on the remote device, so there's no local path to
   * open. Instead the pill downloads the file (and tells the user to open it from
   * their machine). `onDownload` performs the actual download.
   */
  downloadMode?: boolean;
  onDownload?: () => Promise<void> | void;
}

const APP_NAME: Record<OfficeVariant, string> = {
  excel: 'Excel',
  word: 'Word',
  powerpoint: 'PowerPoint',
};

const VARIANT_STYLES: Record<OfficeVariant, {
  icon: string;
  label: string;
  border: string;
  text: string;
  bgHover: string;
}> = {
  excel: {
    icon: ExcelIcon,
    label: 'Open in Excel',
    border: 'border-[#107C41]',
    text: 'text-[#107C41]',
    bgHover: 'hover:bg-[#107C41]/5',
  },
  powerpoint: {
    icon: PowerPointIcon,
    label: 'Open in PowerPoint',
    border: 'border-[#C43E1C]',
    text: 'text-[#C43E1C]',
    bgHover: 'hover:bg-[#C43E1C]/5',
  },
  word: {
    icon: WordIcon,
    label: 'Open in Word',
    border: 'border-[#1F4E79]',
    text: 'text-[#1F4E79]',
    bgHover: 'hover:bg-[#1F4E79]/5',
  },
};

export const detectOfficeVariant = (filename: string): OfficeVariant | null => {
  const ext = filename.split('.').pop()?.toLowerCase();
  // CSV maps to Excel — users typically want to filter/sort/formula their CSV
  // data, and the OS-default app for .csv is almost always Excel anyway.
  // Frontend still renders the text preview inline; the pill is additive.
  if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 'excel';
  if (ext === 'pptx' || ext === 'ppt') return 'powerpoint';
  if (ext === 'docx' || ext === 'doc') return 'word';
  return null;
};

const OpenInOfficePill = ({ absolutePath, variant, size = 'md', onBeforeOpen, downloadMode, onDownload }: OpenInOfficePillProps) => {
  const [status, setStatus] = useState<'idle' | 'opening' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const style = VARIANT_STYLES[variant];

  const handleDownload = useCallback(async () => {
    if (status === 'opening' || !onDownload) return;
    setStatus('opening');
    setErrorMsg(null);
    try {
      await onDownload();
      setStatus('idle');
    } catch (e) {
      setStatus('error');
      setErrorMsg(e instanceof Error ? e.message : 'Download failed');
      setTimeout(() => setStatus('idle'), 4000);
    }
  }, [onDownload, status]);

  const handleClick = useCallback(async () => {
    if (status === 'opening') return;
    setStatus('opening');
    setErrorMsg(null);

    const api = window.electronAPI;
    if (!api?.openFileNative) {
      setStatus('error');
      setErrorMsg('Native open not available');
      setTimeout(() => setStatus('idle'), 4000);
      return;
    }

    const tryOpen = async (p: string | null): Promise<{ ok: boolean; error?: string } | null> => {
      if (!p) return null;
      try {
        return await api.openFileNative!(p);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'open threw' };
      }
    };

    // Attempt 1 — the absolute path collected from prose/tool input.
    let lastError: string | null = null;
    const firstResult = await tryOpen(absolutePath);
    if (firstResult?.ok) { setStatus('idle'); return; }
    lastError = firstResult?.error || null;

    // Attempt 2 — fall back to the resolver. Catches the common failure where
    // the office regex truncated an absolute path on an unquoted space
    // (e.g. "/Users/x/Library/Application Support/..." matches only the
    // post-space substring). The resolver looks up the basename against the
    // session's roots, which finds the real on-disk path.
    let fallbackPath: string | null = null;
    if (onBeforeOpen) {
      try {
        const maybe = await onBeforeOpen();
        fallbackPath = maybe || null;
      } catch (e) {
        if (!absolutePath) {
          setStatus('error');
          setErrorMsg(e instanceof Error ? e.message : 'Could not resolve file path');
          setTimeout(() => setStatus('idle'), 4000);
          return;
        }
      }
      if (fallbackPath && fallbackPath !== absolutePath) {
        const second = await tryOpen(fallbackPath);
        if (second?.ok) { setStatus('idle'); return; }
        lastError = second?.error || lastError;
      }
    }

    // Reveal fallback so the user at least lands in Finder rather than a dead
    // toast. Prefer the resolver path if we got one, since it's the verified-
    // on-disk option.
    const revealTarget = fallbackPath || absolutePath;
    if (revealTarget) {
      const revealResult = await api.revealFileNative?.(revealTarget);
      if (revealResult?.ok) {
        setStatus('idle');
        setErrorMsg(null);
        return;
      }
      setStatus('error');
      setErrorMsg(lastError || revealResult?.error || 'Failed to open file');
      setTimeout(() => setStatus('idle'), 5000);
      return;
    }

    setStatus('error');
    setErrorMsg(lastError || 'File path unavailable');
    setTimeout(() => setStatus('idle'), 4000);
  }, [absolutePath, onBeforeOpen, status]);

  const handleReveal = useCallback(async () => {
    if (!absolutePath) return;
    const result = await window.electronAPI?.revealFileNative?.(absolutePath);
    if (result && !result.ok) {
      setStatus('error');
      setErrorMsg(result.error || 'Failed to reveal file');
      setTimeout(() => setStatus('idle'), 5000);
    }
  }, [absolutePath]);

  const sizeClasses = size === 'sm'
    ? 'px-2.5 py-1 text-xs gap-1.5'
    : 'px-4 py-2 text-sm gap-2';
  const iconSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4.5 h-4.5';

  const busy = status === 'opening';
  const label = downloadMode
    ? (busy ? 'Downloading…' : 'Download to open')
    : style.label;

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <button
        onClick={downloadMode ? handleDownload : handleClick}
        disabled={busy}
        className={`
          inline-flex items-center rounded-lg border
          font-family-satoshi font-medium cursor-pointer
          transition-colors duration-150
          ${sizeClasses}
          ${style.border} ${style.text} ${style.bgHover}
          ${busy ? 'opacity-60 cursor-wait' : ''}
        `}
        title={downloadMode ? `Cloud file — download, then open in ${APP_NAME[variant]}` : (absolutePath || undefined)}
      >
        <img src={style.icon} alt="" className={`${iconSize} shrink-0`} />
        <span>{label}</span>
      </button>
      {downloadMode && !busy && status !== 'error' && (
        <span className="text-[11px] text-light-text-tertiary dark:text-dark-text-tertiary font-family-satoshi opacity-70">
          Opens in {APP_NAME[variant]} after download
        </span>
      )}
      {status === 'error' && errorMsg && (
        <div className="flex items-center gap-2 text-[11px] text-light-text-tertiary dark:text-dark-text-tertiary font-family-satoshi">
          <span className="opacity-80">{errorMsg}</span>
          {!downloadMode && absolutePath && (
            <button
              onClick={handleReveal}
              className="underline underline-offset-2 opacity-80 hover:opacity-100 cursor-pointer"
            >
              Reveal in folder
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default memo(OpenInOfficePill);
