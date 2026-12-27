import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  branch,
  parseTrace,
  redactTrace,
  replay,
  Tape,
  isolateWrite,
  InvalidTrace,
} from '@developer-parth/synctape'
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

test('a nine-event booking reduces to a redacted four-event reproduction', async () => {
  const source = await booking()
  const { trace, sourceSteps } = isolateWrite(source, 9)
  assert.deepEqual(sourceSteps, [2, 3, 8, 9])
  assert.equal(trace.events.length, 4)
  const target = replay(trace).frames.at(-1)
  assert.equal(target.status, 'conflict')
  assert.equal(target.before.step, 3)
  assert.equal(target.basedOn, 2)
  assert.equal(target.before.version, 2)
  assert.equal(target.after.version, 3)
  assert.equal(replay(branch(trace, { mode: 'guard', step: 4 })).blocked, 1)
  assert.doesNotMatch(JSON.stringify(trace), /booking|Scheduler|H-32|sourceSteps|Support/)
  assert.equal(source.events.length, 9)
  assert.throws(() => isolateWrite(source, 8), InvalidTrace)
  assert.throws(() => isolateWrite(source, 0), InvalidTrace)
})
test('isolateWrite retains prior applied conflicts and drops no-op, unrelated and later events', async () => {
  const tape = await Tape.create({ name: 'Interleaved' })
  const a = tape.agent('A'),
    b = tape.agent('B')
  await a.read('slot')
  await b.write('other', true, { expected: 0 })
  await b.write('slot', null, { expected: 0 })
  await a.write('slot', 'late', { expected: 0, guard: false })
  await a.write('slot', 'late', { expected: 0 })
  await a.write('slot', 'late', { expected: 0 })
  await b.note('Extra')
  const source = await tape.snapshot()
  const { trace, sourceSteps } = isolateWrite(source, 6)
  assert.deepEqual(sourceSteps, [1, 3, 4, 6])
  const result = replay(trace)
  assert.equal(result.conflicts, 1)
  assert.equal(result.blocked, 1)
  assert.equal(result.frames.at(-1).basedOn, 1)
  assert.equal(result.frames.at(-1).before.version, 2)
  assert.equal(result.frames.at(-1).status, 'blocked')
})
test('a write without a matching read stays unattributed, including on a missing key', async () => {
  const tape = await Tape.create({ name: 'Missing key' })
  await tape.agent('Unobserved').write('resource', false, { expected: 7 })
  const { trace, sourceSteps } = isolateWrite(await tape.snapshot(), 1)
  assert.deepEqual(sourceSteps, [1])
  const frame = replay(trace).frames[0]
  assert.equal(frame.basedOn, undefined)
  assert.equal(frame.before, undefined)
  assert.equal(frame.status, 'blocked')
})
test('CLI repro emits an importable trace for one selected write and fails for other steps', () => {
  const prefix = ['dist/server/cli.js', 'repro', 'examples/restart.json']
  const out = execFileSync(process.execPath, [...prefix, '8'], { encoding: 'utf8' })
  assert.equal(replay(parseTrace(out)).conflicts, 1)
  assert.equal(parseTrace(out).events.length, 4)
  assert.equal(spawnSync(process.execPath, [...prefix, '3']).status, 2)
})
