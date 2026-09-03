import { Link } from 'react-router-dom'
import { AlertOctagon, X } from 'lucide-react'
import { useStream } from '../lib/StreamProvider'
import { money } from '../lib/format'

/**
 * Corner toasts for new high-risk transactions. Raised by the WebSocket, so a
 * fraud alert interrupts you wherever you are in the app without a refresh.
 */
export default function Toasts() {
  const { toasts, dismissToast } = useStream()
  if (!toasts.length) return null

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[320px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => {
        const tx = t.transaction
        return (
          <div
            key={t.id}
            role="alert"
            className="animate-slide-in pointer-events-auto animate-pulse-ring rounded-xl border border-risk-high/40 bg-surface-2 p-3 shadow-2xl shadow-black/50"
          >
            <div className="flex items-start gap-2.5">
              <AlertOctagon size={17} className="mt-0.5 shrink-0 text-risk-high" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-risk-high">🚨 Suspicious transaction</p>
                <p className="mt-0.5 text-sm text-ink tnum">
                  {money(tx.amount)}{' '}
                  <span className="text-xs font-normal text-ink-2">
                    · {tx.user_id} · {tx.merchant}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-ink-3">
                  {tx.location} · risk{' '}
                  <span className="font-semibold text-risk-high tnum">
                    {Number(tx.risk_score).toFixed(0)}
                  </span>
                  /100
                </p>
                {t.reason?.[0] && (
                  <p className="mt-1 text-[11px] leading-snug text-ink-2">{t.reason[0]}</p>
                )}
                <Link
                  to={`/transactions/${tx.transaction_id}`}
                  onClick={() => dismissToast(t.id)}
                  className="mt-2 inline-block text-[11px] font-medium text-series-1 hover:underline"
                >
                  Investigate →
                </Link>
              </div>
              <button
                onClick={() => dismissToast(t.id)}
                className="shrink-0 rounded p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
                aria-label="Dismiss alert"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
