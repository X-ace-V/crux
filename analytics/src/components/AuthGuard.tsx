import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getAdminToken, ADMIN_UNAUTHORIZED_EVENT } from '../lib/api'

/**
 * Gate every dashboard route on the admin key being present in sessionStorage.
 * A 401 from any API call dispatches ADMIN_UNAUTHORIZED_EVENT → the guard
 * drops back to /login on the next render.
 */
export const AuthGuard = ({ children }: { children: React.ReactNode }) => {
  const [hasToken, setHasToken] = useState<boolean>(() => !!getAdminToken())
  const location = useLocation()

  useEffect(() => {
    const onUnauthorized = () => setHasToken(false)
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  if (!hasToken) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return <>{children}</>
}
