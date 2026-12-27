import { useMemo, useState } from 'react'
import { Download, Eye, FileCheck2, Files } from 'lucide-react'
import { redactTrace, replay, type Trace } from '../sdk/index.js'
import { download, pad } from './types.js'

export function BugReport({ trace, open }: { trace: Trace; open: (t: Trace) => void }) {
  const copy = useMemo(() => redactTrace(trace), [trace])
  const { frames, conflicts, blocked } = useMemo(() => replay(copy), [copy])
  const [error, setError] = useState('')
  const first = frames.find((f) => f.status === 'conflict') ?? frames.find((f) => f.status === 'blocked')
  const summary = [
    'SyncTape reproduction (' + copy.format + ')',
    frames.length + ' events | ' + conflicts + ' unsafe | ' + blocked + ' blocked',
    first && first.event.kind === 'write'
      ? 'Inspect write #' +
        pad(first.step) +
        ' (' +
        first.status +
        '). Expected v' +
        first.event.expected +
        ', current v' +
        (first.before?.version ?? 0) +
        '.'
      : 'No stale writes detected.',
    first?.basedOn ? 'Matching read #' + pad(first.basedOn) + '.' : '',
    first?.before ? 'Previous write #' + pad(first.before.step) + '.' : '',
    'The attached trace uses substituted labels, empty payloads and artificial timing.',
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <section className="redaction">
      <p className="description">
        This copy replaces names and keys, clears payloads and resets timestamps. It keeps event order, read
        dependencies, versions and guard settings. Review the pattern before sharing.
      </p>
      <div className="privacy">
        <FileCheck2 size={17} />
        The original stays in this tab. Nothing is uploaded.
      </div>
      <h3>Issue summary</h3>
      <pre aria-label="Issue summary">{summary}</pre>
      <details>
        <summary>
          <Files size={16} />
          Preview redacted JSON
        </summary>
        <pre aria-label="Redacted JSON">{JSON.stringify(copy, null, 2)}</pre>
      </details>
      {error && <p role="alert">{error}</p>}
      <button className="primary wide" onClick={() => download(copy)}>
        <Download />
        Download redacted JSON
      </button>
      <button
        className="outline wide"
        onClick={() => {
          try {
            open(copy)
          } catch (e) {
            setError((e as Error).message)
          }
        }}
      >
        <Eye />
        Inspect redacted copy
      </button>
    </section>
  )
}
