import {Buffer} from 'node:buffer'
import {createHmac} from 'node:crypto'

// No 0, 1, I, L or O: people read this off one screen and type it on another.
const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

// Derived from the browser's own secret, so the page can show it again without storing it.
export function signInCode(key, token) {
  const bytes = createHmac('sha256', Buffer.from(key, 'hex')).update('sign-in:' + token).digest()
  const code = Array.from(bytes.subarray(0, 8), b => letters[b % letters.length]).join('')
  return code.slice(0, 4) + '-' + code.slice(4)
}

// The words matter: whoever sends this line can see what it does.
export function codeFrom(text) {
  const m = /^\s*sign me in[\s:]+([a-z0-9]{4})[\s\-\u2010-\u2015]*([a-z0-9]{4})[\s.!]*$/i.exec(text || '')
  return m && (m[1] + '-' + m[2]).toUpperCase()
}

export const isSignOut = text => /^\s*sign out everywhere[\s.!]*$/i.test(text || '')

const instagram = /https:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:reels?|p|share\/reel)\/[\w-]+\/?/i
const noteFrom = text => String(text || '').replace(/https:\/\/(?:www\.)?instagram\.com\/\S+/gi, '').trim().slice(0, 4000)

export function extract(m) {
  const out = []
  for (const a of m.attachments || []) {
    if (!['ig_reel', 'ig_post', 'share', 'reel'].includes(a.type)) continue
    const p = a.payload || {}
    const id = String(p.reel_video_id || p.video_id || p.id || '')
    let link = [p.permalink, p.url, m.text].map(x => String(x || '').match(instagram)?.[0]).find(Boolean)
    if (!link && /^\d{10,25}$/.test(id) && a.type === 'ig_reel') {
      let n = BigInt(id), code = ''
      while (n) {
        code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[Number(n % 64n)] + code
        n /= 64n
      }
      link = 'https://www.instagram.com/reel/' + code + '/'
    }
    const isReel = ['ig_reel', 'reel'].includes(a.type) || /\/reels?\//i.test(link || '')
    out.push({title: String(p.title || p.name || '').slice(0, 3500), link: link || null, id, isReel, note: noteFrom(m.text)})
  }
  if (!out.length && instagram.test(m.text || '')) return extract({...m, attachments: [{type: 'share'}]})
  return out
}

export function followup(m) {
  const text = String(m.text || '').trim()
  if (!text || m.attachments?.length || codeFrom(text) || /^connect [0-9a-f]{24}$/i.test(text)) return null
  return {text: text.slice(0, 4000), reply: m.reply_to?.mid || null}
}

// Resolve in message time, not arrival order. Call with a single owner's events.
export function withNotes(rows, notes) {
  for (const n of notes.sort((a, b) => a.at - b.at)) {
    const candidates = rows.filter(r => n.reply ? r.mid === n.reply : n.at >= r.at && n.at - r.at <= 60000)
    if (candidates.length !== 1) continue
    const r = candidates[0]
    for (const item of r.data) {
      if (item.note === n.text) continue
      item.note = [item.note, n.text].filter(Boolean).join('\n')
    }
    r.updated = Math.max(r.updated || r.created, n.created)
  }
  return rows
}
