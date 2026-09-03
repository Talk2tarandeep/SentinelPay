import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { FlaskConical, Info, Scale, Target } from 'lucide-react'
import { api } from '../lib/api'
import { useFetch } from '../lib/useFetch'
import { compactMoney, num } from '../lib/format'
import { Button, Card, CardHeader, ErrorState, Spinner } from '../components/ui'
import { ThresholdCurve } from '../components/charts'

function Metric({ label, value, sub, color }) {
  return (
    <div className="px-4 py-3">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ink-3">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight" style={{ color }}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[11px] leading-snug text-ink-3">{sub}</p>}
    </div>
  )
}

/** 2x2 confusion matrix — the four things that can happen to a transaction. */
function ConfusionMatrix({ p }) {
  const cell = (n, label, hint, tone) => (
    <div className={`rounded-lg border p-3 ${tone}`}>
      <p className="text-xl font-semibold tracking-tight text-ink tnum">{num(n)}</p>
      <p className="mt-0.5 text-xs font-medium text-ink-2">{label}</p>
      <p className="mt-0.5 text-[11px] leading-snug text-ink-3">{hint}</p>
    </div>
  )
  return (
    <div className="grid grid-cols-2 gap-2">
      {cell(p.tp, 'Caught', 'Fraud we flagged. The win.', 'border-risk-low/30 bg-risk-low/8')}
      {cell(p.fn, 'Missed', 'Fraud that walked through.', 'border-risk-high/30 bg-risk-high/8')}
      {cell(p.fp, 'False alarms', 'Honest customers interrupted.', 'border-risk-med/30 bg-risk-med/8')}
      {cell(p.tn, 'Correctly cleared', 'Normal spending, left alone.', 'border-line bg-surface-2')}
    </div>
  )
}

export default function Tuning() {
  const { data, error, loading, reload } = useFetch(
    ({ signal }) => api.evaluation({ step: 1 }, { signal }),
    [],
  )
  const [threshold, setThreshold] = useState(70)

  const point = useMemo(() => {
    if (!data) return null
    return data.points.find((p) => p.threshold === threshold) || data.points[0]
  }, [data, threshold])

  if (loading) return <Spinner label="Evaluating every threshold…" />
  if (error) return <ErrorState error={error} onRetry={reload} />

  const deployed = data.current_threshold
  const best = data.best_f1
  const isDeployed = threshold === deployed

  return (
    <div className="space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
          <Scale size={19} className="text-brand" aria-hidden="true" />
          Threshold explorer
        </h1>
        <p className="mt-0.5 max-w-3xl text-sm text-ink-2">
          Every fraud team argues about one number: where to draw the line. Drag it and watch
          the two things you care about move in opposite directions. There is no correct
          answer — only a choice about what a missed fraud costs you versus what an annoyed
          customer costs you.
        </p>
      </header>

      {/* ------------------------------ the slider ------------------------------ */}
      <Card className="p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <label htmlFor="threshold" className="text-sm font-medium text-ink">
            Flag as high risk when the score is at or above
          </label>
          <div className="flex items-center gap-2">
            <span className="text-3xl font-semibold tracking-tight text-risk-high tnum">
              {threshold}
            </span>
            {!isDeployed && (
              <Button variant="ghost" onClick={() => setThreshold(deployed)}>
                Reset to {deployed}
              </Button>
            )}
          </div>
        </div>

        <input
          id="threshold"
          type="range"
          min="0"
          max="100"
          value={threshold}
          onChange={(e) => setThreshold(Number(e.target.value))}
          className="mt-4 w-full accent-[var(--color-risk-high)]"
        />
        <div className="mt-1 flex justify-between text-[11px] text-ink-3 tnum">
          <span>0 — flag everything</span>
          <span>100 — flag almost nothing</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant={isDeployed ? 'primary' : 'default'} onClick={() => setThreshold(deployed)}>
            Deployed: {deployed}
          </Button>
          <Button
            variant={threshold === best.threshold ? 'primary' : 'default'}
            onClick={() => setThreshold(best.threshold)}
          >
            Best F1: {best.threshold}
          </Button>
          <Button onClick={() => setThreshold(40)}>Catch everything: 40</Button>
          <Button onClick={() => setThreshold(90)}>Never annoy anyone: 90</Button>
        </div>
      </Card>

      {/* ------------------------------- metrics ------------------------------- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            icon={Target}
            title="Precision and recall across every threshold"
            subtitle="Shaded region is what the current setting treats as high risk"
          />
          <div className="p-4">
            <ThresholdCurve points={data.points} threshold={threshold} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={FlaskConical} title={`At threshold ${threshold}`} />
          <div className="divide-y divide-line">
            <Metric
              label="Precision"
              value={`${(point.precision * 100).toFixed(1)}%`}
              sub="of the transactions we flag, this share is really fraud"
              color="var(--color-series-1)"
            />
            <Metric
              label="Recall"
              value={`${(point.recall * 100).toFixed(1)}%`}
              sub="of all the fraud that exists, this share gets caught"
              color="var(--color-series-3)"
            />
            <Metric
              label="F1"
              value={point.f1.toFixed(3)}
              sub="harmonic mean — a single number balancing both"
            />
            <Metric
              label="Analyst workload"
              value={num(point.flagged)}
              sub={`${(point.flagged_share * 100).toFixed(1)}% of all transactions land in the review queue`}
            />
          </div>
        </Card>
      </div>

      {/* --------------------------- confusion matrix --------------------------- */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            icon={Scale}
            title="What actually happens to the transactions"
            subtitle={`${num(data.totals.transactions)} scored · ${num(data.totals.fraud)} genuinely fraudulent`}
          />
          <div className="p-4">
            <ConfusionMatrix p={point} />
          </div>
        </Card>

        <Card>
          <CardHeader icon={Target} title="The same tradeoff, in money" />
          <div className="space-y-4 p-4">
            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-ink-2">Fraud value caught</span>
                <span className="text-lg font-semibold text-risk-low tnum">
                  {compactMoney(point.fraud_value_caught)}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-risk-low transition-[width] duration-200"
                  style={{
                    width: `${(point.fraud_value_caught / Math.max(1, data.totals.fraud_value)) * 100}%`,
                  }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-ink-2">Fraud value that walks through</span>
                <span className="text-lg font-semibold text-risk-high tnum">
                  {compactMoney(point.fraud_value_missed)}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-risk-high transition-[width] duration-200"
                  style={{
                    width: `${(point.fraud_value_missed / Math.max(1, data.totals.fraud_value)) * 100}%`,
                  }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-xs text-ink-2">Honest customers interrupted</span>
                <span className="text-lg font-semibold text-risk-med tnum">
                  {num(point.fp)}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-risk-med transition-[width] duration-200"
                  style={{
                    width: `${(point.fp / Math.max(1, data.totals.legitimate)) * 100 * 4}%`,
                  }}
                />
              </div>
              <p className="mt-1 text-[11px] text-ink-3">
                {(point.false_positive_rate * 100).toFixed(2)}% of legitimate transactions.
                Each one is a verification prompt, not a decline —{' '}
                <Link to="/transactions?risk_level=high" className="text-series-1 hover:underline">
                  see the queue
                </Link>
                .
              </p>
            </div>
          </div>
        </Card>
      </div>

      {/* ------------------------------ the caveat ------------------------------ */}
      <div className="flex items-start gap-3 rounded-xl border border-line bg-surface px-4 py-3">
        <Info size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        <p className="text-xs leading-relaxed text-ink-2">
          <span className="font-medium text-ink">Why this page can exist at all:</span>{' '}
          {data.note}
        </p>
      </div>
    </div>
  )
}
