import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ForceGraph2D from 'react-force-graph-2d'
import {
  AlertOctagon,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Network,
  Radio,
  Search,
  Wallet,
} from 'lucide-react'
import { api } from '../lib/api'
import { eth, dateTime, num, riskOf, titleCase, truncAddr } from '../lib/format'
import { Button, Card, CardHeader, Chip, EmptyState, ErrorState, Input, Spinner } from '../components/ui'

// A few well-known mainnet addresses so the feature is easy to demo.
const SAMPLES = [
  { label: 'Vitalik Buterin', addr: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' },
  { label: 'Ethereum Foundation', addr: '0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe' },
  { label: 'Tornado Cash router', addr: '0x8589427373D6D84E98730D7795D8f6f8731FDA16' },
]

export default function WalletView() {
  const [input, setInput] = useState('')
  const [address, setAddress] = useState(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  const wrapRef = useRef(null)
  const fgRef = useRef(null)
  const [size, setSize] = useState({ w: 700, h: 400 })

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: 400 }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [data])

  const lookup = useCallback(async (addr) => {
    const clean = addr.trim()
    if (!clean) return
    setLoading(true)
    setError(null)
    setAddress(clean)
    try {
      const res = await api.wallet(clean)
      setData(res)
    } catch (err) {
      setError(err)
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  const graphData = useMemo(() => {
    if (!data) return { nodes: [], links: [] }
    return {
      nodes: data.graph.nodes.map((n) => ({ ...n })),
      links: data.graph.edges.map((e) => ({ ...e })),
    }
  }, [data])

  const paintNode = useCallback(
    (node, ctx, globalScale) => {
      const isCenter = node.kind === 'wallet'
      const r = isCenter ? 8 : Math.max(3.5, Math.min(8, Math.sqrt(node.value || 1) * 1.6))
      ctx.beginPath()
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI)
      ctx.fillStyle = node.suspicious ? '#d03b3b' : isCenter ? '#14b8a6' : '#3987e5'
      ctx.fill()
      ctx.lineWidth = 1.5 / globalScale
      ctx.strokeStyle = '#12171d'
      ctx.stroke()

      if (isCenter || globalScale > 1.6) {
        ctx.font = `${(isCenter ? 11 : 9) / globalScale}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'top'
        ctx.fillStyle = isCenter ? '#e8edf4' : '#9aa6b8'
        ctx.fillText(node.label, node.x, node.y + r + 2 / globalScale)
      }
    },
    [],
  )

  const band = data ? riskOf(null, data.risk.wallet_score) : null
  const isLive = data?.data_source === 'etherscan'

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          <Wallet size={19} className="text-brand" aria-hidden="true" />
          Blockchain wallet analysis
        </h1>
        <p className="mt-0.5 text-sm text-ink-2">
          The same graph + anomaly-scoring pipeline as the fiat side, adapted for wallet-to-wallet
          transfers.
        </p>
      </header>

      {/* ------------------------------- search ------------------------------- */}
      <Card className="p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            lookup(input)
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <div className="relative min-w-[280px] flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="0x… Ethereum address"
              className="w-full pl-8 font-mono text-xs"
              spellCheck={false}
            />
          </div>
          <Button type="submit" variant="primary" disabled={loading || !input.trim()}>
            {loading ? 'Analysing…' : 'Analyse wallet'}
          </Button>
        </form>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
          <span className="text-[11px] text-ink-3">Try:</span>
          {SAMPLES.map((s) => (
            <button
              key={s.addr}
              onClick={() => {
                setInput(s.addr)
                lookup(s.addr)
              }}
              className="rounded-md border border-line bg-surface-2 px-2 py-1 text-[11px] text-ink-2 hover:bg-surface-3 hover:text-ink"
            >
              {s.label}
            </button>
          ))}
        </div>
      </Card>

      {loading && <Spinner label={`Pulling on-chain history for ${truncAddr(address)}…`} />}
      {error && <ErrorState error={error} onRetry={() => lookup(address)} />}

      {!loading && !error && !data && (
        <Card>
          <EmptyState
            icon={Wallet}
            message="Enter a wallet address to analyse"
            hint="Without an ETHERSCAN_API_KEY the backend returns clearly-labelled demo data. Add a free key to backend/.env for real on-chain history."
          />
        </Card>
      )}

      {data && !loading && (
        <>
          {/* --------------------- data provenance banner --------------------- */}
          <div
            className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${
              isLive
                ? 'border-risk-low/30 bg-risk-low/8'
                : 'border-risk-med/35 bg-risk-med/8'
            }`}
          >
            {isLive ? (
              <Radio size={16} className="mt-0.5 shrink-0 text-risk-low" aria-hidden="true" />
            ) : (
              <Database size={16} className="mt-0.5 shrink-0 text-risk-med" aria-hidden="true" />
            )}
            <div>
              <p
                className={`text-sm font-semibold ${isLive ? 'text-risk-low' : 'text-risk-med'}`}
              >
                {isLive ? 'Live on-chain data — Etherscan' : 'DEMO DATA — not real on-chain activity'}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2">{data.note}</p>
            </div>
          </div>

          {/* ----------------------------- summary ----------------------------- */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">
                  Wallet
                </p>
                <p className="mt-1 break-all font-mono text-sm text-ink">{data.address}</p>
                <div className="mt-3 flex flex-wrap gap-4 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <ArrowDownLeft size={13} className="text-risk-low" aria-hidden="true" />
                    In <span className="text-ink tnum">{eth(data.summary.inflow_eth, 2)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <ArrowUpRight size={13} className="text-risk-high" aria-hidden="true" />
                    Out <span className="text-ink tnum">{eth(data.summary.outflow_eth, 2)}</span>
                  </span>
                  <span className="text-ink-2">
                    <span className="text-ink tnum">{num(data.summary.tx_count)}</span> transfers
                  </span>
                  <span className="text-ink-2">
                    <span className="text-ink tnum">{num(data.summary.distinct_counterparties)}</span>{' '}
                    counterparties
                  </span>
                </div>
                <div className="mt-3">
                  {data.summary.flagged_touch ? (
                    <Chip tone="danger">
                      <AlertOctagon size={11} />
                      Interacted with a known-bad address
                    </Chip>
                  ) : (
                    <Chip tone="good">
                      <CheckCircle2 size={11} />
                      No known-bad counterparties
                    </Chip>
                  )}
                </div>
              </div>

              <div className="text-right">
                <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">
                  Wallet risk
                </p>
                <p
                  className="mt-1 text-4xl font-semibold tracking-tight"
                  style={{ color: band.color }}
                >
                  {Number(data.risk.wallet_score).toFixed(0)}
                </p>
                <p className="text-[11px] text-ink-3">{band.label} · 0–100</p>
              </div>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-5">
            {/* --------------------------- risk signals --------------------------- */}
            <Card className="lg:col-span-2">
              <CardHeader
                icon={AlertOctagon}
                title="On-chain risk signals"
                subtitle="Weighted the same way as the fiat rule engine"
              />
              <ul className="divide-y divide-line">
                {data.risk.signals.map((s) => {
                  const fired = s.intensity >= 0.4
                  return (
                    <li key={s.signal} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`text-sm font-medium ${fired ? 'text-ink' : 'text-ink-3'}`}
                        >
                          {titleCase(s.signal)}
                        </span>
                        <span className="shrink-0 text-xs text-ink-3 tnum">
                          <span className={fired ? 'font-semibold text-ink' : ''}>
                            {s.contribution.toFixed(1)}
                          </span>
                          {' / '}
                          {s.weight.toFixed(0)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${s.intensity * 100}%`,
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

            {/* ----------------------------- graph ----------------------------- */}
            <Card className="overflow-hidden lg:col-span-3">
              <CardHeader
                icon={Network}
                title="Transfer graph"
                subtitle={`${num(data.graph.nodes.length)} addresses · ${num(data.graph.edges.length)} transfer edges`}
              />
              <div ref={wrapRef} className="bg-plane">
                <ForceGraph2D
                  ref={fgRef}
                  graphData={graphData}
                  width={size.w}
                  height={size.h}
                  backgroundColor="#0b0e12"
                  nodeCanvasObject={paintNode}
                  nodeLabel={(n) => `${n.id}\n${eth(n.value)} · ${n.meta.tx_count} transfers`}
                  linkColor={(l) => (l.suspicious ? 'rgba(208,59,59,0.6)' : 'rgba(155,166,184,0.22)')}
                  linkWidth={(l) => (l.suspicious ? 1.8 : 0.7)}
                  linkDirectionalArrowLength={3}
                  linkDirectionalArrowRelPos={1}
                  linkDirectionalParticles={(l) => (l.suspicious ? 2 : 0)}
                  linkDirectionalParticleColor={() => 'rgba(208,59,59,0.9)'}
                  linkLabel={(l) => `${eth(l.value)} over ${l.count} transfer(s)`}
                  cooldownTicks={100}
                  onEngineStop={() => fgRef.current?.zoomToFit(400, 50)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-ink-3">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-brand" />
                  Subject wallet
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-series-1" />
                  Counterparty
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-risk-high" />
                  Flagged address
                </span>
              </div>
            </Card>
          </div>

          {/* --------------------------- transfer list --------------------------- */}
          <Card>
            <CardHeader
              icon={Wallet}
              title="Transfer history"
              subtitle={`${num(data.transactions.length)} most recent transfers`}
            />
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full min-w-[680px] border-collapse text-sm">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-3">
                    <th className="px-4 py-2.5 text-left font-semibold">Dir</th>
                    <th className="px-4 py-2.5 text-left font-semibold">Counterparty</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Value</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Time</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Block</th>
                  </tr>
                </thead>
                <tbody>
                  {data.transactions.map((t) => {
                    const cp = t.direction === 'out' ? t.to : t.from
                    return (
                      <tr
                        key={t.hash}
                        className={`border-b border-line/60 hover:bg-surface-2 ${
                          t.counterparty_flagged ? 'bg-risk-high/5' : ''
                        }`}
                      >
                        <td className="px-4 py-2">
                          {t.direction === 'out' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-risk-high">
                              <ArrowUpRight size={12} /> OUT
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-risk-low">
                              <ArrowDownLeft size={12} /> IN
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <span className="font-mono text-xs text-ink-2">{truncAddr(cp, 10, 8)}</span>
                          {t.counterparty_flagged && (
                            <span className="ml-2 text-[10px] font-semibold text-risk-high">
                              FLAGGED
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right text-ink tnum">{eth(t.value_eth, 4)}</td>
                        <td className="px-4 py-2 text-right text-xs text-ink-3 tnum">
                          {dateTime(t.timestamp)}
                        </td>
                        <td className="px-4 py-2 text-right text-xs text-ink-3 tnum">{t.block}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}
