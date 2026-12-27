// A reproducible failure across real processes. The scheduler exits immediately
// after a durable checkpoint. Its replacement receives only the run ID and policy.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MongoClient } from 'mongodb'
import { Tape, replay, branch, compareRuns } from '@developer-parth/synctape'
import { MongoStore } from '@developer-parth/synctape/mongo'
import { FileStore } from '@developer-parth/synctape/server'

const root = resolve(process.env.SYNCTAPE_DIR || '.synctape')
const key = 'booking/1042'
const script = fileURLToPath(import.meta.url)
const checkpointExit = 23

function worker(stage, id, guard) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, stage, id, guard ? 'guard' : 'legacy'], {
      stdio: 'inherit',
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      const expected = stage === 'checkpoint' ? checkpointExit : 0
      if (code !== expected)
        reject(new Error('Unexpected worker exit during ' + stage + ' (' + (signal ?? code) + ')'))
      else resolve()
    })
  })
}

async function schedule(store, stage, id, guard) {
  const tape = await Tape.resume(store, id)
  const scheduler = tape.agent('Scheduler')
  if (stage === 'checkpoint') {
    const read = await scheduler.read(key, 'Read pending booking')
    assert.equal(read.value.status, 'pending')
    await scheduler.checkpoint('Save confirmation task', { next: 'confirm', key, expected: read.version })
    // Intentionally skip connection shutdown and lose all in-process state.
    process.exit(checkpointExit)
  }
  const saved = await tape.lastCheckpoint('Scheduler')
  assert.equal(saved?.data.next, 'confirm')
  await scheduler.note('Resume after restart', { checkpoint: saved.step, version: saved.data.expected })
  await scheduler.write(
    saved.data.key,
    { status: 'confirmed' },
    {
      expected: saved.data.expected,
      guard,
      title: 'Confirm after restart',
    }
  )
}

async function run(store, guard, dir) {
  const tape = await Tape.create({ name: guard ? 'Restart with guard' : 'Restarted scheduler', store })
  await tape.agent('Concierge').write(key, { status: 'pending' }, { expected: 0, title: 'Create booking' })
  await worker('checkpoint', tape.id, guard)
  const checkpoint = await tape.lastCheckpoint('Scheduler')
  assert.equal(checkpoint?.data.expected, 1)
  await tape
    .agent('Supervisor')
    .note('Scheduler exited', { afterStep: checkpoint.step, exitCode: checkpointExit })
  const support = tape.agent('Support')
  const read = await support.read(key, 'Check request')
  await support.write(key, { status: 'cancelled' }, { expected: read.version, title: 'Cancel booking' })
  await worker('resume', tape.id, guard)
  const trace = await tape.snapshot()
  const result = replay(trace)
  const final = result.memory.get(key)
  assert.equal(result.frames.at(-1).basedOn, 2)
  assert.equal(result.frames.at(-1).status, guard ? 'blocked' : 'conflict')
  assert.equal(final.value.status, guard ? 'cancelled' : 'confirmed')
  const path = join(dir, guard ? 'guarded.trace.json' : 'original.trace.json')
  await writeFile(path, JSON.stringify(trace), { flag: 'wx', mode: 0o600 })
  console.log(
    guard ? 'Guard on' : 'Guard off',
    '| checkpoint v1 | cancellation v2 |',
    result.frames.at(-1).status,
    '|',
    final.value.status,
    'v' + final.version
  )
  return trace
}

async function main() {
  const [stage, id, policy] = process.argv.slice(2)
  const client = process.env.MONGODB_URI
    ? new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
    : null
  try {
    if (client) await client.connect()
    const store = client
      ? new MongoStore(client.db(process.env.MONGODB_DB || 'synctape'))
      : new FileStore(root)
    if (stage === 'checkpoint' || stage === 'resume') {
      await schedule(store, stage, id, policy === 'guard')
      return
    }
    console.log('Testing a worker restart using', client ? 'MongoDB' : 'local files')
    const dir = join(root, 'exports', crypto.randomUUID())
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const original = await run(store, false, dir)
    const protectedRun = await run(store, true, dir)
    const prediction = branch(original, { mode: 'guard', step: 0 })
    const diff = compareRuns(prediction, protectedRun)
    assert.equal(diff.firstDifference, null)
    assert.deepEqual(diff.changes, [])
    const projection = replay(prediction)
    const actual = replay(protectedRun)
    assert.deepEqual(projection.memory, actual.memory)
    assert.deepEqual(
      projection.frames.map((f) => f.status),
      actual.frames.map((f) => f.status)
    )
    console.log('Guarded replay matches the independent restart. Recordings in', dir)
  } finally {
    await client?.close()
  }
}

main().catch((err) => {
  console.error(
    process.env.MONGODB_URI && err.name !== 'AssertionError'
      ? 'Restart example failed. Check the MongoDB connection and write access.'
      : err.message
  )
  process.exitCode = 1
})
