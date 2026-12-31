// npm run dev: the whole site on your computer, with this terminal standing in for Instagram.
import {createInterface} from 'node:readline'
import {start} from './harness.mjs'

const port = Number(process.env.PORT || 8787)
const app = await start({port, host: '127.0.0.1'})
await app.mf.ready
console.log(`
Open http://localhost:${port}

This terminal is your pretend Instagram account. Type a message and press Enter:
  sign me in ABCD-EFGH           the line the site shows you
  reel Cedar Ramen | try miso    share a reel, with an optional note after |
  any other text                 a normal message, matched to a reel sent in the last minute
Reviewer sign-in is at /review with reviewer / local-only. Ctrl+C stops it and forgets everything.
`)
const input = createInterface({input: process.stdin, prompt: 'DM> '})
input.prompt()
input.on('line', async line => {
  const reel = /^reel\s+(.+)$/i.exec(line)
  if (line.trim()) {
    const [title, note = ''] = reel ? reel[1].split('|').map(s => s.trim()) : []
    const r = await app.dm('you', reel ? app.reel(title, note) : line)
    console.log(r.ok ? 'Delivered. Refresh the page.' : 'Failed: ' + r.status)
  }
  input.prompt()
})
input.on('close', async () => { await app.mf.dispose(); process.exit(0) })
