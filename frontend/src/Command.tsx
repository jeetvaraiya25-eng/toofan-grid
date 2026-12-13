import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Boxes,
  ChartNoAxesCombined,
  ClipboardCheck,
  History,
  LayoutDashboard,
  MapPin,
  Menu,
  MessagesSquare,
  Network,
  Route,
  Search,
  X,
  ArrowUpRight,
} from 'lucide-react'
import { api, useApi, State, type S } from './api'
import { interceptLinks, useLocation, useNav } from './console/router'
import { Palette } from './console/Palette'
import { HeadSlot, SummaryContext, Skeleton } from './console/ui'
import '@fontsource-variable/geist-mono'
import '@fontsource/instrument-serif'
import './console/console.css'
import './ops.css'
import './plans.css'
import './evidence.css'
import './console/obsidian.css'
import './console/refine.css'

const pages = [
  ['command', 'Overview', LayoutDashboard, lazy(() => import('./Ops').then((m) => ({ default: m.Overview })))],
  ['inbox', 'SMS inbox', MessagesSquare, lazy(() => import('./Ops').then((m) => ({ default: m.Inbox })))],
  [
    'verification',
    'Verification',
    ClipboardCheck,
    lazy(() => import('./Ops').then((m) => ({ default: m.Verification }))),
  ],
  ['villages', 'Villages', MapPin, lazy(() => import('./Ops').then((m) => ({ default: m.Villages })))],
  ['resources', 'Resources', Boxes, lazy(() => import('./Plans').then((m) => ({ default: m.Resources })))],
  ['allocation', 'Allocation', Network, lazy(() => import('./Plans').then((m) => ({ default: m.Allocation })))],
  ['roads', 'Road disruptions', Route, lazy(() => import('./Plans').then((m) => ({ default: m.Roads })))],
  [
    'evidence',
    'Evidence Lab',
    ChartNoAxesCombined,
    lazy(() => import('./Evidence').then((m) => ({ default: m.Evidence }))),
  ],
  ['audit', 'Audit trail', History, lazy(() => import('./Ops').then((m) => ({ default: m.Audit })))],
] as const
const actions: Record<string, [string, string]> = {
  command: ['Open review queue', '/verification'],
  inbox: ['Open review queue', '/verification'],
  verification: ['Contact checks', '/verification?tab=contacts'],
  villages: ['Contact priorities', '/verification?tab=contacts'],
  resources: ['Plan allocation', '/allocation'],
  allocation: ['Road disruptions', '/roads'],
  roads: ['Replan allocation', '/allocation'],
  evidence: ['Decision history', '/audit'],
}
const blurbs: Record<string, string> = {
  command: 'Where demand is, what is blocked and what needs a decision',
  inbox: 'Every message the gateway accepted, with its extraction result',
  verification: 'Human review of extracted reports, duplicates and silent villages',
  villages: 'Verified demand, contact state and access for each village',
  resources: 'Warehouse stock and the fleet that can move it',
  allocation: 'CP-SAT recommendations, their constraints and the operator decision',
  roads: 'Road closures, hypothetical changes and replanning',
  evidence: 'Synthetic benchmark results, labelled by suite',
  audit: 'Every recorded decision, in order',
}
const short: Record<string, string> = { inbox: 'Inbox', roads: 'Roads', evidence: 'Evidence', audit: 'Audit' }
const isConsole = (path: string) => pages.some(([p]) => '/' + p === path)

// Polling the header clock must not redraw unrelated maps and tables.
// Selection changes still update pages that read query parameters directly.
const PageBody = memo(function PageBody({ View }: { View: (typeof pages)[number][3] }) {
  useLocation()
  return <View />
})

