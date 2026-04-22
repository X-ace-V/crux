import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getAdminKey, ADMIN_UNAUTHORIZED_EVENT } from '../lib/api'

/**
 * Gate every dashboard route on the admin key being present in sessionStorage.
 * A 401 from any API call dispatches ADMIN_UNAUTHORIZED_EVENT → the guard
 * drops back to /login on the next render.
 */
export const AuthGuard = ({ children }: { children: React.ReactNode }) => {
  const [hasKey, setHasKey] = useState<boolean>(() => !!getAdminKey())
  const location = useLocation()

  useEffect(() => {
    const onUnauthorized = () => setHasKey(false)
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  if (!hasKey) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return <>{children}</>
}
