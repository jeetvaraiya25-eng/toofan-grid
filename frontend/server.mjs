import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { evidence } from './evidence.mjs'

const test = process.argv.includes('--test-copy')
const live = !test && process.argv.includes('--operator')
const port = test ? 3174 : 3173
const upstream = live ? 8003 : test ? 8174 : 8173
const token = live ? process.env.OPERATOR_API_TOKEN : randomUUID()
if (!token) throw Error('Configure OPERATOR_API_TOKEN on the server.')
let child
if (!live) {
  child = spawn('../backend/.venv/bin/python', ['-B', 'isolate.py', String(upstream)], {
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
const contract = await readFile('../docs/openapi.yaml', 'utf8')
const allowed = [
  ...contract.matchAll(/^ {2}\/api\/v1\/(?!webhooks)([a-z/{}_0-9-]+):\n {4}(get|post|patch):/gm),
].map(([, path, verb]) => [
  verb.toUpperCase(),
  new RegExp('^' + path.replace(/\{\w+\}/g, '[a-zA-Z0-9_-]+') + '$'),
])
allowed.push(['POST', /^allocation-runs$/])
const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}
createServer(async (req, res) => {
  const host = req.headers.host
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  )
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  function json(code, value) {
    res.writeHead(code, { 'Content-Type': 'application/json' })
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
    if (path === 'context') return json(200, { isolated: !live, test })
    const route = path === 'evidence' ? 'benchmarks' : path
    if (
      !(route === 'health' && req.method === 'GET') &&
      !allowed.some(([verb, re]) => verb === req.method && re.test(route))
    )
      return fail(404, 'Unknown operation')
    const headers = {}
    if (!['health', 'public/overview'].includes(route)) headers.Authorization = 'Bearer ' + token
    let body
    if (req.method !== 'GET') {
      const chunks = []
      let n = 0
      for await (const chunk of req) {
        n += chunk.length
        if (n > 100000) return fail(413, 'Request too large')
        chunks.push(chunk)
      }
      body = Buffer.concat(chunks)
      headers['Content-Type'] = 'application/json'
      if (route === 'messages/simulations') {
        if (
          live &&
          !/^\s*(HELP|SAFE|MEDICAL|RESCUE|मदद|सुरक्षित|चिकित्सा|बचाव|ସହାୟତା|ସୁରକ୍ଷିତ|ଚିକିତ୍ସା|ଉଦ୍ଧାର)\s*\|/iu.test(
            JSON.parse(body).raw_text,
          )
        )
          return fail(422, 'Use structured SMS only')
        headers['Idempotency-Key'] = req.headers['idempotency-key'] || ''
      }
    }
    const response = await fetch(
      'http://127.0.0.1:' + upstream + (route === 'health' ? '/' : '/api/v1/') + route + search,
      { method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(45000) },
    )
    const result = await response.json()
    json(response.status, path === 'evidence' && response.ok ? await evidence(result) : result)
  } catch {
    fail(502, 'The local API did not respond correctly. Refresh before retrying a change.')
  }
}).listen(port, '127.0.0.1', () =>
  console.log('Toofan Grid http://localhost:' + port, live ? 'operator' : 'isolated copy'),
)
