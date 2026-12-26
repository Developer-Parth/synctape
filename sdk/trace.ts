/** One portable, versioned event format for the browser, CLI and durable stores. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
export const FORMAT = 'synctape/1'
export const MAX_BYTES = 2 * 1024 * 1024
export const MAX_EVENTS = 2_000

interface Base {
  agent: string
  title: string
  /** Milliseconds since the start. Array position breaks ties. */
  at: number
}
export type Entry = Base &
  (
    | { kind: 'read'; key: string }
    | { kind: 'write'; key: string; expected: number; value: Json; guard: boolean; skip?: boolean }
    | { kind: 'note' | 'checkpoint'; data: Json }
    | { kind: 'tool'; input: Json; output: Json }
  )
export type Mode = 'guard' | 'skip' | 'replace' | 'resume'
export interface Trace {
  format: typeof FORMAT
  id: string
  name: string
  startedAt: string
  origin?: { id: string; step: number; mode: Mode }
  events: Entry[]
}
export interface Cell {
  version: number
  value: Json
  step: number
  agent: string
}
export type Status = 'ok' | 'conflict' | 'blocked' | 'skipped'
export interface Frame {
  event: Entry
  step: number
  status: Status
  before?: Cell
  after?: Cell
  /** The read that supplied the attempted write's version, when present. */
  basedOn?: number
}
export class InvalidTrace extends Error {}
function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new InvalidTrace(message)
}
export function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id)
}
const label = (v: unknown, limit: number) =>
  typeof v === 'string' && v.trim() && v.length <= limit && !/[\x00-\x1f\x7f]/.test(v)
const integer = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0
function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
}
function fields(value: object, allowed: string[]) {
  for (const k of Object.keys(value)) requireThat(allowed.includes(k), 'Unknown field: ' + k.slice(0, 60))
}
function checkJson(v: unknown, depth = 0): void {
  requireThat(depth <= 24, 'JSON nesting limit is 24')
  if (v === null || typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v)) return
  if (Array.isArray(v)) {
    for (const item of v) checkJson(item, depth + 1)
    return
  }
  requireThat(record(v), 'Data must contain only JSON values')
  for (const [k, item] of Object.entries(v)) {
    requireThat(!k.includes('\0') && k !== '__proto__', 'Unsupported JSON property')
    checkJson(item, depth + 1)
  }
}
export function validateEntry(e: unknown, lastAt = 0): asserts e is Entry {
  requireThat(record(e) && label(e.agent, 48) && label(e.title, 144), 'Expected an agent and title')
  requireThat(
    integer(e.at) && e.at >= lastAt && e.at <= 31_536_000_000,
    'Event times must be increasing nonnegative milliseconds'
  )
  const common = ['agent', 'title', 'kind', 'at']
  switch (e.kind) {
    case 'read':
    case 'write':
      requireThat(label(e.key, 128), 'Missing or invalid memory key')
      if (e.kind === 'read') {
        fields(e, [...common, 'key'])
        break
      }
      fields(e, [...common, 'key', 'expected', 'value', 'guard', 'skip'])
      requireThat(
        integer(e.expected) && typeof e.guard === 'boolean',
        'A write needs an expected version and boolean guard'
      )
      requireThat(!('skip' in e) || typeof e.skip === 'boolean', 'Invalid skip flag')
      checkJson(e.value)
      break
    case 'note':
    case 'checkpoint':
      fields(e, [...common, 'data'])
      checkJson(e.data)
      break
    case 'tool':
      fields(e, [...common, 'input', 'output'])
      checkJson(e.input)
      checkJson(e.output)
      break
    default:
      throw new InvalidTrace('Unsupported event kind')
  }
}
export function validateTrace(t: unknown): asserts t is Trace {
  requireThat(record(t) && t.format === FORMAT, 'Expected a synctape/1 trace')
  fields(t, ['id', 'format', 'name', 'startedAt', 'origin', 'events'])
  requireThat(validId(t.id) && label(t.name, 100), 'Invalid run ID or name')
  requireThat(
    typeof t.startedAt === 'string' &&
      Number.isFinite(Date.parse(t.startedAt)) &&
      new Date(t.startedAt).toISOString() === t.startedAt,
    'Expected an ISO start time in UTC'
  )
  if ('origin' in t) {
    const o = t.origin
    requireThat(
      record(o) &&
        validId(o.id) &&
        o.id !== t.id &&
        integer(o.step) &&
        o.step <= MAX_EVENTS &&
        ['guard', 'skip', 'replace', 'resume'].includes(String(o.mode)) &&
        typeof o.mode === 'string',
      'Invalid branch origin'
    )
    fields(o, ['id', 'step', 'mode'])
  }
  requireThat(Array.isArray(t.events) && t.events.length <= MAX_EVENTS, 'Expected at most 2,000 events')
  let at = 0
  const agents = new Set()
  for (const [i, event] of t.events.entries()) {
    try {
      validateEntry(event, at)
    } catch (err) {
      throw new InvalidTrace('Event ' + (i + 1) + ': ' + (err as Error).message)
    }
    at = event.at
    agents.add(event.agent)
  }
  requireThat(agents.size <= 32, 'A trace supports up to 32 agents')
  requireThat(
    new TextEncoder().encode(JSON.stringify(t)).byteLength <= MAX_BYTES,
    'Maximum trace size is 2 MiB'
  )
}
export function parseTrace(raw: string): Trace {
  requireThat(new TextEncoder().encode(raw).length <= MAX_BYTES, 'Maximum trace size is 2 MiB')
  let t: unknown
  try {
    t = JSON.parse(raw)
  } catch {
    throw new InvalidTrace('Could not parse the trace JSON')
  }
  validateTrace(t)
  return t
}

