import {createHmac, timingSafeEqual} from 'node:crypto'
import {apps, chatgpt} from './apps.mjs'
import {signInCode} from './shares.mjs'
import {search} from './search.mjs'
import {save} from './webhook.mjs'
import {flush} from './push.mjs'
import {connected, cookie, cookieValue, day, deleteLibrary, disconnect, hash, read, recent, session, size, sql, token} from './store.mjs'
import {codePage, deletionPage, dotPage, homePage, html, libraryPage, messagePage, page, privacyPage, reelList, reviewPage, settingsPage, supportPage, termsPage} from './views.mjs'

const pageSize = 24
const signInTime = 600000
const plain = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex'}
const go = (path, setCookie) => new Response(null, {status: 303, headers: {...plain, Location: path, ...(setCookie ? {'Set-Cookie': setCookie} : {})}})
// The only place sign-in may continue to is an app connection already under way.
const safeNext = s => typeof s === 'string' && s.length < 4000 && /^\/authorize\?[\x21-\x7e]+$/.test(s) ? s : null

function browserName(ua = '') {
  const app = /ChatGPT/i.test(ua) ? 'ChatGPT app' : /Instagram/.test(ua) ? 'Instagram app' : /Edg/.test(ua) ? 'Edge' : /OPR/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser'
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''
  return app + (os && ' on ' + os)
}

async function review(req, env, s, now) {
  const post = req.method === 'POST'
  const f = post ? await req.formData() : new URL(req.url).searchParams
  const next = safeNext(f.get('next'))
  if (s?.owner && !s.sample) return messagePage(200, 'You are signed in to a real library', 'Sign out in Settings, or use a private window, to open the sample library.', 'app')
  if (!post) return reviewPage({next})
  const digest = v => createHmac('sha256', env.DATA_KEY).update(String(v || '')).digest()
  const right = timingSafeEqual(digest(f.get('password')), digest(env.REVIEW_PASSWORD))
  if (!right || String(f.get('username')).trim().toLowerCase() !== 'reviewer') return reviewPage({next, wrong: true})
  const value = token(), owner = hash(value)
  await env.DB.batch([
    sql(env, 'INSERT INTO accounts(owner,peer,expires) VALUES(?,?,?)', owner, 'sample:' + owner, now),
    sql(env, 'INSERT INTO sessions(token,owner,label,created,expires) VALUES(?,?,?,?,?)', owner, owner, browserName(req.headers.get('user-agent')), now, now + 90 * day)
  ])
  const samples = [
    ['Cedar Ramen, handmade noodles and six seats', 'Try the miso bowl.'],
    ['A lakeside walk at sunset, forty minutes round', 'Weekend idea'],
    ['Floating shelf from one board, no brackets', 'For the hallway'],
    ['Crispy rice in a cast iron pan', '']
  ]
  for (const [i, [title, note]] of samples.entries())
    await save(env, {owner, mid: hash('sample' + i), at: now - i * 3600000, now, kind: 'reel', data: [{title, note, link: null, isReel: false}]})
  return go(next || '/', cookie('owner', value))
}

// Pages for an assistant's own browser, paired before the plugin existed. Kept for readers in use.
async function reader(req, env, p, now) {
  const post = req.method === 'POST', device = cookieValue(req, 'reader')
  const r = device && await sql(env, 'SELECT owner FROM devices WHERE token=? AND expires>?', hash(device), now).first()
  const wrap = (title, body, setCookie) => page({title, nav: 'none', cookie: setCookie, body: html`<div class="wrap narrow"><h1>${title}</h1>${body}</div>`})
  if (r?.owner) {
    const rows = await read(env, r.owner)
    if (p === '/feed') return Response.json(rows, {headers: plain})
    if (p !== '/updates') return wrap('Read-only library', html`<p><a href="/feed">Read saved reels and notes as data</a></p>${reelList(rows)}`)
    const key = hash(device), revision = i => hash(key + JSON.stringify(i))
    if (post) {
      const ids = new Set((await req.formData()).getAll('revision'))
      const valid = rows.map(revision).filter(id => ids.has(id))
      if (!valid.length || valid.length > 10 || valid.length !== ids.size) return new Response('Request unavailable', {status: 409, headers: plain})
      await sql(env, 'INSERT OR IGNORE INTO reader_receipts(device,revision) VALUES ' + valid.map(() => '(?,?)').join(','), ...valid.flatMap(id => [key, id])).run()
      return go('/updates')
    }
    await sql(env, 'INSERT INTO reader_checks VALUES(?,?) ON CONFLICT(device) DO UPDATE SET checked=excluded.checked', key, now).run()
    const seen = new Set((await sql(env, 'SELECT revision FROM reader_receipts WHERE device=?', key).all()).results.map(x => x.revision))
    const pending = rows.filter(i => !seen.has(revision(i))).reverse().slice(0, 10)
    return wrap('Reel updates', pending.length ? html`${reelList(pending)}<form method="post" action="/updates">${pending.map(i => html`<input type="hidden" name="revision" value="${revision(i)}">`)}<button class="button">Mark shown</button></form>` : html`<p>No new updates.</p>`)
  }
  if (p === '/feed' || p === '/updates') return new Response('Reader not connected', {status: 401, headers: plain})
  if (p === '/reader' && post) {
    const value = token(), code = token().slice(0, 16)
    await sql(env, 'INSERT INTO devices VALUES(?,NULL,?,?)', hash(value), hash(code), now + signInTime).run()
    return wrap('Connect a reader', html`<p>Give this code only to the library’s owner, in a private chat. It expires in 10 minutes.</p><p class="copyline"><code>${code}</code></p><p>After they approve it in Settings, open <a href="/dot">the read-only library</a> in this browser.</p>`, cookie('reader', value))
  }
  return wrap('Connect a reader', html`<p>Open this page in your assistant’s own browser. It shows a code that you approve in Settings.</p><form method="post" action="/reader"><button class="button">Get reader code</button></form>`)
}

