import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  Tape,
  branch,
  replay,
  parseTrace,
  validateTrace,
  InvalidTrace,
  MemoryStore,
  RevisionConflict,
  RunNotFound,
} from '@developer-parth/synctape'
import { FileStore } from '@developer-parth/synctape/server'
import { MongoStore } from '@developer-parth/synctape/mongo'
import { MongoClient } from 'mongodb'
import { booking, recovery, support } from '../dist/sdk/scenarios.js'
const fixture = await booking()
const finalStatus = (trace) => replay(trace).memory.get('booking/1042').value.status

test('the example JSON is a faithful copy of the SDK recording shown in the walkthrough', () => {
  const example = parseTrace(readFileSync(new URL('../examples/booking.json', import.meta.url), 'utf8'))
  assert.deepEqual(example, fixture)
})

test('the bundled restart actually follows a checkpoint and reproduces the stale version', () => {
  const recording = parseTrace(readFileSync(new URL('../examples/restart.json', import.meta.url), 'utf8'))
  const { frames, conflicts } = replay(recording)
  assert.equal(frames[2].event.kind, 'checkpoint')
  assert.equal(frames[2].event.data.expected, 1)
  assert.equal(frames[3].event.data.exitCode, 23)
  assert.equal(frames[5].after.value.status, 'cancelled')
  assert.equal(frames[7].basedOn, 2)
  assert.equal(conflicts, 1)
  assert.equal(finalStatus(branch(recording, { mode: 'guard', step: 0 })), 'cancelled')
})

