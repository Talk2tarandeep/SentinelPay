import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlertOctagon, AlertTriangle, ShieldCheck } from 'lucide-react'
import { compactMoney, hourLabel, num, shortDate } from '../lib/format'

/* -------------------------------------------------------------------------
   Hand-rolled SVG charts.

   Conventions carried through all of them:
     • recessive chrome — hairline gridlines, no chart junk, axis text in muted
       ink (never in a series color)
     • thin marks, 2px lines, 4px rounded data-ends anchored to the baseline,
       a 2px surface gap between adjacent bars
     • a hover layer on every chart (crosshair + tooltip on the time series,
       per-mark tooltip on the bar charts)
     • a legend whenever two or more series share a plot, plus direct labels
     • ONE y-axis, always. Two measures of different scale get two charts.
------------------------------------------------------------------------- */

const SERIES_1 = 'var(--color-series-1)'
const SERIES_2 = 'var(--color-series-2)'
const GRID = 'var(--color-line)'
const MUTED = 'var(--color-ink-3)'

function useSize() {
  const ref = useRef(null)
  const [w, setW] = useState(720)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const next = entry.contentRect.width
      if (next > 0) setW(next)
    })
    ro.observe(el)
    setW(el.getBoundingClientRect().width || 720)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

function Tooltip({ x, y, width, children }) {
  // Flip to the left of the cursor when close to the right edge.
  const flip = x > width - 150
  return (
    <div
      className="pointer-events-none absolute z-20 min-w-[132px] rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-xs shadow-xl shadow-black/40"
      style={{
        left: flip ? undefined : x + 12,
        right: flip ? width - x + 12 : undefined,
        top: Math.max(4, y - 12),
      }}
    >
      {children}
    </div>
  )
}

function Legend({ items }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5 text-ink-2">
          <span
            className="inline-block h-2 w-2 shrink-0 rounded-[2px]"
            style={{ background: it.color }}
            aria-hidden="true"
          />
          {it.label}
        </span>
      ))}
    </div>
  )
}

/* ===================== transactions vs flagged, over time ===================== */

