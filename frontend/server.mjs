import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { evidence } from './evidence.mjs'
import { createGateway, localAccessCode, localSigningSecret } from './gateway.mjs'

const test = process.argv.includes('--test-copy')
const synthetic = !test && process.argv.includes('--synthetic')
const live = !test && !synthetic && process.argv.includes('--operator')
const port = test ? 3174 : synthetic ? 3175 : 3173
const upstream = live ? 8003 : test ? 8174 : synthetic ? 8175 : 8173
// TOOFAN_PYTHON lets a reviewer point at a virtual environment kept outside backend/.
const python = process.env.TOOFAN_PYTHON || '../backend/.venv/bin/python'
const token = live ? process.env.OPERATOR_API_TOKEN : randomUUID()
if (!token) throw Error('Configure OPERATOR_API_TOKEN on the server.')
let child
if (!live) {
  child = spawn(python, ['-B', synthetic ? 'synthetic.py' : 'isolate.py', String(upstream)], {
    env: { PATH: process.env.PATH, OPERATOR_API_TOKEN: token },
    stdio: 'inherit',
  })
  child.on('exit', () => process.exit(1))
  process.on('exit', () => child.kill())
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
  for (let i = 0; i < 100; i++) {
    await delay(150)
    if (
      await fetch('http://127.0.0.1:' + upstream + '/health')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
  }
}
const accessCode = localAccessCode()
const gateway = createGateway({
  token,
  upstream: 'http://127.0.0.1:' + upstream,
  accessCode,
  signingSecret: localSigningSecret(accessCode),
  secure: false,
  production: false,
  isolated: !live,
  test,
  synthetic,
  evidence,
})
const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  woff: 'font/woff',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  png: 'image/png',
  json: 'application/json',
}
createServer(async (req, res) => {
  const host = req.headers.host
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; child-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  )
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  function json(code, value, extra = {}) {
    res.writeHead(code, { 'Content-Type': 'application/json', ...extra })
    res.end(JSON.stringify(value))
  }
  function fail(code, message) {
    json(code, { error: { message } })
  }
  try {
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(host) || !/^\/(?!\/)/.test(req.url))
      return fail(403, 'Local access only')
    const { pathname, search } = new URL(req.url, 'http://' + host)
    if (!pathname.startsWith('/bridge/')) {
      if (req.method !== 'GET' || !/^\/[a-zA-Z0-9_./-]*$/.test(pathname) || pathname.includes('..'))
        return fail(404, 'Unknown page')
      const file = pathname.includes('.') ? pathname : '/index.html'
      const type = types[file.split('.').pop()]
      if (!type) return fail(404, 'Unknown asset')
      const bytes = await readFile('dist' + file).catch(() => null)
      if (!bytes) return fail(404, 'Missing file')
      res.writeHead(200, { 'Content-Type': type })
      return res.end(bytes)
    }
    if (
      req.headers['x-grid'] !== 'local' ||
      (req.headers.origin && req.headers.origin !== 'http://' + host) ||
      (req.method !== 'GET' && req.headers.origin !== 'http://' + host)
    )
      return fail(403, 'Same-origin requests only')
    const path = pathname.slice(8)
    const chunks = []
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      let n = 0
      for await (const chunk of req) {
        n += chunk.length
        if (n > 100000) return fail(413, 'Request too large')
        chunks.push(chunk)
      }
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    if (
      live &&
      req.method === 'POST' &&
      path === 'messages/simulations' &&
      !/^\s*(HELP|SAFE|MEDICAL|RESCUE|मदद|सुरक्षित|चिकित्सा|बचाव|ସହାୟତା|ସୁରକ୍ଷିତ|ଚିକିତ୍ସା|ଉଦ୍ଧାର)\s*\|/iu.test(
        JSON.parse(body?.toString() || '{}').raw_text || '',
      )
    )
      return fail(422, 'Use structured SMS only')
    const result = await gateway.handle({
      method: req.method,
      path,
      search,
      headers: req.headers,
      body,
      ip: req.socket.remoteAddress || 'local',
    })
    json(result.status, result.body, result.cookie ? { 'Set-Cookie': result.cookie } : {})
  } catch {
    fail(502, 'The local API did not respond correctly. Refresh before retrying a change.')
  }
}).listen(port, '127.0.0.1', () =>
  console.log(
    'Toofan Grid http://localhost:' + port,
    live ? 'operator' : synthetic ? 'synthetic seed (no SMS records)' : 'isolated copy',
  ),
)
