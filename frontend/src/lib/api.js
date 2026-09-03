// REST client for the SentinelPay backend.
//
// In dev, Vite proxies /api and /ws to http://127.0.0.1:8000 (see vite.config.js),
// so BASE is empty and everything is same-origin. For a deployed build set
// VITE_API_BASE to the API's absolute URL.

const BASE = import.meta.env.VITE_API_BASE ?? ''

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request(path, { signal, method = 'GET', body } = {}) {
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      signal,
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    throw new ApiError(
      'Cannot reach the SentinelPay API. Is the backend running on port 8000?',
      0,
    )
  }
  if (!res.ok) {
    let detail = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : detail
    } catch {
      /* non-JSON error body — keep the generic message */
    }
    throw new ApiError(detail, res.status)
  }
  return res.json()
}

function qs(params) {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export const api = {
  health: (o) => request('/api/health', o),
  meta: (o) => request('/api/meta', o),
  transactions: (params, o) => request(`/api/transactions${qs(params)}`, o),
  transaction: (id, o) => request(`/api/transactions/${encodeURIComponent(id)}`, o),
  risk: (id, o) => request(`/api/transactions/${encodeURIComponent(id)}/risk`, o),
  users: (o) => request('/api/users', o),
  user: (id, o) => request(`/api/users/${encodeURIComponent(id)}`, o),
  alerts: (params, o) => request(`/api/alerts${qs(params)}`, o),
  stats: (o) => request('/api/stats', o),
  evaluation: (params, o) => request(`/api/evaluation${qs(params)}`, o),
  queue: (params, o) => request(`/api/queue${qs(params)}`, o),
  queueStats: (o) => request('/api/queue/stats', o),
  decisions: (id, o) => request(`/api/transactions/${encodeURIComponent(id)}/decisions`, o),
  decide: (id, payload) =>
    request(`/api/transactions/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: payload,
    }),
  graph: (params, o) => request(`/api/graph${qs(params)}`, o),
  wallet: (address, o) => request(`/api/wallet/${encodeURIComponent(address)}`, o),
}

export function wsUrl(path = '/ws/alerts') {
  if (BASE) {
    const u = new URL(BASE)
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'
    u.pathname = path
    return u.toString()
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}${path}`
}
