import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { MongoClient } from 'mongodb'
import { MemoryStore, Tape, replay } from '@developer-parth/synctape'
import { MongoStore } from '@developer-parth/synctape/mongo'
import { createApi } from '@developer-parth/synctape/server'

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const probe = spawnSync(python, ['-c', 'import sys; sys.exit(int(sys.version_info < (3,10)))'])
const options = { skip: probe.status !== 0 && !process.env.CI ? 'Requires Python 3.10+' : false }
const run = promisify(execFile)
async function server(t) {
  let store = new MemoryStore()
  if (process.env.MONGODB_URI) {
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
    const db = client.db('synctape_test'),
      name = 'python_' + crypto.randomUUID()
    store = new MongoStore(db, name)
    t.after(async () => {
      try {
        await db.collection(name).drop()
      } finally {
        await client.close()
      }
    })
  }
  const api = createApi(store)
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const port = api.address().port
  const invoke = async (args) => {
    const { stdout } = await run(python, ['-B', ...args], {
      cwd: 'python',
      timeout: 20000,
      env: { ...process.env, PORT: String(port) },
    })
    return stdout.trim()
  }
  return { store, invoke, script: (source, ...args) => invoke(['-c', source, ...args]) }
}

test(
  'TypeScript and separate Python processes recover the same checkpoint and block a stale write',
  options,
  async (t) => {
    const { store, script } = await server(t)
    const tape = await Tape.create({ name: 'Mixed-language worker test', store })
    const desk = tape.agent('TypeScript')
    await desk.write('slot', 'pending', { expected: 0 })
    await script(
      `
import os, sys
from synctape import Tape
t = Tape.resume(sys.argv[1],port=int(os.environ["PORT"]))
worker = t.agent("Python")
state = worker.read("slot")
assert state["value"] == "pending"
worker.checkpoint("Confirm later",{"expected":state["version"]})
`,
      tape.id
    )
    assert.equal((await tape.lastCheckpoint('Python')).data.expected, 1)
    await desk.write('slot', 'cancelled', { expected: 1 })
    const answer = await script(
      `
import json, os, sys
from synctape import Tape
t = Tape.resume(sys.argv[1],port=int(os.environ["PORT"]))
checkpoint = t.last_checkpoint("Python")
result = t.agent("Python").write("slot","confirmed",expected=checkpoint["data"]["expected"])
print(json.dumps(result))
`,
      tape.id
    )
    assert.deepEqual(JSON.parse(answer), {
      status: 'blocked',
      value: 'cancelled',
      version: 2,
      step: 5,
      basedOn: 2,
    })
    const final = replay(await tape.snapshot())
    assert.equal(final.blocked, 1)
    assert.equal(final.memory.get('slot').value, 'cancelled')
  }
)

test('Python starter demo runs unmodified and only records the selected tool fields', options, async (t) => {
  const { invoke, store } = await server(t)
  const stdout = await invoke(['demo.py'])
  assert.match(stdout, /Scheduler blocked Stored cancelled/)
  const [info] = await store.list()
  const trace = await store.get(info.id)
  assert.doesNotMatch(JSON.stringify(trace), /internal|omitted/)
  assert.equal(trace.events[2].output.result.available, true)
  assert.equal(replay(trace).blocked, 1)
})
test(
  'Python validates data, reports duplicate IDs, forks a run and protects error details',
  options,
  async (t) => {
    const { script, store } = await server(t)
    const id = await script(`
import os
from synctape import RecordingError, Tape
port = int(os.environ["PORT"])
t = Tape.create("Python",port=port)
agent = t.agent("Client")
try:
    Tape.create("Duplicate",port=port,run_id=t.id)
except RecordingError as exc:
    assert exc.status == 409
else:
    raise AssertionError("duplicate accepted")
for bad in [2**60, {1: "bad"}, float("nan"), {"x": object()}]:
    try:
        agent.note("Invalid",bad)
    except (ValueError,TypeError):
        pass
    else:
        raise AssertionError("unrepresentable input accepted")
agent.note("Résumé",{"sample":"नमस्ते"})
def fail():
    raise ValueError("confidential")
try:
    agent.capture("Failing tool",{},fail,lambda value: value)
except ValueError as exc:
    assert str(exc) == "confidential"
agent.write("n",1,expected=0)
fork = t.fork("replace",3,value=2)
assert fork.snapshot()["events"][2]["value"] == 2
assert t.snapshot()["events"][2]["value"] == 1
print(t.id)
`)
    const trace = await store.get(id)
    assert.equal(trace.events.length, 3)
    assert.equal(trace.events[0].data.sample, 'नमस्ते')
    assert.equal(trace.events[1].output.ok, false)
    assert.doesNotMatch(JSON.stringify(trace), /confidential/)
  }
)