/** A single ordered pass. Never invokes the tools or models named by a trace. */
export function replay(trace: Trace, until = trace.events.length) {
  if (!integer(until) || until > trace.events.length) throw new RangeError('Step outside this run')
  const memory = new Map<string, Cell>()
  const reads = new Map<string, number>()
  const frames: Frame[] = []
  let conflicts = 0,
    blocked = 0
  for (let i = 0; i < until; i++) {
    const e = trace.events[i]
    const step = i + 1
    const f: Frame = { event: e, step, status: 'ok' }
    if (e.kind === 'read' || e.kind === 'write') {
      f.before = f.after = memory.get(e.key)
      const version = f.before?.version ?? 0
      const ref = e.agent + '\0' + e.key + '\0'
      if (e.kind === 'read') reads.set(ref + version, step)
      else {
        f.basedOn = reads.get(ref + e.expected)
        const stale = version !== e.expected
        if (e.skip) f.status = 'skipped'
        else if (stale && e.guard) {
          f.status = 'blocked'
          blocked++
        } else {
          if (stale) {
            f.status = 'conflict'
            conflicts++
          }
          f.after = { version: version + 1, value: e.value, agent: e.agent, step }
          memory.set(e.key, f.after)
        }
      }
    }
    frames.push(f)
  }
  return { memory, frames, conflicts, blocked }
}

export interface Fork {
  mode: Mode
  step: number
  id?: string
  name?: string
  value?: Json
}
/** Forks are isolated. Replacement and resume stop at the fork, so downstream
 * external actions are never claimed to have run on changed inputs. */
export function branch(parent: Trace, options: Fork): Trace {
  const { mode, step } = options
  requireThat(integer(step) && step <= parent.events.length, 'Invalid branch step')
  const copy = structuredClone(parent)
  copy.id = options.id ?? crypto.randomUUID()
  copy.name = options.name ?? parent.name.slice(0, 78) + ' / ' + mode + ' @' + step
  copy.origin = { id: parent.id, step, mode }
  const selected = copy.events[step - 1]
  if (mode === 'guard') {
    for (const e of copy.events.slice(Math.max(0, step - 1))) if (e.kind === 'write') e.guard = true
  } else if (mode === 'resume') {
    copy.events.length = step
  } else {
    requireThat(selected?.kind === 'write', 'Select a write for this branch')
    if (mode === 'skip') selected.skip = true
    else if (mode === 'replace') {
      checkJson(options.value)
      selected.value = structuredClone(options.value as Json)
      selected.skip = false
      selected.guard = true
      selected.expected = replay(parent, step - 1).memory.get(selected.key)?.version ?? 0
      copy.events.length = step
    } else throw new InvalidTrace('Unsupported branch mode')
  }
  validateTrace(copy)
  return copy
}

/** The last value a named agent read or successfully wrote for each key.
 * This is an observed view, not a reconstruction of a model's private state. */
export function observed(trace: Trace, agent: string, until = trace.events.length) {
  const { frames, memory } = replay(trace, until)
  const values = new Map<string, { cell?: Cell; seenAt: number; stale: boolean }>()
  for (const f of frames) {
    const e = f.event
    if (e.agent !== agent) continue
    if (e.kind === 'read' || (e.kind === 'write' && f.after !== f.before)) {
      values.set(e.key, {
        cell: f.after,
        seenAt: f.step,
        stale: memory.get(e.key)?.version !== f.after?.version,
      })
    }
  }
  return values
}
