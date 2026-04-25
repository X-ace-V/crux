import { useState, type FormEvent } from 'react'
import { useNavigate, useLocation, Navigate } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { getAdminToken, setAdminToken, loginAdmin } from '../lib/api'
import { CruxLogo } from '../components/CruxLogo'

type LocationState = { from?: { pathname?: string } } | null

export const Login = () => {
  const [keyInput, setKeyInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const navigate = useNavigate()
  const location = useLocation()

  if (getAdminToken()) {
    return <Navigate to="/" replace />
  }

  const redirectAfterLogin = (): string => {
    const state = location.state as LocationState
    const from = state?.from?.pathname
    if (from && from !== '/login') return from
    return '/'
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = keyInput.trim()
    if (!trimmed || submitting) return

    setSubmitting(true)
    setErrorMessage(null)

    try {
      const token = await loginAdmin(trimmed)
      if (!token) {
        setErrorMessage('Incorrect password')
        setSubmitting(false)
        return
      }
      setAdminToken(token)
      navigate(redirectAfterLogin(), { replace: true })
    } catch {
      setErrorMessage('Could not reach the server. Try again.')
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)] px-6">
      <div className="w-full max-w-sm">
        {/* Brand */}
        <div className="flex items-center gap-2.5 justify-center mb-10 rise-in rise-in-1">
          <div className="w-8 h-8 rounded-md bg-[var(--color-accent)] flex items-center justify-center shrink-0">
            <CruxLogo className="w-5 h-5" fill="var(--color-bg)" />
          </div>
          <div>
            <div className="font-display text-[19px] italic text-[var(--color-text)] leading-tight">
              Crux
            </div>
            <div className="text-[10px] tracking-widest uppercase text-[var(--color-text-faint)] mt-0.5">
              Analytics
            </div>
          </div>
        </div>

        {/* Card */}
        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-8 rise-in rise-in-2">
          <div className="flex items-center gap-2 mb-1">
            <KeyRound size={14} className="text-[var(--color-accent)]" strokeWidth={1.75} />
            <span className="label-eyebrow">Restricted</span>
          </div>
          <h1 className="font-display text-[28px] leading-tight text-[var(--color-text)] mb-1">
            Enter admin key
          </h1>
          <p className="text-[13px] text-[var(--color-text-dim)] mb-6">
            Required to view analytics. The key is held only for this tab.
          </p>

          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="password"
              autoComplete="off"
              autoFocus
              value={keyInput}
              onChange={(e) => {
                setKeyInput(e.target.value)
                if (errorMessage) setErrorMessage(null)
              }}
              placeholder="Admin key"
              disabled={submitting}
              className="w-full px-3.5 py-2.5 bg-[var(--color-bg-elev)] border border-[var(--color-border)] rounded-md font-mono text-[13px] text-[var(--color-text)] placeholder-[var(--color-text-faint)] focus:outline-none focus:border-[var(--color-accent)] disabled:opacity-60 transition-colors"
            />

            {errorMessage && (
              <div
                className="text-[12px] text-[var(--color-error)] bg-[var(--color-error-soft)] border border-[var(--color-error)]/30 rounded-md px-3 py-2"
                role="alert"
              >
                {errorMessage}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !keyInput.trim()}
              className="w-full py-2.5 rounded-md bg-[var(--color-accent)] hover:bg-[var(--color-accent-hi)] text-[var(--color-bg)] text-[13px] font-medium tracking-wide disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              {submitting ? 'Verifying…' : 'Enter dashboard'}
            </button>
          </form>
        </div>

        <p className="mt-6 text-center text-[11px] text-[var(--color-text-faint)] tracking-wide rise-in rise-in-3">
          Closing this tab will sign you out.
        </p>
      </div>
    </div>
  )
}
