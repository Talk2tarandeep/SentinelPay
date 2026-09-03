import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import ForceGraph2D from 'react-force-graph-2d'
import { Network, Store, User, Waypoints, X } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { money, num } from '../lib/format'
import { Button, Card, CardHeader, ErrorState, Field, Select, Spinner } from '../components/ui'

const COLORS = {
  user: '#3987e5',
  merchant: '#6b7889',
  suspicious: '#d03b3b',
}

export default function GraphView() {
  // Default to the unfiltered view: suspicious flows only mean something when
  // you can see them against normal traffic.
  const [minScore, setMinScore] = useState('0')
  const [limit, setLimit] = useState('400')
  const [selected, setSelected] = useState(null)
  const wrapRef = useRef(null)
  const fgRef = useRef(null)
  const [size, setSize] = useState({ w: 800, h: 560 })

  const { data, error, loading, reload } = useFetch(
    ({ signal }) => api.graph({ min_score: minScore, limit }, { signal }),
    [minScore, limit],
  )

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      setSize({ w: e.contentRect.width, h: Math.max(420, Math.min(660, window.innerHeight - 260)) })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // force-graph mutates the objects it is handed (adds x/y, swaps source/target
  // for node refs), so hand it a fresh clone whenever the payload changes.
  const graphData = useMemo(() => {
    if (!data) return { nodes: [], links: [] }
    return {
      nodes: data.nodes.map((n) => ({ ...n })),
      links: data.edges.map((e) => ({ ...e })),
    }
  }, [data])

  useEffect(() => {
    setSelected(null)
  }, [graphData])

  const paintNode = useCallback((node, ctx, globalScale) => {
    const r = Math.max(3, Math.min(11, Math.sqrt(node.value || 1) / 14))
    const color = node.suspicious ? COLORS.suspicious : COLORS[node.kind] || COLORS.merchant

    ctx.beginPath()
    ctx.arc(node.x, node.y, r, 0, 2 * Math.PI)
    ctx.fillStyle = color
    ctx.fill()
    // 2px surface ring keeps overlapping marks separable
    ctx.lineWidth = 1.5 / globalScale
    ctx.strokeStyle = '#12171d'
    ctx.stroke()

    if (node.suspicious) {
      ctx.beginPath()
      ctx.arc(node.x, node.y, r + 2.5 / globalScale, 0, 2 * Math.PI)
      ctx.strokeStyle = 'rgba(208,59,59,0.45)'
      ctx.lineWidth = 1.2 / globalScale
      ctx.stroke()
    }

    if (globalScale > 1.4) {
      const label = node.label
      ctx.font = `${10 / globalScale}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#9aa6b8'
      ctx.fillText(label, node.x, node.y + r + 2 / globalScale)
    }
  }, [])

  const suspiciousNodes = data?.nodes.filter((n) => n.suspicious).length ?? 0
  const suspiciousEdges = data?.edges.filter((e) => e.suspicious).length ?? 0

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight text-ink">Money flow graph</h1>
        <p className="mt-0.5 text-sm text-ink-2">
          Account-to-account movement. Red edges carry a high-risk transaction; red nodes are
          accounts where flagged activity is a persistent share of their history.
        </p>
      </header>

      <Card className="p-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Minimum risk score">
            <Select value={minScore} onChange={(e) => setMinScore(e.target.value)}>
              <option value="0">All transactions (recent)</option>
              <option value="40">Medium and above (≥ 40)</option>
              <option value="70">High risk only (≥ 70)</option>
            </Select>
          </Field>
          <Field label="Max transactions">
            <Select value={limit} onChange={(e) => setLimit(e.target.value)}>
              <option value="200">200</option>
              <option value="400">400</option>
              <option value="800">800</option>
              <option value="1500">1500</option>
            </Select>
          </Field>

          <div className="flex items-center gap-4 text-[11px] text-ink-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS.user }} />
              User account
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS.merchant }} />
              Merchant
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: COLORS.suspicious }} />
              Suspicious account (≥3 flagged, ≥15% of history)
            </span>
          </div>

          <Button className="ml-auto" onClick={() => fgRef.current?.zoomToFit(400, 40)}>
            Fit to view
          </Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          icon={Network}
          title="Transaction network"
          subtitle={
            data
              ? `${num(data.nodes.length)} nodes · ${num(data.edges.length)} edges · ${num(suspiciousNodes)} suspicious accounts, ${num(suspiciousEdges)} suspicious flows`
              : 'Building graph…'
          }
        />
        <div className="relative">
          <div ref={wrapRef} className="bg-plane">
            {loading && !data ? (
              <Spinner label="Building graph…" />
            ) : error ? (
              <div className="p-4">
                <ErrorState error={error} onRetry={reload} />
              </div>
            ) : (
              <ForceGraph2D
                ref={fgRef}
                graphData={graphData}
                width={size.w}
                height={size.h}
                backgroundColor="#0b0e12"
                nodeCanvasObject={paintNode}
                nodePointerAreaPaint={(node, color, ctx) => {
                  ctx.fillStyle = color
                  ctx.beginPath()
                  ctx.arc(node.x, node.y, 10, 0, 2 * Math.PI)
                  ctx.fill()
                }}
                nodeLabel={(n) =>
                  `${n.label} — ${money(n.value)} across ${n.meta.tx_count} tx in view` +
                  (n.suspicious
                    ? ` · ${n.meta.lifetime_flagged}/${n.meta.lifetime_tx_count} lifetime flagged`
                    : '')
                }
                linkColor={(l) => (l.suspicious ? 'rgba(208,59,59,0.55)' : 'rgba(155,166,184,0.16)')}
                linkWidth={(l) => (l.suspicious ? 1.6 : 0.6)}
                linkDirectionalParticles={(l) => (l.suspicious ? 2 : 0)}
                linkDirectionalParticleWidth={1.8}
                linkDirectionalParticleColor={() => 'rgba(208,59,59,0.9)'}
                linkLabel={(l) =>
                  `${money(l.value)} over ${l.count} tx · max risk ${l.meta.max_risk}`
                }
                onNodeClick={(n) => setSelected(n)}
                onBackgroundClick={() => setSelected(null)}
                cooldownTicks={120}
                onEngineStop={() => fgRef.current?.zoomToFit(400, 40)}
              />
            )}
          </div>

          {/* ---------------- inspector, floating over the canvas ---------------- */}
          {selected ? (
            <div className="absolute right-3 top-3 w-60 rounded-lg border border-line bg-surface/95 p-3 shadow-xl shadow-black/40 backdrop-blur">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  {selected.kind === 'user' ? (
                    <User size={14} className="shrink-0 text-series-1" aria-hidden="true" />
                  ) : (
                    <Store size={14} className="shrink-0 text-ink-3" aria-hidden="true" />
                  )}
                  <span className="truncate font-mono text-sm font-medium text-ink">
                    {selected.label}
                  </span>
                </span>
                <button
                  onClick={() => setSelected(null)}
                  className="shrink-0 rounded p-0.5 text-ink-3 hover:bg-surface-3 hover:text-ink"
                  aria-label="Close inspector"
                >
                  <X size={13} />
                </button>
              </div>

              {selected.suspicious && (
                <p className="mt-2 rounded-md border border-risk-high/30 bg-risk-high/10 px-2 py-1.5 text-[11px] leading-snug text-risk-high">
                  {num(selected.meta.lifetime_flagged)} of{' '}
                  {num(selected.meta.lifetime_tx_count)} lifetime transactions flagged (
                  {(selected.meta.flagged_share * 100).toFixed(0)}%)
                </p>
              )}

              <dl className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">Type</dt>
                  <dd className="capitalize text-ink">{selected.kind}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">Flow in view</dt>
                  <dd className="tnum text-ink">{money(selected.value)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">Tx in view</dt>
                  <dd className="tnum text-ink">{num(selected.meta.tx_count)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">High risk</dt>
                  <dd className="tnum text-risk-high">{num(selected.meta.high_risk_count)}</dd>
                </div>
              </dl>

              {selected.kind === 'user' && (
                <div className="mt-2.5 flex flex-col gap-1.5 border-t border-line pt-2.5">
                  <Link
                    to={`/users/${selected.id}`}
                    className="text-[11px] font-medium text-series-1 hover:underline"
                  >
                    Behaviour profile →
                  </Link>
                  <Link
                    to={`/transactions?user_id=${selected.id}`}
                    className="text-[11px] font-medium text-series-1 hover:underline"
                  >
                    Transactions →
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <p className="pointer-events-none absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface/90 px-2.5 py-1.5 text-[11px] text-ink-3 backdrop-blur">
              <Waypoints size={12} aria-hidden="true" />
              Click a node to inspect · drag to move · scroll to zoom
            </p>
          )}
        </div>
      </Card>

      {data?.note && (
        <p className="text-[11px] leading-relaxed text-ink-3">{data.note}</p>
      )}
    </div>
  )
}
