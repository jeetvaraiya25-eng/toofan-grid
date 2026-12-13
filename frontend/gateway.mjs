// Server-side API gateway. The browser never receives the operator token.
// Anonymous visitors may read an explicit demonstration allowlist. Writes require
// a signed HttpOnly session. The upstream URL is fixed by the server.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const PUBLIC_GET = [
  /^health$/,
  /^public\/overview$/,
  /^dashboard\/summary$/,
  /^dashboard\/resources$/,
  /^dashboard\/village-statistics$/,
  /^dashboard\/activity$/,
  /^road-network$/,
  /^verification-queue$/,
  /^verification-priorities$/,
  /^warehouses$/,
  /^warehouses\/[0-9a-f-]{36}$/,
  /^villages$/,
  /^villages\/[0-9a-f-]{36}$/,
  /^villages\/[0-9a-f-]{36}\/reports$/,
  /^villages\/[0-9a-f-]{36}\/demand$/,
  /^integrations$/,
  /^allocation-runs$/,
  /^allocation-runs\/[0-9a-f-]{36}$/,
  /^allocation-runs\/[0-9a-f-]{36}\/(explanation|bottlenecks|certificate)$/,
  /^allocation-comparisons$/,
  /^allocation-parameters$/,
  /^demand\/verified$/,
  /^disaster-events\/active$/,
  /^extracted-reports$/,
  /^extracted-reports\/[0-9a-f-]{36}$/,
  /^duplicate-candidates$/,
  /^duplicate-candidates\/[0-9a-f-]{36}$/,
  /^messages$/,
  /^messages\/[0-9a-f-]{36}$/,
  /^disruptions$/,
  /^audit-events$/,
  /^benchmarks$/,
  /^benchmarks\/comparisons$/,
  /^benchmarks\/scenarios\/[a-z0-9_-]+$/,
]
const OPERATOR_WRITE = [
  ['POST', /^messages\/simulations$/],
  ['POST', /^extracted-reports\/[0-9a-f-]{36}\/reviews$/],
  ['POST', /^duplicate-candidates\/[0-9a-f-]{36}\/decisions$/],
  ['PATCH', /^warehouses\/[0-9a-f-]{36}\/(inventory|fleet)$/],
  ['POST', /^allocation-runs$/],
  ['POST', /^allocation-runs\/[0-9a-f-]{36}\/(approval|revisions|counterfactuals)$/],
  ['POST', /^disruptions\/(road-closures|road-reopens|inventory-simulations)$/],
]
const SOLVER = /^allocation-runs(\/[0-9a-f-]{36}\/(revisions|counterfactuals))?$/
const PHONE = /(?:\+\d{1,3}[\s-]?)?(?:\(?\d{3}\)?[\s.-]?)?\d{3}[\s.-]?\d{4,}/g
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SECRET_KEY = /^(api_key|authorization|password|secret|token|credential|access_token)$/i
const DENY_CODE = new Set(['demo-operator', 'changeme', 'local-dev-token', 'test-operator-token', 'password', 'operator'])
export function routeOf(path) {
  const clean = String(path || '').replace(/^\/+/, '').split('?')[0]
  if (clean.includes('..') || clean.includes('\\') || clean.includes('//')) return null
  if (!/^[a-z0-9_./-]*$/i.test(clean)) return null
  return clean === 'evidence' ? 'benchmarks' : clean
}

function firstQuery(value) {
  const item = Array.isArray(value) ? value[0] : value
  return item == null ? '' : String(item)
}

