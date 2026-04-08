import type { ReactNode } from 'react'

interface CardProps {
  title?: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
  className?: string
  noPadding?: boolean
}

export const Card = ({ title, subtitle, action, children, className = '', noPadding = false }: CardProps) => {
  return (
    <div className={`bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg overflow-hidden ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-4 px-5 lg:px-6 py-4 border-b border-[var(--color-divider)]">
          <div className="min-w-0">
            {title && (
              <div className="text-[14px] font-medium text-[var(--color-text)] tracking-tight">
                {title}
              </div>
            )}
            {subtitle && (
              <div className="text-[11px] text-[var(--color-text-faint)] mt-1">{subtitle}</div>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : ''}>
        {children}
      </div>
    </div>
  )
}