export default function Command() {
  const loc = useLocation()
  const navKey = useNav()
  const pathname = loc.split('?')[0]
  const page = pages.find(([path]) => pathname === '/' + path)
  const [open, setOpen] = useState(false)
  const [palette, setPalette] = useState(false)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const ctx = useApi<{ isolated: boolean; test: boolean; synthetic?: boolean; operator?: boolean; mode?: string }>(
    'context',
  )
  const navButton = useRef<HTMLButtonElement>(null)
  const nav = useRef<HTMLElement>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      const el = e.target as Node
      if (!nav.current?.contains(el) && !navButton.current?.contains(el)) setOpen(false)
    }
    nav.current?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [open])
  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await api('session', 'DELETE')
      // Discard all authenticated responses, including details held in component state.
      location.reload()
    } catch {
      setSigningOut(false)
      setSignOutError('Sign-out failed. Please retry.')
    }
  }
  const event = useApi<S['DisasterEventEnvelope']>('disaster-events/active')
  const summary = useApi<S['DashboardSummary']>('dashboard/summary', true)

  useEffect(() => interceptLinks(isConsole), [])
  useEffect(() => {
    setOpen(false)
  }, [loc])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((x) => !x)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    if (page) document.title = page[1] + ' · Toofan Grid'
  }, [page])

  if (!page)
    return (
      <main className="panel">
        <h1>Page unavailable</h1>
        <a href="/command">Back to overview</a>
      </main>
    )
  const [slug, name, , View] = page
  const s = summary.data
  const badges: Record<string, number | undefined> = {
    verification: s ? s.reports_needs_review + s.reports_extraction_failed + s.duplicate_candidates_open : undefined,
  }
  const ev = event.data?.data
  const groupOf = (i: number) => (i < 4 ? 'Situation' : i < 7 ? 'Planning' : 'Records')
  const idx = pages.findIndex(([p]) => p === slug)
  const metrics: Record<string, [number, string] | undefined> = s
    ? {
        inbox: [s.messages_received, 'messages received'],
        verification: [s.reports_needs_review + s.reports_extraction_failed, 'reports waiting for review'],
        villages: [s.verification_required_count, 'villages need a contact check'],
        resources: [s.available_kits, 'kits in stock'],
        allocation: [s.verified_kit_demand, 'verified kits to allocate'],
      }
    : {}
  const metric = metrics[slug]
  const PageIcon = pages[idx][2]
  return (
    <div
      className="room ob"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false)
          navButton.current?.focus()
        }
      }}
    >
      <a className="skip" href="#main">
        Skip navigation
      </a>
      <header className="dock">
        <a className="brand" href="/" aria-label="Toofan Grid · project story">
          <img width="34" height="34" src="/mark.svg" alt="" />
          <span>Toofan Grid</span>
        </a>
        {ctx.data && !ctx.data.operator && <span className="public-mode">Public demo</span>}
        <nav id="console-menu" ref={nav} onClick={() => setOpen(false)} className={'dock-nav' + (open ? ' open' : '')} aria-label="Console">
          {pages.map(([path, title, Icon], i) => (
            <a
              key={path}
              className={i === 4 || i === 7 ? 'gap' : undefined}
              aria-current={slug === path ? 'page' : undefined}
              href={'/' + path}
              title={groupOf(i) + ' · ' + title}
            >
              <Icon size={16} aria-hidden />
              <span>{short[path] ?? title}</span>
              {!!badges[path] && <b className="nav-badge">{badges[path]}</b>}
            </a>
          ))}
          <a className="back" href="/">
            <ArrowLeft size={16} aria-hidden />
            <span>Project story</span>
          </a>
        </nav>
        <div className="dock-right">
          <button className="orb search-orb" onClick={() => setPalette(true)} aria-label="Search (Ctrl K or ⌘K)">
            <Search size={17} />
            <kbd aria-hidden>⌘K</kbd>
          </button>
          <State q={ctx} />
          <div className="op-gate">
            {ctx.data?.operator ? (
              <button type="button" className="op-btn" disabled={signingOut} onClick={signOut}>
                <span className="operator-mobile">Operator · </span>{signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            ) : (
              <a className="op-btn" href={'/signin?returnTo=' + encodeURIComponent(loc)}>Sign in</a>
            )}
            {signOutError && <span className="op-err" role="alert">{signOutError}</span>}
          </div>
          {ctx.loading && <div className="env-pill" style={{ visibility: 'hidden' }} aria-hidden>
            <span className="env-dot" /><span className="env-text"><b>Public demonstration</b></span>
          </div>}
          {ctx.data && (
            <div
              className="env-pill"
              title={ctx.data.isolated ? 'Changes reset on server restart' : 'Changes affect shared records'}
            >
              <span className={'env-dot ' + (ctx.data.isolated ? 'iso' : 'live')} aria-hidden />
              <span className="env-text">
                <b>
                  {ctx.data.operator ? 'Operator session' : 'Public demonstration'}
                </b>
                <small>{ctx.data.isolated ? 'Changes reset on server restart' : 'Changes affect shared records'}</small>
              </span>
            </div>
          )}
          <button
            className="orb rail-burger"
            ref={navButton}
            aria-controls="console-menu"
            aria-expanded={open}
            aria-label="Navigation"
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>
      <main id="main">
        <header className="ob-head" key={slug}>
          <span className="oh-tile" aria-hidden>
            <PageIcon size={19} strokeWidth={1.6} />
          </span>
          <div className="oh-title">
            <h1>{name}</h1>
            <p className="blurb">{blurbs[slug]}</p>
            {(ctx.loading || (ctx.data && !ctx.data.operator)) && (
              <p className="blurb" style={{ visibility: ctx.loading ? 'hidden' : undefined }}>
                Sign in to change records. This view is the synthetic demonstration.
              </p>
            )}
          </div>
          <div className="oh-side">
            <div className="oh-act">
              <div className="oh-extra" ref={setSlot}>
                {metric && (
                  <span className="oh-metric">
                    <b>{metric[0]}</b> {metric[1]}
                  </span>
                )}
              </div>
              {actions[slug] && (
                <a className="oh-go" href={actions[slug][1]}>
                  {actions[slug][0]}
                  <ArrowUpRight size={14} aria-hidden />
                </a>
              )}
            </div>
            <div className="oh-ctx">
              {s && (
                <span
                  className="oh-live"
                  title={
                    'Refreshes every 5 s · snapshot ' +
                    new Date(s.generated_at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' }) +
                    ' IST'
                  }
                >
                  <span className="live" aria-hidden />
                  <span className="sr">Last refreshed</span>
                  {new Date(s.generated_at).toLocaleTimeString('en-GB', {
                    timeZone: 'Asia/Kolkata',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  IST
                </span>
              )}
              {ev && <span className="oh-event">{ev.name}</span>}
              {ev && ev.data_origin === 'demonstration' && (
                <span className="oh-demo" title="This scenario uses demonstration data, not live reports">
                  Demo data
                </span>
              )}
            </div>
          </div>
        </header>
        <div className="view" key={pathname + ':' + navKey}>
          <Suspense
            fallback={
              <div role="status" className="view-wait">
                <span className="sr">Opening {name}…</span>
                <Skeleton rows={6} h={18} />
              </div>
            }
          >
            <HeadSlot.Provider value={slot}>
              <SummaryContext.Provider value={summary}>
                <PageBody View={View} />
              </SummaryContext.Provider>
            </HeadSlot.Provider>
          </Suspense>
        </div>
      </main>
      <Palette
        open={palette}
        onClose={() => setPalette(false)}
        pages={pages.map(([p, t, Icon]) => ({ label: t, hint: blurbs[p], href: '/' + p, group: 'Pages', icon: Icon }))}
      />
    </div>
  )
}
