/**
 * Right-side sheet with a markdown-rendered walkthrough for setting up a
 * personal Google Cloud OAuth client (BYOK).
 */

import { isValidElement, memo, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUrl } from '../../utils/openExternal';
import CopyButton from '../common/CopyButton';
import guideMarkdownUrl from '../../content/google-setup-guide.md?url';

interface GoogleSetupGuideSheetProps {
  isOpen: boolean;
  onClose: () => void;
  redirectUri: string;
}

// Sits below the 36px title bar (h-9 in TitleBar.tsx) so OS window controls
// stay clickable. Surface uses bg-dark-bg / bg-light-bg + `glass-surface`:
// in glass mode the tokens go transparent and `glass-surface` paints the
// frosted blur (same recipe as TitleBar and the computer panel); in normal
// mode the tokens stay opaque and `glass-surface` is a no-op.
const TITLEBAR_PX = 36;

const extractNodeText = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return extractNodeText(node.props.children);
  return '';
};

const GoogleSetupGuideSheet = ({ isOpen, onClose, redirectUri }: GoogleSetupGuideSheetProps) => {
  const { theme, surface } = useTheme();
  const isDark = theme === 'dark';
  const isGlass = surface === 'glass';
  const [markdown, setMarkdown] = useState<string>('');
  // Keep the aside mounted while the close animation plays out, then unmount.
  const [mounted, setMounted] = useState<boolean>(isOpen);
  // Drives the slide transform: false = off-screen right, true = on-screen.
  const [shown, setShown] = useState<boolean>(false);

  // Lazy-load the markdown only on first open — keeps the bundle small.
  useEffect(() => {
    if (!isOpen || markdown) return;
    fetch(guideMarkdownUrl)
      .then((r) => r.text())
      .then(setMarkdown)
      .catch(() => setMarkdown('# Could not load the Setup Guide'));
  }, [isOpen, markdown]);

  // Drive the open / close transitions. Two-phase so the initial mount
  // paints in the off-screen position before the transition kicks in,
  // and the unmount waits for the close transition to finish.
  useEffect(() => {
    if (isOpen) {
      setMounted(true);
      // next frame so the browser commits the off-screen state first
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    setShown(false);
    const t = setTimeout(() => setMounted(false), 280);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Escape closes
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!mounted) return null;

  const hydrated = markdown.replaceAll('{REDIRECT_URI}', redirectUri);

  return (
    <>
      <div
        className={`fixed inset-0 z-50 transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`}
        style={{ backgroundColor: 'rgba(0,0,0,0.4)', top: TITLEBAR_PX }}
        onClick={onClose}
        aria-hidden
      />
      <aside
        role="dialog"
        aria-label="Google Workspace Setup Guide"
        className={`glass-surface fixed right-0 bottom-0 z-50 w-full max-w-[640px] flex flex-col shadow-2xl transition-transform duration-[280ms] ease-out border-l ${
          isDark ? 'bg-dark-bg border-[#2a2a2a]' : 'bg-light-bg border-[#e0e0e0]'
        }`}
        style={{
          top: TITLEBAR_PX,
          transform: shown ? 'translateX(0)' : 'translateX(100%)',
          // Glass mode only: heavier tint so the OS desktop doesn't bleed
          // through. `glass-surface` paints the blur on top. In solid mode we
          // let the bg-dark-bg / bg-light-bg class win so the panel stays
          // fully opaque.
          ...(isGlass
            ? { backgroundColor: isDark ? 'rgba(18, 22, 30, 0.94)' : 'rgba(250, 249, 245, 0.94)' }
            : {}),
        }}
      >
        <div
          className={`flex items-center justify-between px-6 py-4 border-b ${
            isDark ? 'border-[#2a2a2a]' : 'border-[#e0e0e0]'
          }`}
        >
          <div>
            <h2 className="text-md font-semibold font-family-satoshi text-light-text-primary dark:text-white">
              Setup Guide
            </h2>
            <p className="text-xs font-family-satoshi text-light-text-secondary dark:text-dark-text-secondary mt-0.5">
              Set up your Google OAuth client.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-[#2a2a2a] cursor-pointer transition-colors"
            aria-label="Close"
          >
            <svg
              className="w-4 h-4 text-light-text-secondary dark:text-dark-text-secondary"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 font-family-satoshi text-sm leading-relaxed text-light-text-primary dark:text-white">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children }) => (
                <button
                  onClick={() => href && openExternalUrl(href)}
                  className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {children}
                </button>
              ),
              h1: ({ children }) => (
                <h1 className="text-xl font-semibold mb-3 mt-1 font-family-satoshi">{children}</h1>
              ),
              h2: ({ children }) => (
                <h2 className="text-base font-semibold mt-6 mb-2 font-family-satoshi">{children}</h2>
              ),
              h3: ({ children }) => (
                <h3 className="text-sm font-semibold mt-4 mb-2 font-family-satoshi">{children}</h3>
              ),
              ol: ({ children }) => <ol className="list-decimal pl-6 space-y-1 my-2">{children}</ol>,
              ul: ({ children }) => <ul className="list-disc pl-6 space-y-1 my-2">{children}</ul>,
              code: ({ children, className }) => {
                const text = extractNodeText(children);
                const inline = !className && !text.includes('\n');
                const isScopesBlock = text.includes('https://www.googleapis.com/auth/');
                return inline ? (
                  <code
                    className={`px-1 py-0.5 rounded text-xs font-mono ${
                      isDark ? 'bg-[#2a2a2a] text-pink-300' : 'bg-gray-100 text-pink-700'
                    }`}
                  >
                    {children}
                  </code>
                ) : (
                  <code
                    className={`block ${
                      isScopesBlock ? 'text-pink-700 dark:text-pink-300' : 'text-light-text-primary dark:text-white'
                    }`}
                  >
                    {children}
                  </code>
                );
              },
              pre: ({ children }) => {
                const text = extractNodeText(children).trim();
                const isScopesBlock = text.includes('https://www.googleapis.com/auth/');

                return (
                  <div className="relative my-3">
                    {isScopesBlock && (
                      <CopyButton
                        text={text}
                        className={`absolute right-2 top-2 rounded-md p-1.5 transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-[#2a2a2a] text-white hover:bg-[#333]'
                            : 'bg-white text-light-text-primary border border-gray-200 hover:bg-gray-100'
                        }`}
                      />
                    )}
                    <pre
                      className={`m-0 p-3 ${isScopesBlock ? 'pt-10' : ''} rounded-lg text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all ${
                        isDark ? 'bg-[#1a1a1a] border border-[#2a2a2a]' : 'bg-gray-50 border border-gray-200'
                      }`}
                    >
                      {children}
                    </pre>
                  </div>
                );
              },
              blockquote: ({ children }) => (
                <blockquote
                  className={`border-l-2 pl-3 my-2 text-sm italic ${
                    isDark ? 'border-blue-500 text-dark-text-secondary' : 'border-blue-400 text-light-text-secondary'
                  }`}
                >
                  {children}
                </blockquote>
              ),
              hr: () => (
                <hr
                  className={`my-5 border-t ${isDark ? 'border-[#2a2a2a]' : 'border-gray-200'}`}
                />
              ),
              p: ({ children }) => <p className="my-2">{children}</p>,
            }}
          >
            {hydrated}
          </ReactMarkdown>
        </div>
      </aside>
    </>
  );
};

export default memo(GoogleSetupGuideSheet);
