import type { ReactNode } from 'react'

interface PageHeaderProps {
  eyebrow?: string
  title: string
  subtitle?: string
  action?: ReactNode
}

/**
 * Editorial-style page header. Big italic serif title sets the tone for each page.
 */
export const PageHeader = ({ eyebrow, title, subtitle, action }: PageHeaderProps) => {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8 lg:mb-10 rise-in">
      <div className="min-w-0">
        {eyebrow && (
          <div className="label-eyebrow mb-2">{eyebrow}</div>
        )}
        <h1 className="font-display text-[36px] sm:text-[44px] lg:text-[52px] leading-[1] text-[var(--color-text)] tracking-tight">
          <span className="italic">{title}</span>
        </h1>
        {subtitle && (
          <p className="text-[13px] text-[var(--color-text-dim)] mt-3 max-w-2xl">{subtitle}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
