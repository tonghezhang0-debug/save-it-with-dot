// Live delivery of new reels as MCP Events: https://developers.openai.com/plugins/build/mcp-events
// Dot receives each one in the chat that subscribed, opens the link and answers the note.
import {Buffer} from 'node:buffer'
import {createHmac, timingSafeEqual} from 'node:crypto'
import {decrypt, encrypt, hash, read, sql, token} from './store.mjs'

const eventName = 'reel.saved'
const eventFields = ['link', 'caption', 'note', 'sharedAt', 'updatedAt']
export const definition = {
  name: eventName,
  description: 'A new Instagram reel was saved to your library. Includes the note available at delivery. Later edits do not trigger events.',
  delivery: ['webhook'],
  inputSchema: {type: 'object', properties: {}, additionalProperties: false},
  payloadSchema: {type: 'object', properties: Object.fromEntries(eventFields.map(f => [f, {type: 'string'}])), required: eventFields, additionalProperties: false}
}

const validSecret = s => typeof s === 'string' && /^whsec_[A-Za-z0-9+/]{32,86}={0,2}$/.test(s) && Buffer.from(s.slice(6), 'base64').length <= 64
const callbacks = ['connectors.api.openai.com', 'chatgpt.com', 'api.openai.com', 'chat.openai.com', 'chatgpt.openai.com']
function checkURL(s) {
  const u = new URL(s)
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.port || !callbacks.includes(u.hostname)) throw Error('callback')
}
async function send(dest, id, event, eventId) {
  checkURL(dest.url)
  const body = JSON.stringify(event), time = String(Math.floor(Date.now() / 1000))
  const secrets = [dest.secret]
  if (dest.old && dest.until > Date.now()) secrets.push(dest.old)
  const signature = secrets.map(k => 'v1,' + createHmac('sha256', Buffer.from(k.slice(6), 'base64')).update(eventId + '.' + time + '.' + body).digest('base64')).join(' ')
  const response = await fetch(dest.url, {
    method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(4800),
    headers: {'Content-Type': 'application/json', 'webhook-id': eventId, 'webhook-timestamp': time, 'webhook-signature': signature, 'X-MCP-Subscription-Id': id}
  })
  if (response.status >= 300 && response.status < 400) throw Error('Callback redirects are forbidden')
  return response
}

const invalid = {error: {code: -32602, message: 'Invalid subscription'}}
const valid = p => p.name === eventName && !Object.keys(p.arguments || {}).length && p.delivery?.mode === 'webhook' && typeof p.delivery.url === 'string'
const subscriptionId = (owner, url) => 'sub_' + hash(JSON.stringify([owner, url, eventName, {}]))

export async function unsubscribe(env, {owner, p}) {
  if (!valid(p)) return invalid
  await sql(env, 'DELETE FROM reel_subs WHERE owner=? AND id=?', owner, subscriptionId(owner, p.delivery.url)).run()
  return {result: {}}
}

export async function subscribe(env, {owner, grant, p, count}) {
  const failed = async (code, message, data) => {
    await count('subscribe: ' + message)
    return {error: {code, message, data}}
  }
  if (!valid(p)) return failed(invalid.error.code, invalid.error.message)
  const d = p.delivery, sub = subscriptionId(owner, d.url)
  if (!validSecret(d.secret) || p.ttlMs != null && (!Number.isSafeInteger(p.ttlMs) || p.ttlMs <= 0)) return failed(-32602, 'Invalid signing key or duration')
  const now = Date.now(), expires = now + Math.min(p.ttlMs ?? 86400000, 7 * 86400000)
  const old = await sql(env, 'SELECT * FROM reel_subs WHERE owner=? AND id=?', owner, sub).first()
  const previous = old && await decrypt(env.DATA_KEY, sub, old.destination)
  const dest = {url: d.url, secret: d.secret}
  if (previous && previous.secret !== d.secret) {
    dest.old = previous.secret
    dest.until = now + 300000
  } else if (previous?.until > now) {
    dest.old = previous.old
    dest.until = previous.until
  }
  let verified = old?.verified || 0
  if (verified < now - 600000 || previous?.secret !== dest.secret || old?.grant_key !== grant) {
    let stage = 'url'
    try {
      checkURL(dest.url)
      stage = 'send'
      const challenge = token()
      const response = await send(dest, sub, {type: 'verification', challenge}, 'verify_' + token())
      stage = 'challenge ' + response.status
      if (!response.ok || !timingSafeEqual(Buffer.from(challenge), Buffer.from((await response.json()).challenge))) throw Error()
      verified = now
    } catch {
      await count(stage)
      return failed(-32015, 'CallbackEndpointError', {reason: 'challenge_failed'})
    }
  }
  await sql(env, 'INSERT INTO reel_subs(id,owner,grant_key,destination,verified,expires,start_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET grant_key=excluded.grant_key,destination=excluded.destination,verified=excluded.verified,expires=excluded.expires',
    sub, owner, grant, await encrypt(env.DATA_KEY, sub, dest), verified, expires, now).run()
  await count('verified')
  return {result: {id: sub, refreshBefore: new Date(expires).toISOString(), cursor: null, truncated: false}}
}

