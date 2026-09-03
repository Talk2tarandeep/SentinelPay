import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Inbox,
  ListChecks,
  MapPin,
  Smartphone,
  Store,
  User,
} from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { compactMoney, dateTime, money, num, riskOf } from '../lib/format'
import { Card, CardHeader, ErrorState, RiskBadge, Spinner } from '../components/ui'
import DecisionBar, { DECISIONS, DecisionChip } from '../components/DecisionBar'

/**
 * The analyst work queue.
 *
 * One case at a time rather than a table, because triage is a sequential job:
 * read the evidence, rule on it, move to the next. Deciding advances
 * automatically, so a queue of forty can be cleared without touching the mouse.
 */

function Fact({ icon: Icon, label, value }) {
  return (
    <div className="flex items-start gap-2">
      <Icon size={13} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-wider text-ink-3">{label}</p>
        <p className="truncate text-sm text-ink">{value}</p>
      </div>
    </div>
  )
}

export default function Queue() {
  const [cursor, setCursor] = useState(0)
  const [cleared, setCleared] = useState(0) // decided in this session

  const { data, error, loading, reload } = useFetch(
    ({ signal }) => api.queue({ status: 'pending', limit: 50 }, { signal }),
    [cleared],
  )
  const { data: stats, reload: reloadStats } = useFetch(
    ({ signal }) => api.queueStats({ signal }),
    [cleared],
  )

  const items = data?.items ?? []
  const current = items[Math.min(cursor, Math.max(0, items.length - 1))]

  // Full scoring detail for whichever case is in focus.
  const { data: detail, loading: detailLoading } = useFetch(
    ({ signal }) => (current ? api.risk(current.transaction_id, { signal }) : Promise.resolve(null)),
    [current?.transaction_id],
  )

  const onDecided = useCallback(() => {
    setCleared((n) => n + 1)
    setCursor(0) // the decided case leaves the queue; the next one takes its place
    reloadStats()
  }, [reloadStats])

  // j/k (and arrows) to move through the queue without deciding
  useEffect(() => {
    function onKey(e) {
      const tag = e.target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault()
        setCursor((c) => Math.min(c + 1, items.length - 1))
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault()
        setCursor((c) => Math.max(c - 1, 0))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [items.length])

  const decidedTotal = useMemo(
    () => Object.values(stats?.decided ?? {}).reduce((s, d) => s + d.count, 0),
    [stats],
  )

  if (loading && !data) return <Spinner label="Loading the review queue…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
            <ListChecks size={19} className="text-brand" aria-hidden="true" />
            Review queue
          </h1>
          <p className="mt-0.5 text-sm text-ink-2">
            Everything scoring {stats?.queue_floor ?? 40} or above, hardest case first. The
            machine ranks; you decide.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="rounded-md border border-line bg-surface-2 px-2 py-1 text-ink-2">
            <span className="tnum font-semibold text-ink">{num(stats?.pending ?? 0)}</span> pending
          </span>
          <span className="rounded-md border border-line bg-surface-2 px-2 py-1 text-ink-2">
            <span className="tnum font-semibold text-ink">
              {compactMoney(stats?.pending_value ?? 0)}
            </span>{' '}
            at risk
          </span>
          <span className="rounded-md border border-line bg-surface-2 px-2 py-1 text-ink-2">
            <span className="tnum font-semibold text-risk-low">{num(decidedTotal)}</span> decided
          </span>
        </div>
      </header>

      {items.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <CheckCircle2 size={24} className="text-risk-low" aria-hidden="true" />
            <p className="text-sm font-medium text-ink">Queue clear</p>
            <p className="max-w-sm text-xs text-ink-3">
              Nothing above the review threshold is waiting on a human. New cases will appear
              here as the live stream scores them.
            </p>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* ------------------------- the case in focus ------------------------- */}
          <div className="space-y-4 lg:col-span-2">
            <Card>
              <CardHeader
                title={`Case ${cursor + 1} of ${num(data.total)}`}
                subtitle="Press A · V · B · E to rule, J / K to move"
                right={
                  <Link
                    to={`/transactions/${current.transaction_id}`}
                    className="text-xs font-medium text-series-1 hover:underline"
                  >
                    Full detail →
                  </Link>
                }
              />

              <div className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-3xl font-semibold tracking-tight text-ink">
                      {money(current.amount, { cents: true })}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-ink-3">
                      {current.transaction_id}
                    </p>
                  </div>
                  <div className="text-right">
                    <RiskBadge score={current.risk_score} level={current.risk_level} />
                    <p className="mt-1.5 text-[11px] text-ink-3 tnum">
                      rule {Number(current.rule_score).toFixed(0)} · ML{' '}
                      {Number(current.ml_score).toFixed(0)}
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                  <Fact
                    icon={User}
                    label="User"
                    value={
                      <Link
                        to={`/users/${current.user_id}`}
                        className="text-series-1 hover:underline"
                      >
                        {current.user_id}
                      </Link>
                    }
                  />
                  <Fact icon={Store} label="Merchant" value={current.merchant} />
                  <Fact icon={MapPin} label="Location" value={current.location} />
                  <Fact
                    icon={Smartphone}
                    label="Device"
                    value={
                      <span className="font-mono text-xs">
                        {current.device_id}
                        {current.is_new_device && (
                          <span className="ml-1.5 text-risk-med">new</span>
                        )}
                      </span>
                    }
                  />
                  <Fact icon={Clock} label="Time (UTC)" value={dateTime(current.timestamp)} />
                </div>

                {current.flags?.length > 0 && (
                  <ul className="mt-4 space-y-1 border-t border-line pt-3">
                    {current.flags.map((f) => (
                      <li key={f} className="text-xs text-risk-high">
                        • {f}
                      </li>
                    ))}
                  </ul>
                )}

                {detail?.mitigation && (
                  <p className="mt-3 rounded-md border border-series-1/30 bg-series-1/8 px-2.5 py-2 text-[11px] leading-relaxed text-ink-2">
                    <span className="font-medium text-series-1">Score capped.</span>{' '}
                    {detail.mitigation}
                  </p>
                )}
              </div>
            </Card>

            {detailLoading && !detail ? (
              <Card className="p-4">
                <Spinner label="Scoring…" className="py-4" />
              </Card>
            ) : (
              <DecisionBar
                transactionId={current.transaction_id}
                current={detail?.decision}
                suggested={detail?.suggested}
                history={detail?.decision_history ?? []}
                onDecided={onDecided}
              />
            )}
          </div>

          {/* ----------------------------- up next ----------------------------- */}
          <div className="space-y-4">
            <Card>
              <CardHeader icon={Inbox} title="Up next" subtitle={`${num(data.total)} awaiting review`} />
              <ul className="max-h-[420px] divide-y divide-line overflow-y-auto">
                {items.slice(0, 25).map((t, i) => {
                  const band = riskOf(t.risk_level, t.risk_score)
                  return (
                    <li key={t.transaction_id}>
                      <button
                        onClick={() => setCursor(i)}
                        className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-2 ${
                          i === cursor ? 'bg-surface-2' : ''
                        }`}
                      >
                        <span
                          className="h-6 w-0.5 shrink-0 rounded"
                          style={{ background: i === cursor ? band.color : 'transparent' }}
                          aria-hidden="true"
                        />
                        <span className="w-8 shrink-0 text-right text-xs font-semibold tnum" style={{ color: band.color }}>
                          {Number(t.risk_score).toFixed(0)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-ink tnum">
                            {money(t.amount)}
                          </span>
                          <span className="block truncate text-[11px] text-ink-3">
                            {t.user_id} · {t.merchant}
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              <div className="flex items-center justify-between border-t border-line px-3 py-2">
                <button
                  onClick={() => setCursor((c) => Math.max(0, c - 1))}
                  disabled={cursor === 0}
                  className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-ink-2 hover:bg-surface-2 disabled:opacity-40"
                >
                  <ChevronUp size={11} /> Prev
                </button>
                <span className="text-[11px] text-ink-3">
                  <kbd className="rounded border border-line px-1">J</kbd> /{' '}
                  <kbd className="rounded border border-line px-1">K</kbd>
                </span>
                <button
                  onClick={() => setCursor((c) => Math.min(items.length - 1, c + 1))}
                  disabled={cursor >= items.length - 1}
                  className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-ink-2 hover:bg-surface-2 disabled:opacity-40"
                >
                  Next <ChevronDown size={11} />
                </button>
              </div>
            </Card>

            {/* ------------------------ decisions so far ------------------------ */}
            <Card>
              <CardHeader title="Decisions" subtitle="All time" />
              <ul className="divide-y divide-line">
                {DECISIONS.map((d) => {
                  const s = stats?.decided?.[d.key]
                  return (
                    <li key={d.key} className="flex items-center gap-2 px-3 py-2">
                      <DecisionChip decision={d.key} />
                      <span className="ml-auto text-sm font-semibold text-ink tnum">
                        {num(s?.count ?? 0)}
                      </span>
                      <span className="w-16 text-right text-[11px] text-ink-3 tnum">
                        {compactMoney(s?.value ?? 0)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </Card>

            {stats?.recent_decisions?.length > 0 && (
              <Card>
                <CardHeader title="Recent activity" />
                <ul className="max-h-64 divide-y divide-line overflow-y-auto">
                  {stats.recent_decisions.map((r, i) => (
                    <li key={i} className="px-3 py-2">
                      <Link
                        to={`/transactions/${r.transaction_id}`}
                        className="flex items-center gap-2"
                      >
                        <DecisionChip decision={r.decision} />
                        <span className="text-xs text-ink tnum">{money(r.amount)}</span>
                        <span className="ml-auto text-[11px] text-ink-3">{r.user_id}</span>
                      </Link>
                      {r.note && (
                        <p className="mt-0.5 truncate text-[11px] text-ink-3">“{r.note}”</p>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
