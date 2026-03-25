import { useState, useCallback } from 'react';
import { useTheme } from '../context/ThemeContext';

interface Props {
  text: string;
}

export default function CopyButton({ text }: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  }, [text]);

  const icon = copied
    ? isDark ? '/assets/check-white.svg' : '/assets/check-black.svg'
    : isDark ? '/assets/copy-white.svg' : '/assets/copy.svg';

  return (
    <button
      onClick={handleCopy}
      className="flex items-center justify-center cursor-pointer transition-all duration-200"
      aria-label={copied ? 'Copied' : 'Copy to clipboard'}
    >
      <img
        src={icon}
        alt="Copy"
        className="w-3.5 h-3.5 opacity-70 hover:opacity-100 transition-opacity"
      />
    </button>
  );
}
