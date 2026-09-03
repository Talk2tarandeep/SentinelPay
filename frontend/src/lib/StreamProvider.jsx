import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { wsUrl } from './api'

/**
 * Single WebSocket connection to /ws/alerts, shared by the whole app.
 *
 * The backend emits:
 *   {type:"hello"}                          on connect
 *   {type:"transaction", data:<tx>}         every tick of the live stream
 *   {type:"alert",       data:{transaction, reason, created_at}}  high-risk only
 *
 * We keep a rolling buffer of both, plus a running count so the nav can show a
 * badge. Reconnects with backoff if the backend restarts.
 */

const StreamContext = createContext(null)

const MAX_LIVE_TX = 60
const MAX_ALERTS = 40
const MAX_TOASTS = 4

export function StreamProvider({ children }) {
  const [status, setStatus] = useState('connecting') // connecting | open | closed
  const [liveTx, setLiveTx] = useState([])
  const [alerts, setAlerts] = useState([])
  const [toasts, setToasts] = useState([])
  const [seenAlertCount, setSeenAlertCount] = useState(0)
  const [paused, setPaused] = useState(false)

  const wsRef = useRef(null)
  const retryRef = useRef(0)
  const timerRef = useRef(null)
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const dismissToast = useCallback((id) => {
    setToasts((t) => t.filter((x) => x.id !== id))
  }, [])

  const markAlertsRead = useCallback(() => {
    setAlerts((a) => {
      setSeenAlertCount(a.length)
      return a
    })
  }, [])

  useEffect(() => {
    let disposed = false

    function connect() {
      if (disposed) return
      setStatus((s) => (s === 'open' ? s : 'connecting'))

      let ws
      try {
        ws = new WebSocket(wsUrl('/ws/alerts'))
      } catch {
        scheduleRetry()
        return
      }
      wsRef.current = ws

      ws.onopen = () => {
        if (disposed) return
        retryRef.current = 0
        setStatus('open')
      }

      ws.onmessage = (evt) => {
        if (disposed || pausedRef.current) return
        let msg
        try {
          msg = JSON.parse(evt.data)
        } catch {
          return
        }

        if (msg.type === 'transaction') {
          setLiveTx((prev) => [msg.data, ...prev].slice(0, MAX_LIVE_TX))
        } else if (msg.type === 'alert') {
          const alert = { ...msg.data, id: msg.data.transaction.transaction_id }
          setAlerts((prev) => [alert, ...prev].slice(0, MAX_ALERTS))
          setToasts((prev) => [alert, ...prev].slice(0, MAX_TOASTS))
          window.setTimeout(() => dismissToast(alert.id), 9000)
        }
      }

      ws.onerror = () => {
        try {
          ws.close()
        } catch {
          /* already closing */
        }
      }

      ws.onclose = () => {
        if (disposed) return
        setStatus('closed')
        scheduleRetry()
      }
    }

    function scheduleRetry() {
      if (disposed) return
      const attempt = Math.min(retryRef.current++, 5)
      const delay = Math.min(1000 * 2 ** attempt, 15000)
      timerRef.current = window.setTimeout(connect, delay)
    }

    connect()
    return () => {
      disposed = true
      window.clearTimeout(timerRef.current)
      try {
        wsRef.current?.close()
      } catch {
        /* noop */
      }
    }
  }, [dismissToast])

  const unreadAlerts = Math.max(0, alerts.length - seenAlertCount)

  const value = {
    status,
    liveTx,
    alerts,
    toasts,
    unreadAlerts,
    paused,
    setPaused,
    dismissToast,
    markAlertsRead,
  }

  return <StreamContext.Provider value={value}>{children}</StreamContext.Provider>
}

export function useStream() {
  const ctx = useContext(StreamContext)
  if (!ctx) throw new Error('useStream must be used inside <StreamProvider>')
  return ctx
}
