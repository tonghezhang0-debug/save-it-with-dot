// Keyword ranking over a decrypted library. Captions and notes are encrypted at rest,
// so the database cannot search them itself.
const skip = new Set('a an and are about at did do for from had have i in is it its me my of on one or reel reels save saved some that the this to video was what when where which who with you your'.split(' '))
const fold = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
const words = s => fold(s).match(/[\p{L}\p{N}]+/gu) || []

function match(term, field) {
  if (field.words.has(term)) return 1
  // walking finds walk, baking finds bake and running finds run, but not every word that starts the same.
  if (/^[a-z]{3,}ing$/.test(term)) {
    const base = term.slice(0, -3)
    if (field.words.has(base) || field.words.has(base + 'e')) return .8
    if (base.length >= 4 && /([bdgmnprt])\1$/.test(base) && field.words.has(base.slice(0, -1))) return .8
  }
  for (const w of field.words) {
    if (term.length > 2 && w.startsWith(term)) return .8
    if (w.length > 3 && term.length - w.length <= 2 && term.startsWith(w)) return .8
  }
  // Scripts written without spaces arrive as one long word.
  return (term.length > 3 || /[^\u0000-\u024f]/.test(term)) && field.text.includes(term) ? .5 : 0
}

export function search(rows, query) {
  const all = [...new Set(words(query))]
  const terms = all.filter(t => !skip.has(t))
  const use = terms.length ? terms : all
  if (!use.length) return []
  const field = s => ({text: fold(s), words: new Set(words(s))})
  const docs = rows.map(row => {
    const caption = field(row.title), note = field(row.note)
    // What someone wrote themselves is the better clue.
    return {row, hits: use.map(t => Math.max(match(t, caption), 1.3 * match(t, note)))}
  })
  const rarity = use.map((_, k) => Math.log(1 + rows.length / (docs.filter(d => d.hits[k]).length || 1)))
  const scored = docs.map(d => ({row: d.row, score: d.hits.reduce((sum, h, k) => sum + h * rarity[k], 0)})).filter(d => d.score > 0)
  const best = Math.max(0, ...scored.map(d => d.score))
  return scored.filter(d => d.score >= best * .35)
    .sort((a, b) => b.score - a.score || (a.row.sharedAt < b.row.sharedAt ? 1 : -1))
    .map(d => d.row)
}
