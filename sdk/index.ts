import { FORMAT, InvalidTrace, branch, replay, validateEntry, validateTrace, validId } from './trace.js'
import type { Entry, Fork, Frame, Json, Trace } from './trace.js'
export * from './trace.js'
export * from './compare.js'
export * from './redact.js'

export interface RunInfo {
  id: string
  name: string
  startedAt: string
  revision: number
}
export const describe = (t: Trace): RunInfo => ({
  id: t.id,
  name: t.name,
  startedAt: t.startedAt,
  revision: t.events.length,
})
export class RevisionConflict extends Error {
  constructor() {
    super('The run already exists or another writer updated it. Reload before retrying.')
  }
}
export class RunNotFound extends Error {
  constructor() {
    super('Run not found')
  }
}

/** put with no revision is insert-only. Otherwise append exactly one event to that revision. */
export interface Store {
  get(id: string): Promise<Trace | undefined>
  list(): Promise<RunInfo[]>
  put(trace: Trace, previous?: number): Promise<void>
}
export function validateRevision(trace: Trace, previous?: number) {
  validateTrace(trace)
  if (
    previous !== undefined &&
    (!Number.isSafeInteger(previous) || previous < 0 || previous + 1 !== trace.events.length)
  )
    throw new RevisionConflict()
}

export class MemoryStore implements Store {
  private runs = new Map<string, Trace>()
  async get(id: string) {
    return structuredClone(this.runs.get(id))
  }
  async list() {
    return [...this.runs.values()].map(describe).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  }
  async put(t: Trace, previous?: number) {
    validateRevision(t, previous)
    if (this.runs.get(t.id)?.events.length !== previous) throw new RevisionConflict()
    this.runs.set(t.id, structuredClone(t))
  }
}

export interface OpenOptions {
  name: string
  id?: string
  store?: Store
  /** Unix time in ms. Inject a clock for reproducible fixtures. */
  clock?: () => number
}
export interface WriteOptions {
  expected: number
  title?: string
  /** Opt out only to record a known unsafe legacy operation. */
  guard?: boolean
}

export class Tape {
  private constructor(
    readonly id: string,
    private store: Store,
    private clock: () => number
  ) {}

  static async create({
    name,
    id = crypto.randomUUID(),
    store = new MemoryStore(),
    clock = Date.now,
  }: OpenOptions) {
    const trace: Trace = { format: FORMAT, id, name, startedAt: new Date(clock()).toISOString(), events: [] }
    validateTrace(trace)
    await store.put(trace)
    return new Tape(id, store, clock)
  }

  static async resume(store: Store, id: string, clock = Date.now) {
    if (!validId(id)) throw new InvalidTrace('Invalid ID')
    const tape = new Tape(id, store, clock)
    await tape.snapshot()
    return tape
  }

  async snapshot(): Promise<Trace> {
    const t = await this.store.get(this.id)
    if (!t) throw new RunNotFound()
    validateTrace(t)
    return t
  }

  async fork(options: Fork) {
    const t = branch(await this.snapshot(), options)
    await this.store.put(t)
    return new Tape(t.id, this.store, this.clock)
  }

  async lastCheckpoint(agent?: string) {
    const t = await this.snapshot()
    for (let i = t.events.length - 1; i >= 0; i--) {
      const e = t.events[i]
      if (e.kind === 'checkpoint' && (!agent || agent === e.agent))
        return { step: i + 1, title: e.title, data: e.data, agent: e.agent }
    }
    return undefined
  }

  /** Retry the append, never the external operation. Preserve the caller's version. */
  private async append(input: Entry): Promise<Frame> {
    validateEntry(input)
    const event = structuredClone(input)
    for (let attempt = 0; ; attempt++) {
      const t = await this.snapshot()
      const revision = t.events.length
      event.at = Math.max(t.events.at(-1)?.at ?? 0, this.clock() - Date.parse(t.startedAt))
      t.events.push(event)
      try {
        await this.store.put(t, revision)
        return replay(t).frames[revision]
      } catch (err) {
        if (!(err instanceof RevisionConflict) || attempt >= 15) throw err
      }
    }
  }

  agent(agent: string) {
    const base = { agent, at: 0 }
    return {
      read: async (key: string, title = 'Read ' + key) => {
        const frame = await this.append({ ...base, kind: 'read', key, title })
        return { version: frame.before?.version ?? 0, value: frame.before?.value, step: frame.step }
      },
      write: (key: string, value: Json, options: WriteOptions) =>
        this.append({
          ...base,
          kind: 'write',
          key,
          value,
          expected: options.expected,
          guard: options.guard ?? true,
          title: options.title ?? 'Write ' + key,
        }),
      tool: (title: string, input: Json, output: Json) =>
        this.append({ ...base, kind: 'tool', title, input, output }),
      /** Only the explicit input and output projection enter the log. Never retry the operation. */
      capture: async <T>(
        title: string,
        input: Json,
        execute: () => Promise<T>,
        summarize: (result: T) => Json
      ) => {
        const event = { ...base, kind: 'tool' as const, title, input, output: null }
        validateEntry(event)
        const logged = structuredClone(event)
        const start = this.clock()
        let result: T
        try {
          result = await execute()
        } catch (cause) {
          try {
            await this.append({
              ...logged,
              output: { ok: false, durationMs: Math.max(0, this.clock() - start) },
            })
          } catch (recordingError) {
            throw new AggregateError([cause, recordingError], 'Tool and recording both failed')
          }
          throw cause
        }
        const durationMs = Math.max(0, this.clock() - start)
        await this.append({ ...logged, output: { ok: true, durationMs, result: summarize(result) } })
        return result
      },
      note: (title: string, data: Json = null) => this.append({ ...base, kind: 'note', title, data }),
      checkpoint: (title: string, data: Json) => this.append({ ...base, kind: 'checkpoint', title, data }),
    }
  }
}