export function TrendChart({ trend = [], height = 190 }) {
  const [ref, width] = useSize()
  const [hover, setHover] = useState(null)

  const pad = { t: 12, r: 14, b: 22, l: 38 }
  const iw = Math.max(10, width - pad.l - pad.r)
  const ih = height - pad.t - pad.b

  if (!trend.length) {
    return <div ref={ref} className="py-10 text-center text-xs text-ink-3">No trend data yet.</div>
  }

  // One shared y-axis for both series — they are the same measure (a count of
  // transactions), so flagged reads honestly as a small slice of the total.
  const maxY = Math.max(1, ...trend.map((d) => d.tx || 0))
  const x = (i) => (trend.length === 1 ? iw / 2 : (i / (trend.length - 1)) * iw)
  const y = (v) => ih - ((v || 0) / maxY) * ih

  const line = (key) => trend.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(' ')
  const area = `${line('tx')} L${x(trend.length - 1).toFixed(1)},${ih} L${x(0).toFixed(1)},${ih} Z`

  const ticks = [0, 0.5, 1].map((f) => Math.round(maxY * f))
  const labelEvery = Math.max(1, Math.ceil(trend.length / 6))

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left - pad.l
    const i = Math.max(0, Math.min(trend.length - 1, Math.round((px / iw) * (trend.length - 1))))
    setHover({ i, px: x(i) + pad.l, py: y(trend[i].tx) + pad.t })
  }

  const hd = hover ? trend[hover.i] : null
  const rate = hd && hd.tx ? ((hd.flagged / hd.tx) * 100).toFixed(1) : '0.0'

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <Legend
          items={[
            { label: 'All transactions', color: SERIES_1 },
            { label: 'Flagged (high risk)', color: SERIES_2 },
          ]}
        />
        <span className="text-[11px] text-ink-3">per day</span>
      </div>

      <div ref={ref} className="relative">
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${Math.max(width, 10)} ${height}`}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          role="img"
          aria-label="Daily transaction count with flagged transactions overlaid"
        >
          <g transform={`translate(${pad.l},${pad.t})`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={0} x2={iw} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth="1" />
                <text x={-8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize="10" fill={MUTED} className="tnum">
                  {t}
                </text>
              </g>
            ))}

            <defs>
              <linearGradient id="trendfill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-series-1)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--color-series-1)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path d={area} fill="url(#trendfill)" />
            <path d={line('tx')} fill="none" stroke={SERIES_1} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            <path d={line('flagged')} fill="none" stroke={SERIES_2} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

            {hover && (
              <g>
                <line x1={x(hover.i)} x2={x(hover.i)} y1={0} y2={ih} stroke={MUTED} strokeWidth="1" strokeDasharray="3 3" />
                <circle cx={x(hover.i)} cy={y(hd.tx)} r="4" fill={SERIES_1} stroke="var(--color-surface)" strokeWidth="2" />
                <circle cx={x(hover.i)} cy={y(hd.flagged)} r="4" fill={SERIES_2} stroke="var(--color-surface)" strokeWidth="2" />
              </g>
            )}

            {trend.map((d, i) =>
              i % labelEvery === 0 ? (
                <text key={d.day} x={x(i)} y={ih + 14} textAnchor="middle" fontSize="10" fill={MUTED}>
                  {shortDate(d.day)}
                </text>
              ) : null,
            )}
          </g>
        </svg>

        {hover && (
          <Tooltip x={hover.px} y={hover.py} width={width}>
            <p className="mb-1 font-medium text-ink">{shortDate(hd.day)}</p>
            <p className="flex items-center justify-between gap-3 text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ background: SERIES_1 }} />
                Total
              </span>
              <span className="tnum text-ink">{num(hd.tx)}</span>
            </p>
            <p className="flex items-center justify-between gap-3 text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ background: SERIES_2 }} />
                Flagged
              </span>
              <span className="tnum text-ink">{num(hd.flagged)}</span>
            </p>
            <p className="mt-1 border-t border-line pt-1 text-[11px] text-ink-3">
              flag rate <span className="tnum text-ink-2">{rate}%</span>
            </p>
          </Tooltip>
        )}
      </div>
    </div>
  )
}

/* ========================== flagged $ volume per day ========================== */

export function VolumeChart({ trend = [], height = 150 }) {
  const [ref, width] = useSize()
  const [hover, setHover] = useState(null)

  const pad = { t: 12, r: 14, b: 22, l: 44 }
  const iw = Math.max(10, width - pad.l - pad.r)
  const ih = height - pad.t - pad.b

  if (!trend.length) {
    return <div ref={ref} className="py-10 text-center text-xs text-ink-3">No volume data yet.</div>
  }

  const maxY = Math.max(1, ...trend.map((d) => d.flagged_volume || 0))
  const step = iw / trend.length
  const bw = Math.max(2, step - 2) // 2px surface gap between adjacent bars
  const r = Math.min(4, bw / 2) // 4px rounded data-end
  const labelEvery = Math.max(1, Math.ceil(trend.length / 6))
  const ticks = [0, 0.5, 1].map((f) => maxY * f)

  return (
    <div>
      <p className="mb-2 text-[11px] text-ink-3">
        Dollar value of high-risk transactions, per day
      </p>
      <div ref={ref} className="relative">
        <svg width="100%" height={height} viewBox={`0 0 ${Math.max(width, 10)} ${height}`} role="img" aria-label="Flagged dollar volume per day">
          <g transform={`translate(${pad.l},${pad.t})`}>
            {ticks.map((t, i) => (
              <g key={i}>
                <line x1={0} x2={iw} y1={ih - (t / maxY) * ih} y2={ih - (t / maxY) * ih} stroke={GRID} strokeWidth="1" />
                <text x={-8} y={ih - (t / maxY) * ih} textAnchor="end" dominantBaseline="middle" fontSize="10" fill={MUTED} className="tnum">
                  {compactMoney(t)}
                </text>
              </g>
            ))}

            {trend.map((d, i) => {
              const h = ((d.flagged_volume || 0) / maxY) * ih
              const bx = i * step + (step - bw) / 2
              const active = hover?.i === i
              return (
                <g key={d.day}>
                  <rect
                    x={bx}
                    y={ih - h}
                    width={bw}
                    height={Math.max(h, h > 0 ? 2 : 0)}
                    rx={r}
                    fill={SERIES_2}
                    opacity={hover && !active ? 0.45 : 0.9}
                  />
                  {/* generous hit target, independent of bar height */}
                  <rect
                    x={i * step}
                    y={0}
                    width={step}
                    height={ih}
                    fill="transparent"
                    onMouseEnter={() => setHover({ i, px: bx + bw / 2 + pad.l, py: ih - h + pad.t })}
                    onMouseLeave={() => setHover(null)}
                  />
                </g>
              )
            })}

            {trend.map((d, i) =>
              i % labelEvery === 0 ? (
                <text key={d.day} x={i * step + step / 2} y={ih + 14} textAnchor="middle" fontSize="10" fill={MUTED}>
                  {shortDate(d.day)}
                </text>
              ) : null,
            )}
          </g>
        </svg>

        {hover && (
          <Tooltip x={hover.px} y={hover.py} width={width}>
            <p className="mb-0.5 font-medium text-ink">{shortDate(trend[hover.i].day)}</p>
            <p className="tnum text-ink-2">
              {compactMoney(trend[hover.i].flagged_volume)} flagged
            </p>
            <p className="tnum text-[11px] text-ink-3">
              {num(trend[hover.i].flagged)} transaction(s)
            </p>
          </Tooltip>
        )}
      </div>
    </div>
  )
}

/* ============================ risk band distribution ============================ */

const BANDS = [
  { key: 'low', label: 'Low', color: 'var(--color-risk-low)', Icon: ShieldCheck, range: '< 40' },
  { key: 'medium', label: 'Medium', color: 'var(--color-risk-med)', Icon: AlertTriangle, range: '40–70' },
  { key: 'high', label: 'High', color: 'var(--color-risk-high)', Icon: AlertOctagon, range: '> 70' },
]

export function RiskBandBar({ byLevel = {} }) {
  const total = BANDS.reduce((s, b) => s + (byLevel[b.key] || 0), 0)
  if (!total) return <p className="py-6 text-center text-xs text-ink-3">No scored transactions yet.</p>

  return (
    <div>
      {/* Segmented bar with a 2px surface gap between segments. */}
      <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full">
        {BANDS.map((b) => {
          const v = byLevel[b.key] || 0
          if (!v) return null
          return (
            <div
              key={b.key}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${(v / total) * 100}%`, background: b.color }}
              title={`${b.label}: ${num(v)}`}
            />
          )
        })}
      </div>

      {/* Direct labels — risk band is never carried by color alone. */}
      <ul className="mt-3 space-y-2">
        {BANDS.map((b) => {
          const v = byLevel[b.key] || 0
          const pct = ((v / total) * 100).toFixed(1)
          return (
            <li key={b.key} className="flex items-center gap-2.5 text-xs">
              <b.Icon size={13} style={{ color: b.color }} strokeWidth={2.5} aria-hidden="true" />
              <span className="w-14 font-medium text-ink-2">{b.label}</span>
              <span className="w-12 text-[11px] text-ink-3 tnum">{b.range}</span>
              <span className="flex-1 text-right tnum font-semibold text-ink">{num(v)}</span>
              <span className="w-12 text-right tnum text-ink-3">{pct}%</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* =========================== hour-of-day histogram =========================== */

/**
 * A user's activity by hour, with the 00:00–05:00 fraud window called out and
 * an optional marker for the hour of the transaction being investigated.
 */
export function HourHistogram({ hist = [], markHour = null, height = 110 }) {
  const [ref, width] = useSize()
  const [hover, setHover] = useState(null)

  const pad = { t: 8, r: 6, b: 18, l: 6 }
  const iw = Math.max(10, width - pad.l - pad.r)
  const ih = height - pad.t - pad.b
  const max = Math.max(1, ...hist)
  const step = iw / 24
  const bw = Math.max(2, step - 2)
  const r = Math.min(4, bw / 2)

  return (
    <div>
      <div ref={ref} className="relative">
        <svg width="100%" height={height} viewBox={`0 0 ${Math.max(width, 10)} ${height}`} role="img" aria-label="Transactions by hour of day">
          <g transform={`translate(${pad.l},${pad.t})`}>
            {/* odd-hour window backdrop (00:00–05:59) */}
            <rect x={0} y={0} width={step * 6} height={ih} fill="var(--color-risk-high)" opacity="0.07" rx="3" />

            {Array.from({ length: 24 }, (_, h) => {
              const v = hist[h] || 0
              const bh = (v / max) * ih
              const bx = h * step + (step - bw) / 2
              const isOdd = h < 6
              const isMark = markHour === h
              return (
                <g key={h}>
                  <rect
                    x={bx}
                    y={ih - bh}
                    width={bw}
                    height={Math.max(bh, v > 0 ? 2 : 0)}
                    rx={r}
                    fill={isMark ? 'var(--color-risk-high)' : isOdd ? 'var(--color-seq-3)' : 'var(--color-seq-2)'}
                    opacity={hover !== null && hover !== h ? 0.45 : 1}
                  />
                  {isMark && (
                    <circle cx={bx + bw / 2} cy={ih - bh - 6} r="2.5" fill="var(--color-risk-high)" />
                  )}
                  <rect
                    x={h * step}
                    y={0}
                    width={step}
                    height={ih}
                    fill="transparent"
                    onMouseEnter={() => setHover(h)}
                    onMouseLeave={() => setHover(null)}
                  />
                </g>
              )
            })}

            {[0, 6, 12, 18].map((h) => (
              <text key={h} x={h * step + step / 2} y={ih + 12} textAnchor="middle" fontSize="9" fill={MUTED}>
                {hourLabel(h)}
              </text>
            ))}
          </g>
        </svg>

        {hover !== null && (
          <Tooltip x={pad.l + hover * step + step / 2} y={pad.t + ih / 2} width={width}>
            <p className="font-medium text-ink">{hourLabel(hover)} — {hourLabel((hover + 1) % 24)}</p>
            <p className="tnum text-ink-2">{num(hist[hover] || 0)} transaction(s)</p>
            {hover < 6 && <p className="mt-0.5 text-[11px] text-risk-high">odd-hour window</p>}
          </Tooltip>
        )}
      </div>

      <div className="mt-1 flex items-center gap-3 text-[11px] text-ink-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ background: 'var(--color-seq-3)' }} />
          00:00–05:00 window
        </span>
        {markHour !== null && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: 'var(--color-risk-high)' }} />
            this transaction
          </span>
        )}
      </div>
    </div>
  )
}

/* ====================== precision / recall vs threshold ====================== */

/**
 * The tradeoff curve. Both series are rates in [0,1] — the same measure — so
 * they legitimately share one y-axis. A vertical marker tracks the threshold
 * the user is dragging.
 */
export function ThresholdCurve({ points = [], threshold = 70, height = 220 }) {
  const [ref, width] = useSize()
  const [hover, setHover] = useState(null)

  const pad = { t: 12, r: 14, b: 26, l: 38 }
  const iw = Math.max(10, width - pad.l - pad.r)
  const ih = height - pad.t - pad.b

  if (!points.length) {
    return <div ref={ref} className="py-10 text-center text-xs text-ink-3">No evaluation data.</div>
  }

  const x = (t) => (t / 100) * iw
  const y = (v) => ih - v * ih
  const line = (key) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${x(p.threshold).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ')

  const active = hover ?? threshold
  const pt = points.reduce((best, p) =>
    Math.abs(p.threshold - active) < Math.abs(best.threshold - active) ? p : best, points[0])

  function onMove(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const t = Math.round(Math.max(0, Math.min(100, ((e.clientX - rect.left - pad.l) / iw) * 100)))
    setHover(t)
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Legend
          items={[
            { label: 'Precision — of what we flag, how much is really fraud', color: SERIES_1 },
            { label: 'Recall — of all fraud, how much we catch', color: 'var(--color-series-3)' },
          ]}
        />
      </div>

      <div ref={ref} className="relative">
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${Math.max(width, 10)} ${height}`}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          role="img"
          aria-label="Precision and recall across every risk threshold"
        >
          <g transform={`translate(${pad.l},${pad.t})`}>
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={0} x2={iw} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth="1" />
                <text x={-8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize="10" fill={MUTED} className="tnum">
                  {(v * 100).toFixed(0)}%
                </text>
              </g>
            ))}

            {/* the band the app currently treats as high risk */}
            <rect x={x(threshold)} y={0} width={iw - x(threshold)} height={ih}
                  fill="var(--color-risk-high)" opacity="0.06" />

            <path d={line('precision')} fill="none" stroke={SERIES_1} strokeWidth="2" strokeLinejoin="round" />
            <path d={line('recall')} fill="none" stroke="var(--color-series-3)" strokeWidth="2" strokeLinejoin="round" />

            {/* current threshold marker */}
            <line x1={x(threshold)} x2={x(threshold)} y1={0} y2={ih}
                  stroke="var(--color-risk-high)" strokeWidth="2" />
            <circle cx={x(threshold)} cy={y(pt.precision)} r="4" fill={SERIES_1}
                    stroke="var(--color-surface)" strokeWidth="2" />
            <circle cx={x(threshold)} cy={y(pt.recall)} r="4" fill="var(--color-series-3)"
                    stroke="var(--color-surface)" strokeWidth="2" />

            {[0, 20, 40, 60, 80, 100].map((t) => (
              <text key={t} x={x(t)} y={ih + 15} textAnchor="middle" fontSize="10" fill={MUTED} className="tnum">
                {t}
              </text>
            ))}
            <text x={iw / 2} y={ih + 26} textAnchor="middle" fontSize="10" fill={MUTED}>
              risk score threshold
            </text>
          </g>
        </svg>

        {hover !== null && (
          <Tooltip x={pad.l + x(pt.threshold)} y={pad.t + 10} width={width}>
            <p className="mb-1 font-medium text-ink tnum">threshold {pt.threshold}</p>
            <p className="flex items-center justify-between gap-3 text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ background: SERIES_1 }} />
                Precision
              </span>
              <span className="tnum text-ink">{(pt.precision * 100).toFixed(0)}%</span>
            </p>
            <p className="flex items-center justify-between gap-3 text-ink-2">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ background: 'var(--color-series-3)' }} />
                Recall
              </span>
              <span className="tnum text-ink">{(pt.recall * 100).toFixed(0)}%</span>
            </p>
          </Tooltip>
        )}
      </div>
    </div>
  )
}

/* ================================ sparkline ================================ */

export function Sparkline({ values = [], color = SERIES_1, width = 96, height = 26 }) {
  if (values.length < 2) return null
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const d = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width
      const y = height - ((v - min) / span) * height
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
  return (
    <svg width={width} height={height} className="overflow-visible" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
