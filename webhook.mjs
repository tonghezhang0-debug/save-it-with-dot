import {Buffer} from 'node:buffer'
import {createHmac, timingSafeEqual} from 'node:crypto'
import {codeFrom, extract, followup, isSignOut} from './shares.mjs'
import {day, encrypt, hash, peerId, signOutEverywhere, sql} from './store.mjs'
import {flush, queue} from './push.mjs'

// Opens the library that belongs to this Instagram account in the browser showing the code,
// creating the library the first time.
async function signIn(env, peer, code, at, now) {
  const pairing = hash(code)
  const waiting = await sql(env, 'SELECT token FROM sessions WHERE pairing=? AND owner IS NULL AND expires>? AND expires<=?', pairing, now, at + 610000).first()
  if (!waiting) return
  await env.DB.batch([
    sql(env, 'INSERT OR IGNORE INTO accounts(owner,peer,expires) SELECT token,?,expires FROM sessions WHERE token=? AND pairing=?', peer, waiting.token, pairing),
    sql(env, 'UPDATE sessions SET owner=(SELECT owner FROM accounts WHERE peer=?),pairing=NULL,created=?,expires=? WHERE token=? AND pairing=?', peer, now, now + 90 * day, waiting.token, pairing)
  ])
}

// The reel and its pending deliveries are one transaction: Instagram retries a failed
// webhook, and a retry must never find the reel saved but its delivery missing.
export async function save(env, {owner, mid, at, now, kind, data}) {
  const reels = kind === 'reel' ? data.flatMap((item, k) => item.isReel ? [mid + '.' + k] : []) : []
  const payload = kind === 'deleted' ? '' : await encrypt(env.DATA_KEY, owner + mid, data)
  const [saved] = await env.DB.batch([
    sql(env, "INSERT INTO events VALUES(?,?,?,?,?,?) ON CONFLICT(owner,mid) DO UPDATE SET kind='deleted',payload='' WHERE excluded.kind='deleted'", owner, mid, at, now, kind, payload),
    ...reels.map(item => queue(env, owner, item, at, now))
  ])
  return reels.length > 0 && saved.meta.changes > 0
}

export async function webhook(req, env, ctx) {
  const reply = (status, body = null) => new Response(body, {status, headers: {'Cache-Control': 'no-store', 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff'}})
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams
    if (!env.VERIFY_TOKEN || q.get('hub.mode') !== 'subscribe' || q.get('hub.verify_token') !== env.VERIFY_TOKEN) return reply(403)
    return reply(200, q.get('hub.challenge'))
  }
  if (req.method !== 'POST') return reply(405)
  if (!env.META_SECRET || !env.DATA_KEY) return reply(503)
  const signature = req.headers.get('x-hub-signature-256') || ''
  if (!/^sha256=[0-9a-f]{64}$/.test(signature)) return reply(403)
  if (Number(req.headers.get('content-length')) > 1048576) return reply(413)
  const raw = Buffer.from(await req.arrayBuffer())
  if (raw.length > 1048576) return reply(413)
  if (!timingSafeEqual(Buffer.from(signature.slice(7), 'hex'), createHmac('sha256', env.META_SECRET).update(raw).digest())) return reply(403)

  const now = Date.now(), changed = new Set()
  const payload = JSON.parse(raw)
  if (payload.object === 'instagram') for (const entry of payload.entry || []) for (const x of entry.messaging || []) {
    const m = x.message, id = x.sender?.id, at = Number(x.timestamp) || now
    if (!id || id === env.IG_ID || x.recipient?.id !== env.IG_ID || !m?.mid || m.is_echo) continue
    const peer = peerId(env, id), code = codeFrom(m.text)
    if (code) {
      await signIn(env, peer, code, at, now)
      continue
    }
    const account = await sql(env, 'SELECT owner,expires FROM accounts WHERE peer=?', peer).first()
    if (!account || at < account.expires - 610000) continue
    const {owner} = account
    if (isSignOut(m.text)) {
      await signOutEverywhere(env, owner)
      continue
    }
    const items = extract(m), note = followup(m)
    if (!m.is_deleted && !items.length && !note) continue
    if (note?.reply) note.reply = hash(note.reply)
    const kind = m.is_deleted ? 'deleted' : items.length ? 'reel' : 'note'
    if (await save(env, {owner, mid: hash(m.mid), at, now, kind, data: items.length ? items : note})) changed.add(owner)
  }
  for (const owner of changed) ctx.waitUntil(flush(env, owner))
  return reply(200, 'ok')
}
