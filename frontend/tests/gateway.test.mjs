import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { accessFor, createGateway, inboundRoute, routeOf, sanitizePublic } from '../gateway.mjs'

function forged(secret, exp) {
  const payload = Buffer.from(JSON.stringify({ exp, v: 1 })).toString('base64url')
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return 'tg_session=' + payload + '.' + sig
}

test('public reads stay on the allowlist and writes do not', () => {
  assert.equal(accessFor('GET', 'dashboard/summary', false), 'public')
  assert.equal(accessFor('GET', 'messages', false), 'public')
  assert.equal(accessFor('GET', 'villages/11111111-1111-4111-8111-111111111111', false), 'public')
  assert.equal(accessFor('POST', 'allocation-runs', false), 'deny')
  assert.equal(accessFor('POST', 'messages/simulations', false), 'deny')
  assert.equal(accessFor('PATCH', 'warehouses/11111111-1111-4111-8111-111111111111/inventory', false), 'deny')
  assert.equal(accessFor('POST', 'allocation-runs', true), 'operator')
  assert.equal(accessFor('POST', 'disruptions/road-closures', true), 'operator')
  assert.equal(accessFor('GET', 'webhooks/android', false), 'deny')
  assert.equal(routeOf('../secrets'), null)
  assert.equal(routeOf('evidence'), 'benchmarks')
})

test('public responses withhold provider message text and secrets', () => {
  const clean = sanitizePublic({
    data: [
      { source: 'simulator', data_origin: 'simulator', raw_text: 'HELP | 10 kits', provider_message_ref: 'abc' },
      { source: 'android_sms', data_origin: 'provider', raw_text: 'private text', token: 'hidden' },
    ],
  })
  assert.equal(clean.data[0].raw_text, 'HELP | 10 kits')
  assert.equal(clean.data[0].provider_message_ref, null)
  assert.match(clean.data[1].raw_text, /withheld/)
  assert.equal(clean.data[1].token, undefined)
  const id = '11111111-1111-4111-8111-111111111111'
  const network = sanitizePublic({
    nodes: [{ id, name: 'Synthetic Ratnapur', village_id: id, latitude: 19.81, longitude: 85.84 }],
    edges: [{ id, from_node_id: id, to_node_id: id, status: 'open' }],
  })
  assert.equal(network.nodes[0].id, id)
  assert.equal(network.edges[0].from_node_id, id)
  assert.equal(network.nodes[0].latitude, 19.81)
})

test('anonymous posts never reach the upstream', async () => {
  let called = false
  const gateway = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    fetchImpl: async () => {
      called = true
      return new Response('{}')
    },
  })
  const denied = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: { 'x-grid': 'local' },
    body: Buffer.from('{}'),
  })
  assert.equal(denied.status, 401)
  assert.equal(called, false)
  assert.equal(JSON.stringify(denied.body).includes('server-token'), false)
})

test('a signed session can write and the browser token stays absent', async () => {
  let auth = ''
  const gateway = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    fetchImpl: async (_url, init) => {
      auth = init.headers.Authorization
      return new Response(JSON.stringify({ id: 'run' }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  const signed = await gateway.handle({
    method: 'POST',
    path: 'session',
    headers: { 'x-grid': 'local' },
    body: Buffer.from(JSON.stringify({ code: 'a-long-local-code' })),
  })
  assert.equal(signed.status, 200)
  assert.match(signed.cookie, /HttpOnly/)
  assert.equal(signed.cookie.includes('server-token'), false)
  const cookie = signed.cookie.split(';')[0]
  const written = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: { 'x-grid': 'local', cookie, authorization: 'Bearer stolen' },
    body: Buffer.from('{}'),
  })
  assert.equal(written.status, 200)
  assert.equal(auth, 'Bearer server-token-not-for-the-browser')
  assert.equal(JSON.stringify(written.body).includes('server-token'), false)
})

test('a wrong code and a traversal path are rejected', async () => {
  const gateway = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    fetchImpl: async () => new Response('{}'),
  })
  const wrong = await gateway.handle({
    method: 'POST',
    path: 'session',
    headers: { 'x-grid': 'local' },
    body: Buffer.from(JSON.stringify({ code: 'nope' })),
  })
  assert.equal(wrong.status, 401)
  const escaped = await gateway.handle({
    method: 'GET',
    path: '../openapi.yaml',
    headers: { 'x-grid': 'local' },
  })
  assert.equal(escaped.status, 404)
})

