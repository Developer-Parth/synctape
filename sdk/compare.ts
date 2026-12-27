import { replay, validateTrace, type Cell, type Entry, type Trace } from './trace.js'

export interface MemoryChange {
  key: string
  kind: 'added' | 'removed' | 'changed' | 'revised'
  before?: Cell
  after?: Cell
}

// Validated JSON has no cycles. Object property order is irrelevant, array order matters.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]))
  if (Array.isArray(b)) return false
  const entries = Object.entries(a)
  return (
    entries.length === Object.keys(b).length &&
    entries.every(([k, v]) => Object.hasOwn(b, k) && equal(v, (b as Record<string, unknown>)[k]))
  )
}
function normalized(event: Entry) {
  // Only the top-level event offset is clock data. A nested field named "at" is user data.
  return event.kind === 'write' ? { ...event, at: 0, skip: event.skip ?? false } : { ...event, at: 0 }
}

/** Compare two complete recordings in event order, independent of run ids and clocks.
 * Steps are one-based. A missing event counts as the first difference. */
export function compareRuns(left: Trace, right: Trace) {
  validateTrace(left)
  validateTrace(right)
  const a = replay(left),
    b = replay(right)
  const changes: MemoryChange[] = []
  for (const key of [...new Set([...a.memory.keys(), ...b.memory.keys()])].sort()) {
    const before = a.memory.get(key),
      after = b.memory.get(key)
    if (!before) changes.push({ key, kind: 'added', after })
    else if (!after) changes.push({ key, kind: 'removed', before })
    else if (!equal(before.value, after.value)) changes.push({ key, kind: 'changed', before, after })
    else if (before.version !== after.version || before.agent !== after.agent)
      changes.push({ key, kind: 'revised', before, after })
  }
  let firstDifference: number | null = null
  for (let i = 0; i < Math.max(a.frames.length, b.frames.length); i++) {
    const x = a.frames[i],
      y = b.frames[i]
    if (!x || !y || x.status !== y.status || !equal(normalized(x.event), normalized(y.event))) {
      firstDifference = i + 1
      break
    }
  }
  const summary = (run: ReturnType<typeof replay>) => ({
    events: run.frames.length,
    conflicts: run.conflicts,
    blocked: run.blocked,
  })
  return { left: summary(a), right: summary(b), firstDifference, changes }
}
