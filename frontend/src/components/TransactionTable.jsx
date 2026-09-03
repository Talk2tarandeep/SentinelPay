import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp, ChevronsUpDown, Smartphone } from 'lucide-react'
import { dateTime, money } from '../lib/format'
import { RiskBadge } from './ui'
import { DecisionChip } from './DecisionBar'

const COLUMNS = [
  { key: 'timestamp', label: 'Time', sortable: true, align: 'left' },
  { key: 'user_id', label: 'User', sortable: true, align: 'left' },
  { key: 'amount', label: 'Amount', sortable: true, align: 'right' },
  { key: 'merchant', label: 'Merchant', sortable: false, align: 'left' },
  { key: 'location', label: 'Location', sortable: false, align: 'left' },
  { key: 'rule_score', label: 'Rule', sortable: true, align: 'right' },
  { key: 'ml_score', label: 'ML', sortable: true, align: 'right' },
  { key: 'risk_score', label: 'Risk', sortable: true, align: 'right' },
  { key: 'decision', label: 'Verdict', sortable: false, align: 'right' },
]

function SortIcon({ active, order }) {
  if (!active) return <ChevronsUpDown size={11} className="opacity-40" aria-hidden="true" />
  return order === 'asc' ? <ArrowUp size={11} aria-hidden="true" /> : <ArrowDown size={11} aria-hidden="true" />
}

export default function TransactionTable({ items, sort, order, onSort, highlightIds }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[920px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-line">
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                className={`px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-ink-3 ${
                  c.align === 'right' ? 'text-right' : 'text-left'
                }`}
              >
                {c.sortable && onSort ? (
                  <button
                    onClick={() => onSort(c.key)}
                    className={`inline-flex items-center gap-1 hover:text-ink ${
                      sort === c.key ? 'text-ink' : ''
                    }`}
                  >
                    {c.label}
                    <SortIcon active={sort === c.key} order={order} />
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr
              key={t.transaction_id}
              className={`group border-b border-line/60 transition-colors hover:bg-surface-2 ${
                highlightIds?.has(t.transaction_id) ? 'animate-fade-row' : ''
              }`}
            >
              <td className="whitespace-nowrap px-3 py-2.5 text-xs text-ink-2 tnum">
                <Link to={`/transactions/${t.transaction_id}`} className="block">
                  {dateTime(t.timestamp)}
                </Link>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5">
                <Link
                  to={`/users/${t.user_id}`}
                  className="font-mono text-xs text-series-1 hover:underline"
                >
                  {t.user_id}
                </Link>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium text-ink tnum">
                <Link to={`/transactions/${t.transaction_id}`} className="block">
                  {money(t.amount, { cents: true })}
                </Link>
              </td>
              <td className="max-w-[140px] truncate px-3 py-2.5 text-ink-2">
                <Link to={`/transactions/${t.transaction_id}`} className="block truncate">
                  {t.merchant}
                </Link>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-ink-2">
                <Link to={`/transactions/${t.transaction_id}`} className="flex items-center gap-1.5">
                  {t.location}
                  {t.is_new_device && (
                    <span title="New / unrecognised device">
                      <Smartphone size={11} className="text-risk-med" aria-hidden="true" />
                    </span>
                  )}
                </Link>
              </td>
              <td className="px-3 py-2.5 text-right text-xs text-ink-3 tnum">
                {Number(t.rule_score ?? 0).toFixed(0)}
              </td>
              <td className="px-3 py-2.5 text-right text-xs text-ink-3 tnum">
                {Number(t.ml_score ?? 0).toFixed(0)}
              </td>
              <td className="px-3 py-2.5 text-right">
                <Link to={`/transactions/${t.transaction_id}`}>
                  <RiskBadge score={t.risk_score} level={t.risk_level} size="sm" showLabel={false} />
                </Link>
              </td>
              <td className="whitespace-nowrap px-3 py-2.5 text-right">
                <Link to={`/transactions/${t.transaction_id}`}>
                  {t.risk_score >= 40 || t.decision ? (
                    <DecisionChip decision={t.decision} />
                  ) : (
                    <span className="text-[11px] text-ink-3">—</span>
                  )}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
