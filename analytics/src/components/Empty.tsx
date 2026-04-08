import { CheckCircle2, Inbox, Loader2, AlertCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface EmptyProps {
  icon?: LucideIcon
  title?: string
  message?: string
  tone?: 'neutral' | 'success'
}

export const Empty = ({
  icon: Icon = Inbox,
  title = 'Nothing here yet',
  message,
  tone = 'neutral',
}: EmptyProps) => {
  const iconColor = tone === 'success'
    ? 'text-[var(--color-success)]'
    : 'text-[var(--color-text-faint)]'
  return (
    <div className="px-6 py-16 text-center">
      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[var(--color-surface-2)] border border-[var(--color-border)] mb-4">
        <Icon size={20} strokeWidth={1.5} className={iconColor} />
      </div>
      <div className="text-[14px] text-[var(--color-text-2)] font-medium">{title}</div>
      {message && (
        <div className="text-[12px] text-[var(--color-text-faint)] mt-1.5 max-w-sm mx-auto">
          {message}
        </div>
      )}
    </div>
  )
}

export const Loading = () => {
  return (
    <div className="px-6 py-16 flex items-center justify-center text-[var(--color-text-faint)]">
      <Loader2 size={18} className="animate-spin mr-2" strokeWidth={1.75} />
      <span className="text-[12px]">Loading…</span>
    </div>
  )
}

export const ErrorMessage = ({ error }: { error: Error | string }) => {
  const msg = typeof error === 'string' ? error : error.message
  return (
    <div className="px-6 py-10 text-center">
      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[var(--color-error-soft)] border border-[var(--color-error)]/30 mb-3">
        <AlertCircle size={20} strokeWidth={1.5} className="text-[var(--color-error)]" />
      </div>
      <div className="text-[13px] text-[var(--color-error)] font-medium">Failed to load</div>
      <div className="text-[11px] text-[var(--color-text-faint)] mt-1.5 font-mono max-w-md mx-auto">
        {msg}
      </div>
    </div>
  )
}

export const AllClear = ({ message = 'No errors detected' }: { message?: string }) => {
  return (
    <Empty
      icon={CheckCircle2}
      title="All clean"
      message={message}
      tone="success"
    />
  )
}
