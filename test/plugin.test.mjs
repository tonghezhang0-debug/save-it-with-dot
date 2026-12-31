// What ChatGPT and Dot get once connected: the tools and new reels.
import test, {after, before} from 'node:test'
import assert from 'node:assert/strict'
import {createHash, createHmac, randomBytes} from 'node:crypto'
import {start} from '../harness.mjs'
import {root} from '../store.mjs'

const callback = 'https://connectors.api.openai.com/fixture', key = randomBytes(32)
const events = []
let app, answer = 202
before(async () => {
  app = await start({outbound: async req => {
    assert.equal(req.url, callback)
    const body = await req.text(), h = name => req.headers.get(name)
    assert.equal(h('webhook-signature'), 'v1,' + createHmac('sha256', key).update(h('webhook-id') + '.' + h('webhook-timestamp') + '.' + body).digest('base64'))
    const event = JSON.parse(body)
    if (event.type === 'verification') return Response.json({challenge: event.challenge})
    assert.equal(h('webhook-id'), event.eventId)
    events.push(event)
    return new Response(null, {status: answer})
  }})
})
after(() => app.mf.dispose())

const jar = r => r.headers.get('set-cookie').split(';')[0]
const sha = s => createHash('sha256').update(s)
const redirect_uri = 'https://chatgpt.com/connector_platform_oauth_redirect'
const reviewer = async (next = '') => jar(await app.post('/review', {username: 'reviewer', password: 'local-only', next}))

async function connect(cookie) {
  const json = (path, body) => app.get(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})
  const reg = await json('/register', {client_name: 'ChatGPT', redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']})
  assert.equal(reg.status, 201)
  const {client_id} = await reg.json(), verifier = randomBytes(40).toString('base64url'), resource = root + '/mcp'
  const path = '/authorize?' + new URLSearchParams({client_id, redirect_uri, response_type: 'code', scope: 'reels.read offline_access', resource, state: 'test', code_challenge_method: 'S256', code_challenge: sha(verifier).digest('base64url')})
  const signedOut = await (await app.get(path)).text()
  assert.match(signedOut, /Continue with Instagram/)
  assert.match(signedOut, /\/review\?next=%2Fauthorize/)
  const page = await app.get(path, {headers: {cookie}}), html = await page.text()
  assert.match(html, /Let ChatGPT read your reels\?/)
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/chatgpt\.com/)
  const approval = await app.post('/authorize', [['handle', html.match(/name="handle" type="hidden" value="([^"]+)"/)[1]], ['decision', 'approve'], ['scope', 'reels.read'], ['scope', 'offline_access']], {cookie: cookie + '; ' + jar(page)})
  const code = new URL(approval.headers.get('location')).searchParams.get('code')
  const {access_token} = await (await app.post('/token', {grant_type: 'authorization_code', code, code_verifier: verifier, client_id, redirect_uri, resource})).json()
  assert.ok(access_token)
  const raw = (method, params, id = 1) => app.get('/mcp', {method: 'POST', headers: {'Content-Type': 'application/json', authorization: 'Bearer ' + access_token}, body: JSON.stringify({jsonrpc: '2.0', id, method, params})})
  return {raw, rpc: async (method, params) => (await raw(method, params)).json()}
}
const subscription = {name: 'reel.saved', arguments: {}, delivery: {mode: 'webhook', url: callback, secret: 'whsec_' + key.toString('base64')}}
const until = async (check, what) => {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await new Promise(r => setTimeout(r, 100))
  }
  assert.fail('Timed out: ' + what)
}
const jobs = async () => (await app.db.prepare('SELECT status,attempts FROM deliveries ORDER BY at,item').all()).results

test('reviewer sign-in needs both fields and opens fictional reels', async () => {
  for (const form of [{username: 'reviewer', password: 'wrong'}, {username: 'someone', password: 'local-only'}, {}]) assert.equal((await app.post('/review', form)).status, 403)
  const r = await app.post('/review', {username: 'Reviewer', password: 'local-only', next: '/authorize?a=1'})
  assert.equal(r.headers.get('location'), '/authorize?a=1')
  const html = await (await app.get('/', {headers: {cookie: jar(r)}})).text()
  for (const sample of ['Cedar Ramen', 'Try the miso bowl.', 'lakeside walk', 'Send a sample reel']) assert.ok(html.includes(sample), sample)
})

test('ChatGPT connects, searches, pages and is cut off on disconnect', async () => {
  assert.equal((await app.get('/mcp', {method: 'POST', body: '{}'})).status, 401)
  assert.equal((await app.get('/register', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({redirect_uris: ['https://evil.example/']})})).status, 400)
  const cookie = await reviewer(), {rpc, raw} = await connect(cookie)
  for (const method of ['initialize', 'server/discover']) {
    const {result} = await rpc(method, {})
    assert.ok(result.capabilities.events && result.capabilities.tools && result.instructions.length <= 512, method + ' ' + result.instructions.length)
  }
  assert.equal((await raw('notifications/initialized', {}, undefined)).status, 202)
  const {result: {tools}} = await rpc('tools/list')
  assert.deepEqual(tools.map(t => t.name), ['search_reels', 'recent_reels'])
  for (const t of tools) assert.deepEqual([t.annotations.readOnlyHint, t.annotations.destructiveHint, t.annotations.openWorldHint], [true, false, false])
  const call = async (name, args) => (await rpc('tools/call', {name, arguments: args})).result
  const found = await call('search_reels', {query: 'the ramen spot'})
  assert.deepEqual(found.structuredContent.reels.map(r => [r.caption, r.note]), [['Cedar Ramen, handmade noodles and six seats', 'Try the miso bowl.']])
  assert.deepEqual(Object.keys(found.structuredContent.reels[0]), ['caption', 'note', 'link', 'savedAt'])
  assert.deepEqual(JSON.parse(found.content[0].text), found.structuredContent)
  assert.deepEqual((await call('search_reels', {query: 'telescope'})).structuredContent, {reels: [], librarySize: 4})
  for (const args of [{}, {query: ''}, {query: 'x', limit: 99}, {query: 'x', owner: 'me'}]) assert.equal((await call('search_reels', args)).isError, true)
  const first = (await call('recent_reels', {limit: 3})).structuredContent
  assert.equal(first.reels.length, 3)
  const rest = (await call('recent_reels', {before: first.nextBefore})).structuredContent
  assert.deepEqual([rest.reels.length, rest.nextBefore], [1, null])
  assert.equal((await rpc('tools/call', {name: 'delete_reels'})).error.code, -32602)
  assert.equal((await rpc('nothing')).error.code, -32601)

  assert.match(await (await app.get('/', {headers: {cookie}})).text(), /Dot is connected/)
  await app.post('/disconnect', {}, {cookie})
  assert.equal((await raw('tools/list')).status, 401)
  assert.match(await (await app.get('/settings', {headers: {cookie}})).text(), /Not connected/)
})

