import { createGateway } from '../../gateway.mjs'
import { evidence } from '../../evidence.mjs'

const gateway = createGateway({
  token: process.env.OPERATOR_API_TOKEN || '',
  upstream: process.env.TOOFAN_API_ORIGIN || '',
  accessCode: process.env.OPERATOR_ACCESS_CODE || '',
  signingSecret: process.env.SESSION_SIGNING_SECRET || '',
  secure: true,
  production: true,
  isolated: false,
  evidence,
})

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let n = 0
    req.on('data', (chunk) => {
      n += chunk.length
      if (n > 100000) {
        const error = new Error('too large')
        error.status = 413
        reject(error)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

export default async function handler(req, res) {
  try {
    const parts = [req.query.path].flat().filter(Boolean)
    const url = new URL(req.url, 'http://localhost')
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req)
    const forwarded = req.headers['x-forwarded-for']
    const result = await gateway.handle({
      method: req.method,
      path: parts.map((part) => decodeURIComponent(part)).join('/'),
      search: url.search,
      headers: req.headers,
      body,
      ip: typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : 'vercel',
    })
    if (result.cookie) res.setHeader('Set-Cookie', result.cookie)
    res.status(result.status).json(result.body)
  } catch (error) {
    const status = error.status || 503
    res.status(status).json({
      error: {
        message: status === 413 ? 'Request too large.' : 'The service is waking up. Wait a moment and try again.',
      },
    })
  }
}
