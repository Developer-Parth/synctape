import { FORMAT, validateTrace, type Entry, type Trace } from './trace.js'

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
