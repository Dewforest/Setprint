import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createSnapshot } from './training.mjs'

const authorize = 'https://hevy.com/oauth/authorize'
const tokenUrl = 'https://hevy.com/api/token'
const workouts = 'https://api.hevyapp.com/v1/workouts'
const assets = new Set([
  'index.html', 'style.css', 'app.mjs', 'training.mjs', 'sample.mjs', 'logo.svg',
  'privacy.html', 'terms.html', 'install.html'
])
const types = { html: 'text/html', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }
const cookieName = 'setprint_flow'
const nonce = () => randomBytes(32).toString('base64url')
const cookie = (value, age) => cookieName + '=' + value + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + age

async function readHevy(send, url, init, signal) {
  const result = await send(url, { ...init, signal, redirect: 'error', cache: 'no-store' })
  if (!result.ok) {
    if (result.status === 429) throw Error('limited')
    if ([400, 401, 403].includes(result.status)) throw Error('authorization')
    throw Error('unavailable')
  }
  return result.json()
}

// One authorization, one bounded snapshot. Never retain a refresh token or identity.
async function snapshot({ clientId, clientSecret, code, send, signal }) {
  const { access_token } = await readHevy(send, tokenUrl, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret
    })
  }, signal)
  if (typeof access_token !== 'string' || !access_token) throw Error('authorization')

  const data = createSnapshot(new Date())
  const cap = 16
  for (let page = 1; page <= cap; page++) {
    const url = new URL(workouts)
    url.searchParams.set('page', page)
    url.searchParams.set('pageSize', 10)
    const result = await readHevy(send, url, {
      method: 'GET', headers: { Authorization: 'Bearer ' + access_token }
    }, signal)
    if (result.page !== page || !Number.isInteger(result.page_count) ||
        result.page_count < 0 || !Array.isArray(result.workouts)) throw Error('unavailable')
    for (const workout of result.workouts) data.add(workout)
    if (page >= result.page_count || data.reachedStart()) return data.finish()
  }
  return data.finish(true)
}

export function localServer({ clientId, clientSecret, send = fetch } = {}) {
  const flows = new Map()
  const ready = !!(clientId && clientSecret)
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    const origin = 'http://' + host
    const headers = {
      'Cache-Control': 'no-store, max-age=0',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
    }
    function reply(status, body, extra = {}) {
      if (res.destroyed) return
      res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra })
      res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body))
    }
    const forbid = () => reply(403, { error: 'forbidden' })
    if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) return forbid()
    try {
      const url = new URL(req.url, origin)
      if (url.origin !== origin) return forbid()
      const sid = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
      const now = Date.now()
      for (const [id, flow] of flows) if (flow.expires <= now) flows.delete(id)
      if (req.method === 'GET' && url.pathname === '/callback') {
        const flow = flows.get(sid)
        const redirect = (hash, extra = {}) => reply(303, {}, { Location: '/#' + hash, ...extra })
        if (!flow?.state || url.searchParams.get('state') !== flow.state) return redirect('invalid')
        flows.delete(sid)
        const code = url.searchParams.get('code')
        if (!code || url.searchParams.has('error')) {
          return redirect(url.searchParams.get('error') === 'access_denied' ? 'declined' : 'invalid',
            { 'Set-Cookie': cookie('', 0) })
        }
        const ticket = nonce()
        flows.set(ticket, { code, expires: now + 60_000 })
        return redirect('snapshot', { 'Set-Cookie': cookie(ticket, 60) })
      }
      if (req.method === 'GET') {
        const name = url.pathname.slice(1) || 'index.html'
        if (!assets.has(name)) return reply(404, { error: 'not-found' })
        const bytes = await readFile(new URL(name, import.meta.url))
        return reply(200, bytes, { 'Content-Type': types[name.split('.').pop()] + '; charset=utf-8' })
      }
      if (req.method !== 'POST' || req.headers.origin !== origin ||
          req.headers['x-setprint'] !== '1' ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return forbid()
      if (url.pathname === '/status') return reply(200, { ready })
      if (url.pathname === '/begin') {
        if (!ready) return reply(409, { error: 'setup' })
        if (req.headers['x-setprint-consent'] !== 'snapshot') return forbid()
        flows.delete(sid)
        if (flows.size >= 10) return reply(429, { error: 'busy' })
        const id = nonce()
        const state = nonce()
        flows.set(id, { state, expires: now + 600_000 })
        const target = new URL(authorize)
        target.search = new URLSearchParams({ client_id: clientId, redirect_uri: origin + '/callback', state })
        return reply(200, { authorize: target.href }, { 'Set-Cookie': cookie(id, 600) })
      }
      if (url.pathname !== '/snapshot') return reply(404, { error: 'not-found' })
      const flow = flows.get(sid)
      if (!flow?.code || !ready) return forbid()
      flows.delete(sid)
      const abort = new AbortController()
      res.on('close', () => abort.abort())
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(45_000)])
      const data = await snapshot({ clientId, clientSecret, code: flow.code, send, signal })
      return reply(200, data, { 'Set-Cookie': cookie('', 0) })
    } catch (error) {
      // Upstream response bodies and URLs can contain personal details.
      const reason = ['limited', 'authorization'].includes(error.message) ? error.message : 'unavailable'
      return reply(502, { error: reason, active: false }, { 'Set-Cookie': cookie('', 0) })
    }
  })
  const sweep = setInterval(() => {
    for (const [id, flow] of flows) if (flow.expires <= Date.now()) flows.delete(id)
  }, 15_000)
  sweep.unref()
  server.on('close', () => { clearInterval(sweep); flows.clear() })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const clientId = process.env.HEVY_CLIENT_ID?.trim()
  const clientSecret = process.env.HEVY_CLIENT_SECRET?.trim()
  const server = localServer({ clientId, clientSecret })
  server.listen(8786, '127.0.0.1', () => {
    console.log('Setprint at http://127.0.0.1:8786/   ' +
      (clientId && clientSecret ? 'Local OAuth ready' : 'Sample mode. See install.html for OAuth setup.'))
  })
}
