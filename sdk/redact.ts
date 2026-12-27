import { FORMAT, replay, InvalidTrace, validateTrace, type Entry, type Trace } from './trace.js'

const names = { read: 'Read', write: 'Write', tool: 'Tool call', note: 'Note', checkpoint: 'Checkpoint' }
/**
 * Rebuild from an allowlist. Keep the dependency structure needed for checking
 * versions. Remove timestamps, labels, provenance, tool data and payloads.
 * The pattern of activity can still be identifying. Review before sharing.
 */
export function redactTrace(source: Trace): Trace {
  validateTrace(source)
  const agents = new Map<string, string>()
  const keys = new Map<string, string>()
  function alias(map: Map<string, string>, input: string, prefix: string) {
    if (!map.has(input)) map.set(input, prefix + (map.size + 1))
    return map.get(input)!
  }
  const events = source.events.map((event, i): Entry => {
    const base = { at: i * 250, agent: alias(agents, event.agent, 'Agent '), title: names[event.kind] }
    switch (event.kind) {
      case 'read':
        return { ...base, kind: 'read', key: alias(keys, event.key, 'key-') }
      case 'write':
        return {
          ...base,
          kind: 'write',
          key: alias(keys, event.key, 'key-'),
          value: null,
          expected: event.expected,
          guard: event.guard,
          ...(event.skip ? { skip: true } : {}),
        }
      case 'tool':
        return { ...base, kind: 'tool', input: null, output: null }
      case 'note':
      case 'checkpoint':
        return { ...base, kind: event.kind, data: null }
    }
  })
  const copy: Trace = {
    format: FORMAT,
    id: 'redacted-' + crypto.randomUUID(),
    name: 'Redacted recording',
    startedAt: new Date(0).toISOString(),
    events,
  }
  validateTrace(copy)
  return copy
}

/** Preserve the selected decision, its matching read if present, and exactly
 * the successful writes needed to reach that version of this key. The source
 * mapping is for local navigation only and is deliberately outside the export.
 */
export function isolateWrite(source: Trace, step: number) {
  validateTrace(source)
  if (!Number.isSafeInteger(step) || step < 1 || step > source.events.length)
    throw new InvalidTrace('Select an existing event')
  const { frames } = replay(source, step)
  const selected = frames[step - 1]
  const write = selected.event
  if (write.kind !== 'write' || (selected.status !== 'conflict' && selected.status !== 'blocked'))
    throw new InvalidTrace('Select a conflict or blocked write')
  const kept = frames.filter(
    (f) =>
      f.step === step ||
      f.step === selected.basedOn ||
      (f.event.kind === 'write' && f.event.key === write.key && f.before !== f.after)
  )
  const trace = redactTrace({ ...source, events: kept.map((f) => f.event) })
  const sourceSteps = kept.map((f) => f.step)
  return { trace, sourceSteps }
}
