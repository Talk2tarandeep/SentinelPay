import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { BellRing, Pause, Play, ShieldCheck } from 'lucide-react'
import { useStream } from '../lib/StreamProvider'
import { money, relative } from '../lib/format'
import { RiskBadge } from './ui'

/**
 * The always-on right rail. Fed purely by the WebSocket — no polling, no page
 * refresh. Shows high-risk alerts first, with the raw transaction ticker below
 * so you can see the stream is genuinely live even when nothing is flagged.
 */
export default function LiveAlertsPanel() {
  const { alerts, liveTx, status, paused, setPaused, markAlertsRead } = useStream()

  useEffect(() => {
    markAlertsRead()
  }, [alerts.length, markAlertsRead])

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <BellRing size={15} className="text-risk-high" aria-hidden="true" />
          Live alerts
        </h2>
        <button
          onClick={() => setPaused((p) => !p)}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-1 text-[11px] font-medium text-ink-2 hover:bg-surface-3 hover:text-ink"
          title={paused ? 'Resume the live stream' : 'Pause the live stream'}
        >
          {paused ? <Play size={11} /> : <Pause size={11} />}
          {paused ? 'Resume' : 'Pause'}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {alerts.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <ShieldCheck size={20} className="text-risk-low" aria-hidden="true" />
            <p className="text-xs text-ink-2">No high-risk activity yet</p>
            <p className="text-[11px] leading-relaxed text-ink-3">
              {status === 'open'
                ? 'Watching the stream. A red alert appears here the moment a transaction scores above 70.'
                : 'Waiting for the backend stream to connect…'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {alerts.map((a) => {
              const tx = a.transaction
              return (
                <li key={a.id} className="animate-slide-in px-4 py-3 hover:bg-surface-2">
                  <Link to={`/transactions/${tx.transaction_id}`} className="block">
                    <div className="flex items-center justify-between gap-2">
                      <RiskBadge score={tx.risk_score} level={tx.risk_level} size="sm" />
                      <span className="text-[11px] text-ink-3">{relative(a.created_at)}</span>
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-ink tnum">{money(tx.amount)}</p>
                    <p className="text-xs text-ink-2">
                      {tx.user_id} · {tx.merchant}
                    </p>
                    <p className="text-[11px] text-ink-3">{tx.location}</p>
                    {a.reason?.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5">
                        {a.reason.slice(0, 2).map((r) => (
                          <li key={r} className="text-[11px] leading-snug text-risk-high">
                            • {r}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* raw ticker — proof the socket is alive */}
      <div className="border-t border-line px-4 py-2.5">
        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-3">
          Stream ticker
        </p>
        {liveTx.length === 0 ? (
          <p className="text-[11px] text-ink-3">awaiting first event…</p>
        ) : (
          <ul className="space-y-1">
            {liveTx.slice(0, 4).map((tx) => (
              <li
                key={tx.transaction_id}
                className="flex items-center justify-between gap-2 font-mono text-[10px] text-ink-3"
              >
                <span className="truncate">{tx.user_id}</span>
                <span className="tnum">{money(tx.amount)}</span>
                <span className="tnum w-8 text-right">{Number(tx.risk_score).toFixed(0)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
