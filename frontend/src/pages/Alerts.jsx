import { Link } from 'react-router-dom'
import { BellRing, Radio, ShieldCheck } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { useStream } from '../lib/StreamProvider'
import { dateTime, money, num, relative } from '../lib/format'
import { Card, CardHeader, Chip, EmptyState, ErrorState, RiskBadge, Spinner } from '../components/ui'

/**
 * Full-page alert feed. Live WebSocket alerts sit on top; the backend's stored
 * high-risk transactions fill in below so the page is useful on a cold start.
 */
export default function Alerts() {
  const { alerts: live, status } = useStream()
  const { data, error, loading, reload } = useFetch(
    ({ signal }) => api.alerts({ limit: 100 }, { signal }),
    [],
  )

  const liveIds = new Set(live.map((a) => a.id))
  const stored = (data?.alerts || []).filter(
    (a) => !liveIds.has(a.transaction.transaction_id),
  )

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Alerts</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            Every transaction scoring above 70. New ones arrive over the WebSocket.
          </p>
        </div>
        <Chip tone={status === 'open' ? 'good' : 'warn'}>
          <Radio size={11} />
          {status === 'open' ? 'Stream connected' : `Stream ${status}`}
        </Chip>
      </header>

      {live.length > 0 && (
        <Card>
          <CardHeader
            icon={BellRing}
            title="This session"
            subtitle={`${num(live.length)} alert(s) received live since you opened the console`}
          />
          <ul className="divide-y divide-line">
            {live.map((a) => (
              <AlertRow key={a.id} alert={a} live />
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <CardHeader
          icon={ShieldCheck}
          title="All high-risk transactions"
          subtitle={data ? `source: ${data.source}` : undefined}
        />
        {loading && !data ? (
          <Spinner />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : stored.length === 0 ? (
          <EmptyState message="No stored high-risk transactions" />
        ) : (
          <ul className="divide-y divide-line">
            {stored.map((a) => (
              <AlertRow key={a.transaction.transaction_id} alert={a} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function AlertRow({ alert, live }) {
  const tx = alert.transaction
  return (
    <li>
      <Link
        to={`/transactions/${tx.transaction_id}`}
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-surface-2"
      >
        <RiskBadge score={tx.risk_score} level={tx.risk_level} size="sm" />
        <span className="w-24 text-right text-sm font-semibold text-ink tnum">
          {money(tx.amount, { cents: true })}
        </span>
        <span className="w-14 font-mono text-xs text-series-1">{tx.user_id}</span>
        <span className="w-32 truncate text-xs text-ink-2">{tx.merchant}</span>
        <span className="w-24 truncate text-xs text-ink-3">{tx.location}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-risk-high">
          {alert.reason?.join(' · ') || '—'}
        </span>
        <span className="text-[11px] text-ink-3 tnum" title={dateTime(alert.created_at)}>
          {live ? relative(alert.created_at) : dateTime(alert.created_at)}
        </span>
      </Link>
    </li>
  )
}
