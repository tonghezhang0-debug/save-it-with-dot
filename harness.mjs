// Runs the real Worker locally with an empty database, made-up secrets and a pretend Instagram.
import {readFileSync, readdirSync} from 'node:fs'
import {createHmac, randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {Miniflare} from 'miniflare'
import {root} from './store.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
export const secrets = {DATA_KEY: '12'.repeat(32), META_SECRET: 'local-only', VERIFY_TOKEN: 'local-only', REVIEW_PASSWORD: 'local-only', IG_ID: 'inbox'}

export async function start({outbound, bindings, ...options} = {}) {
  const source = await build({entryPoints: [here + 'main.mjs'], format: 'esm', bundle: true, write: false, platform: 'neutral', mainFields: ['main'], conditions: ['workerd', 'worker', 'import'], external: ['node:*', 'cloudflare:*']})
  const mf = new Miniflare({
    modules: true, script: source.outputFiles[0].text,
    compatibilityDate: '2026-01-01', compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
    d1Databases: ['DB'], bindings: {...secrets, ...bindings},
    assets: {directory: here + 'public', routerConfig: {has_user_worker: true}},
    outboundService: outbound || (() => new Response('No outside requests locally', {status: 502})),
    ...options
  })
  const db = await mf.getD1Database('DB')
  for (const file of readdirSync(here + 'migrations').sort())
    for (const s of readFileSync(here + 'migrations/' + file, 'utf8').replace(/^--.*$/gm, '').split(/;\s*$/m)) if (s.trim()) await db.prepare(s).run()
  const get = (path, init = {}) => mf.dispatchFetch(root + path, {redirect: 'manual', ...init})
  const post = (path, form = {}, headers = {}) => get(path, {method: 'POST', headers: {origin: root, 'Content-Type': 'application/x-www-form-urlencoded', ...headers}, body: new URLSearchParams(form).toString()})
  // Delivers messages the way Instagram does, signed with the local secret.
  const webhook = (messages, key = secrets.META_SECRET) => {
    const body = JSON.stringify({object: 'instagram', entry: [{messaging: messages}]})
    return get('/webhook', {method: 'POST', headers: {'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(body).digest('hex')}, body})
  }
  const message = (from, m, at = Date.now()) => ({sender: {id: from}, recipient: {id: 'inbox'}, timestamp: at, message: {mid: randomUUID(), ...m}})
  const reel = (title, text, link = 'https://www.instagram.com/reel/Example/') => ({text, attachments: [{type: 'ig_reel', payload: {title, permalink: link}}]})
  return {mf, db, get, post, webhook, message, reel, dm: (from, m, at) => webhook([message(from, typeof m === 'string' ? {text: m} : m, at)])}
}
