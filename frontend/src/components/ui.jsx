import { AlertOctagon, AlertTriangle, Loader2, ShieldCheck, Inbox, WifiOff } from 'lucide-react'
import { RISK, riskOf } from '../lib/format'

/* -------------------------------------------------------------------------
   Risk badge.

   Risk level is a STATUS encoding, and red-vs-green is not separable under
   deuteranopia — so the badge never relies on color: it always carries an
   icon and the band name alongside the score.
------------------------------------------------------------------------- */

const RISK_ICON = { low: ShieldCheck, medium: AlertTriangle, high: AlertOctagon }

export function RiskBadge({ score, level, size = 'md', showLabel = true }) {
  const band = riskOf(level, score)
  const Icon = RISK_ICON[band.key]
  const pad = size === 'sm' ? 'px-1.5 py-0.5 text-[11px] gap-1' : 'px-2 py-1 text-xs gap-1.5'
  const iconSize = size === 'sm' ? 11 : 13
  return (
    <span
      className={`inline-flex items-center rounded-md font-semibold ring-1 tnum ${pad} ${band.bg} ${band.text} ${band.ring}`}
      title={`${band.label} risk — score ${Number(score).toFixed(1)} of 100`}
    >
      <Icon size={iconSize} strokeWidth={2.5} aria-hidden="true" />
      <span>{Number(score ?? 0).toFixed(0)}</span>
      {showLabel && <span className="font-medium opacity-80">{band.label}</span>}
    </span>
  )
}

export function RiskLegend({ className = '' }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-ink-3 ${className}`}>
      {Object.values(RISK).map((b) => {
        const Icon = RISK_ICON[b.key]
        return (
          <span key={b.key} className="inline-flex items-center gap-1.5">
            <Icon size={12} style={{ color: b.color }} strokeWidth={2.5} aria-hidden="true" />
            <span className="text-ink-2">{b.label}</span>
            <span className="tnum">{b.range}</span>
          </span>
        )
      })}
    </div>
  )
}

/* ------------------------------- surfaces ------------------------------- */

export function Card({ children, className = '', ...rest }) {
  return (
    <div
      className={`rounded-xl border border-line bg-surface ${className}`}
      {...rest}
    >
      {children}
    </div>
  )
}

export function CardHeader({ title, subtitle, right, icon: Icon }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          {Icon && <Icon size={15} className="text-ink-3" aria-hidden="true" />}
          {title}
        </h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>}
      </div>
      {right}
    </div>
  )
}

export function Section({ title, children, className = '' }) {
  return (
    <section className={className}>
      {title && (
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
          {title}
        </h3>
      )}
      {children}
    </section>
  )
}

/* ------------------------------- states -------------------------------- */

export function Spinner({ label = 'Loading…', className = '' }) {
  return (
    <div className={`flex items-center justify-center gap-2 py-12 text-sm text-ink-3 ${className}`}>
      <Loader2 size={16} className="animate-spin" aria-hidden="true" />
      {label}
    </div>
  )
}

export function ErrorState({ error, onRetry }) {
  const offline = error?.status === 0
  const Icon = offline ? WifiOff : AlertTriangle
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-risk-high/25 bg-risk-high/5 px-6 py-10 text-center">
      <Icon size={22} className="text-risk-high" aria-hidden="true" />
      <div>
        <p className="text-sm font-medium text-ink">{offline ? 'Backend unreachable' : 'Something went wrong'}</p>
        <p className="mt-1 max-w-md text-xs text-ink-2">{error?.message || String(error)}</p>
        {offline && (
          <p className="mt-2 font-mono text-[11px] text-ink-3">
            cd backend &amp;&amp; source .venv/bin/activate &amp;&amp; uvicorn app.main:app --reload --port 8000
          </p>
        )}
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="rounded-md border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-3"
        >
          Retry
        </button>
      )}
    </div>
  )
}

export function EmptyState({ message = 'Nothing to show', hint, icon: Icon = Inbox }) {
  return (
    <div className="flex flex-col items-center gap-2 py-14 text-center">
      <Icon size={20} className="text-ink-3" aria-hidden="true" />
      <p className="text-sm text-ink-2">{message}</p>
      {hint && <p className="max-w-sm text-xs text-ink-3">{hint}</p>}
    </div>
  )
}

/* ------------------------------- controls ------------------------------- */

export function Field({ label, children }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-ink-3">{label}</span>
      {children}
    </label>
  )
}

const controlCls =
  'rounded-md border border-line bg-surface-2 px-2.5 py-1.5 text-sm text-ink ' +
  'outline-none focus:border-series-1 focus:ring-1 focus:ring-series-1/40 placeholder:text-ink-3'

export function Select({ className = '', ...props }) {
  return <select className={`${controlCls} ${className}`} {...props} />
}

export function Input({ className = '', ...props }) {
  return <input className={`${controlCls} ${className}`} {...props} />
}

export function Button({ variant = 'default', className = '', ...props }) {
  const variants = {
    default: 'border-line bg-surface-2 text-ink hover:bg-surface-3',
    primary: 'border-series-1/40 bg-series-1/15 text-series-1 hover:bg-series-1/25',
    ghost: 'border-transparent bg-transparent text-ink-2 hover:bg-surface-2 hover:text-ink',
  }
  return (
    <button
      className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${variants[variant]} ${className}`}
      {...props}
    />
  )
}

export function Chip({ children, tone = 'neutral', className = '' }) {
  const tones = {
    neutral: 'border-line bg-surface-2 text-ink-2',
    info: 'border-series-1/30 bg-series-1/10 text-series-1',
    danger: 'border-risk-high/30 bg-risk-high/10 text-risk-high',
    warn: 'border-risk-med/30 bg-risk-med/10 text-risk-med',
    good: 'border-risk-low/30 bg-risk-low/10 text-risk-low',
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

/** Horizontal 0–100 score meter. Used for rule vs ML comparison. */
export function ScoreMeter({ value, color, label, sublabel }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-ink-2">{label}</span>
        <span className="tnum text-lg font-semibold text-ink">{pct.toFixed(1)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-3">
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
      {sublabel && <p className="mt-1.5 text-[11px] leading-snug text-ink-3">{sublabel}</p>}
    </div>
  )
}
