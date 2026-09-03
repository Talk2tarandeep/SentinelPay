import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, MessageSquare, ShieldAlert, ShieldX, UserCheck } from 'lucide-react'
import { api } from '../lib/api'
import { dateTime } from '../lib/format'

/**
 * The verdict bar. A score is evidence, not a decision — this is where a human
 * closes the loop.
 *
 * The four actions are deliberately not symmetrical, because their failure
 * modes are not symmetrical:
 *
 *   approve   wrong -> the money is gone
 *   verify    wrong -> fifteen seconds of the customer's time
 *   block     wrong -> a furious customer, possibly stranded mid-purchase
 *   escalate  wrong -> analyst time, nothing worse
 *
 * `verify` is visually the primary action for that reason: across most of the
 * uncertain middle it is the only choice whose failure costs nothing much.
 */

export const DECISIONS = [
  {
    key: 'approve',
    label: 'Approve',
    hint: 'Let it settle',
    icon: CheckCircle2,
    accent: 'var(--color-risk-low)',
    cls: 'border-risk-low/40 bg-risk-low/10 text-risk-low hover:bg-risk-low/20',
    shortcut: 'A',
  },
  {
    key: 'verify',
    label: 'Verify',
    hint: 'Ask the customer',
    icon: UserCheck,
    accent: 'var(--color-series-1)',
    cls: 'border-series-1/40 bg-series-1/10 text-series-1 hover:bg-series-1/20',
    shortcut: 'V',
  },
  {
    key: 'block',
    label: 'Block',
    hint: 'Decline and freeze',
    icon: ShieldX,
    accent: 'var(--color-risk-high)',
    cls: 'border-risk-high/40 bg-risk-high/10 text-risk-high hover:bg-risk-high/20',
    shortcut: 'B',
  },
  {
    key: 'escalate',
    label: 'Escalate',
    hint: 'Send to investigator',
    icon: ShieldAlert,
    accent: 'var(--color-risk-med)',
    cls: 'border-risk-med/40 bg-risk-med/10 text-risk-med hover:bg-risk-med/20',
    shortcut: 'E',
  },
]

export const decisionMeta = (key) => DECISIONS.find((d) => d.key === key)

/** Compact read-only chip, for tables and lists. */
export function DecisionChip({ decision, size = 'sm' }) {
  if (!decision) {
    return (
      <span className="inline-flex items-center rounded-md border border-line px-1.5 py-0.5 text-[11px] text-ink-3">
        Pending
      </span>
    )
  }
  const d = decisionMeta(decision)
  if (!d) return null
  const Icon = d.icon
  const pad = size === 'sm' ? 'px-1.5 py-0.5 text-[11px] gap-1' : 'px-2 py-1 text-xs gap-1.5'
  return (
    <span className={`inline-flex items-center rounded-md border font-medium ${pad} ${d.cls}`}>
      <Icon size={11} strokeWidth={2.5} aria-hidden="true" />
      {d.label}
    </span>
  )
}

export default function DecisionBar({
  transactionId,
  current,
  suggested,
  history = [],
  onDecided,
  enableShortcuts = true,
}) {
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState(null)
  const [note, setNote] = useState('')
  const [showNote, setShowNote] = useState(false)

  useEffect(() => {
    setNote('')
    setShowNote(false)
    setError(null)
  }, [transactionId])

  async function submit(key) {
    if (saving) return
    setSaving(key)
    setError(null)
    try {
      const res = await api.decide(transactionId, {
        decision: key,
        note: note.trim() || null,
      })
      setNote('')
      setShowNote(false)
      onDecided?.(res)
    } catch (err) {
      setError(err.message || 'Could not save the decision')
    } finally {
      setSaving(null)
    }
  }

  // Keyboard triage. Ignored while typing so the note field still works.
  useEffect(() => {
    if (!enableShortcuts) return
    function onKey(e) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const tag = e.target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return
      const hit = DECISIONS.find((d) => d.shortcut.toLowerCase() === e.key.toLowerCase())
      if (hit) {
        e.preventDefault()
        submit(hit.key)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableShortcuts, transactionId, note, saving])

  return (
    <div className="rounded-xl border border-line bg-surface">
      {/* what the system recommends — and why */}
      {suggested && !current && (
        <div className="flex items-start gap-2.5 border-b border-line px-4 py-2.5">
          <span
            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ background: decisionMeta(suggested.decision)?.accent }}
            aria-hidden="true"
          />
          <p className="text-xs leading-relaxed text-ink-2">
            <span className="font-medium text-ink">
              Suggested: {decisionMeta(suggested.decision)?.label}
            </span>{' '}
            — {suggested.reason}
          </p>
        </div>
      )}

      {current && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="text-xs text-ink-3">Current verdict</span>
          <DecisionChip decision={current} size="md" />
          <span className="text-xs text-ink-3">
            {history[0] ? `by ${history[0].decided_by} · ${dateTime(history[0].decided_at)} UTC` : ''}
          </span>
          <span className="ml-auto text-[11px] text-ink-3">Choosing again records a change</span>
        </div>
      )}

      <div className="p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {DECISIONS.map((d) => {
            const Icon = d.icon
            const isSuggested = !current && suggested?.decision === d.key
            const isCurrent = current === d.key
            return (
              <button
                key={d.key}
                onClick={() => submit(d.key)}
                disabled={!!saving}
                title={`${d.label} — ${d.hint} (${d.shortcut})`}
                className={`relative flex flex-col items-center gap-1 rounded-lg border px-3 py-2.5 transition-colors disabled:opacity-50 ${d.cls} ${
                  isSuggested ? 'ring-2 ring-offset-1 ring-offset-surface' : ''
                } ${isCurrent ? 'opacity-100' : ''}`}
                style={isSuggested ? { '--tw-ring-color': d.accent } : undefined}
              >
                {saving === d.key ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Icon size={16} strokeWidth={2.2} aria-hidden="true" />
                )}
                <span className="text-xs font-semibold">{d.label}</span>
                <span className="text-[10px] opacity-70">{d.hint}</span>
                <kbd className="absolute right-1.5 top-1.5 rounded border border-current/25 px-1 text-[9px] opacity-50">
                  {d.shortcut}
                </kbd>
              </button>
            )
          })}
        </div>

        {showNote ? (
          <textarea
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why? This is written to the audit trail."
            rows={2}
            className="mt-2 w-full rounded-md border border-line bg-surface-2 px-2.5 py-2 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-series-1 focus:ring-1 focus:ring-series-1/40"
          />
        ) : (
          <button
            onClick={() => setShowNote(true)}
            className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-ink-3 hover:text-ink-2"
          >
            <MessageSquare size={11} aria-hidden="true" />
            Add a note
          </button>
        )}

        {error && <p className="mt-2 text-xs text-risk-high">{error}</p>}
      </div>

      {history.length > 0 && (
        <div className="border-t border-line px-4 py-2.5">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-3">
            Audit trail
          </p>
          <ul className="space-y-1.5">
            {history.map((h, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-2 text-[11px]">
                <DecisionChip decision={h.decision} />
                <span className="text-ink-3">
                  {h.decided_by} · {dateTime(h.decided_at)} UTC · score{' '}
                  <span className="tnum">{Number(h.risk_score_at_decision).toFixed(0)}</span>
                </span>
                {h.note && <span className="w-full text-ink-2">“{h.note}”</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
