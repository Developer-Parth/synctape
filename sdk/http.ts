import { RevisionConflict, validateRevision, type RunInfo, type Store } from './index.js'
import { InvalidTrace, parseTrace, validId, type Trace } from './trace.js'

/** Write to the same loopback server as the viewer. Useful for separate Node workers. */
export class HttpStore implements Store {
  private readonly root: string
  constructor(port = 4317) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('Invalid port')
    this.root = 'http://127.0.0.1:' + port + '/api/runs'
  }
  async get(id: string) {
    if (!validId(id)) throw new InvalidTrace('Invalid ID')
    const res = await fetch(this.root + '/' + id, { redirect: 'error' })
    if (res.status === 404) return undefined
    if (!res.ok) throw Error('Run unavailable (' + res.status + ')')
    return parseTrace(await res.text())
  }
  async list(): Promise<RunInfo[]> {
    const res = await fetch(this.root, { redirect: 'error' })
    if (!res.ok) throw Error('Run list unavailable (' + res.status + ')')
    return (await res.json()) as RunInfo[]
  }
  async put(trace: Trace, previous?: number) {
    validateRevision(trace, previous)
    const create = previous === undefined
    const res = await fetch(create ? this.root : this.root + '/' + trace.id + '/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify(create ? trace : { revision: previous, event: trace.events.at(-1) }),
    })
    await res.arrayBuffer()
    if (res.status === 409) throw new RevisionConflict()
    if (!res.ok) throw Error('Recording failed (' + res.status + ')')
  }
}