test('registered clients never expire and connections last a year', async () => {
  const {results} = await app.db.prepare("SELECT k,expires FROM oauth_store WHERE k LIKE 'client:%'").all()
  assert.ok(results.length && results.every(r => r.expires === null))
  await connect(await reviewer())
  const {expires} = await app.db.prepare("SELECT max(expires) expires FROM oauth_store WHERE k LIKE 'grant:%'").first()
  assert.ok(expires > Date.now() + 360 * 86400000)
})

test('new reels are delivered once, retried after failures and stopped with the library', {timeout: 60000}, async () => {
  const cookie = await reviewer(), {rpc} = await connect(cookie)
  for (const url of ['http://localhost', 'https://connectors.api.openai.com.example.org/x']) assert.equal((await rpc('events/subscribe', {...subscription, delivery: {...subscription.delivery, url}})).error.code, -32015)
  const {result} = await rpc('events/subscribe', subscription)
  assert.equal((await rpc('events/subscribe', subscription)).result.id, result.id)
  assert.equal(events.length, 0)

  answer = 503
  assert.equal((await app.post('/sample-event', {}, {cookie})).status, 303)
  await until(async () => (await jobs())[0]?.attempts === 2, 'two quick tries')
  assert.equal((await jobs())[0].status, 'pending')
  assert.match(await (await app.get('/settings', {headers: {cookie}})).text(), /did not reach Dot/)
  answer = 202
  await app.db.prepare('UPDATE deliveries SET due=0').run()
  const worker = await app.mf.getWorker()
  await Promise.all([worker.scheduled({cron: '*/5 * * * *'}), worker.scheduled({cron: '*/5 * * * *'})])
  await until(async () => (await jobs())[0].status === 'sent', 'the retry')
  assert.equal(events.length, 3)
  assert.equal(new Set(events.map(e => e.eventId)).size, 1, 'retries keep the same id')
  assert.deepEqual([events[2].name, events[2].cursor, events[2].data.note], ['reel.saved', null, 'Weekend idea'])
  assert.match(await (await app.get('/settings', {headers: {cookie}})).text(), /Dot got the last reel/)

  await rpc('events/unsubscribe', subscription)
  assert.equal((await app.db.prepare('SELECT count(*) n FROM reel_subs').first()).n, 0)
  await rpc('events/subscribe', subscription)
  await app.post('/delete', {confirm: 'on'}, {cookie})
  for (const table of ['reel_subs', 'deliveries']) assert.equal((await app.db.prepare('SELECT count(*) n FROM ' + table).first()).n, 0, table)
})
