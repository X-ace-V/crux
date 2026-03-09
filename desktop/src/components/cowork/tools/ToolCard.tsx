import { useState } from 'react';

interface ToolCardProps {
  toolName: string;
  summary?: string;
  status?: 'pending' | 'running' | 'completed' | 'error';
  input?: Record<string, any>;
  output?: Record<string, any>;
}

/** Truncate any string value — strips long base64, huge blobs, etc. */
const truncateValue = (val: unknown, maxLen = 80): unknown => {
  if (typeof val === 'string') {
    // Collapse base64 and very long strings
    if (val.length > maxLen) {
      return val.slice(0, maxLen) + '…';
    }
    return val;
  }
  if (Array.isArray(val)) {
    if (val.length > 3) return [...val.slice(0, 3), `…(${val.length - 3} more)`];
    return val.map((v) => truncateValue(v, maxLen));
  }
  if (val && typeof val === 'object') {
    return sanitizeData(val as Record<string, any>);
  }
  return val;
};

/** Strip noisy/large fields and truncate remaining values */
const sanitizeData = (data: Record<string, any>): Record<string, any> => {
  const skipKeys = new Set(['base64Data', 'base64', 'screenshot', 'image', 'imageData', 'content']);
  const out: Record<string, any> = {};
  const keys = Object.keys(data);
  // Show at most 6 keys
  const shownKeys = keys.slice(0, 6);
  for (const key of shownKeys) {
    if (skipKeys.has(key) && typeof data[key] === 'string' && data[key].length > 200) {
      out[key] = `[${data[key].length} chars]`;
    } else {
      out[key] = truncateValue(data[key]);
    }
  }
  if (keys.length > 6) {
    out['…'] = `${keys.length - 6} more fields`;
  }
  return out;
};

/** Format data to a compact readable string, hard-capped at N lines */
const formatData = (data: Record<string, any> | undefined, maxLines = 5): string => {
  if (!data || Object.keys(data).length === 0) return '';
  try {
    const clean = sanitizeData(data);
    const raw = JSON.stringify(clean, null, 2);
    const lines = raw.split('\n');
    if (lines.length <= maxLines) return raw;
    return lines.slice(0, maxLines).join('\n') + '\n  …';
  } catch {
    return String(data).slice(0, 200);
  }
};

const ToolCard = ({ toolName, summary, input, output }: ToolCardProps) => {
  const [expanded, setExpanded] = useState(false);

  // One-line summary for collapsed view
  const summaryText = summary
    ? (summary.length > 50 ? summary.slice(0, 50) + '…' : summary)
    : '';

  return (
    <div className="w-full rounded-xl bg-white dark:bg-[#212121] overflow-hidden transition-all duration-200">
      {/* Collapsed header — always visible */}
      <button
        onClick={() => setExpanded((p) => !p)}
        className="w-full flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.03] transition-colors"
      >
        {/* Tool label + name */}
        <div className="flex-1 min-w-0 text-left truncate">
          <span className="text-[13px] text-black/40 dark:text-white/40 font-family-satoshi">
            Tool :
          </span>
          <span className="text-[13px] text-black/85 dark:text-white/90 font-medium font-family-satoshi">
            {toolName}
          </span>
          {summaryText && (
            <span className="ml-2 text-[11px] text-black/30 dark:text-white/30 font-family-satoshi">
              {summaryText}
            </span>
          )}
        </div>

        {/* Chevron */}
        <svg
          className={`w-4 h-4 text-black/25 dark:text-white/25 shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Expanded details — compact, heavily truncated */}
      {expanded && (
        <div className="px-4 pb-3 pt-0 border-t border-black/[0.06] dark:border-white/[0.06] space-y-2">
          {/* Input */}
          {input && Object.keys(input).length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-black/25 dark:text-white/25 mb-1 mt-2 font-family-satoshi">Input</div>
              <pre className="text-[11px] text-black/50 dark:text-white/50 font-mono whitespace-pre-wrap bg-black/[0.04] dark:bg-black/30 rounded-lg px-3 py-2 max-h-24 overflow-hidden relative">
                {formatData(input, 4)}
              </pre>
            </div>
          )}

          {/* Output */}
          {output && Object.keys(output).length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-black/25 dark:text-white/25 mb-1 font-family-satoshi">Output</div>
              <pre className="text-[11px] text-black/50 dark:text-white/50 font-mono whitespace-pre-wrap bg-black/[0.04] dark:bg-black/30 rounded-lg px-3 py-2 max-h-24 overflow-hidden relative">
                {formatData(output, 4)}
                {/* Fade overlay if content is long */}
                <span className="absolute bottom-0 left-0 right-0 h-5 bg-gradient-to-t from-white dark:from-[#1a1a1a] to-transparent pointer-events-none" />
              </pre>
            </div>
          )}

          {/* If neither input nor output */}
          {(!input || Object.keys(input).length === 0) && (!output || Object.keys(output).length === 0) && (
            <div className="text-[11px] text-black/20 dark:text-white/20 font-family-satoshi py-1">No details available</div>
          )}
        </div>
      )}
    </div>
  );
};

export default ToolCard;