test('sessions are signed with a separate secret and expire', async () => {
  let called = false
  const gateway = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    signingSecret: 'separate-signing-secret',
    production: true,
    fetchImpl: async () => {
      called = true
      return new Response(JSON.stringify({ id: 'run' }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  const signed = await gateway.handle({
    method: 'POST',
    path: 'session',
    body: Buffer.from(JSON.stringify({ code: 'a-long-local-code' })),
  })
  assert.equal(signed.status, 200)
  assert.match(signed.cookie, /Max-Age=28800/)
  const cookie = signed.cookie.split(';')[0]
  const ok = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: { 'x-grid': 'local', cookie },
    body: Buffer.from('{}'),
  })
  assert.equal(ok.status, 200)
  const withPassword = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: { 'x-grid': 'local', cookie: forged('a-long-local-code', Date.now() + 60_000) },
    body: Buffer.from('{}'),
  })
  assert.equal(withPassword.status, 401)
  const expired = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: { 'x-grid': 'local', cookie: forged('separate-signing-secret', Date.now() - 1000) },
    body: Buffer.from('{}'),
  })
  assert.equal(expired.status, 401)
  assert.equal(called, true)
  const missing = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    production: true,
    fetchImpl: async () => new Response('{}'),
  })
  const blocked = await missing.handle({
    method: 'POST',
    path: 'session',
    body: Buffer.from(JSON.stringify({ code: 'a-long-local-code' })),
  })
  assert.equal(blocked.status, 503)
  const sameSecret = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    signingSecret: 'a-long-local-code',
    production: true,
    fetchImpl: async () => new Response('{}'),
  })
  const reused = await sameSecret.handle({
    method: 'POST',
    path: 'session',
    body: Buffer.from(JSON.stringify({ code: 'a-long-local-code' })),
  })
  assert.equal(reused.status, 503)
})

test('production rewrites keep nested public reads and reject anonymous writes', async () => {
  assert.deepEqual(inboundRoute({ url: '/api/gateway?tg_route=session', query: { tg_route: 'session' } }), {
    path: 'session',
    search: '',
  })
  assert.deepEqual(
    inboundRoute({
      url: '/api/gateway?tg_route=dashboard%2Fsummary&limit=1',
      query: { tg_route: 'dashboard/summary', limit: '1' },
    }),
    { path: 'dashboard/summary', search: '?limit=1' },
  )
  assert.equal(inboundRoute({ url: '/api/gateway/dashboard/summary', query: {} }).path, 'dashboard/summary')
  let called = ''
  const gateway = createGateway({
    token: 'server-token-not-for-the-browser',
    upstream: 'http://upstream.test',
    accessCode: 'a-long-local-code',
    signingSecret: 'separate-signing-secret',
    production: true,
    fetchImpl: async (url) => {
      called = url
      return new Response(JSON.stringify({ nodes: [], edges: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  const session = await gateway.handle({ method: 'GET', path: 'session', headers: {} })
  assert.equal(session.status, 200)
  assert.deepEqual(session.body, { operator: false })
  const reading = await gateway.handle({
    method: 'GET',
    path: inboundRoute({ url: '/api/gateway?tg_route=dashboard/summary', query: { tg_route: 'dashboard/summary' } }).path,
    headers: {},
  })
  assert.equal(reading.status, 200)
  assert.equal(called, 'http://upstream.test/api/v1/dashboard/summary')
  called = ''
  const writing = await gateway.handle({
    method: 'POST',
    path: 'allocation-runs',
    headers: {},
    body: Buffer.from('{}'),
  })
  assert.equal(writing.status, 403)
  assert.match(writing.body.error.message, /Same-origin/)
  assert.equal(called, '')
})
