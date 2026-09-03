import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Small data-fetching hook: runs `fn(signal)` whenever `deps` change, cancels
 * the in-flight request on unmount/re-run, and exposes a manual `reload()`.
 */
export function useFetch(fn, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [nonce, setNonce] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    const ctrl = new AbortController()
    let alive = true
    setLoading(true)
    setError(null)

    fnRef
      .current({ signal: ctrl.signal })
      .then((res) => {
        if (alive) {
          setData(res)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (err.name === 'AbortError' || !alive) return
        setError(err)
        setLoading(false)
      })

    return () => {
      alive = false
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  return { data, error, loading, reload }
}
