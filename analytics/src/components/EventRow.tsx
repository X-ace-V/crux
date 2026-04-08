import { useState } from 'react'
import { Link } from 'react-router-dom'
import * as Icons from 'lucide-react'
import { ChevronDown, ChevronRight, Puzzle, Monitor } from 'lucide-react'
import type { ActivityEvent } from '../types'
import { fmtRelative, fmtDateTime } from '../lib/format'

const categoryStyles = {
  auth:    { bar: 'bg-[var(--color-chart-3)]',  text: 'text-[var(--color-chart-3)]'  },
  chat:    { bar: 'bg-[var(--color-accent)]',   text: 'text-[var(--color-accent)]'   },
  mcp:     { bar: 'bg-[var(--color-chart-2)]',  text: 'text-[var(--color-chart-2)]'  },
  system:  { bar: 'bg-[var(--color-text-dim)]', text: 'text-[var(--color-text-dim)]' },
  error:   { bar: 'bg-[var(--color-error)]',    text: 'text-[var(--color-error)]'    },
  unknown: { bar: 'bg-[var(--color-text-faint)]', text: 'text-[var(--color-text-faint)]' },
}

interface EventRowProps {
  event: ActivityEvent
  /** When true, hides the user_id link (already on user detail page) */
  hideUser?: boolean
}

export const EventRow = ({ event, hideUser = false }: EventRowProps) => {
  const [expanded, setExpanded] = useState(false)
  const styles = categoryStyles[event.summary.category]
  const hasPayload = event.payload && Object.keys(event.payload).length > 0

  // Lookup the icon by name from lucide
  const Icon = (Icons as unknown as Record<string, Icons.LucideIcon>)[event.summary.icon] || Icons.Activity

  return (
    <li className="group">
      <div
        className={`flex items-start gap-3 sm:gap-4 px-4 sm:px-6 py-3.5 hover:bg-[var(--color-surface-2)] transition-colors ${
          hasPayload ? 'cursor-pointer' : ''
        }`}
        onClick={() => hasPayload && setExpanded(!expanded)}
      >
        {/* Color bar + icon */}
        <div className="flex items-center gap-3 shrink-0">
          <div className={`w-0.5 h-9 rounded ${styles.bar} opacity-60 group-hover:opacity-100 transition-opacity`} />
          <div className={`w-8 h-8 rounded-md bg-[var(--color-surface-hi)] flex items-center justify-center ${styles.text}`}>
            <Icon size={14} strokeWidth={1.75} />
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-[13px] font-medium text-[var(--color-text)]">
              {event.summary.title}
            </span>
            {event.summary.source && <SourceBadge source={event.summary.source} />}
            {event.summary.detail && (
              <span className="text-[11px] text-[var(--color-text-dim)] font-mono">
                {event.summary.detail}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1 text-[10px] text-[var(--color-text-faint)]">
            <span title={fmtDateTime(event.ts)}>{fmtRelative(event.ts)}</span>
            {!hideUser && event.user_id && (
              <>
                <span>·</span>
                <Link
                  to={`/users/${event.user_id}`}
                  className="font-mono text-[var(--color-text-faint)] hover:text-[var(--color-accent)] truncate max-w-[140px] sm:max-w-[200px]"
                  onClick={(e) => e.stopPropagation()}
                >
                  {event.user_id}
                </Link>
              </>
            )}
            {event.session_id && (
              <>
                <span>·</span>
                <span className="font-mono">session {event.session_id.slice(0, 8)}</span>
              </>
            )}
          </div>
        </div>

        {/* Expand chevron */}
        {hasPayload && (
          <div className="shrink-0 text-[var(--color-text-faint)] pt-1">
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </div>
        )}
      </div>

      {/* Expanded payload */}
      {expanded && hasPayload && (
        <div className="px-4 sm:px-6 pb-4 -mt-1">
          <div className="ml-11 sm:ml-14 bg-[var(--color-bg-elev)] border border-[var(--color-border)] rounded-md p-3 overflow-x-auto">
            <pre className="text-[10px] font-mono text-[var(--color-text-2)] whitespace-pre-wrap break-all">
{JSON.stringify(event.payload, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * Small pill that distinguishes browser-extension chats from main-app chats.
 * Renders inline next to the event title.
 */
const SourceBadge = ({ source }: { source: 'main' | 'extension' }) => {
  if (source === 'extension') {
    return (
      <span
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider font-medium border border-[var(--color-chart-3)]/30 bg-[var(--color-chart-3)]/10 text-[var(--color-chart-3)]"
        title="Sent from the Crux browser extension"
      >
        <Puzzle size={9} strokeWidth={2.25} />
        Extension
      </span>
    )
  }
  return (
    <span
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] uppercase tracking-wider font-medium border border-[var(--color-border)] bg-[var(--color-surface-2)] text-[var(--color-text-dim)]"
      title="Sent from the Crux desktop app"
    >
      <Monitor size={9} strokeWidth={2.25} />
      Desktop
    </span>
  )
}