const exportText = rows => '# My saved reels\n\nExported from Save It With Dot on ' + new Date().toISOString().slice(0, 10) + '. Captions were written by the creators.\n\n' + rows.map(r =>
  '## ' + r.sharedAt.slice(0, 10) + '\n' + [r.link, r.note && 'My note: ' + r.note, 'Caption: ' + (r.title || '(none supplied)')].filter(Boolean).join('\n') + '\n').join('\n')

export async function site(req, env, ctx) {
  const url = new URL(req.url), p = url.pathname, now = Date.now()
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) return new Response(null, {status: 405, headers: {...plain, Allow: 'GET, POST'}})
  const post = req.method === 'POST'
  if (post) {
    if (req.headers.get('origin') !== url.origin || !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return messagePage(403, 'That didn’t come from this site', 'Go back, refresh the page and try again.')
    if (Number(req.headers.get('content-length')) > 65536) return messagePage(413, 'That was too large', 'Go back and try again with less text.')
    if (env.PAIR_LIMIT && !(await env.PAIR_LIMIT.limit({key: hash(req.headers.get('CF-Connecting-IP') || 'local')})).success) return messagePage(429, 'Too many tries', 'Wait a minute, then go back and try again.')
  }
  if (['/dot', '/feed', '/reader', '/updates'].includes(p)) return reader(req, env, p, now)

  const s = await session(env, req), owner = s?.owner
  const nav = owner ? 'app' : 'public'
  if (!post) {
    const fixed = {'/support': supportPage, '/terms': termsPage, '/privacy': privacyPage, '/data-deletion': deletionPage}[p]
    if (fixed) return fixed({nav})
  }
  if (p === '/review' && env.REVIEW_PASSWORD) return review(req, env, s, now)

  if (p === '/start') {
    if (!post) return go('/')
    if (!env.META_SECRET || !env.DATA_KEY) return messagePage(503, 'Sign-in is not available', 'The Instagram connection is not set up yet. Try again later.')
    const next = safeNext((await req.formData()).get('next'))
    if (owner) return go(next || '/')
    const value = token()
    await sql(env, 'INSERT INTO sessions(token,pairing,label,created,expires) VALUES(?,?,?,?,?)', hash(value), hash(signInCode(env.DATA_KEY, value)), browserName(req.headers.get('user-agent')), now, now + signInTime).run()
    return go('/link' + (next ? '?next=' + encodeURIComponent(next) : ''), cookie('owner', value))
  }
  if (p === '/link' && !post) {
    const next = safeNext(url.searchParams.get('next'))
    if (!s || owner) return go(owner && next || '/')
    return codePage({code: signInCode(env.DATA_KEY, s.value), expires: s.expires, next})
  }

  const listing = /^https:\/\/chatgpt\.com\/plugins\/[\w-]+$/.test(env.PUBLIC_PLUGIN_URL || '') ? env.PUBLIC_PLUGIN_URL : null
  const dot = async () => ({
    listing,
    connected: await connected(env, owner, chatgpt),
    live: await sql(env, 'SELECT last_status,last_attempt FROM reel_subs s JOIN oauth_store g ON s.grant_key=g.k WHERE s.owner=? AND s.expires>? AND (g.expires IS NULL OR g.expires>?) ORDER BY last_attempt DESC LIMIT 1', owner, now, now).first()
  })
  if (p === '/connection' && !post) return Response.json({paired: !!owner, expired: !s}, {headers: plain})
  if (p === '/chatgpt' && !post) return dotPage(owner ? {signedIn: true, ...await dot()} : {listing})

  if (!owner) {
    if (p === '/' && !post) return homePage()
    if (['/settings', '/export', '/approve', '/delete', '/disconnect', '/sign-out', '/sign-out-others', '/revoke-readers'].includes(p)) return messagePage(401, 'You are signed out', 'Choose Sign in and send the line from your Instagram account to open your library.', 'public')
    return messagePage(404, 'Page not found', 'The address may be mistyped, or the page may have moved.', 'public')
  }

  if (post) {
    if (p === '/sign-out') {
      await sql(env, 'DELETE FROM sessions WHERE token=?', s.token).run()
      return go('/', cookie('owner', ''))
    }
    if (p === '/sign-out-others') {
      await sql(env, 'DELETE FROM sessions WHERE owner=? AND token!=?', owner, s.token).run()
      return go('/settings?done=others')
    }
    if (p === '/disconnect') {
      const chosen = (await req.formData()).get('app')
      const ended = apps.filter(app => !chosen || app.id === chosen)
      for (const app of ended) await disconnect(env, owner, app)
      return go('/settings?done=' + (ended.length === 1 ? ended[0].id : 'apps'))
    }
    if (p === '/revoke-readers') {
      await sql(env, 'DELETE FROM devices WHERE owner=?', owner).run()
      return go('/settings?done=readers')
    }
    if (p === '/approve') {
      const f = await req.formData(), code = String(f.get('code')).trim().toLowerCase()
      if (f.get('confirm') !== 'on') return messagePage(400, 'Tick the box to approve', 'Go back and confirm that the reader is yours.', 'app')
      const result = await sql(env, 'UPDATE devices SET owner=?,code=NULL,expires=? WHERE code=? AND owner IS NULL AND expires>?', owner, now + 90 * day, hash(code), now).run()
      return result.meta.changes ? go('/settings?done=approved') : messagePage(400, 'That code didn’t work', 'It may have expired or been used. Get a new code in the reader and try again.', 'app')
    }
    if (p === '/delete') {
      if ((await req.formData()).get('confirm') !== 'on') return messagePage(400, 'Tick the box to delete', 'Nothing was deleted. Go back and confirm first.', 'app')
      await deleteLibrary(env, owner)
      return go('/', cookie('owner', ''))
    }
    if (p === '/sample-event' && s.sample) {
      await save(env, {owner, mid: token(), at: now, now, kind: 'reel', data: [{title: 'Sample reel: a lakeside walk at sunset', note: 'Weekend idea', link: null, isReel: true}]})
      ctx.waitUntil(flush(env, owner))
      return go('/')
    }
    return messagePage(404, 'Page not found', 'The address may be mistyped, or the page may have moved.', 'app')
  }

  if (p === '/export') return new Response(exportText(await read(env, owner)), {headers: {...plain, 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': 'attachment; filename="saved-reels.md"'}})
  if (p === '/settings') {
    const [sessions, readers] = await env.DB.batch([
      sql(env, 'SELECT token,label,created FROM sessions WHERE owner=? AND expires>? ORDER BY created DESC', owner, now),
      sql(env, 'SELECT count(*) AS n FROM devices WHERE owner=? AND expires>?', owner, now)
    ])
    const notice = {others: 'The other browsers are signed out.', apps: 'Your apps are disconnected.', chatgpt: 'Dot and ChatGPT are disconnected. Remove the plugin in ChatGPT too.', readers: 'All readers are removed.', approved: 'The reader is approved for 90 days.'}[url.searchParams.get('done')]
    return settingsPage({sessions: sessions.results, current: s.token, readers: readers.results[0].n, sample: s.sample, notice, dot: await dot()})
  }
  if (p !== '/') return messagePage(404, 'Page not found', 'The address may be mistyped, or the page may have moved.', 'app')

  // A browser in use stays signed in.
  let renewed
  if (s.expires - now < 60 * day) {
    await sql(env, 'UPDATE sessions SET expires=? WHERE token=?', now + 90 * day, s.token).run()
    renewed = cookie('owner', s.value)
  }
  const term = (url.searchParams.get('q') || '').trim().slice(0, 200)
  const before = /^\d{1,16}$/.test(url.searchParams.get('before') || '') ? Number(url.searchParams.get('before')) : undefined
  const found = term ? {rows: search(await read(env, owner), term).slice(0, 50), next: null} : await recent(env, owner, pageSize, before)
  return libraryPage({...found, term, total: await size(env, owner), first: !before, sample: s.sample, cookie: renewed, dot: await dot()})
}