export const queue = (env, owner, item, at, now) => sql(env,
  'INSERT OR IGNORE INTO deliveries(sub,item,at,due) SELECT id,?,?,? FROM reel_subs WHERE owner=? AND expires>? AND start_at<=?', item, at, now, owner, now, at)

const attemptsMax = 9
const minute = 60000
// A few seconds after the first miss, then 5, 10, 20 minutes and so on for about ten hours.
const backoff = attempts => attempts < 2 ? 3000 : Math.min(5 * minute * 2 ** (attempts - 2), 360 * minute)

export async function deliver(env, {sub, item}) {
  const now = Date.now()
  // Claiming moves `due` forward, so two runs cannot send at once and a crash is retried.
  const job = await sql(env, "UPDATE deliveries SET attempts=attempts+1,due=? WHERE sub=? AND item=? AND status='pending' AND due<=? RETURNING attempts,at", now + minute, sub, item, now).first()
  if (!job) return
  const finish = (status, due = now) => sql(env, 'UPDATE deliveries SET status=?,due=? WHERE sub=? AND item=?', status, due, sub, item).run()
  const s = await sql(env, 'SELECT s.owner,s.destination FROM reel_subs s JOIN oauth_store o ON o.k=s.grant_key WHERE s.id=? AND s.expires>? AND (o.expires IS NULL OR o.expires>?)', sub, now, now).first()
  if (!s) return finish('failed')
  const reel = (await read(env, s.owner, job.at)).find(r => r.key === item)
  if (!reel) return finish('unsent')
  const eventId = 'evt_' + hash(sub + item)
  const event = {
    eventId, name: eventName, timestamp: reel.sharedAt, cursor: null,
    data: {link: reel.link || '', caption: reel.title, note: reel.note, sharedAt: reel.sharedAt, updatedAt: reel.updatedAt}
  }
  let status = 0
  try { status = (await send(await decrypt(env.DATA_KEY, sub, s.destination), sub, event, eventId)).status } catch {}
  await sql(env, 'UPDATE reel_subs SET last_status=?,last_attempt=?,expires=CASE WHEN ?=410 THEN 0 ELSE expires END WHERE id=?', status, Date.now(), status, sub).run()
  if (status >= 200 && status < 300) return finish('sent')
  if ([410, 413].includes(status) || job.attempts >= attemptsMax) return finish('failed')
  return finish('pending', Date.now() + backoff(job.attempts))
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
// Runs after the webhook has answered. The short wait lets a separately sent note arrive.
export async function flush(env, owner, wait = delay) {
  for (const ms of [2200, 4000]) {
    const pending = () => sql(env, "SELECT d.sub,d.item FROM deliveries d JOIN reel_subs s ON s.id=d.sub WHERE s.owner=? AND d.status='pending' LIMIT 20", owner).all()
    if (!(await pending()).results.length) return
    await wait(ms)
    await Promise.all((await pending()).results.map(job => deliver(env, job)))
  }
}
export async function sweep(env) {
  const {results} = await sql(env, "SELECT sub,item FROM deliveries WHERE status='pending' AND due<=? ORDER BY due LIMIT 25", Date.now()).all()
  for (let i = 0; i < results.length; i += 5) await Promise.all(results.slice(i, i + 5).map(job => deliver(env, job)))
}
