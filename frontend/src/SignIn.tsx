import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Clock3, Eye, EyeOff, LockKeyhole, LogOut, ShieldCheck } from 'lucide-react'
import { api } from './api'
import { Brand } from './Brand'
import '@fontsource/instrument-serif/400-italic.css'
import '@fontsource-variable/geist-mono'
import './signin.css'

function dashboardDestination() {
  const next = new URLSearchParams(location.search).get('returnTo') ?? ''
  // Accept only a known dashboard path, preserving its selected tab or record.
  return /^\/(command|inbox|verification|villages|resources|allocation|roads|evidence|audit)(\?[^#]*)?$/.test(next)
    ? next
    : '/command'
}

export default function SignIn() {
  const destination = dashboardDestination()
  const input = useRef<HTMLInputElement>(null)
  const [visible, show] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [limited, setLimited] = useState(false)
  // null while checking; true when this browser already holds an operator session.
  const [operator, setOperator] = useState<boolean | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    document.title = 'Operator access · Toofan Grid'
    const controller = new AbortController()
    api<{ operator: boolean }>('session', 'GET', undefined, undefined, controller.signal)
      .then((s) => {
        if (!controller.signal.aborted) setOperator(s.operator)
      })
      .catch(() => {
        /* Submission reports service errors. */
        if (!controller.signal.aborted) setOperator(false)
      })
    return () => controller.abort()
  }, [destination])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !input.current) return
    setBusy(true)
    show(false)
    setError('')
    setLimited(false)
    try {
      const session = await api<{ operator: boolean }>('session', 'POST', { code: input.current.value })
      if (!session.operator) throw new Error('Operator access was not granted.')
      location.replace(destination)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed. Please try again.'
      // The gateway allows 8 attempts per 10 minutes per address, then answers 429.
      setLimited(/too many sign-in attempts/i.test(message))
      setError(message)
      setBusy(false)
      requestAnimationFrame(() => input.current?.focus())
    } finally {
      if (input.current) input.current.value = ''
    }
  }

  return (
    <main className="access">
      <div className="access-art">
        <Brand />
        <div className="access-caption">
          <p>
            Every signal matters.
            <br />
            <em>Every village counts.</em>
          </p>
          <span>From community reports to human-approved relief plans.</span>
        </div>
      </div>
      <div className="access-panel">
        <div className="access-content">
          <div className="access-label">
            <LockKeyhole size={15} aria-hidden /> Command centre
          </div>
          <h1>Operator access</h1>
          {operator ? (
            <div className="access-signed" role="status">
              <p className="access-who">
                <ShieldCheck size={18} aria-hidden /> You are signed in as an operator on this browser.
              </p>
              <p>The session lasts up to 8 hours. Sign out on shared devices.</p>
              <a className="access-submit" href={destination}>
                Continue to the dashboard <ArrowRight size={18} aria-hidden />
              </a>
              <button
                type="button"
                className="access-out"
                disabled={leaving}
                onClick={async () => {
                  setLeaving(true)
                  try {
                    await api('session', 'DELETE')
                    setOperator(false)
                    setError('')
                    requestAnimationFrame(() => input.current?.focus())
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Sign-out failed. Please try again.')
                  } finally {
                    setLeaving(false)
                  }
                }}
              >
                <LogOut size={16} aria-hidden /> {leaving ? 'Signing out…' : 'Sign out'}
              </button>
              {error && <p role="alert">{error}</p>}
            </div>
          ) : (
            <>
              <p>Sign in with your operator code to verify reports, revise plans and change operational records.</p>
              <form onSubmit={submit} aria-busy={busy} method="post">
                <label htmlFor="operator-code">Access code</label>
                <div className="access-field">
                  <input
                    id="operator-code"
                    ref={input}
                    type={visible ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    maxLength={200}
                    readOnly={busy}
                    placeholder="Enter your access code"
                    aria-describedby={error ? 'access-error' : undefined}
                    aria-invalid={!!error}
                    onChange={() => setError('')}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={visible ? 'Hide access code' : 'Show access code'}
                    onClick={() => show(!visible)}
                  >
                    {visible ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </div>
                {error && (
                  <p id="access-error" role="alert" className={limited ? 'access-limited' : undefined}>
                    {limited && <Clock3 size={15} aria-hidden />}
                    {error}
                    {limited && (
                      <small>Sign-in pauses after 8 attempts in 10 minutes. Public pages stay available.</small>
                    )}
                  </p>
                )}
                <button className="access-submit" disabled={busy || operator === null} type="submit">
                  {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={18} aria-hidden />
                </button>
              </form>
            </>
          )}
          <div className="access-visitor">
            <p>Every dashboard page is readable without a code. Changes need operator access.</p>
            <a href={destination}>
              <ArrowLeft size={16} aria-hidden /> Continue as a public visitor
            </a>
            <a href="/">Back to the Toofan Grid story</a>
          </div>
        </div>
      </div>
    </main>
  )
}
