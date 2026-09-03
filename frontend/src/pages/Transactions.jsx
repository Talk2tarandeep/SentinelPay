import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RotateCw, Search } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { useStream } from '../lib/StreamProvider'
import { num } from '../lib/format'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  RiskLegend,
  Select,
  Spinner,
} from '../components/ui'
import TransactionTable from '../components/TransactionTable'

const PAGE_SIZE = 50

export default function Transactions() {
  const [params, setParams] = useSearchParams()
  const { liveTx } = useStream()

  const riskLevel = params.get('risk_level') || ''
  const sort = params.get('sort') || 'timestamp'
  const order = params.get('order') || 'desc'
  const offset = Number(params.get('offset') || 0)
  const userId = params.get('user_id') || ''
  const [searchInput, setSearchInput] = useState(params.get('search') || '')
  const search = params.get('search') || ''

  // debounce the free-text search into the URL
  useEffect(() => {
    const id = setTimeout(() => {
      if (searchInput === search) return
      const next = new URLSearchParams(params)
      if (searchInput) next.set('search', searchInput)
      else next.delete('search')
      next.delete('offset')
      setParams(next, { replace: true })
    }, 350)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput])

  const { data, error, loading, reload } = useFetch(
    ({ signal }) =>
      api.transactions(
        { risk_level: riskLevel, sort, order, limit: PAGE_SIZE, offset, search, user_id: userId },
        { signal },
      ),
    [riskLevel, sort, order, offset, search, userId],
  )

  // Rows that arrived over the WebSocket while this page was open get a brief
  // highlight so live inserts are visible after a refresh.
  const liveIds = useMemo(() => new Set(liveTx.map((t) => t.transaction_id)), [liveTx])
  const lastCount = useRef(liveTx.length)
  useEffect(() => {
    // auto-refresh the first page of the newest-first view as events land
    if (liveTx.length !== lastCount.current) {
      lastCount.current = liveTx.length
      if (sort === 'timestamp' && order === 'desc' && offset === 0 && !search) reload()
    }
  }, [liveTx.length, sort, order, offset, search, reload])

  function update(patch) {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v == null) next.delete(k)
      else next.set(k, String(v))
    }
    if (!('offset' in patch)) next.delete('offset')
    setParams(next)
  }

  function onSort(key) {
    if (sort === key) update({ sort: key, order: order === 'asc' ? 'desc' : 'asc' })
    else update({ sort: key, order: 'desc' })
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Transactions</h1>
          <p className="mt-0.5 text-sm text-ink-2">
            {data ? `${num(data.total)} matching` : 'Loading…'}
            {userId && ` · filtered to ${userId}`}
          </p>
        </div>
        <RiskLegend />
      </header>

      {/* filters live in one row above the table */}
      <Card className="p-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Search">
            <div className="relative">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
                aria-hidden="true"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="tx id, user, merchant…"
                className="w-56 pl-7"
              />
            </div>
          </Field>

          <Field label="Risk level">
            <Select value={riskLevel} onChange={(e) => update({ risk_level: e.target.value })}>
              <option value="">All levels</option>
              <option value="high">High only</option>
              <option value="medium">Medium only</option>
              <option value="low">Low only</option>
            </Select>
          </Field>

          <Field label="Sort by">
            <Select value={sort} onChange={(e) => update({ sort: e.target.value })}>
              <option value="timestamp">Time</option>
              <option value="risk_score">Blended risk</option>
              <option value="rule_score">Rule score</option>
              <option value="ml_score">ML score</option>
              <option value="amount">Amount</option>
              <option value="user_id">User</option>
            </Select>
          </Field>

          <Field label="Order">
            <Select value={order} onChange={(e) => update({ order: e.target.value })}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </Select>
          </Field>

          <div className="ml-auto flex items-center gap-2">
            {(riskLevel || search || userId) && (
              <Button variant="ghost" onClick={() => setParams(new URLSearchParams())}>
                Clear
              </Button>
            )}
            <Button onClick={reload} title="Refresh">
              <RotateCw size={12} className="mr-1 inline" />
              Refresh
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        {loading && !data ? (
          <Spinner />
        ) : error ? (
          <ErrorState error={error} onRetry={reload} />
        ) : data.items.length === 0 ? (
          <EmptyState
            message="No transactions match these filters"
            hint="Try clearing the search box or widening the risk level."
          />
        ) : (
          <>
            <TransactionTable
              items={data.items}
              sort={sort}
              order={order}
              onSort={onSort}
              highlightIds={liveIds}
            />
            <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-ink-3">
              <span className="tnum">
                {offset + 1}–{Math.min(offset + PAGE_SIZE, data.total)} of {num(data.total)}
              </span>
              <div className="flex gap-2">
                <Button
                  disabled={offset === 0}
                  onClick={() => update({ offset: Math.max(0, offset - PAGE_SIZE) })}
                >
                  Previous
                </Button>
                <Button
                  disabled={offset + PAGE_SIZE >= data.total}
                  onClick={() => update({ offset: offset + PAGE_SIZE })}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
