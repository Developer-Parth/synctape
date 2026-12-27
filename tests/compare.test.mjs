import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { branch, compareRuns, parseTrace, InvalidTrace } from '@developer-parth/synctape'

const sample = (name) =>
  parseTrace(readFileSync(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'))
const original = sample('restart')
const guarded = sample('restart-guarded')

test('an independent MongoDB run differs at the unsafe write and matches its guarded simulation', () => {
  const d = compareRuns(original, guarded)
  assert.equal(d.firstDifference, 8)
  assert.deepEqual(d.left, { events: 8, conflicts: 1, blocked: 0 })
  assert.deepEqual(d.right, { events: 8, conflicts: 0, blocked: 1 })
  assert.equal(d.changes[0].before.value.status, 'confirmed')
  assert.equal(d.changes[0].after.value.status, 'cancelled')
  const predicted = branch(original, { mode: 'guard', step: 8 })
  const match = compareRuns(predicted, guarded)
  assert.equal(match.firstDifference, null)
  assert.deepEqual(match.changes, [])
})

test('object order and offsets are ignored, user timestamps and array order matter', () => {
  const x = structuredClone(original)
  x.events[0].value = { at: 1, fields: [1, 2], more: { a: 1, b: null } }
  const y = structuredClone(x)
  y.events[0].value = { more: { b: null, a: 1 }, fields: [1, 2], at: 1 }
  y.events.forEach((e) => (e.at += 9))
  y.events[0].skip = false
  assert.equal(compareRuns(x, y).firstDifference, null)
  y.events[0].value.at = 2
  assert.equal(compareRuns(x, y).firstDifference, 1)
  y.events[0].value.at = 1
  y.events[0].value.fields.reverse()
  assert.equal(compareRuns(x, y).firstDifference, 1)
  assert.deepEqual(compareRuns(x, y).changes, [])
})
test('added or removed null keys are distinct from absence, and writer changes count as revisions', () => {
  const x = structuredClone(original)
  const y = structuredClone(x)
  y.events.push({ ...y.events[0], at: 500, key: 'feedback', value: null })
  assert.equal(compareRuns(x, y).changes[0].kind, 'added')
  assert.equal(compareRuns(y, x).changes[0].kind, 'removed')
  assert.equal(compareRuns(x, y).firstDifference, 9)
  y.events.pop()
  y.events.at(-1).agent = 'Different worker'
  assert.equal(compareRuns(x, y).changes[0].kind, 'revised')
  y.events[0].at = -1
  assert.throws(() => compareRuns(x, y), InvalidTrace)
})
test('CLI diff reports differences without leaking recorded data', () => {
  const diff = (file) =>
    spawnSync(process.execPath, ['dist/server/cli.js', 'diff', 'examples/restart.json', file], {
      encoding: 'utf8',
    })
  assert.equal(diff('examples/restart.json').status, 0)
  const changed = diff('examples/restart-guarded.json')
  assert.equal(changed.status, 1)
  assert.equal(JSON.parse(changed.stdout).firstDifference, 8)
  assert.doesNotMatch(changed.stdout, /booking|Scheduler|confirmed|cancelled/)
  assert.equal(diff('package.json').status, 2)
})
