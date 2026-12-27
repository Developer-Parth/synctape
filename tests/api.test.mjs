import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApi } from '@developer-parth/synctape/server'
import { MemoryStore } from '@developer-parth/synctape'
import { booking } from '../dist/sdk/scenarios.js'

async function setup(t) {
  const api = createApi(new MemoryStore(), '<html data-server="off">')
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const base = 'http://127.0.0.1:' + api.address().port
  return {
    get: (path) => fetch(base + path),
    post: (path, data, headers = {}) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(data),
      }),
  }
}
test('viewer loads, imports, lists, reads and branches a run', async (t) => {
  const { get, post } = await setup(t)
  const trace = await booking()
  const path = '/api/runs/' + trace.id
  assert.match(await (await get('/')).text(), /data-server="on"/)
  assert.equal((await get(path)).status, 404)
  assert.equal((await post('/api/runs', trace)).status, 201)
  assert.equal((await post('/api/runs', trace)).status, 409)
  assert.equal((await (await get('/api/runs')).json())[0].revision, 9)
  const fork = await (await post(path + '/branches', { mode: 'guard', step: 9 })).json()
  assert.equal(fork.events[8].guard, true)
  assert.deepEqual(await (await get(path)).json(), trace)
})
test('HTTP append accepts one writer per revision', async (t) => {
  const { get, post } = await setup(t)
  const trace = await booking()
  await post('/api/runs', trace)
  const path = '/api/runs/' + trace.id
  const append = () =>
    post(path + '/events', {
      revision: 9,
      event: { kind: 'note', title: 'End', agent: 'A', at: 3500, data: null },
    })
  assert.deepEqual((await Promise.all([append(), append()])).map((x) => x.status).sort(), [201, 409])
  assert.equal((await (await get(path)).json()).events.length, 10)
})
test('API rejects malformed and cross-site traffic', async (t) => {
  const { get, post } = await setup(t)
  assert.equal((await get('/.env')).status, 404)
  assert.equal((await post('/api/runs', {})).status, 400)
  assert.equal((await post('/api/runs', {}, { Origin: 'https://example.org' })).status, 403)
  assert.equal((await post('/api/runs', {}, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal((await post('/api/runs', { str: 'a'.repeat(2097152) })).status, 413)
})

test('separate agent workers share an HTTP run and can check for new revisions', async (t) => {
  const { HttpStore } = await import('@developer-parth/synctape/http')
  const { Tape, replay } = await import('@developer-parth/synctape')
  const api = createApi(new MemoryStore())
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  t.after(() => api.close())
  const port = api.address().port
  const store = new HttpStore(port)
  const tape = await Tape.create({ name: 'Remote workers', store })
  const other = await Tape.resume(new HttpStore(port), tape.id)
  const url = 'http://127.0.0.1:' + port + '/api/runs/' + tape.id
  const initial = await fetch(url)
  await initial.json()
  const headers = { 'If-None-Match': initial.headers.get('etag') }
  assert.equal((await fetch(url, { headers })).status, 304)
  await Promise.all([
    tape.agent('A').write('x', 7, { expected: 0 }),
    other.agent('B').write('x', 4, { expected: 0 }),
  ])
  const changed = await fetch(url, { headers })
  assert.equal(changed.status, 200)
  assert.equal(replay(await changed.json()).blocked, 1)
  assert.equal((await store.list())[0].revision, 2)
  assert.equal(await store.get('missing'), undefined)
  assert.throws(() => new HttpStore(-1), RangeError)
})

test('record endpoint stamps time and protects versioned writes for language clients', async (t) => {
  const { post, get } = await setup(t)
  const initial = {
    format: 'synctape/1',
    id: 'worker-1',
    name: 'Shared booking',
    startedAt: new Date().toISOString(),
    events: [],
  }
  assert.equal((await post('/api/runs', initial)).status, 201)
  const path = '/api/runs/' + initial.id
  const append = async (data) => {
    const r = await post(path + '/record', data)
    assert.equal(r.status, 201)
    return r.json()
  }
  const slot = { agent: 'A', title: 'Save', kind: 'write', key: 'slot', expected: 0, value: null }
  const read = { agent: 'B', title: 'Check', kind: 'read', key: 'slot' }
  assert.deepEqual(await append(read), { step: 1, status: 'ok', version: 0 })
  assert.deepEqual(await append(slot), { step: 2, status: 'ok', version: 1, value: null })
  assert.deepEqual(await append(read), { step: 3, status: 'ok', version: 1, value: null })
  const blocked = await append({ ...slot, agent: 'B', value: 'overwritten' })
  assert.deepEqual(blocked, { step: 4, status: 'blocked', version: 1, value: null, basedOn: 1 })
  const conflict = await append({ ...slot, agent: 'B', value: 'legacy', guard: false })
  assert.deepEqual(conflict, { step: 5, status: 'conflict', version: 2, value: 'legacy', basedOn: 1 })
  for (const event of [
    { ...slot, at: 11 },
    { ...slot, skip: true },
    { ...slot, expected: undefined },
    { ...slot, guard: 'yes' },
    { ...read, extra: 1 },
  ])
    assert.equal((await post(path + '/record', event)).status, 400)
  const saved = await (await get(path)).json()
  assert.equal(saved.events.length, 5)
  assert.equal(saved.events[1].guard, true)
})
test('concurrent language clients see the exact committed version without a caller-side revision loop', async (t) => {
  const { post, get } = await setup(t)
  const initial = {
    format: 'synctape/1',
    id: 'worker-2',
    name: 'Shared slot',
    startedAt: new Date().toISOString(),
    events: [],
  }
  await post('/api/runs', initial)
  const path = '/api/runs/' + initial.id
  const responses = await Promise.all(
    ['A', 'B', 'C'].map(async (agent) => {
      const r = await post(path + '/record', {
        kind: 'write',
        agent,
        title: 'Claim',
        key: 'shared',
        expected: 0,
        value: agent,
      })
      assert.equal(r.status, 201)
      return r.json()
    })
  )
  assert.deepEqual(responses.map((r) => r.status).sort(), ['blocked', 'blocked', 'ok'])
  assert.equal(new Set(responses.map((r) => r.value)).size, 1)
  assert.equal((await (await get(path)).json()).events.length, 3)
})
