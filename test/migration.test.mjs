import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'

test('people signed in before the change stay signed in, and running it twice is safe', () => {
  const db = new DatabaseSync(':memory:'), run = file => db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  run('0001_initial.sql')
  db.exec("INSERT INTO accounts VALUES('paired','peer',NULL,5000000),('waiting',NULL,'code',5000000)")
  for (let i = 0; i < 2; i++) {
    run('0001_initial.sql')
    run('0002_sessions_and_deliveries.sql')
  }
  const rows = db.prepare('SELECT token,owner,expires FROM sessions').all()
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].token, rows[0].owner], ['paired', 'paired'])
  assert.ok(rows[0].expires > Date.now() + 89 * 86400000)
  db.close()
})
