import test from 'node:test'
import assert from 'node:assert/strict'
import {codeFrom, extract, followup, isSignOut, signInCode, withNotes} from '../shares.mjs'
import {search} from '../search.mjs'

test('sign-in lines survive phone keyboards, and nothing else counts as one', () => {
  const code = signInCode('12'.repeat(32), 'a'.repeat(64))
  assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/)
  assert.equal(signInCode('12'.repeat(32), 'a'.repeat(64)), code)
  assert.notEqual(signInCode('12'.repeat(32), 'b'.repeat(64)), code)
  for (const line of ['sign me in ' + code, ' Sign me in ' + code.toLowerCase() + '. ', 'Sign me in ' + code.replace('-', ''), 'sign me in ' + code.replace('-', '–'), 'sign me in ' + code.replace('-', ' ')]) assert.equal(codeFrom(line), code, line)
  for (const line of [code, 'connect ' + code, 'please sign me in ' + code, 'sign me in', 'sign me in ' + code + ' thanks', undefined]) assert.equal(codeFrom(line), null)
  assert.ok(isSignOut('Sign out everywhere'))
  assert.ok(!isSignOut('how do I sign out everywhere'))
})

test('links drop tracking and temporary addresses', () => {
  const [item] = extract({text: 'try this https://www.instagram.com/reel/ABC/?igsh=secret'})
  assert.deepEqual([item.link, item.note, item.isReel], ['https://www.instagram.com/reel/ABC/', 'try this', true])
  assert.equal(extract({attachments: [{type: 'ig_reel', payload: {url: 'https://cdn.example.com/?token=private'}}]})[0].link, null)
  assert.equal(extract({attachments: [{type: 'ig_post', payload: {url: 'https://www.instagram.com/p/abc/'}}]})[0].isReel, false)
  assert.deepEqual(extract({text: 'hello'}), [])
})

test('ordinary notes are kept, sign-in lines are not', () => {
  assert.equal(followup({text: 'Connect me with this chef'}).text, 'Connect me with this chef')
  assert.equal(followup({text: 'sign me in ABCD-EFGH'}), null)
  assert.equal(followup({text: 'connect ' + 'a'.repeat(24)}), null)
})

test('notes attach by reply, or by time when only one reel fits', () => {
  const rows = () => [{mid: '1', at: 0, created: 0, data: [{note: 'Tokyo'}]}, {mid: '2', at: 30000, created: 0, data: [{note: ''}]}]
  const notes = list => withNotes(rows(), list).map(r => r.data[0].note)
  assert.deepEqual(notes([{at: 1000, created: 1, text: '8 pm'}]), ['Tokyo\n8 pm', ''])
  assert.deepEqual(notes([{at: 40000, created: 1, text: 'which?'}]), ['Tokyo', ''])
  assert.deepEqual(notes([{at: 9e6, created: 1, text: 'book it', reply: '2'}]), ['Tokyo', 'book it'])
})

test('search ranks distinctive words, reads notes, folds accents and other scripts', () => {
  const row = (title, note = '', n = 1) => ({title, note, sharedAt: '2026-01-0' + n})
  const rows = [row('Cedar Ramen, handmade noodles', 'try the miso bowl'), row('The best café in Kraków'), row('A walk by the lake', 'for the weekend'), row('Сирники зі сметаною'), row('東京の美味しいラーメン屋さん'), row('The other thing')]
  const find = q => search(rows, q).map(r => r.title)
  assert.equal(find('what was the ramen spot I saved?')[0], 'Cedar Ramen, handmade noodles')
  assert.equal(find('noodle')[0], 'Cedar Ramen, handmade noodles')
  assert.equal(find('MISO')[0], 'Cedar Ramen, handmade noodles')
  assert.deepEqual(find('cafe krakow'), ['The best café in Kraków'])
  assert.deepEqual(find('weekend'), ['A walk by the lake'])
  assert.deepEqual(find('сирники'), ['Сирники зі сметаною'])
  assert.deepEqual(find('ラーメン'), ['東京の美味しいラーメン屋さん'])
  assert.deepEqual(find('telescope'), [])
  assert.deepEqual(find('?!'), [])
  for (const q of ['walking', 'WALKING', 'walked', 'walks', 'Which of my saved reels is about walking?']) assert.deepEqual(find(q), ['A walk by the lake'], q)
  assert.deepEqual(find('walkingstick'), [])
  const other = [row('Bake bread at home'), row('Run by the river')]
  assert.deepEqual([search(other, 'baking'), search(other, 'running')].map(found => found.map(r => r.title)), [['Bake bread at home'], ['Run by the river']])
})
