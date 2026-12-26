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
