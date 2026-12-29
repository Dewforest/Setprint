import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { localServer } from '../server.mjs'
import { weekStart, plusDays } from '../training.mjs'

async function fixture(t, fn, configured = true) {
  const calls = []
  const server = localServer({
    clientId: configured ? 'fictional-id' : '',
    clientSecret: configured ? 'fictional-secret' : '',
    send: async (url, options) => {
      calls.push([String(url), options])
      return fn(url, options)
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const get = (path, cookie = '') => fetch(origin + path, { headers: { cookie }, redirect: 'manual' })
  const post = (path, cookie = '', extra = {}) => fetch(origin + path, {
    method: 'POST',
    headers: { origin, 'x-setprint': '1', 'x-setprint-consent': 'snapshot', cookie, ...extra }
  })
  async function begin() {
    const start = await post('/begin')
    assert.equal(start.status, 200)
    const url = new URL((await start.json()).authorize)
    const state = url.searchParams.get('state')
    const cookie = start.headers.get('set-cookie').split(';')[0]
    return { state, cookie, url }
  }
  async function grant() {
    const { state, cookie } = await begin()
    const callback = await get('/callback?state=' + state + '&code=fictional-code', cookie)
    assert.equal(callback.status, 303)
    assert.equal(callback.headers.get('location'), '/#snapshot')
    return callback.headers.get('set-cookie').split(';')[0]
  }
  return { calls, origin, get, post, begin, grant }
}

test('sample mode has no remote requests and no arbitrary file serving', async t => {
  const app = await fixture(t, null, false)
  assert.deepEqual(await (await app.post('/status')).json(), { ready: false })
  assert.equal((await app.post('/begin')).status, 409)
  for (const path of ['/', '/privacy.html', '/terms.html', '/install.html', '/logo.svg', '/app.mjs']) {
    const res = await app.get(path)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  }
  for (const path of ['/server.mjs', '/.env', '/.git/config', '/test/server.test.mjs']) {
    assert.equal((await app.get(path)).status, 404)
  }
  assert.equal(app.calls.length, 0)
})

test('begin requires local origin, intent and explicit consent', async t => {
  const app = await fixture(t)
  assert.equal((await app.post('/begin', '', { origin: 'https://example.org' })).status, 403)
  assert.equal((await app.post('/begin', '', { 'x-setprint': '' })).status, 403)
  assert.equal((await app.post('/begin', '', { 'x-setprint-consent': '' })).status, 403)
  const { state, url } = await app.begin()
  assert.equal(url.origin + url.pathname, 'https://hevy.com/oauth/authorize')
  assert.equal(url.searchParams.get('redirect_uri'), app.origin + '/callback')
  assert.equal(url.searchParams.get('client_id'), 'fictional-id')
  assert.ok(state.length >= 32)
  assert.doesNotMatch(url.href, /secret/)
  assert.notEqual((await app.begin()).state, state)
  assert.equal(app.calls.length, 0)
})

test('missing cookie, wrong state, cancellation and replay never reach the API', async t => {
  const app = await fixture(t)
  const { state, cookie } = await app.begin()
  const path = '/callback?state=' + state + '&code=fictional'
  assert.equal((await app.get(path)).headers.get('location'), '/#invalid')
  assert.equal((await app.get('/callback?state=other&code=f', cookie)).headers.get('location'), '/#invalid')
  const denied = await app.get('/callback?state=' + state + '&error=access_denied', cookie)
  assert.equal(denied.headers.get('location'), '/#declined')
  assert.equal((await app.get(path, cookie)).headers.get('location'), '/#invalid')
  assert.equal((await app.post('/snapshot', cookie)).status, 403)
  assert.equal(app.calls.length, 0)
})

test('single-use OAuth, paginated GET only, no secrets or unnecessary data returned', async t => {
  const monday = weekStart(new Date())
  const app = await fixture(t, url => {
    if (String(url) === 'https://hevy.com/api/token') return Response.json({
      access_token: 'fictional-access', refresh_token: 'fictional-refresh', username: 'private-user'
    })
    const page = Number(url.searchParams.get('page'))
    return Response.json({ page, page_count: 5, workouts: [{
      id: 'private-id-' + page, title: 'private-title', media: ['private-media'], description: 'private-description',
      start_time: plusDays(monday, page === 1 ? -2 : -120) + 'T11:00:00',
      exercises: [{ title: 'Pull Up', notes: 'private-note', exercise_template_id: 'private-template', sets: [
        { reps: 6, weight_kg: null, rpe: 'private-rpe' }
      ] }]
    }] })
  })
  const ticket = await app.grant()
  const res = await app.post('/snapshot', ticket)
  assert.equal(res.status, 200)
  const text = await res.text()
  assert.doesNotMatch(text, /fictional|private|token|_id|rpe/i)
  assert.equal(JSON.parse(text).sessions.length, 1)
  assert.equal((await app.post('/snapshot', ticket)).status, 403)
  assert.equal(app.calls.length, 3)
  const [url, token] = app.calls[0]
  assert.equal(url, 'https://hevy.com/api/token')
  assert.equal(token.method, 'POST')
  assert.deepEqual(Object.fromEntries(token.body), {
    grant_type: 'authorization_code', client_id: 'fictional-id', client_secret: 'fictional-secret', code: 'fictional-code'
  })
  for (const page of [1, 2]) {
    const [url, init] = app.calls[page]
    assert.equal(url, 'https://api.hevyapp.com/v1/workouts?page=' + page + '&pageSize=10')
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'GET')
    assert.equal(init.headers.Authorization, 'Bearer fictional-access')
  }
})

test('rate limit, denied authorization and malformed data do not reveal upstream details', async t => {
  for (const [status, reason] of [[429, 'limited'], [403, 'authorization'], [500, 'unavailable'], [200, 'unavailable']]) {
    const app = await fixture(t, () => new Response('private-error', { status }))
    const response = await app.post('/snapshot', await app.grant())
    assert.equal(response.status, 502)
    assert.deepEqual(await response.json(), { error: reason, active: false })
    assert.equal(app.calls.length, 1)
  }
})

test('read cap is visible and bounded even when more pages exist', async t => {
  const app = await fixture(t, url => {
    if (typeof url === 'string') return Response.json({ access_token: 'fictional-access' })
    const page = Number(url.searchParams.get('page'))
    return Response.json({ page, page_count: 60, workouts: [{
      id: 'test-' + page, start_time: plusDays(weekStart(new Date()), -page) + 'T11:00:00', exercises: []
    }] })
  })
  const res = await app.post('/snapshot', await app.grant())
  assert.equal((await res.json()).limited, true)
  assert.equal(app.calls.length, 17)
})