function decodeRoute(value) {
  const text = String(value || '').replace(/^\/+|\/+$/g, '')
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// Vercel serves one function at /api/gateway. The browser path arrives as tg_route
// because a catch-all under /api/gateway only matched a single segment in production.
export function inboundRoute(input) {
  const url = new URL(input?.url || '/', 'http://localhost')
  const query = input?.query || {}
  let route = firstQuery(query.tg_route) || url.searchParams.get('tg_route') || ''
  if (!route) {
    const pathname = decodeRoute(url.pathname)
    if (pathname.startsWith('api/gateway/')) route = pathname.slice('api/gateway/'.length)
    else if (pathname.startsWith('bridge/')) route = pathname.slice('bridge/'.length)
    else if (pathname === 'api/gateway' || pathname === 'bridge') route = ''
    else route = pathname
  }
  route = decodeRoute(route)
  url.searchParams.delete('tg_route')
  const search = url.searchParams.toString()
  return { path: route, search: search ? '?' + search : '' }
}

export function accessFor(method, route, operator) {
  const verb = String(method || '').toUpperCase()
  if (!route || verb === 'OPTIONS') return 'deny'
  if (verb === 'GET' && PUBLIC_GET.some((re) => re.test(route))) return 'public'
  if (operator && OPERATOR_WRITE.some(([v, re]) => v === verb && re.test(route))) return 'operator'
  return 'deny'
}

function scrubText(value) {
  if (typeof value !== 'string' || UUID.test(value)) return value
  return value.replace(PHONE, '[redacted]')
}

function scrub(value) {
  if (Array.isArray(value)) return value.map(scrub)
  if (!value || typeof value !== 'object') return value
  const simulator = value.source === 'simulator' && value.data_origin === 'simulator'
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) continue
    if (key === 'provider_message_ref') {
      out[key] = null
      continue
    }
    if (key === 'raw_text') {
      out[key] = simulator
        ? scrubText(item)
        : 'Message text withheld. The public demonstration shows simulator messages only.'
      continue
    }
    if (key === 'evidence_summary' || key === 'extraction_error') {
      out[key] = typeof item === 'string' ? scrubText(item) : scrub(item)
      continue
    }
    out[key] = scrub(item)
  }
  return out
}

export function sanitizePublic(value) {
  return scrub(value)
}

function same(a, b) {
  const left = createHash('sha256').update(String(a)).digest()
  const right = createHash('sha256').update(String(b)).digest()
  return timingSafeEqual(left, right)
}

function cookieValue(header, name) {
  const raw = header || ''
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return rest.join('=')
  }
  return ''
}

function configuredSecret(value, accessCode) {
  if (!value || value.length < 16 || value === accessCode || DENY_CODE.has(value)) return ''
  return value
}

