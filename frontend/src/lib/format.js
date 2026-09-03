// Shared formatting + risk-band helpers.

export const RISK = {
  low: {
    key: 'low',
    label: 'Low',
    color: 'var(--color-risk-low)',
    text: 'text-risk-low',
    ring: 'ring-risk-low/40',
    bg: 'bg-risk-low/12',
    range: '< 40',
  },
  medium: {
    key: 'medium',
    label: 'Medium',
    color: 'var(--color-risk-med)',
    text: 'text-risk-med',
    ring: 'ring-risk-med/40',
    bg: 'bg-risk-med/12',
    range: '40 – 70',
  },
  high: {
    key: 'high',
    label: 'High',
    color: 'var(--color-risk-high)',
    text: 'text-risk-high',
    ring: 'ring-risk-high/40',
    bg: 'bg-risk-high/12',
    range: '> 70',
  },
}

export function riskOf(level, score) {
  if (level && RISK[level]) return RISK[level]
  const s = Number(score) || 0
  if (s >= 70) return RISK.high
  if (s >= 40) return RISK.medium
  return RISK.low
}

export function money(n, opts = {}) {
  const v = Number(n) || 0
  return v.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: opts.cents ? 2 : 0,
    minimumFractionDigits: opts.cents ? 2 : 0,
  })
}

export function compactMoney(n) {
  const v = Number(n) || 0
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(1)}K`
  return `$${v.toFixed(0)}`
}

export function num(n) {
  return (Number(n) || 0).toLocaleString('en-US')
}

export function eth(n, dp = 4) {
  return `${(Number(n) || 0).toFixed(dp)} ETH`
}

/* Everything below renders in UTC on purpose.
   The backend stores ISO-8601 UTC and both scorers read the hour straight off
   that string — the odd-hour rule fires on the UTC hour, and the daily trend is
   grouped by the UTC date. If the UI rendered browser-local time instead, a
   transaction the engine scored as "19:00, normal hours" would display as
   "12:54 AM" to a reader in IST and the explanation would look wrong. */
const UTC = { timeZone: 'UTC' }

export function dateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-US', {
    ...UTC,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

export function shortDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('en-US', { ...UTC, month: 'short', day: 'numeric' })
}

export function timeOnly(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString('en-US', {
    ...UTC,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

/** UTC hour, matching the hour the rule engine and model actually scored. */
export function utcHour(iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? 0 : d.getUTCHours()
}

export function relative(iso) {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return iso
  const secs = Math.round((Date.now() - then) / 1000)
  if (secs < 5) return 'just now'
  if (secs < 60) return `${secs}s ago`
  const mins = Math.round(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.round(hrs / 24)}d ago`
}

export function hourLabel(h) {
  const n = Number(h)
  if (n === 0) return '12a'
  if (n === 12) return '12p'
  return n < 12 ? `${n}a` : `${n - 12}p`
}

export function truncAddr(a, head = 6, tail = 4) {
  if (!a) return '—'
  if (a.length <= head + tail + 1) return a
  return `${a.slice(0, head)}…${a.slice(-tail)}`
}

export function titleCase(s) {
  return String(s || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}
