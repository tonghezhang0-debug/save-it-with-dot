import test, {after, before} from 'node:test'
import assert from 'node:assert/strict'
import {start} from '../harness.mjs'

let app
before(async () => { app = await start() })
after(() => app.mf.dispose())
const jar = r => r.headers.get('set-cookie').split(';')[0]
const text = async r => (await r).text()
const line = html => html.match(/sign me in [A-Z0-9]{4}-[A-Z0-9]{4}/)[0]
async function signIn(who, headers) {
  const cookie = jar(await app.post('/start', {}, headers))
  assert.equal((await app.dm(who, line(await text(app.get('/link', {headers: {cookie}}))))).status, 200)
  return cookie
}
const open = (path, cookie) => app.get(path, {headers: {cookie}})
const send = (path, cookie, form) => app.post(path, form, {cookie})

test('the policy allows what the pages use, and nothing outside', async () => {
  const r = await app.get('/')
  const policy = r.headers.get('content-security-policy')
  for (const rule of ["default-src 'none'", "connect-src 'self'", "style-src 'self'", "form-action 'self'", "frame-ancestors 'none'"]) assert.ok(policy.includes(rule), rule)
  const html = await r.text()
  assert.doesNotMatch(html, / style=| onclick=|<script>/)
  assert.doesNotMatch(html, /gmail|email/i)
  for (const path of html.match(/(?:href|src)="(\/[^"#]*)/g).map(m => m.split('"')[1])) assert.notEqual((await app.get(path)).status, 404, path)
  assert.equal((await app.get('/settings')).status, 401)
  assert.equal((await app.get('/nothing-here')).status, 404)
  assert.equal((await app.get('/', {method: 'DELETE'})).status, 405)
})

test('webhook refuses bad signatures and answers the setup check', async () => {
  assert.equal((await app.webhook([], 'wrong')).status, 403)
  assert.equal((await app.get('/webhook', {method: 'POST', body: '{}'})).status, 403)
  assert.equal(await text(app.get('/webhook?hub.mode=subscribe&hub.verify_token=local-only&hub.challenge=987')), '987')
  assert.equal((await app.get('/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=987')).status, 403)
})

test('two people stay separate, replays change nothing, and text is encrypted', async () => {
  const cookies = {}
  for (const who of ['ann', 'ben']) {
    const cookie = cookies[who] = await signIn(who)
    const messages = [app.message(who, app.reel('<img> by ' + who, 'Private ' + who)), app.message(who, {text: 'tonight'}, Date.now() + 100)]
    for (let i = 0; i < 2; i++) assert.equal((await app.webhook(messages)).status, 200)
    const html = await text(open('/', cookie))
    assert.ok(html.includes('&lt;img&gt; by ' + who) && !html.includes('<img>'))
    assert.ok(html.includes('Private ' + who + '\ntonight') && html.includes('1 reel saved'))
  }
  assert.ok(!(await text(open('/', cookies.ann))).includes('by ben'))
  assert.ok(!JSON.stringify((await app.db.prepare('SELECT * FROM events').all()).results).includes('Private'))
  await app.dm('stranger', app.reel('Spam'))
  assert.equal((await app.db.prepare('SELECT count(*) n FROM accounts').first()).n, 2)

  const found = await text(open('/?q=tonight', cookies.ann))
  assert.ok(found.includes('1 match for “tonight”'))
  assert.ok((await text(open('/?q=%3Cscript%3E', cookies.ann))).includes('Nothing matches “&lt;script&gt;”'))
  const file = await open('/export', cookies.ann)
  assert.match(file.headers.get('content-disposition'), /saved-reels\.md/)
  assert.match(await file.text(), /My note: Private ann/)

  assert.equal((await send('/delete', cookies.ben, {})).status, 400)
  assert.equal((await send('/delete', cookies.ben, {confirm: 'on'})).status, 303)
  assert.equal((await open('/settings', cookies.ben)).status, 401)
  assert.equal((await app.db.prepare('SELECT count(*) n FROM accounts').first()).n, 1)
  assert.ok((await text(open('/', cookies.ann))).includes('by ann'))
})

test('the same Instagram opens the same library in a second browser, and can close them all', async () => {
  const phone = await signIn('cat', {'user-agent': 'Mozilla/5.0 (iPhone) CriOS/1 Safari'})
  await app.dm('cat', app.reel('Lake walk'))
  const laptop = await signIn('cat', {'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Edg/1'})
  assert.ok((await text(open('/', laptop))).includes('Lake walk'))
  const settings = await text(open('/settings', laptop))
  assert.ok(settings.includes('Chrome on iPhone') && settings.includes('Edge on Windows (this one)'))
  await send('/sign-out-others', laptop, {})
  assert.equal((await open('/settings', phone)).status, 401)
  assert.equal((await open('/settings', laptop)).status, 200)
  await app.dm('cat', 'Sign out everywhere')
  assert.equal((await open('/settings', laptop)).status, 401)
  assert.ok((await text(open('/', await signIn('cat')))).includes('Lake walk'), 'signing out keeps the library')
})

test('a line works once, in time, and only for the browser that got it', async () => {
  const cookie = jar(await app.post('/start')), other = jar(await app.post('/start'))
  const code = line(await text(open('/link', cookie)))
  assert.equal(line(await text(open('/link', cookie))), code, 'refreshing keeps the line')
  assert.deepEqual(await (await open('/connection', cookie)).json(), {paired: false, expired: false})
  await app.dm('dan', code, Date.now() - 7200000)
  assert.equal((await (await open('/connection', cookie)).json()).paired, false, 'an old message cannot claim a new line')
  await app.dm('dan', code)
  await app.dm('eve', code)
  assert.equal((await (await open('/connection', cookie)).json()).paired, true)
  assert.equal((await (await open('/connection', other)).json()).paired, false)
  assert.equal((await app.db.prepare('SELECT count(*) n FROM sessions s JOIN accounts a USING(owner) WHERE s.owner IS NOT NULL').first()).n >= 1, true)
  await app.db.prepare('UPDATE sessions SET expires=1 WHERE owner IS NULL').run()
  assert.deepEqual(await (await open('/connection', other)).json(), {paired: false, expired: true})
})

test('sign-in only continues to an app connection', async () => {
  for (const next of ['https://evil.example/', '//evil.example', '/settings', '/authorize?a b']) assert.equal((await app.post('/start', {next})).headers.get('location'), '/link')
  assert.equal((await app.post('/start', {next: '/authorize?x=1&y=2'})).headers.get('location'), '/link?next=%2Fauthorize%3Fx%3D1%26y%3D2')
  assert.equal((await app.post('/start', {}, {origin: 'https://evil.example'})).status, 403)
})

test('unsending removes a reel, posts are saved, and a missing caption is explained', async () => {
  const cookie = await signIn('fay')
  const kept = app.message('fay', {attachments: [{type: 'ig_reel', payload: {id: '17841471336046317'}}]}), gone = app.message('fay', app.reel('Regret'), Date.now() - 200)
  await app.webhook([kept, gone])
  assert.ok((await text(open('/', cookie))).includes('Regret'))
  await app.webhook([{...gone, message: {mid: gone.message.mid, is_deleted: true}}, gone])
  const html = await text(open('/', cookie))
  assert.ok(!html.includes('Regret') && html.includes('Instagram sent no caption'))
  assert.match(html, /href="https:\/\/www\.instagram\.com\/reel\/[\w-]+\/"/)
})

test('long libraries page without gaps or repeats', async () => {
  const cookie = await signIn('gus'), now = Date.now()
  await app.webhook(Array.from({length: 53}, (_, i) => app.message('gus', app.reel('Reel number ' + i + '.'), now + Math.floor(i / 2) * 1000)))
  const seen = []
  for (let path = '/'; path;) {
    const html = await text(open(path, cookie))
    seen.push(...html.match(/Reel number \d+\./g))
    path = html.match(/href="(\/\?before=\d+)"/)?.[1]
  }
  assert.equal(seen.length, 53)
  assert.equal(new Set(seen).size, 53)
})

test('older browser readers keep working', async () => {
  const cookie = await signIn('hal')
  await app.dm('hal', app.reel('Shelf', 'hallway'))
  const page = await app.post('/reader'), reader = jar(page), code = (await page.text()).match(/<code>(\w{16})<\/code>/)[1]
  assert.equal((await open('/feed', reader)).status, 401)
  assert.equal((await send('/approve', cookie, {code})).status, 400)
  assert.equal((await send('/approve', cookie, {code, confirm: 'on'})).status, 303)
  const [item] = await (await open('/feed', reader)).json()
  assert.deepEqual(Object.keys(item), ['key', 'sharedAt', 'updatedAt', 'title', 'note', 'link'])
  const revision = (await text(open('/updates', reader))).match(/name="revision" value="([a-f0-9]+)"/)[1]
  assert.equal((await send('/updates', reader, {revision: 'bad'})).status, 409)
  assert.equal((await send('/updates', reader, {revision})).status, 303)
  assert.ok((await text(open('/updates', reader))).includes('No new updates.'))
  await send('/revoke-readers', cookie, {})
  assert.equal((await open('/feed', reader)).status, 401)
})
