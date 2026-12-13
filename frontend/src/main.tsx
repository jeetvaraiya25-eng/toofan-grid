import { Component, lazy, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import './base.css'

const Page =
  location.pathname === '/'
    ? lazy(() => import('./Story'))
    : location.pathname === '/signin'
      ? lazy(() => import('./SignIn'))
      : lazy(() => import('./Command'))
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <main className="panel">
        <h1>Unable to display this view</h1>
        <p>Refresh to check the latest state before repeating any action.</p>
        <button onClick={() => location.reload()}>Reload</button> <a href="/">Home</a>
      </main>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <Suspense
      fallback={
        <p role="status" className="panel">
          Opening Toofan Grid…
        </p>
      }
    >
      <Page />
    </Suspense>
  </Boundary>,
)
