import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Clock, MapPin, Smartphone, TrendingUp, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { money, num } from '../lib/format'
import { Card, CardHeader, Chip, ErrorState, RiskLegend, Spinner } from '../components/ui'
import { HourHistogram } from '../components/charts'
import TransactionTable from '../components/TransactionTable'

function Stat({ label, value, sub }) {
  return (
    <div className="px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">{label}</p>
      <p className="mt-1 text-lg font-semibold text-ink">{value}</p>
      {sub && <p className="text-[11px] text-ink-3">{sub}</p>}
    </div>
  )
}

export default function UserDetail() {
  const { id } = useParams()
  const { data, error, loading, reload } = useFetch(({ signal }) => api.user(id, { signal }), [id])

  if (loading) return <Spinner label="Building behaviour profile…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const p = data.profile
  const recent = [...data.transactions].reverse().slice(0, 25)
  const cityEntries = Object.entries(p.city_counts || {}).sort((a, b) => b[1] - a[1])
  const maxCity = Math.max(1, ...cityEntries.map(([, c]) => c))

  return (
    <div className="space-y-4">
      <Link
        to="/users"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2 hover:text-ink"
      >
        <ArrowLeft size={13} aria-hidden="true" />
        Back to users
      </Link>

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-mono text-xl font-semibold tracking-tight text-ink">{p.user_id}</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            Behavioural baseline from {num(p.n_transactions)} transactions —{' '}
            <span className="text-risk-high">{data.flagged.length} flagged</span>
          </p>
        </div>
        <RiskLegend />
      </header>

      {/* ------------------------------ baseline ------------------------------ */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader icon={Wallet} title="Spend envelope" />
          <div className="divide-y divide-line">
            <Stat label="Typical (mean)" value={money(p.amount_mean, { cents: true })} sub={`σ ${money(p.amount_std)}`} />
            <Stat label="Median" value={money(p.amount_median, { cents: true })} />
            <Stat label="95th percentile" value={money(p.amount_p95)} sub="anything far above this is anomalous" />
            <Stat label="Largest ever" value={money(p.amount_max)} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={MapPin} title="Where they transact" />
          <div className="p-4">
            <p className="mb-3 text-xs text-ink-2">
              Home city <span className="font-medium text-ink">{p.home_city}</span>
            </p>
            <ul className="space-y-1.5">
              {cityEntries.slice(0, 7).map(([city, count]) => (
                <li key={city} className="flex items-center gap-2 text-xs">
                  <span className="w-24 shrink-0 truncate text-ink-2">{city}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(count / maxCity) * 100}%`,
                        background: city === p.home_city ? 'var(--color-series-1)' : 'var(--color-seq-3)',
                      }}
                    />
                  </div>
                  <span className="w-7 text-right text-ink-3 tnum">{count}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card>
          <CardHeader icon={Smartphone} title="Known devices" />
          <div className="p-4">
            <ul className="flex flex-wrap gap-1.5">
              {p.devices.map((d) => (
                <li key={d}>
                  <Chip tone="neutral">
                    <span className="font-mono text-[10px]">{d}</span>
                  </Chip>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-line pt-3 text-[11px] leading-relaxed text-ink-3">
              A transaction from a device outside this set contributes up to 35 points to the rule
              score.
            </p>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          icon={Clock}
          title="Activity by hour of day"
          subtitle={`Typical hours: ${p.typical_hours.join(', ')} — the 00:00–05:00 window is shaded`}
        />
        <div className="p-4">
          <HourHistogram hist={p.hour_hist} />
        </div>
      </Card>

      {/* ------------------------- flagged vs baseline ------------------------- */}
      {data.flagged.length > 0 && (
        <Card>
          <CardHeader
            icon={TrendingUp}
            title="Flagged transactions"
            subtitle={`Compare each against the baseline above — mean spend is ${money(p.amount_mean)}, home is ${p.home_city}`}
          />
          <TransactionTable items={data.flagged} />
        </Card>
      )}

      <Card>
        <CardHeader icon={Clock} title="Recent history" subtitle="25 most recent transactions" />
        <TransactionTable items={recent} />
      </Card>
    </div>
  )
}
