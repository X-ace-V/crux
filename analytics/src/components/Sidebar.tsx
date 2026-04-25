import { NavLink, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  AlertTriangle,
  Users,
  Activity as ActivityIcon,
  Gauge,
  DollarSign,
  LogOut,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { clearAdminToken } from '../lib/api'
import { CruxLogo } from './CruxLogo'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}

const items: NavItem[] = [
  { to: '/',            label: 'Overview',    icon: LayoutDashboard },
  { to: '/errors',      label: 'Errors',      icon: AlertTriangle },
  { to: '/users',       label: 'Users',       icon: Users },
  { to: '/activity',    label: 'Activity',    icon: ActivityIcon },
  { to: '/performance', label: 'Performance', icon: Gauge },
  { to: '/cost',        label: 'Cost',        icon: DollarSign },
]

/**
 * Desktop sidebar — collapses to icons-only on tablets.
 * Hidden entirely on mobile (< md), where the BottomNav takes over.
 */
export const Sidebar = () => {
  const navigate = useNavigate()
  const handleSignOut = () => {
    clearAdminToken()
    navigate('/login', { replace: true })
  }

  return (
    <aside className="hidden md:flex w-16 lg:w-60 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-bg-elev)]">
      {/* Brand */}
      <div className="px-4 lg:px-6 py-6 border-b border-[var(--color-border)]">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-[var(--color-accent)] flex items-center justify-center shrink-0">
            <CruxLogo className="w-4 h-4" fill="var(--color-bg)" />
          </div>
          <div className="hidden lg:block min-w-0">
            <div className="font-display text-[17px] text-[var(--color-text)] leading-tight italic">
              Crux
            </div>
            <div className="text-[10px] text-[var(--color-text-faint)] tracking-widest uppercase mt-0.5">
              Analytics
            </div>
          </div>
        </div>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-2 lg:px-3 py-5 space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              title={item.label}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-md text-[13px] transition-colors group ${
                  isActive
                    ? 'bg-[var(--color-surface)] text-[var(--color-text)]'
                    : 'text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`shrink-0 transition-colors ${
                      isActive ? 'text-[var(--color-accent)]' : 'text-[var(--color-text-faint)] group-hover:text-[var(--color-text-2)]'
                    }`}
                    size={17}
                    strokeWidth={1.75}
                  />
                  <span className="hidden lg:inline">{item.label}</span>
                </>
              )}
            </NavLink>
          )
        })}
      </nav>

      {/* Sign out */}
      <div className="px-2 lg:px-3 py-2 border-t border-[var(--color-border)]">
        <button
          type="button"
          onClick={handleSignOut}
          title="Sign out"
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-[13px] text-[var(--color-text-dim)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
        >
          <LogOut size={17} strokeWidth={1.75} className="shrink-0 text-[var(--color-text-faint)]" />
          <span className="hidden lg:inline">Sign out</span>
        </button>
      </div>

      {/* Live indicator */}
      <div className="px-3 lg:px-5 py-4 border-t border-[var(--color-border)]">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-success)] pulse-dot shrink-0" />
          <span className="hidden lg:inline text-[10px] text-[var(--color-text-faint)] tracking-widest uppercase">
            Live · Local
          </span>
        </div>
      </div>
    </aside>
  )
}

/**
 * Mobile bottom tab bar — shown on screens < md.
 * 6 tabs is at the upper limit; on very narrow screens we hide labels.
 */
export const BottomNav = () => {
  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--color-border)] bg-[var(--color-bg-elev)]/95 backdrop-blur-sm">
      <div className="flex items-stretch justify-around px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 flex-1 px-1 py-1.5 rounded transition-colors ${
                  isActive
                    ? 'text-[var(--color-accent)]'
                    : 'text-[var(--color-text-faint)]'
                }`
              }
            >
              <Icon size={18} strokeWidth={1.75} />
              <span className="text-[9px] tracking-wide">{item.label}</span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}
