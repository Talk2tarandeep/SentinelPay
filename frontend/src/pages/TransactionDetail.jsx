import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  BrainCircuit,
  Clock,
  CreditCard,
  MapPin,
  ScrollText,
  ShieldCheck,
  Smartphone,
  Store,
  User,
} from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { dateTime, money, num, riskOf, titleCase, utcHour } from '../lib/format'
import {
  Card,
  CardHeader,
  Chip,
  ErrorState,
  RiskBadge,
  ScoreMeter,
  Spinner,
} from '../components/ui'
import { HourHistogram } from '../components/charts'
import DecisionBar from '../components/DecisionBar'

function FactRow({ icon: Icon, label, value, accent }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <Icon size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">{label}</p>
        <p className={`mt-0.5 break-words text-sm ${accent || 'text-ink'}`}>{value}</p>
      </div>
    </div>
  )
}

export default function TransactionDetail() {
  const { id } = useParams()
  const { data, error, loading, reload } = useFetch(({ signal }) => api.risk(id, { signal }), [id])

  if (loading) return <Spinner label="Scoring transaction…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const tx = data.transaction
  const band = riskOf(data.risk_level, data.risk_score)
  const isHigh = data.risk_level === 'high'
  const txHour = utcHour(tx.timestamp)

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link
        to="/transactions"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2 hover:text-ink"
      >
        <ArrowLeft size={13} aria-hidden="true" />
        Back to transactions
      </Link>

      {/* ------------------------- suspicious banner ------------------------- */}
      {isHigh && (
        <div className="flex items-start gap-3 rounded-xl border border-risk-high/40 bg-risk-high/10 px-4 py-3">
          <span className="text-lg leading-none" aria-hidden="true">
            🚨
          </span>
          <div>
            <p className="text-sm font-semibold text-risk-high">Suspicious Transaction</p>
            <p className="mt-0.5 text-xs text-ink-2">
              Blended risk {Number(data.risk_score).toFixed(1)}/100 — above the high-risk threshold
              of 70. Recommended action: hold and review.
            </p>
          </div>
        </div>
      )}

      {/* --------------------- life-event mitigation notice --------------------- */}
      {data.mitigation && (
        <div className="flex items-start gap-3 rounded-xl border border-series-1/35 bg-series-1/8 px-4 py-3">
          <ShieldCheck size={17} className="mt-0.5 shrink-0 text-series-1" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-series-1">
              Score capped — large but explainable
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{data.mitigation}</p>
          </div>
        </div>
      )}

      {/* ------------------------------- header ------------------------------- */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">
              Transaction
            </p>
            <p className="mt-1 font-mono text-xs text-ink-2">{tx.transaction_id}</p>
            <p className="mt-2 text-3xl font-semibold tracking-tight text-ink">
              {money(tx.amount, { cents: true })}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Chip tone="neutral">{tx.merchant}</Chip>
              <Chip tone="neutral">{tx.location}</Chip>
              {tx.is_new_device && <Chip tone="warn">New device</Chip>}
              {tx.source === 'stream' && <Chip tone="info">Live stream</Chip>}
            </div>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">
              Blended risk
            </p>
            <p
              className="mt-1 text-4xl font-semibold tracking-tight"
              style={{ color: band.color }}
            >
              {Number(data.risk_score).toFixed(0)}
            </p>
            <div className="mt-1.5 flex justify-end">
              <RiskBadge score={data.risk_score} level={data.risk_level} />
            </div>
          </div>
        </div>
      </Card>

      {/* ------------------------------- verdict ------------------------------- */}
      <DecisionBar
        transactionId={id}
        current={data.decision}
        suggested={data.suggested}
        history={data.decision_history ?? []}
        onDecided={reload}
      />

      <div className="grid gap-4 lg:grid-cols-5">
        {/* ------------------------------ facts ------------------------------ */}
        <Card className="lg:col-span-2">
          <CardHeader icon={CreditCard} title="Transaction details" />
          <div className="divide-y divide-line">
            <FactRow icon={CreditCard} label="Amount" value={money(tx.amount, { cents: true })} />
            <FactRow icon={MapPin} label="Location" value={tx.location} />
            <FactRow
              icon={Smartphone}
              label="Device"
              value={
                <>
                  <span className="font-mono text-xs">{tx.device_id}</span>
                  {tx.is_new_device && (
                    <span className="ml-2 text-xs font-medium text-risk-med">first seen</span>
                  )}
                </>
              }
            />
            <FactRow
              icon={Clock}
              label="Time"
              value={
                <>
                  {dateTime(tx.timestamp)}
                  <span className="ml-1.5 text-xs text-ink-3">UTC</span>
                </>
              }
            />
            <FactRow icon={Store} label="Merchant" value={tx.merchant} />
            <FactRow
              icon={User}
              label="User"
              value={
                <Link to={`/users/${tx.user_id}`} className="text-series-1 hover:underline">
                  {tx.user_id}
                </Link>
              }
            />
          </div>
        </Card>

        {/* --------------------------- score compare --------------------------- */}
        <Card className="lg:col-span-3">
          <CardHeader
            icon={BrainCircuit}
            title="Rule-driven vs learned"
            subtitle="Two independent scorers; the blend escalates to whichever is more alarmed"
          />
          <div className="space-y-5 p-4">
            <div className="grid gap-5 sm:grid-cols-2">
              <ScoreMeter
                label="Rule-based score"
                value={data.rule_score}
                color="var(--color-series-1)"
                sublabel="Five hand-weighted signals. Fully explainable — every point is attributable to a named rule."
              />
              <ScoreMeter
                label="ML anomaly score"
                value={data.ml_score}
                color="var(--color-seq-1)"
                sublabel="Isolation Forest, unsupervised. Never sees a fraud label — it learns the shape of normal."
              />
            </div>

            <div className="rounded-lg border border-line bg-surface-2 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">
                How the blend works
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                {data.blend.dominant_weight} × the higher score + {data.blend.support_weight} × the
                lower
                {data.rule_score >= 40 && data.ml_score >= 40 ? (
                  <>
                    , plus a <span className="text-ink">+{data.blend.agreement_bonus}</span>{' '}
                    agreement bonus because both layers independently cleared 40.
                  </>
                ) : (
                  '. No agreement bonus — only one layer cleared 40.'
                )}{' '}
                Averaging would hide a single loud signal, so the blend escalates instead.
              </p>
            </div>
          </div>
        </Card>
      </div>

      {/* --------------------------- flagged reasons --------------------------- */}
      <Card>
        <CardHeader
          icon={ScrollText}
          title="Risk score breakdown"
          subtitle="Each signal's intensity × its weight = its contribution to the rule score"
        />

        {data.flags?.length > 0 && (
          <div className="border-b border-line px-4 py-3">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">
              Flagged reasons
            </p>
            <ul className="flex flex-wrap gap-2">
              {data.flags.map((f) => (
                <li key={f}>
                  <Chip tone="danger">{f}</Chip>
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul className="divide-y divide-line">
          {data.rule_breakdown.map((s) => {
            const pct = (s.intensity * 100).toFixed(0)
            const fired = s.intensity >= 0.4
            return (
              <li key={s.signal} className="px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`text-sm font-medium ${fired ? 'text-ink' : 'text-ink-3'}`}>
                    {titleCase(s.signal)}
                  </span>
                  <span className="shrink-0 text-xs text-ink-3 tnum">
                    <span className={fired ? 'font-semibold text-ink' : ''}>
                      {s.contribution.toFixed(1)}
                    </span>
                    {' / '}
                    {s.weight.toFixed(0)} pts
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${pct}%`,
                      background: fired ? 'var(--color-risk-high)' : 'var(--color-ink-3)',
                    }}
                  />
                </div>
                <p className="mt-1.5 text-xs text-ink-2">{s.detail}</p>
              </li>
            )
          })}
        </ul>
      </Card>

      {/* ------------------------------ ml features ------------------------------ */}
      <Card>
        <CardHeader
          icon={BrainCircuit}
          title="Model input features"
          subtitle={`Isolation Forest raw anomaly ${data.ml_detail.raw_anomaly ?? '—'} → calibrated ${data.ml_detail.calibrated_0_100 ?? '—'}/100`}
        />
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 p-4 sm:grid-cols-3 lg:grid-cols-4">
          {Object.entries(data.ml_detail.features || {}).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2 border-b border-line/50 py-1.5">
              <span className="truncate font-mono text-[11px] text-ink-3">{k}</span>
              <span className="shrink-0 text-xs text-ink tnum">{num(v)}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* ------------------------------- baseline ------------------------------- */}
      {tx.profile && (
        <Card>
          <CardHeader
            icon={Clock}
            title={`When ${tx.user_id} normally transacts`}
            subtitle="This transaction's hour is marked in red against the user's own baseline"
          />
          <div className="p-4">
            <HourHistogram hist={tx.profile.hour_hist} markHour={txHour} />
          </div>
        </Card>
      )}
    </div>
  )
}
