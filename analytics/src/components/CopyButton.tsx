import { useState } from 'react'
import { Copy, Check } from 'lucide-react'

interface CopyButtonProps {
  value: string
  label?: string
}

export const CopyButton = ({ value, label }: CopyButtonProps) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <button
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 px-2 py-1 text-[10px] rounded border border-[var(--color-border)] text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:border-[var(--color-border-hi)] hover:bg-[var(--color-surface-2)] transition-colors"
      title="Copy to clipboard"
    >
      {copied ? (
        <>
          <Check size={11} className="text-[var(--color-success)]" />
          <span className="text-[var(--color-success)]">Copied</span>
        </>
      ) : (
        <>
          <Copy size={11} />
          <span>{label || 'Copy'}</span>
        </>
      )}
    </button>
  )
}
