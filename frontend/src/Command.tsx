import { lazy, Suspense, useState } from 'react'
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
  X,
} from 'lucide-react'
import { Brand } from './Brand'
import { useApi, State } from './api'
import './command.css'
const pages = [
  [
    'command',
    'Overview',
    LayoutDashboard,
    lazy(() => import('./Ops').then((m) => ({ default: m.Overview }))),
  ],
  ['inbox', 'SMS inbox', MessagesSquare, lazy(() => import('./Ops').then((m) => ({ default: m.Inbox })))],
  [
    'verification',
    'Verification',
    ClipboardCheck,
    lazy(() => import('./Ops').then((m) => ({ default: m.Verification }))),
  ],
  ['villages', 'Villages', MapPin, lazy(() => import('./Ops').then((m) => ({ default: m.Villages })))],
  ['resources', 'Resources', Boxes, lazy(() => import('./Plans').then((m) => ({ default: m.Resources })))],
  [
    'allocation',
    'Allocation',
    Network,
    lazy(() => import('./Plans').then((m) => ({ default: m.Allocation }))),
  ],
  ['roads', 'Road disruptions', Route, lazy(() => import('./Plans').then((m) => ({ default: m.Roads })))],
  [
    'evidence',
    'Evidence Lab',
    ChartNoAxesCombined,
    lazy(() => import('./Evidence').then((m) => ({ default: m.Evidence }))),
  ],
  ['audit', 'Audit trail', History, lazy(() => import('./Ops').then((m) => ({ default: m.Audit })))],
] as const
export default function Command() {
  const page = pages.find(([path]) => location.pathname === '/' + path)
  const [open, set] = useState(false)
  const q = useApi<{ isolated: boolean; test: boolean }>('context')
  if (!page)
    return (
      <main className="panel">
        <h1>Page unavailable</h1>
        <a href="/command">Back to overview</a>
      </main>
    )
  const [, name, , View] = page
  document.title = name + ' · Toofan Grid'
  return (
    <div
      className="room"
      onKeyDown={(e) => {
        if (e.key === 'Escape') set(false)
      }}
    >
      <a className="skip" href="#main">
        Skip navigation
      </a>
      <aside className={'sidebar ' + (open ? 'expanded' : '')}>
        <Brand />
        <button aria-expanded={open} aria-label="Navigation" onClick={() => set(!open)}>
          {open ? <X /> : <Menu />}
        </button>
        <nav>
          {pages.map(([path, title, Icon], i) => (
            <div key={path}>
              {[0, 4, 7].includes(i) && (
                <div className="eyebrow">{i === 0 ? 'Intelligence' : i === 4 ? 'Planning' : 'Records'}</div>
              )}
              <a aria-current={name === title ? 'page' : undefined} href={'/' + path}>
                <Icon size={18} />
                {title}
              </a>
            </div>
          ))}
          <a className="back" href="/">
            <ArrowLeft size={17} />
            Project story
          </a>
        </nav>
      </aside>
      <main id="main">
        <header className="workspace">
          <div>
            <div className="eyebrow">Command centre / Odisha</div>
            <h1>{name}</h1>
          </div>
          <State q={q} />
          {q.data && (
            <div className="context">
              <span className="tag">
                {q.data.test ? 'QA · ' : ''}
                {q.data.isolated ? 'Isolated demo copy' : 'Operator API · 8003'}
              </span>
              <small>
                {q.data.isolated ? 'Changes reset on server restart' : 'Changes affect shared records'}
              </small>
            </div>
          )}
        </header>
        <Suspense fallback={<p role="status">Opening {name}…</p>}>
          <View />
        </Suspense>
      </main>
    </div>
  )
}
