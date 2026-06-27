/**
 * Generic collapsible card for displaying a tool's execution in the logs panel.
 * Shows tool name + summary in collapsed state, full input when expanded.
 */

import { useState, memo} from 'react';
import FadeClip from '../../common/FadeClip';

interface ToolCardProps {
  toolName: string;
  summary?: string;
  status?: 'pending' | 'running' | 'completed' | 'error';
  input?: Record<string, any>;
}

/** Strip large base64/binary blobs from values but keep everything else intact. */
const cleanValue = (val: unknown): unknown => {
  if (typeof val === 'string') {
    if (val.length > 5000) return `[${val.length} chars]`;
    return val;
  }
  if (Array.isArray(val)) return val.map((v) => cleanValue(v));
  if (val && typeof val === 'object') return cleanData(val as Record<string, any>);
  return val;
};

const cleanData = (data: Record<string, any>): Record<string, any> => {
  const skipKeys = new Set(['base64Data', 'base64', 'screenshot', 'image', 'imageData']);
  const out: Record<string, any> = {};
  for (const key of Object.keys(data)) {
    if (skipKeys.has(key) && typeof data[key] === 'string' && data[key].length > 200) {
      out[key] = `[${data[key].length} chars]`;
    } else {
      out[key] = cleanValue(data[key]);
    }
  }
  return out;
};

const formatInput = (data: Record<string, any> | undefined): string => {
  if (!data || Object.keys(data).length === 0) return '';
  try {
    return JSON.stringify(cleanData(data), null, 2);
  } catch {
    return String(data);
  }
};

const ToolCard = ({ toolName, summary, input }: ToolCardProps) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="w-full rounded-xl bg-white dark:bg-dark-input overflow-hidden transition-all duration-200">
      <button
        onClick={() => setExpanded((p) => !p)}
        className="w-full flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-black/3 dark:hover:bg-white/3 transition-colors"
      >
        <FadeClip as="div" className="flex-1 min-w-0 text-left">
          <span className="text-[13px] text-[#808080] font-family-satoshi">
            Tool :
          </span>
          <span className="text-[13px] text-[#808080] font-medium font-family-satoshi">
            {toolName}
          </span>
          {summary && (
            <span className="ml-2 text-[11px] text-[#808080] font-family-satoshi">
              {summary}
            </span>
          )}
        </FadeClip>

        <svg
          className={`w-4 h-4 text-[#808080] shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {expanded && (
        <div className="px-4 pb-3 pt-0 border-t border-black/6 dark:border-white/6">
          {input && Object.keys(input).length > 0 ? (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-[#808080] mb-1 mt-2 font-family-satoshi">Input</div>
              <pre className="text-[11px] text-[#808080] font-mono whitespace-pre-wrap bg-black/4 dark:bg-black/30 rounded-lg px-3 py-2 overflow-y-auto max-h-64">
                {formatInput(input)}
              </pre>
            </div>
          ) : (
            <div className="text-[11px] text-[#808080] font-family-satoshi py-1">No details available</div>
          )}
        </div>
      )}
    </div>
  );
};

export default memo(ToolCard);
