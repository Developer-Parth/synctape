import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { branch, parseTrace, redactTrace, replay, Tape } from '@developer-parth/synctape'
import { booking } from '../dist/sdk/scenarios.js'

const signature = (t) =>
  replay(t).frames.map((f) => [
    f.status,
    f.basedOn,
    f.before?.step,
    f.before?.version,
    f.after?.step,
    f.after?.version,
  ])

test('redaction strips caller metadata, labels and every payload without changing the source', async () => {
  const tape = await Tape.create({ name: 'Test-private', id: 'source-private' })
  const one = tape.agent('A-private')
  const two = tape.agent('B-private')
  await one.write('secret-private', { name: 'name-private' }, { expected: 0 })
  await one.tool('Fetch-private', { token: 'secret-private' }, [{ token: 'other-private' }])
  await two.read('secret-private')
  await one.note('Notes-private', { value: 'data-private' })
  await two.checkpoint('Save-private', { next: 'step-private' })
  await one.write('secret-private', 15, { expected: 1 })
  await two.write('secret-private', 2, { expected: 1, guard: false })
  await one.write('another-private', true, { expected: 0 })
  const source = branch(await tape.snapshot(), { mode: 'resume', step: 8, name: 'Branch-private' })
  const original = JSON.stringify(source)
  const out = redactTrace(source)
  assert.equal(JSON.stringify(source), original)
  assert.ok(!JSON.stringify(out).includes('private'))
  assert.equal(out.origin, undefined)
  assert.notEqual(out.id, source.id)
  assert.equal(out.startedAt, '1970-01-01T00:00:00.000Z')
  assert.deepEqual(
    out.events.map((e) => e.at),
    [0, 250, 500, 750, 1000, 1250, 1500, 1750]
  )
  assert.deepEqual([...replay(out).memory.keys()], ['key-1', 'key-2'])
  assert.deepEqual(signature(out), signature(source))
  assert.equal(out.events[0].value, null)
  assert.equal(out.events[1].input, null)
  assert.equal(out.events[1].output, null)
  assert.equal(out.events[3].data, null)
  assert.equal(out.events[4].data, null)
})
test('redaction preserves blocked attempts, skipped writes and read dependencies', async () => {
  const trace = await booking()
  for (const recording of [
    trace,
    branch(trace, { mode: 'skip', step: 8 }),
    branch(trace, { mode: 'guard', step: 9 }),
  ]) {
    const copy = redactTrace(recording)
    assert.deepEqual(signature(recording), signature(copy))
    assert.notEqual(copy.id, redactTrace(recording).id)
  }
})
test('CLI redact prints only the redacted recording and suppresses private filenames on error', () => {
  const args = ['dist/server/cli.js', 'redact']
  const raw = execFileSync(process.execPath, [...args, 'examples/booking.json'], { encoding: 'utf8' })
  assert.doesNotMatch(raw, /Support|Scheduler|booking|H-32|pending|Friday/)
  assert.equal(replay(parseTrace(raw)).conflicts, 1)
  const invalid = spawnSync(process.execPath, [...args, 'private-missing.trace.json'], { encoding: 'utf8' })
  assert.equal(invalid.status, 2)
  assert.doesNotMatch(invalid.stderr + invalid.stdout, /private-missing/)
})
