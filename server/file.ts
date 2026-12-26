import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  describe,
  InvalidTrace,
  parseTrace,
  RevisionConflict,
  validId,
  validateRevision,
} from '../sdk/index.js'
import type { Store, Trace } from '../sdk/index.js'

/** Local, single Node process only. Synchronous check and rename cannot interleave
 * across tasks in this process. Use MongoStore for multiple processes or workers. */
export class FileStore implements Store {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  private path(id: string) {
    if (!validId(id)) throw new InvalidTrace('Invalid ID')
    return join(this.dir, id + '.json')
  }
  private load(id: string) {
    try {
      return parseTrace(readFileSync(this.path(id), 'utf8'))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw e
    }
  }
  async get(id: string) {
    return this.load(id)
  }
  async list() {
    return readdirSync(this.dir)
      .filter((n) => n.endsWith('.json') && validId(n.slice(0, -5)))
      .map((n) => describe(this.load(n.slice(0, -5))!))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }
  async put(t: Trace, previous?: number) {
    validateRevision(t, previous)
    if (this.load(t.id)?.events.length !== previous) throw new RevisionConflict()
    const tmp = join(this.dir, randomUUID() + '.tmp')
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, JSON.stringify(t))
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      renameSync(tmp, this.path(t.id))
    } finally {
      rmSync(tmp, { force: true })
    }
  }
}
