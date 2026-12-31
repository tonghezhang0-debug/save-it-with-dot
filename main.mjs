import {plugin} from './oauth.mjs'
import {site} from './site.mjs'
import {webhook} from './webhook.mjs'
import {sweep} from './push.mjs'
import {cleanUp} from './store.mjs'

const pluginPaths = ['/authorize', '/token', '/register', '/mcp', '/revoke']
const report = (where, e) => console.error(JSON.stringify({where, error: e?.name, message: String(e?.message).slice(0, 200)}))

export default {
  async scheduled(_, env) {
    for (const [name, task] of [['deliveries', sweep], ['clean-up', cleanUp]]) try { await task(env) } catch (e) { report(name, e) }
  },
  async fetch(req, env, ctx) {
    const {pathname} = new URL(req.url)
    try {
      if (pathname === '/webhook') return await webhook(req, env, ctx)
      if (pathname === '/.well-known/openai-apps-challenge') return env.OPENAI_DOMAIN_CHALLENGE
        ? new Response(env.OPENAI_DOMAIN_CHALLENGE, {headers: {'Content-Type': 'text/plain', 'Cache-Control': 'no-store'}})
        : new Response('Not found', {status: 404, headers: {'Content-Type': 'text/plain', 'Cache-Control': 'no-store'}})
      if (pathname.startsWith('/.well-known/') || pluginPaths.includes(pathname)) return await plugin(req, env, ctx)
      return await site(req, env, ctx)
    } catch (e) {
      report(pathname, e)
      if (pluginPaths.includes(pathname) && pathname !== '/mcp') return new Response('This connection request is not valid any more. Go back to the app you came from and connect again.', {status: 400, headers: {'Content-Type': 'text/plain', 'Cache-Control': 'no-store'}})
      return new Response('Temporarily unavailable. Try again in a minute.', {status: 503, headers: {'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Retry-After': '60'}})
    }
  }
}