export function createGateway(options) {
  const accessCode = options.accessCode || ''
  const token = options.token || ''
  const upstream = String(options.upstream || '').replace(/\/$/, '')
  // The access code is the password. Sessions are signed with a different secret
  // so a leaked password cannot forge a cookie. Local processes generate one
  // when SESSION_SIGNING_SECRET is unset. Production refuses to sign without it.
  const signingSecret = options.signingSecret
    ? configuredSecret(options.signingSecret, accessCode)
    : options.production
      ? ''
      : randomBytes(32).toString('base64url')
  const fetchImpl = options.fetchImpl || fetch
  const evidence = options.evidence
  const hits = new Map()
  let solvers = 0
  function limited(key, max, windowMs) {
    const now = Date.now()
    const prev = (hits.get(key) || []).filter((t) => now - t < windowMs)
    if (prev.length >= max) {
      hits.set(key, prev)
      return true
    }
    prev.push(now)
    hits.set(key, prev)
    return false
  }

  function sessionToken(exp) {
    const payload = Buffer.from(JSON.stringify({ exp, v: 1 })).toString('base64url')
    const sig = createHmac('sha256', signingSecret).update(payload).digest('base64url')
    return payload + '.' + sig
  }
  function operatorFrom(cookieHeader) {
    if (!signingSecret) return false
    const raw = cookieValue(cookieHeader, 'tg_session')
    const [payload, sig] = raw.split('.')
    if (!payload || !sig) return false
    const expected = createHmac('sha256', signingSecret).update(payload).digest('base64url')
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false
    try {
      const body = JSON.parse(Buffer.from(payload, 'base64url').toString())
      return body?.v === 1 && typeof body.exp === 'number' && body.exp > Date.now()
    } catch {
      return false
    }
  }
  function setCookie(exp) {
    const secure = options.secure ? '; Secure' : ''
    const value = exp ? sessionToken(exp) : ''
    const max = exp ? '; Max-Age=28800' : '; Max-Age=0'
    return `tg_session=${value}; HttpOnly; Path=/; SameSite=Strict${max}${secure}`
  }

  async function handle({ method, path, search = '', headers = {}, body, ip = 'local' }) {
    const verb = String(method || 'GET').toUpperCase()
    const operator = operatorFrom(headers.cookie || headers.Cookie || '')
    if (path === 'session' && verb === 'GET') return { status: 200, body: { operator: operator && !!accessCode } }
    if (path === 'session' && verb === 'DELETE')
      return { status: 200, body: { operator: false }, cookie: setCookie(0) }
    if (path === 'session' && verb === 'POST') {
      if (
        !accessCode ||
        !signingSecret ||
        (options.production && (accessCode.length < 16 || DENY_CODE.has(accessCode)))
      )
        return { status: 503, body: { error: { message: 'Operator access is not configured.' } } }
      if (limited('login:' + ip, 8, 10 * 60 * 1000))
        return { status: 429, body: { error: { message: 'Too many sign-in attempts. Wait a few minutes.' } } }
      let code = ''
      try {
        code = JSON.parse(body?.toString() || '{}').code
      } catch {
        code = ''
      }
      if (typeof code !== 'string' || code.length > 200 || !same(code, accessCode))
        return { status: 401, body: { error: { message: 'Operator code was not accepted.' } } }
      return { status: 200, body: { operator: true }, cookie: setCookie(Date.now() + 8 * 60 * 60 * 1000) }
    }
    if (path === 'context' && verb === 'GET')
      return {
        status: 200,
        body: {
          isolated: !!options.isolated,
          test: !!options.test,
          synthetic: !!options.synthetic,
          operator,
          mode: operator ? 'operator' : 'public',
        },
      }
    const grid = headers['x-grid'] ?? headers['X-Grid']
    const gridValue = Array.isArray(grid) ? grid[0] : grid
    if (verb !== 'GET' && verb !== 'HEAD' && gridValue !== 'local')
      return { status: 403, body: { error: { message: 'Same-origin requests only.' } } }
    const route = routeOf(path)
    const gate = accessFor(verb, route, operator)
    if (!route || gate === 'deny') {
      const message = operator
        ? 'That operation is not available.'
        : 'Operator access is required for this action. The public demonstration is read-only.'
      return { status: verb === 'GET' ? 404 : 401, body: { error: { message } } }
    }
    if (search.length > 500 || (search && !/^\?[\w.&%=+-]*$/.test(search)) || search.includes('..'))
      return { status: 400, body: { error: { message: 'The query was not accepted.' } } }
    if (!upstream || !token)
      return { status: 503, body: { error: { message: 'The command centre is not connected.' } } }
    const solver = verb === 'POST' && SOLVER.test(route)
    if (solver) {
      if (solvers > 0)
        return { status: 429, body: { error: { message: 'A solve is already running. Wait for it to finish.' } } }
      if (limited('solve:' + ip, 6, 10 * 60 * 1000))
        return { status: 429, body: { error: { message: 'Solve requests are limited. Wait a few minutes.' } } }
      solvers += 1
    }
    const upHeaders = { Authorization: 'Bearer ' + token }
    if (verb !== 'GET' && verb !== 'HEAD') upHeaders['Content-Type'] = 'application/json'
    const idem = headers['idempotency-key'] || headers['Idempotency-Key']
    if (typeof idem === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(idem)) upHeaders['Idempotency-Key'] = idem
    const timeout = solver ? 45000 : 20000
    try {
      const response = await fetchImpl(upstream + (route === 'health' ? '/health' : '/api/v1/' + route) + search, {
        method: verb,
        headers: upHeaders,
        body: verb === 'GET' || verb === 'HEAD' ? undefined : body,
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      })
      const result = await response.json()
      if (token && JSON.stringify(result).includes(token))
        return { status: 502, body: { error: { message: 'The service response was withheld.' } } }
      let payload = result
      if (route === 'benchmarks' && response.ok && evidence) payload = await evidence(result)
      if (!operator && response.ok) payload = sanitizePublic(payload)
      return { status: response.status, body: payload }
    } catch {
      return {
        status: 503,
        body: { error: { message: 'The service is waking up. Wait a moment and try again.' } },
      }
    } finally {
      if (solver) solvers = Math.max(0, solvers - 1)
    }
  }
  return { handle, operatorFrom }
}

export function localAccessCode() {
  if (process.env.OPERATOR_ACCESS_CODE) return process.env.OPERATOR_ACCESS_CODE
  const code = randomBytes(9).toString('base64url')
  console.log('Local operator code (terminal only, not a backend token): ' + code)
  return code
}

export function localSigningSecret(accessCode) {
  const fromEnv = process.env.SESSION_SIGNING_SECRET || ''
  if (fromEnv && fromEnv.length >= 16 && fromEnv !== accessCode && !DENY_CODE.has(fromEnv)) return fromEnv
  return randomBytes(32).toString('base64url')
}
