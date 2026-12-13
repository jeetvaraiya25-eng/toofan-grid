import { useSyncExternalStore } from 'react'

// Client-side navigation for the operational console. Every route remains a real URL that
// loads on its own, so a refresh, a new tab or a test's page.goto still works.
const listeners = new Set<() => void>()
let current = location.pathname + location.search
// Increments on navigation only. Selection changes made with setParams keep the same view mounted.
let nav = 0
const emit = (isNav = true) => {
  current = location.pathname + location.search
  if (isNav) nav++
  listeners.forEach((l) => l())
}
window.addEventListener('popstate', () => emit())

export function navigate(href: string, replace = false) {
  const url = new URL(href, location.href)
  const next = url.pathname + url.search
  if (next === current && !url.hash) return
  history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search + url.hash)
  emit()
  if (!replace && !url.hash) window.scrollTo(0, 0)
}

/** Update query parameters in place, without a page transition (selection state). */
export function setParams(change: Record<string, string | null>) {
  const params = new URLSearchParams(location.search)
  for (const [k, v] of Object.entries(change)) {
    if (v == null || v === '') params.delete(k)
    else params.set(k, v)
  }
  const q = params.toString()
  history.replaceState(null, '', location.pathname + (q ? '?' + q : ''))
  emit(false)
}

export function useLocation() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}

export function useNav() {
  useLocation()
  return nav
}

export const param = (key: string) => new URLSearchParams(location.search).get(key)

/** Intercept plain clicks on same-origin console links. */
export function interceptLinks(isConsole: (path: string) => boolean) {
  function onClick(e: MouseEvent) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a')
    if (!a || a.target || a.hasAttribute('download')) return
    const href = a.getAttribute('href')
    if (!href || !href.startsWith('/') || href.startsWith('//')) return
    const url = new URL(href, location.href)
    if (!isConsole(url.pathname)) return
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return
    e.preventDefault()
    navigate(href)
  }
  document.addEventListener('click', onClick)
  return () => document.removeEventListener('click', onClick)
}
