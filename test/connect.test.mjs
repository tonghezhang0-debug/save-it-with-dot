// Who may connect, what they can reach, and what happens to apps that are no longer allowed.
import test, {after, before} from 'node:test'
import assert from 'node:assert/strict'
import {createHash, randomBytes} from 'node:crypto'
import {start} from '../harness.mjs'
import {root} from '../store.mjs'

const address = 'https://chatgpt.com/connector_platform_oauth_redirect'
let app, sent = 0
before(async () => {
  app = await start({bindings: {OPENAI_DOMAIN_CHALLENGE: 'made-up-challenge'}, outbound: async () => {
    sent++
    return new Response(null, {status: 503})
  }})
})
after(() => app.mf.dispose())

const jar = r => r.headers.get('set-cookie').split(';')[0]
const reviewer = async () => jar(await app.post('/review', {username: 'reviewer', password: 'local-only'}))
const register = (redirect_uris, client_name = 'ChatGPT') => app.get('/register', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({client_name, redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']})})
const authorizePath = (client_id, redirect_uri, verifier = 'v'.repeat(50)) => '/authorize?' + new URLSearchParams({client_id, redirect_uri, response_type: 'code', scope: 'reels.read offline_access', resource: root + '/mcp', state: 'test', code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url')})
const callAs = token => {
  const raw = (method, params) => app.get('/mcp', {method: 'POST', headers: {'Content-Type': 'application/json', authorization: 'Bearer ' + token}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})})
  return {raw, rpc: async (...a) => (await raw(...a)).json()}
}
async function connect(cookie, redirect_uri = address, name) {
  const verifier = randomBytes(40).toString('base64url')
  const {client_id} = await (await register([redirect_uri], name)).json()
  const path = authorizePath(client_id, redirect_uri, verifier)
  const page = await app.get(path, {headers: {cookie}}), html = await page.text()
  assert.equal(page.status, 200, html)
  const approval = await app.post('/authorize', [['handle', html.match(/name="handle" type="hidden" value="([^"]+)"/)[1]], ['decision', 'approve'], ['scope', 'reels.read'], ['scope', 'offline_access']], {cookie: cookie + '; ' + jar(page)})
  const back = new URL(approval.headers.get('location'))
  assert.equal(back.origin + back.pathname, redirect_uri)
  const tokens = await (await app.post('/token', {grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, client_id, redirect_uri, resource: root + '/mcp'})).json()
  assert.ok(tokens.access_token && tokens.refresh_token)
  const refresh = (token = tokens.refresh_token) => app.post('/token', {grant_type: 'refresh_token', refresh_token: token, client_id, resource: root + '/mcp'})
  return {...callAs(tokens.access_token), html, page, refresh, path}
}
const rows = async table => (await app.db.prepare('SELECT * FROM ' + table).all()).results

test('ChatGPT finds the sign-in, connects, refreshes and disconnects', async () => {
  const refused = await app.get('/mcp', {method: 'POST', body: '{}'})
  assert.equal(refused.status, 401)
  const pointer = refused.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1]
  const resource = await (await app.get(pointer.replace(root, ''))).json()
  assert.equal(resource.resource, root + '/mcp')
  const server = await (await app.get('/.well-known/oauth-authorization-server')).json()
  assert.deepEqual([resource.authorization_servers[0], server.registration_endpoint], [server.issuer, root + '/register'])
  assert.ok(server.code_challenge_methods_supported.includes('S256') && server.scopes_supported.includes('offline_access'))

  const cookie = await reviewer()
  const {client_id} = await (await register([address])).json()
  assert.match(await (await app.get(authorizePath(client_id, address))).text(), /Sign in to connect ChatGPT/)
  // A client may claim any name. The approval page goes by where it returns to.
  const {html, page, raw, rpc, refresh} = await connect(cookie, address, 'Your Bank')
  assert.match(html, /Let ChatGPT read your reels\?/)
  assert.doesNotMatch(html, /Your Bank/)
  assert.match(html, /<b>chatgpt\.com<\/b>/)
  assert.match(html, /are sent to OpenAI/)
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/chatgpt\.com$/)
  for (const protocolVersion of ['2025-11-25', '2099-01-01']) assert.equal((await rpc('initialize', {protocolVersion})).result.protocolVersion, '2025-11-25')

  const next = await (await refresh()).json()
  assert.equal((await callAs(next.access_token).raw('tools/list')).status, 200)
  const read = async path => (await app.get(path, {headers: {cookie}})).text()
  assert.match(await read('/'), /Dot is connected/)
  assert.match(await read('/chatgpt'), /Dot is connected to this library/)
  assert.match(await read('/settings'), /Disconnect Dot/)
  assert.equal((await app.post('/disconnect', {app: 'chatgpt'}, {cookie})).headers.get('location'), '/settings?done=chatgpt')
  assert.match(await read('/settings?done=chatgpt'), /Dot and ChatGPT are disconnected/)
  assert.equal((await raw('tools/list')).status, 401)
  assert.equal((await callAs(next.access_token).raw('tools/list')).status, 401)
  assert.equal((await (await refresh(next.refresh_token)).json()).error, 'invalid_grant')
  assert.match(await read('/settings'), /Not connected\. <a href="\/chatgpt">Connect Dot/)
})

test('one person’s Dot never reads another person’s library', async () => {
  const [ann, ben] = [await reviewer(), await reviewer()]
  const [a, b] = [await connect(ann), await connect(ben, 'https://chatgpt.com/connector/oauth/abc_123-X')]
  await app.post('/delete', {confirm: 'on'}, {cookie: ann})
  assert.equal((await a.raw('tools/list')).status, 401)
  assert.equal((await b.rpc('tools/call', {name: 'recent_reels'})).result.structuredContent.librarySize, 4)
})

test('lookalike callback addresses are refused at registration and approval', async () => {
  const path = '/connector_platform_oauth_redirect'
  const lookalikes = [
    'http://chatgpt.com' + path, address + '/', address + '?x=1', address + '#x', address + '%2f', address + '2',
    'https://chatgpt.com/x/..' + path, 'https://chatgpt.com/', 'https://chatgpt.com:443' + path, 'https://chatgpt.com:8443' + path,
    'https://CHATGPT.com' + path, 'https://chatgpt.com.' + path, ' ' + address, address + '\n', 'https://www.chatgpt.com' + path, 'https://chat.openai.com' + path,
    'https://chatgpt.com.evil.example' + path, 'https://chatgpt.com@evil.example' + path, 'https://evil.example/' + address, 'https://chatgpt-com.example' + path, 'https://ch\u0430tgpt.com' + path,
    'https://chatgpt.com/connector/oauth/', 'https://chatgpt.com/connector/oauth/a/b', 'https://chatgpt.com/connector/oauth/a?next=https://evil.example', 'https://chatgpt.com/connector/oauth/..%2fx',
    'http://localhost:3118/callback', 'http://127.0.0.1/callback', 'chatgpt://chatgpt.com' + path, '', null
  ]
  const cookie = await reviewer(), {client_id} = await (await register([address])).json()
  const before = (await rows('oauth_store')).length
  await Promise.all(lookalikes.map(async uri => {
    assert.equal((await register([uri])).status, 400, 'register ' + uri)
    assert.equal((await register([address, uri])).status, 400, 'register beside the real one ' + uri)
    const r = await app.get(authorizePath(client_id, uri ?? ''), {headers: {cookie}})
    assert.deepEqual([r.status, r.headers.get('location')], [400, null], 'approve ' + uri)
  }))
  assert.equal((await register([])).status, 400)
  // A client that got into the database some other way is still refused.
  await app.db.prepare('INSERT INTO oauth_store VALUES(?,?,?,NULL)').bind('client:planted', JSON.stringify({clientId: 'planted', clientName: 'ChatGPT', redirectUris: ['https://evil.example/cb'], tokenEndpointAuthMethod: 'none', grantTypes: ['authorization_code'], responseTypes: ['code']}), 'null').run()
  assert.equal((await app.get(authorizePath('planted', 'https://evil.example/cb'), {headers: {cookie}})).status, 400)
  assert.equal((await rows('oauth_store')).length, before + 1)
})

test('saving a reel sends nothing until someone subscribes', async () => {
  const cookie = await reviewer()
  await connect(cookie)
  await app.post('/sample-event', {}, {cookie})
  await new Promise(r => setTimeout(r, 2500)) // Longer than the wait before a first delivery.
  assert.deepEqual([sent, (await rows('deliveries')).length], [0, 0])
})

test('the domain check answers with the code alone', async () => {
  const r = await app.get('/.well-known/openai-apps-challenge')
  assert.deepEqual([r.status, r.headers.get('content-type'), await r.text()], [200, 'text/plain', 'made-up-challenge'])
})

// Last, because it changes every stored connection.
test('a stored connection of an app that is no longer allowed is refused, and the person can remove it', async () => {
  const cookie = await reviewer(), old = await connect(cookie)
  // The same records, as if they came from an app that has since left apps.mjs.
  await app.db.prepare('UPDATE oauth_store SET v=replace(v,?,?)').bind(address, 'https://retired.example/callback').run()
  const stored = (await rows('oauth_store')).length
  for (const [method, params] of [['initialize', {}], ['tools/list'], ['tools/call', {name: 'recent_reels'}], ['events/list'], ['events/subscribe', {}]]) assert.equal((await old.raw(method, params)).status, 401, method)
  const refresh = await old.refresh()
  assert.ok(refresh.status >= 400 && !(await refresh.text()).includes('access_token'))
  assert.equal((await app.get(old.path, {headers: {cookie}})).status, 400)
  assert.doesNotMatch(await (await app.get('/settings', {headers: {cookie}})).text(), /Disconnect Dot/)
  await app.post('/disconnect', {}, {cookie})
  assert.equal((await rows('oauth_store')).length, stored, 'refusing it does not delete it')
  await app.post('/delete', {confirm: 'on'}, {cookie})
  assert.ok((await rows('oauth_store')).length < stored)
})
