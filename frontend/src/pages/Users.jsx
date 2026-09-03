import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, Users as UsersIcon } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { money, num, relative, riskOf } from '../lib/format'
import { Card, EmptyState, ErrorState, Field, Input, RiskLegend, Spinner } from '../components/ui'

export default function Users() {
  const { data, error, loading, reload } = useFetch(({ signal }) => api.users({ signal }), [])
  const [q, setQ] = useState('')

  if (loading) return <Spinner label="Loading users…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const users = data.users.filter((u) => u.user_id.toLowerCase().includes(q.toLowerCase()))
  const maxFlagged = Math.max(1, ...data.users.map((u) => u.flagged_count))

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Users</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            {num(data.users.length)} accounts, ranked by flagged activity.
          </p>
        </div>
        <RiskLegend />
      </header>

      <Card className="p-3">
        <Field label="Find user">
          <div className="relative w-64">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="U001…"
              className="w-full pl-7"
            />
          </div>
        </Field>
      </Card>

      <Card>
        {users.length === 0 ? (
          <EmptyState message="No users match that search" icon={UsersIcon} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-3">
                  <th className="px-4 py-2.5 text-left font-semibold">User</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Transactions</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Total spend</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Mean risk</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Flagged</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const band = riskOf(null, u.avg_risk)
                  return (
                    <tr key={u.user_id} className="border-b border-line/60 hover:bg-surface-2">
                      <td className="px-4 py-2.5">
                        <Link
                          to={`/users/${u.user_id}`}
                          className="font-mono text-xs font-medium text-series-1 hover:underline"
                        >
                          {u.user_id}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5 text-right text-ink-2 tnum">{num(u.tx_count)}</td>
                      <td className="px-4 py-2.5 text-right text-ink tnum">{money(u.total_amount)}</td>
                      <td className="px-4 py-2.5 text-right tnum">
                        <span style={{ color: band.color }} className="font-medium">
                          {Number(u.avg_risk).toFixed(1)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-surface-3">
                            <div
                              className="h-full rounded-full bg-risk-high"
                              style={{ width: `${(u.flagged_count / maxFlagged) * 100}%` }}
                            />
                          </div>
                          <span className="w-6 text-xs text-ink-2 tnum">{u.flagged_count}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right text-xs text-ink-3">
                        {relative(u.last_seen)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
