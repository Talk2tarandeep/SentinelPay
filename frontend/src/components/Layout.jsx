import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import {
  Activity,
  BarChart3,
  Bell,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  ListChecks,
  ReceiptText,
  Scale,
  Users,
  Wallet,
} from 'lucide-react'
import { useStream } from '../lib/StreamProvider'
import { Logo, Wordmark } from './Logo'
import LiveAlertsPanel from './LiveAlertsPanel'
import Toasts from './Toasts'

const NAV = [
  { to: '/', label: 'Dashboard', icon: BarChart3, end: true },
  { to: '/queue', label: 'Review queue', icon: ListChecks },
  { to: '/transactions', label: 'Transactions', icon: ReceiptText },
  { to: '/users', label: 'Users', icon: Users },
  { to: '/graph', label: 'Money flow', icon: Network },
  { to: '/wallet', label: 'Wallet analysis', icon: Wallet },
  { to: '/tuning', label: 'Threshold tuning', icon: Scale },
]

function ConnectionPill() {
  const { status, paused } = useStream()
  const map = {
    open: paused
      ? { text: 'Paused', dot: 'bg-risk-med', cls: 'text-risk-med' }
      : { text: 'Live', dot: 'bg-risk-low animate-pulse', cls: 'text-risk-low' },
    connecting: { text: 'Connecting', dot: 'bg-risk-med animate-pulse', cls: 'text-risk-med' },
    closed: { text: 'Offline', dot: 'bg-risk-high', cls: 'text-risk-high' },
  }
  const s = map[status] || map.closed
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden="true" />
      {s.text}
    </span>
  )
}

export default function Layout() {
  const { unreadAlerts } = useStream()

  // The rail costs 320px. On a 1280px laptop that squeezes the wide tables into
  // horizontal scrolling, so it's collapsible and the choice is remembered.
  const [railOpen, setRailOpen] = useState(
    () => localStorage.getItem('sp:rail') !== 'closed',
  )
  useEffect(() => {
    localStorage.setItem('sp:rail', railOpen ? 'open' : 'closed')
  }, [railOpen])

  return (
    <div className="flex min-h-screen bg-plane">
      {/* ------------------------------- sidebar ------------------------------- */}
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="border-b border-line px-4 py-4">
          <Wordmark size={34} />
        </div>

        <nav className="flex-1 space-y-0.5 p-2">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-brand/12 font-medium text-brand ring-1 ring-brand/20'
                    : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
                }`
              }
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </NavLink>
          ))}

          <div className="!mt-4 border-t border-line pt-3">
            <NavLink
              to="/alerts"
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-risk-high/12 font-medium text-risk-high ring-1 ring-risk-high/20'
                    : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
                }`
              }
            >
              <Bell size={16} aria-hidden="true" />
              Alerts
              {unreadAlerts > 0 && (
                <span className="ml-auto rounded-full bg-risk-high px-1.5 py-0.5 text-[10px] font-bold text-white tnum">
                  {unreadAlerts > 99 ? '99+' : unreadAlerts}
                </span>
              )}
            </NavLink>
          </div>
        </nav>

        <div className="border-t border-line px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-3">
              <Radio size={11} aria-hidden="true" />
              Stream
            </span>
            <ConnectionPill />
          </div>
        </div>
      </aside>

      {/* -------------------------------- main -------------------------------- */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* mobile top bar */}
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/95 px-4 py-3 backdrop-blur md:hidden">
          <Logo size={22} />
          <span className="text-sm font-semibold text-ink">SentinelPay</span>
          <div className="ml-auto">
            <ConnectionPill />
          </div>
        </header>

        <div className="flex min-w-0 flex-1">
          <main className="relative min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6">
            {/* rail toggle — only meaningful where the rail can show at all */}
            <button
              onClick={() => setRailOpen((o) => !o)}
              className="absolute right-2 top-2 z-10 hidden rounded-md border border-line bg-surface-2 p-1.5 text-ink-3 hover:bg-surface-3 hover:text-ink xl:block"
              title={railOpen ? 'Hide live alerts panel' : 'Show live alerts panel'}
              aria-label={railOpen ? 'Hide live alerts panel' : 'Show live alerts panel'}
            >
              {railOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
              {!railOpen && unreadAlerts > 0 && (
                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-risk-high px-1 text-[9px] font-bold text-white tnum">
                  {unreadAlerts > 9 ? '9+' : unreadAlerts}
                </span>
              )}
            </button>
            <Outlet />
          </main>

          {/* live alerts rail */}
          {railOpen && (
            <aside className="sticky top-0 hidden h-screen w-80 shrink-0 border-l border-line bg-surface xl:block">
              <LiveAlertsPanel />
            </aside>
          )}
        </div>

        {/* mobile nav */}
        <nav className="sticky bottom-0 z-30 flex border-t border-line bg-surface/95 backdrop-blur md:hidden">
          {[...NAV, { to: '/alerts', label: 'Alerts', icon: Activity }].map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] ${
                  isActive ? 'text-brand' : 'text-ink-3'
                }`
              }
            >
              <Icon size={17} aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
      </div>

      <Toasts />
    </div>
  )
}
