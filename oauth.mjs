import {OAuthProvider} from '@cloudflare/workers-oauth-provider'
import {appFor} from './apps.mjs'
import {hash, root, session, sql} from './store.mjs'
import {rpc} from './mcp.mjs'
import {consentPage, linkFirstPage, messagePage} from './views.mjs'

// Records of an app that is no longer allowed stay in the database, but the OAuth library cannot see
// them. Its tokens, refreshes and codes then fail like ones that never existed.
async function usable(env, k, v) {
  const [kind, owner, grant] = k.split(':')
  if (kind === 'token') {
    const parent = await sql(env, 'SELECT v FROM oauth_store WHERE k=?', `grant:${owner}:${grant}`).first()
    return !!parent && !!appFor(JSON.parse(parent.v).redirectUri)
  }
  if (kind === 'grant') return !!appFor(JSON.parse(v).redirectUri)
  if (kind === 'client') return JSON.parse(v).redirectUris.every(appFor)
  return true
}

// Storage interface used by the Workers OAuth library. D1 keeps grant revocations
// and their dependent subscriptions together in the same database.
export function storage(env) {
  return {
    async get(k, options) {
      const row = await sql(env, 'SELECT v FROM oauth_store WHERE k=? AND (expires IS NULL OR expires>?)', k, Date.now()).first()
      if (!row || !await usable(env, k, row.v)) return null
      return (options?.type || options) === 'json' ? JSON.parse(row.v) : row.v
    },
    async put(k, v, o = {}) {
      if (typeof v !== 'string') throw Error('Unsupported OAuth object')
      const exp = o.expirationTtl ? Date.now() + o.expirationTtl * 1000 : o.expiration ? o.expiration * 1000 : null
      await sql(env, 'INSERT INTO oauth_store VALUES(?,?,?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v,meta=excluded.meta,expires=excluded.expires', k, v, JSON.stringify(o.metadata ?? null), exp).run()
    },
    async delete(k) { await sql(env, 'DELETE FROM oauth_store WHERE k=?', k).run() },
    async list({prefix = '', cursor = '', limit = 1000} = {}) {
      const {results} = await sql(env, 'SELECT k,meta,expires FROM oauth_store WHERE k>? AND substr(k,1,length(?))=? AND (expires IS NULL OR expires>?) ORDER BY k LIMIT ?', cursor, prefix, prefix, Date.now(), limit + 1).all()
      const keys = results.slice(0, limit).map(r => ({name: r.k, metadata: JSON.parse(r.meta) ?? undefined, expiration: r.expires ? Math.floor(r.expires / 1000) : undefined}))
      return {keys, list_complete: results.length <= limit, cursor: results.length > limit ? keys.at(-1).name : undefined}
    }
  }
}

async function consent(req, env) {
  const url = new URL(req.url)
  if (url.pathname !== '/authorize') return new Response(null, {status: 404})
  const api = env.OAUTH_PROVIDER
  const s = await session(env, req)
  if (req.method === 'GET') {
    const a = await api.parseAuthRequest(req)
    const app = appFor(a.redirectUri)
    if (!app || !a.codeChallenge || a.codeChallengeMethod !== 'S256')
      return messagePage(400, 'Start from ChatGPT', 'This page only finishes a connection that was started in ChatGPT.')
    if (!s?.owner) return linkFirstPage(app, url.pathname + url.search, !!env.REVIEW_PASSWORD)
    const tx = await api.beginConsent(a)
    const res = consentPage({app, handle: tx.handle, offline: a.scope.includes('offline_access')})
    // Keep our stricter content policy, which already refuses framing.
    for (const [k, v] of tx.headers) if (k.toLowerCase() !== 'content-security-policy') res.headers.set(k, v)
    return res
  }
  if (req.method !== 'POST' || req.headers.get('origin') !== root || !s?.owner) return new Response(null, {status: 403})
  const f = await req.clone().formData(), handle = f.get('handle')
  if (f.get('decision') !== 'approve') return new Response(null, {status: 302, headers: (await api.denyConsent(req, handle)).headers})
  const ok = await api.approveConsent(req, handle, {scope: f.getAll('scope')})
  if (!appFor(ok.request.redirectUri)) return new Response(null, {status: 403})
  const {redirectTo} = await api.completeAuthorization({request: ok.request, userId: s.owner, props: {owner: s.owner}, metadata: {}, scope: ok.request.scope})
  ok.headers.set('Location', redirectTo)
  return new Response(null, {status: 302, headers: ok.headers})
}

const provider = new OAuthProvider({
  apiRoute: '/mcp', apiHandler: {fetch: rpc}, defaultHandler: {fetch: consent},
  authorizeEndpoint: '/authorize', tokenEndpoint: '/token', clientRegistrationEndpoint: '/register',
  resourceMetadata: {resource: root + '/mcp'}, scopesSupported: ['reels.read', 'offline_access'], requiredScopes: ['reels.read'],
  allowTokenExchangeGrant: false, allowPlainPKCE: false,
  // ChatGPT shares one client between everyone and needs it again to refresh, so clients must not expire.
  clientRegistrationTTL: undefined,
  refreshTokenTTL: 31536000
})

export async function plugin(req, env, ctx) {
  const url = new URL(req.url)
  if (url.origin !== root) return new Response(null, {status: 404})
  if (req.method === 'POST' && url.pathname === '/register') {
    if (env.PAIR_LIMIT && !(await env.PAIR_LIMIT.limit({key: hash(req.headers.get('CF-Connecting-IP') || 'local')})).success) return new Response(null, {status: 429})
    const c = await req.clone().json()
    if (!c.redirect_uris?.length || !c.redirect_uris.every(appFor)) return Response.json({error: 'invalid_redirect_uri', error_description: 'That callback address is not allowed.'}, {status: 400})
  }
  return provider.fetch(req, {...env, OAUTH_KV: storage(env)}, ctx)
}
