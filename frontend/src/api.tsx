import { useCallback, useEffect, useState } from 'react'
import type { components } from './schema'
export type S = components['schemas']
export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  key?: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/bridge/' + path, {
    method,
    headers: {
      'X-Grid': 'local',
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
    signal,
    cache: 'no-store',
  })
  const json = await res.json()
  if (!res.ok) {
    const error = json?.error
    throw new Error(
      [
        res.status === 409 ? 'Conflict.' : null,
        error?.message || 'Service unavailable',
        ...(error?.details ?? []).map((d: S['ErrorDetail']) => d.field + ' — ' + d.issue),
      ]
        .filter(Boolean)
        .join(' '),
    )
  }
  return json
}
export function useApi<T>(path: string | null, poll = false) {
  const [result, set] = useState<{ path: string | null; data?: T; error: string }>({ path: null, error: '' })
  const [delayed, setDelayed] = useState(false)
  const [tick, bump] = useState(0)
  const refresh = useCallback(() => bump((x) => x + 1), [])
  useEffect(() => {
    if (!path) return
    const ctrl = new AbortController()
    let timer: number,
      busy = false
    async function load() {
      if (!path || busy || ctrl.signal.aborted) return
      clearTimeout(timer)
      busy = true
      const warning = window.setTimeout(() => {
        if (!ctrl.signal.aborted) setDelayed(true)
      }, 8000)
      try {
        const data = await api<T>(path, 'GET', undefined, undefined, ctrl.signal)
        if (!ctrl.signal.aborted) set({ path, data, error: '' })
      } catch (e) {
        if (!ctrl.signal.aborted) set({ path, error: e instanceof Error ? e.message : 'Request failed' })
      } finally {
        busy = false
        clearTimeout(warning)
        if (!ctrl.signal.aborted) setDelayed(false)
        if (poll && !document.hidden && !ctrl.signal.aborted) timer = window.setTimeout(load, 5000)
      }
    }
    function visible() {
      if (document.hidden) clearTimeout(timer)
      else void load()
    }
    if (poll) document.addEventListener('visibilitychange', visible)
    if (!poll || !document.hidden) void load()
    return () => {
      ctrl.abort()
      setDelayed(false)
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [path, poll, tick])
  const current = result.path === path
  return {
    data: current ? result.data : undefined,
    error:
      delayed && current && result.data
        ? 'Refresh delayed. Displayed data may be stale.'
        : current
          ? result.error
          : '',
    loading: !!path && !current,
    refresh,
  }
}
export function State({ q }: { q: { error: string; loading: boolean; refresh: () => void } }) {
  return q.error ? (
    <div role="alert" className="problem">
      {q.error} <button onClick={q.refresh}>Try again</button>
    </div>
  ) : q.loading ? (
    <p role="status">Loading…</p>
  ) : null
}