test('unsafe schedule preserves causality, values and read provenance', () => {
  const result = replay(fixture)
  assert.equal(result.conflicts, 1)
  assert.equal(result.frames[8].basedOn, 3)
  assert.equal(result.frames[8].before.step, 8)
  assert.equal(result.frames[8].after.version, 3)
  assert.equal(result.memory.get('booking/1042').value.status, 'confirmed')
  assert.equal(replay(fixture, 8).memory.get('booking/1042').value.status, 'cancelled')
  assert.equal(replay(fixture, 0).memory.size, 0)
  assert.throws(() => replay(fixture, -1), RangeError)
})
test('guarded branch matches independent schedule and leaves parent unchanged', async () => {
  const fork = branch(fixture, { mode: 'guard', step: 9 })
  assert.deepEqual(replay(fork), replay(await booking(true)))
  assert.equal(finalStatus(fork), 'cancelled')
  assert.equal(finalStatus(fixture), 'confirmed')
  assert.equal(fork.origin.id, fixture.id)
  assert.equal(replay(fork).blocked, 1)
  fork.events[1].value.status = 'changed'
  assert.equal(fixture.events[1].value.status, 'pending')
})
test('skip, replace and resume have distinct continuation rules', () => {
  const skipped = branch(fixture, { mode: 'skip', step: 9 })
  assert.equal(replay(skipped).frames.at(-1).status, 'skipped')
  assert.equal(finalStatus(skipped), 'cancelled')
  const revised = branch(fixture, { mode: 'replace', step: 8, value: { status: 'waitlisted' } })
  assert.equal(revised.events.length, 8)
  assert.equal(finalStatus(revised), 'waitlisted')
  assert.equal(branch(fixture, { mode: 'resume', step: 5 }).events.length, 5)
  assert.throws(() => branch(fixture, { mode: 'skip', step: 4 }), InvalidTrace)
  assert.throws(() => branch(fixture, { mode: 'guard', step: 100 }), InvalidTrace)
})
test('all scenarios round trip as portable JSON', async () => {
  for (const t of [fixture, await support(), await recovery()]) {
    assert.deepEqual(parseTrace(JSON.stringify(t)), t)
  }
})
test('invalid IDs, unknown fields, bad times and missing guards fail closed', () => {
  for (const change of [
    (t) => {
      t.id = '../outside'
    },
    (t) => {
      t.name = ''
    },
    (t) => {
      t.startedAt = 'yesterday'
    },
    (t) => {
      t.events[0].agent = 'bad\0id'
    },
    (t) => {
      t.events[2].at = 0
    },
    (t) => {
      t.extra = 1
    },
    (t) => {
      t.events[1].expected = -1
    },
    (t) => {
      delete t.events[1].guard
    },
    (t) => {
      t.events[1].value = NaN
    },
    (t) => {
      t.events[1].value = new Date()
    },
    (t) => {
      t.events[0].data = 'a'.repeat(2097152)
    },
    (t) => {
      t.events[1].value = Array.from({ length: 30 }).reduce((a) => [a], 0)
    },
  ]) {
    const t = structuredClone(fixture)
    change(t)
    assert.throws(() => validateTrace(t), InvalidTrace)
  }
  assert.throws(() => parseTrace('not valid'), InvalidTrace)
})
test('a missing key and a key containing null are distinguishable', async () => {
  const t = await Tape.create({ name: 'Null' })
  const a = t.agent('A')
  const r = await a.read('x')
  assert.equal(r.value, undefined)
  await a.write('x', null, { expected: r.version })
  assert.deepEqual(await a.read('x'), { version: 1, value: null, step: 3 })
})
test('a backward wall clock never changes event order', async () => {
  let tick = 500
  const t = await Tape.create({ name: 'Clock', clock: () => tick-- })
  await t.agent('Clock').note('tick')
  assert.equal((await t.snapshot()).events[0].at, 0)
})
test('only the first concurrent guarded write can commit its value', async () => {
  const t = await Tape.create({ name: 'Race' })
  const frames = await Promise.all(
    Array.from({ length: 10 }, (_, n) => t.agent('A' + n).write('slot', n, { expected: 0 }))
  )
  assert.equal(frames.filter((f) => f.status === 'ok').length, 1)
  const result = replay(await t.snapshot())
  assert.equal(result.blocked, 9)
  assert.equal(result.memory.get('slot').version, 1)
})
test('resumption returns the latest checkpoint and isolates an alternate continuation', async () => {
  const store = new MemoryStore()
  await store.put(fixture)
  await assert.rejects(store.put(fixture), RevisionConflict)
  const tape = await Tape.resume(store, fixture.id)
  const cp = await tape.lastCheckpoint()
  assert.equal(cp.data.next, 'resolve')
  const alt = await tape.fork({ mode: 'resume', step: cp.step })
  await alt.agent('Support').note('Resumed', cp.data)
  assert.equal((await alt.snapshot()).events.length, 6)
  assert.equal((await tape.snapshot()).events.length, 9)
  assert.equal(await tape.lastCheckpoint('Scheduler'), undefined)
  await assert.rejects(Tape.resume(store, 'missing'), RunNotFound)
})
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'synctape-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('a new Node process can recover a checkpoint after abrupt termination', async (t) => {
  const dir = folder(t)
  const child = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    `
    import {Tape} from '@developer-parth/synctape'
    import {FileStore} from '@developer-parth/synctape/server'
    const t=await Tape.create({name:'Crash',id:'incident',store:new FileStore(process.argv[1])})
    await t.agent('A').checkpoint('Done',{next:42})
    process.exit(19)
  `,
    dir,
  ])
  assert.equal(child.status, 19, child.stderr.toString())
  const store = new FileStore(dir)
  const resumed = await Tape.resume(store, 'incident')
  assert.equal((await resumed.lastCheckpoint()).data.next, 42)
  await resumed.agent('B').note('Continued')
  assert.equal((await store.list())[0].revision, 2)
  await assert.rejects(store.get('../outside'), InvalidTrace)
})
test('CLI exits nonzero for unsafe writes and emits a guarded JSON branch', (t) => {
  const dir = folder(t)
  const file = join(dir, 'test.json')
  const cli = 'dist/server/cli.js'
  writeFileSync(file, JSON.stringify(fixture))
  const check = () => spawnSync(process.execPath, [cli, 'check', file]).status
  assert.equal(check(), 1)
  const fixed = execFileSync(process.execPath, [cli, 'guard', file])
  writeFileSync(file, fixed)
  assert.equal(check(), 0)
  assert.equal(JSON.parse(execFileSync(process.execPath, [cli, 'inspect', file])).blocked, 1)
})
test(
  'MongoDB handles concurrent writers on separate connections and survives reconnect',
  { skip: !process.env.MONGODB_URI },
  async (t) => {
    const clients = [0, 1].map(
      () => new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
    )
    const name = 'test_' + crypto.randomUUID()
    const db = clients[0].db('synctape_test')
    t.after(async () => {
      try {
        await db.collection(name).drop()
      } finally {
        await Promise.all(clients.map((c) => c.close()))
      }
    })
    const stores = clients.map((c) => new MongoStore(c.db('synctape_test'), name))
    const first = await Tape.create({ name: 'Parallel', store: stores[0] })
    const other = await Tape.resume(stores[1], first.id)
    const outcomes = await Promise.all(
      [first, other].map((t, i) => t.agent('A' + i).write('key', i, { expected: 0 }))
    )
    assert.deepEqual(outcomes.map((f) => f.status).sort(), ['blocked', 'ok'])
    assert.equal((await stores[0].list())[0].revision, 2)
    await other.agent('B').checkpoint('Saved', { cursor: 2 })
    await clients[1].close()
    const resumed = await Tape.resume(stores[0], first.id)
    assert.equal((await resumed.lastCheckpoint()).data.cursor, 2)
    await assert.rejects(stores[0].put(await first.snapshot()), RevisionConflict)
    const failing = await booking(false, stores[0])
    const safe = await booking(true, stores[0])
    assert.equal(finalStatus(failing), 'confirmed')
    assert.equal(finalStatus(safe), 'cancelled')
    assert.deepEqual(await stores[0].get(safe.id), safe)
  }
)
test('an agent can carry outdated knowledge even before the unsafe write', async () => {
  const { observed } = await import('@developer-parth/synctape')
  const key = 'booking/1042'
  assert.equal(observed(fixture, 'Scheduler', 2).size, 0)
  assert.equal(observed(fixture, 'Scheduler', 3).get(key).stale, false)
  const stale = observed(fixture, 'Scheduler', 8).get(key)
  assert.equal(stale.cell.value.status, 'pending')
  assert.equal(stale.seenAt, 3)
  assert.equal(stale.stale, true)
  assert.equal(observed(fixture, 'Support', 8).get(key).stale, false)
  assert.equal(observed(await booking(true), 'Scheduler', 9).get(key).stale, true)
})
test('tool capture projects output and omits thrown details without re-running work', async () => {
  let calls = 0
  const t = await Tape.create({ name: 'Tool call' })
  const agent = t.agent('Lookup')
  const result = await agent.capture(
    'Find',
    {},
    async () => {
      calls++
      return { secret: 'private', id: 37 }
    },
    (o) => ({ id: o.id })
  )
  assert.equal(result.secret, 'private')
  await assert.rejects(
    agent.capture(
      'Retry',
      {},
      async () => {
        calls++
        throw new Error('private')
      },
      () => null
    ),
    /private/
  )
  const run = await t.snapshot()
  assert.equal(calls, 2)
  assert.deepEqual(run.events[0].output.result, { id: 37 })
  assert.equal(run.events[1].output.ok, false)
  assert.equal(JSON.stringify(run).includes('private'), false)
})
