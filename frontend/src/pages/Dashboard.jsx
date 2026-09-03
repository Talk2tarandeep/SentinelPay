import { Link } from 'react-router-dom'
import {
  Activity,
  BrainCircuit,
  DollarSign,
  Flag,
  Gauge,
  ReceiptText,
  ScrollText,
  TrendingUp,
} from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { compactMoney, money, num } from '../lib/format'
import { Card, CardHeader, ErrorState, RiskBadge, RiskLegend, Spinner } from '../components/ui'
import { RiskBandBar, TrendChart, VolumeChart } from '../components/charts'

function StatTile({ icon: Icon, label, value, sub, tone = 'neutral' }) {
  const tones = {
    neutral: 'text-ink',
    danger: 'text-risk-high',
    warn: 'text-risk-med',
  }
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-ink-3">
        <Icon size={14} aria-hidden="true" />
        <span className="text-[11px] font-medium uppercase tracking-wider">{label}</span>
      </div>
      {/* hero figure: proportional figures, not tabular */}
      <p className={`mt-2 text-2xl font-semibold tracking-tight ${tones[tone]}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-3">{sub}</p>}
    </Card>
  )
}

export default function Dashboard() {
  const { data, error, loading, reload } = useFetch(({ signal }) => api.stats({ signal }), [])
  const { data: meta } = useFetch(({ signal }) => api.meta({ signal }), [])

  if (loading) return <Spinner label="Loading dashboard…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const flagRate = data.total_transactions
    ? ((data.flagged_count / data.total_transactions) * 100).toFixed(1)
    : '0.0'
  const volShare = data.total_volume
    ? ((data.flagged_volume / data.total_volume) * 100).toFixed(1)
    : '0.0'

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Admin dashboard</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            Portfolio-wide fraud posture across {num(data.total_transactions)} scored transactions.
          </p>
        </div>
        <RiskLegend />
      </header>

      {/* ------------------------------ stat row ------------------------------ */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          icon={ReceiptText}
          label="Transactions"
          value={num(data.total_transactions)}
          sub={`${compactMoney(data.total_volume)} total volume`}
        />
        <StatTile
          icon={Flag}
          label="Flagged"
          value={num(data.flagged_count)}
          sub={`${flagRate}% of all transactions`}
          tone="danger"
        />
        <StatTile
          icon={DollarSign}
          label="Flagged volume"
          value={compactMoney(data.flagged_volume)}
          sub={`${volShare}% of dollar volume`}
          tone="danger"
        />
        <StatTile
          icon={Gauge}
          label="Mean risk score"
          value={Number(data.avg_risk_score).toFixed(1)}
          sub="blended rule + ML, 0–100"
        />
      </div>

      {/* ------------------------------- charts ------------------------------- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            icon={TrendingUp}
            title="Transaction volume over time"
            subtitle="Flagged transactions plotted against total, on one shared scale"
          />
          <div className="p-4">
            <TrendChart trend={data.trend} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={Activity} title="Risk band distribution" />
          <div className="p-4">
            <RiskBandBar byLevel={data.by_level} />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader icon={DollarSign} title="Flagged dollar volume" />
          <div className="p-4">
            <VolumeChart trend={data.trend} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={BrainCircuit} title="Detection engine" />
          <dl className="divide-y divide-line text-xs">
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">Rule signals</dt>
              <dd className="text-ink">5 weighted</dd>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">ML model</dt>
              <dd className="text-ink">Isolation Forest</dd>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">Features</dt>
              <dd className="text-ink tnum">{meta?.model?.features?.length ?? '—'}</dd>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">Trained on</dt>
              <dd className="text-ink tnum">{num(meta?.model?.n_samples ?? 0)} tx</dd>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">Blend</dt>
              <dd className="text-ink">escalating max</dd>
            </div>
            <div className="flex items-center justify-between px-4 py-2.5">
              <dt className="text-ink-2">Stream interval</dt>
              <dd className="text-ink tnum">{meta?.stream_interval_sec ?? '—'}s</dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* --------------------------- top flagged --------------------------- */}
      <Card>
        <CardHeader
          icon={ScrollText}
          title="Highest-risk transactions"
          subtitle="Ranked by blended risk score"
          right={
            <Link
              to="/transactions?risk_level=high"
              className="text-xs font-medium text-series-1 hover:underline"
            >
              View all →
            </Link>
          }
        />
        <ul className="divide-y divide-line">
          {data.top_flagged.map((t) => (
            <li key={t.transaction_id}>
              <Link
                to={`/transactions/${t.transaction_id}`}
                className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2"
              >
                <RiskBadge score={t.risk_score} level={t.risk_level} size="sm" showLabel={false} />
                <span className="w-20 shrink-0 text-right text-sm font-medium text-ink tnum">
                  {money(t.amount)}
                </span>
                <span className="w-14 shrink-0 font-mono text-xs text-ink-2">{t.user_id}</span>
                <span className="hidden w-32 shrink-0 truncate text-xs text-ink-2 sm:block">
                  {t.merchant}
                </span>
                <span className="hidden w-24 shrink-0 truncate text-xs text-ink-3 md:block">
                  {t.location}
                </span>
                <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-3">
                  {t.flags?.[0] || '—'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
