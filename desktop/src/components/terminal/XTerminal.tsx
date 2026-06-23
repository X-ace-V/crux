/**
 * A single xterm.js instance bound to one main-process PTY (by `ptyId`).
 *
 * Mount order matters: we subscribe to the data channel BEFORE calling
 * `terminal.create`, so the buffered-scrollback replay a remount triggers is
 * never missed. We never kill the PTY on unmount — shells keep running across
 * chat/tab switches (TerminalContext owns the explicit close).
 */

import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import { useTheme } from '../../context/ThemeContext';

interface XTerminalProps {
  ptyId: string;
  /** Hidden tabs stay mounted; we refit when this flips true. */
  isActive: boolean;
  /** Reports the resolved shell title so the tab can mirror a native terminal. */
  onTitle?: (title: string) => void;
}

const darkTheme = {
  background: '#141414',
  foreground: '#E6E1E1',
  cursor: '#E6E1E1',
  cursorAccent: '#141414',
  selectionBackground: 'rgba(255,255,255,0.18)',
};

// Light theme needs its own ANSI palette: xterm's defaults are bright colours
// tuned for a dark background (yellow/cyan wash out on light). These are vibrant
// jewel tones — pink / purple / cyan — that stay readable on the light bg.
const lightTheme = {
  background: '#FAF9F5',
  foreground: '#3D3D3A',
  cursor: '#3D3D3A',
  cursorAccent: '#FAF9F5',
  selectionBackground: 'rgba(0,0,0,0.12)',
  black: '#2b2b2b',
  red: '#e64980',      // pink
  green: '#12b886',    // teal-green
  yellow: '#ae3ec9',   // purple (PowerShell's command colour → reads as purple)
  blue: '#4263eb',
  magenta: '#d6336c',  // deep pink
  cyan: '#1098ad',     // cyan
  white: '#495057',
  brightBlack: '#868e96',
  brightRed: '#f06595',
  brightGreen: '#20c997',
  brightYellow: '#cc5de8',
  brightBlue: '#5c7cfa',
  brightMagenta: '#f06595',
  brightCyan: '#22b8cf',
  brightWhite: '#212529',
};

// The background is NOT owned by xterm — we force its viewport transparent in
// CSS (see `.crux-term` in index.css) and let the panel DOM layer supply the
// colour (solid in normal mode, transparent over OS acrylic in Glass). So here
// we only pick foreground/ANSI: Glass always uses the dark palette because the
// acrylic frost is forced dark even in light theme. Background stays transparent.
const pickTheme = (isDark: boolean, glass: boolean) => {
  const base = glass || isDark ? darkTheme : lightTheme;
  return { ...base, background: 'rgba(0,0,0,0)' };
};

const XTerminal = ({ ptyId, isActive, onTitle }: XTerminalProps) => {
  const { theme, surface } = useTheme();
  const glass = surface === 'glass';
  const isDark = theme === 'dark';
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // Stable ref so the title callback isn't a setup-effect dependency.
  const onTitleRef = useRef(onTitle);
  useEffect(() => { onTitleRef.current = onTitle; }, [onTitle]);

  // One-time setup per ptyId.
  useEffect(() => {
    const api = window.electronAPI?.terminal;
    const container = containerRef.current;
    if (!api || !container) return;

    const term = new Terminal({
      fontFamily: 'Menlo, Consolas, "DejaVu Sans Mono", monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      cursorStyle: 'bar', // thin line cursor, like Codex/VS Code (not a block)
      allowProposedApi: true,
      allowTransparency: true, // so Glass mode's transparent bg works at runtime
      theme: pickTheme(isDark, glass),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_e, url) => window.electronAPI?.openExternalUrl?.(url)));
    term.open(container);
    termRef.current = term;
    fitRef.current = fit;

    try { fit.fit(); } catch { /* container not laid out yet */ }

    // PTY output → screen (filter to this terminal).
    const offData = api.onData(({ id, data }) => {
      if (id === ptyId) term.write(data);
    });
    const offExit = api.onExit(({ id, exitCode }) => {
      if (id === ptyId) term.write(`\r\n\x1b[90m[process exited${exitCode ? ` with code ${exitCode}` : ''}]\x1b[0m\r\n`);
    });

    // Keystrokes → PTY, and propagate xterm-driven resizes to the PTY.
    const onInput = term.onData((d) => api.input(ptyId, d));
    const onResize = term.onResize(({ cols, rows }) => api.resize(ptyId, cols, rows));

    // Subscribed above, so the replay this triggers (for an existing PTY) is caught.
    api.create({ id: ptyId, cols: term.cols, rows: term.rows }).then((res) => {
      if (res?.title) onTitleRef.current?.(res.title);
    });

    // Refit on container size changes (panel drag, window resize, computer panel toggle).
    const ro = new ResizeObserver(() => {
      try { fit.fit(); } catch { /* zero-size while hidden */ }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      offData();
      offExit();
      onInput.dispose();
      onResize.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ptyId]);

  // Live theme / glass switch without tearing down the shell — only the
  // foreground palette changes (background is CSS-driven), so no rebuild needed.
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = pickTheme(isDark, glass);
  }, [isDark, glass]);

  // A tab that was display:none has zero size; refit + focus when it shows.
  useEffect(() => {
    if (!isActive) return;
    const id = requestAnimationFrame(() => {
      try { fitRef.current?.fit(); } catch { /* not laid out */ }
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [isActive]);

  return <div ref={containerRef} className="crux-term w-full h-full overflow-hidden" />;
};

export default XTerminal;
