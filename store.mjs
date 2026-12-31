import {Buffer} from 'node:buffer'
import {createHash, createHmac, randomBytes} from 'node:crypto'
import {withNotes} from './shares.mjs'

export const root = 'https://save-it-with-dot.tonghezhang0.workers.dev'
export const day = 86400000
export const token = () => randomBytes(32).toString('hex')
export const hash = s => createHash('sha256').update(s).digest('hex')
export const sql = (env, s, ...args) => env.DB.prepare(s).bind(...args)
export const peerId = (env, id) => createHmac('sha256', Buffer.from(env.DATA_KEY, 'hex')).update('peer:' + id).digest('hex')

const keys = new Map()
function aesKey(key) {
  if (!keys.has(key)) keys.set(key, crypto.subtle.importKey('raw', Buffer.from(key, 'hex'), 'AES-GCM', false, ['encrypt', 'decrypt']))
  return keys.get(key)
}
export async function encrypt(key, aad, data) {
  const iv = randomBytes(12)
  const sealed = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: Buffer.from(aad)}, await aesKey(key), Buffer.from(JSON.stringify(data)))
  return Buffer.concat([iv, Buffer.from(sealed)]).toString('base64')
}
export async function decrypt(key, aad, data) {
  const b = Buffer.from(data, 'base64')
  const plain = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: Buffer.from(aad)}, await aesKey(key), b.subarray(12))
  return JSON.parse(Buffer.from(plain).toString())
}

// Everything shared at or after `since`, newest first. Reads one extra minute so a note
// is matched against the same neighbouring reels as it would be in a full read.
export async function read(env, owner, since = 0) {
  const {results} = await sql(env, "SELECT mid,at,created,kind,payload FROM events WHERE owner=? AND at>=? AND kind!='deleted' ORDER BY at DESC", owner, since - 60000).all()
  const rows = [], notes = []
  const opened = await Promise.all(results.map(r => decrypt(env.DATA_KEY, owner + r.mid, r.payload)))
  results.forEach((r, k) => r.kind === 'note' ? notes.push({...r, ...opened[k]}) : rows.push({...r, data: opened[k]}))
  return withNotes(rows, notes).filter(r => r.at >= since).flatMap(r => r.data.map((i, k) => ({
    key: r.mid + '.' + k,
    sharedAt: new Date(r.at).toISOString(),
    updatedAt: new Date(r.updated || r.created).toISOString(),
    title: i.title, note: i.note, link: i.link
  })))
}

export const size = async (env, owner) => (await sql(env, "SELECT count(*) AS n FROM events WHERE owner=? AND kind='reel'", owner).first()).n

// One page of the library. `next` is the time to pass as `before` for the following page.
export async function recent(env, owner, limit, before = 8.64e15) {
  const {results} = await sql(env, "SELECT at FROM events WHERE owner=? AND kind='reel' AND at<? ORDER BY at DESC LIMIT ?", owner, before, limit + 1).all()
  if (!results.length) return {rows: [], next: null}
  const edge = results[Math.min(limit, results.length) - 1].at
  const rows = (await read(env, owner, edge)).filter(i => Date.parse(i.sharedAt) < before)
  const more = results.length > limit && (results[limit].at < edge || !!await sql(env, "SELECT 1 FROM events WHERE owner=? AND kind='reel' AND at<?", owner, edge).first())
  return {rows, next: more ? edge : null}
}

export const cookieValue = (req, name) => req.headers.get('cookie')?.split(/;\s*/).find(s => s.startsWith('__Host-' + name + '='))?.slice(name.length + 8)
export const cookie = (name, value) => `__Host-${name}=${value}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${value ? 7776000 : 0}`

// The browser asking. `owner` is null until its sign-in code arrives by DM.
export async function session(env, req) {
  const value = cookieValue(req, 'owner')
  if (!/^[0-9a-f]{64}$/.test(value || '')) return null
  const s = await sql(env, 'SELECT s.token,s.owner,s.created,s.expires,a.peer FROM sessions s LEFT JOIN accounts a ON a.owner=s.owner WHERE s.token=? AND s.expires>?', hash(value), Date.now()).first()
  return s && {...s, value, sample: !!s.peer?.startsWith('sample:')}
}

const under = prefix => [prefix + ':', prefix + ';']
// Live connections of one app. The callback address says which app a grant belongs to.
async function grants(env, owner, app) {
  const {results} = await sql(env, "SELECT k,json_extract(v,'$.redirectUri') AS uri FROM oauth_store WHERE k>=? AND k<? AND (expires IS NULL OR expires>?)", ...under('grant:' + owner), Date.now()).all()
  return results.filter(r => app.callback(r.uri)).map(r => r.k)
}
export const connected = async (env, owner, app) => (await grants(env, owner, app)).length > 0
// Removing a grant also removes its live delivery, through the foreign key.
export async function disconnect(env, owner, app) {
  const found = await grants(env, owner, app)
  if (found.length) await env.DB.batch(found.flatMap(k => [
    sql(env, 'DELETE FROM oauth_store WHERE k=?', k),
    sql(env, 'DELETE FROM oauth_store WHERE k>=? AND k<?', ...under(k.replace('grant:', 'token:')))
  ]))
}
// Every app, including one that is no longer allowed.
const disconnectAll = (env, owner) => ['grant:', 'token:'].map(kind => sql(env, 'DELETE FROM oauth_store WHERE k>=? AND k<?', ...under(kind + owner)))
export const signOutEverywhere = (env, owner) => env.DB.batch([
  sql(env, 'DELETE FROM sessions WHERE owner=?', owner),
  sql(env, 'DELETE FROM devices WHERE owner=?', owner),
  ...disconnectAll(env, owner)
])
export const deleteLibrary = (env, owner) => env.DB.batch([...disconnectAll(env, owner), sql(env, 'DELETE FROM accounts WHERE owner=?', owner)])

export async function cleanUp(env) {
  const now = Date.now()
  for (const [statement, before] of [
    ['DELETE FROM sessions WHERE expires<?', now],
    ['DELETE FROM devices WHERE expires<?', now],
    ['DELETE FROM oauth_store WHERE expires<?', now],
    ['DELETE FROM accounts WHERE peer IS NULL AND expires<?', now],
    ["DELETE FROM accounts WHERE peer LIKE 'sample:%' AND expires<?", now - 60 * day],
    ['DELETE FROM reel_subs WHERE expires<?', now - 7 * day],
    ["DELETE FROM deliveries WHERE status!='pending' AND due<?", now - 7 * day]
  ]) await sql(env, statement, before).run()
}
