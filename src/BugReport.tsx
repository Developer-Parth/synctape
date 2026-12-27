import { useMemo, useState } from 'react'
import { Download, Eye, FileCheck2, Files } from 'lucide-react'
import { isolateWrite, redactTrace, replay, type Trace } from '../sdk/index.js'
import { standalone, withRecording } from '../sdk/standalone.js'
import { download, downloadBlob, pad } from './types.js'

export function BugReport({
  trace,
  open,
  initialStep,
}: {
  trace: Trace
  open: (t: Trace) => void
  initialStep: number
}) {
  const [focus, setFocus] = useState(initialStep)
  const options = useMemo(
    () => replay(trace).frames.filter((f) => f.status === 'blocked' || f.status === 'conflict'),
    [trace]
  )
  const { trace: copy, sourceSteps } = useMemo(
    () => (focus ? isolateWrite(trace, focus) : { trace: redactTrace(trace), sourceSteps: [] }),
    [trace, focus]
  )
  const { frames, conflicts, blocked } = useMemo(() => replay(copy), [copy])
  const [error, setError] = useState('')
  const first = focus
    ? frames.at(-1)
    : (frames.find((f) => f.status === 'conflict') ?? frames.find((f) => f.status === 'blocked'))
  function saveReport() {
    try {
      const source = (id: string) => {
        const value = document.getElementById(id)?.textContent
        if (!value) throw Error()
        return value
      }
      const html = standalone(source('synctape-style'), source('synctape-engine'), source('synctape-notices'))
      const report = withRecording(html, copy)
      downloadBlob(new Blob([report], { type: 'text/html;charset=utf-8' }), 'SyncTape-report.html')
    } catch {
      setError('Offline report unavailable. Download the redacted JSON instead.')
    }
  }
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
      {options.length > 0 && (
        <label className="field scopeChoice">
          Report scope
          <select value={focus} onChange={(e) => setFocus(Number(e.target.value))}>
            <option value={0}>All {trace.events.length} events</option>
            {options.map((f) => (
              <option key={f.step} value={f.step}>
                Write #{pad(f.step)} · {f.status}
              </option>
            ))}
          </select>
        </label>
      )}
      {focus > 0 && (
        <div className="reproInfo" aria-live="polite">
          <b>
            {trace.events.length} events reduced to {copy.events.length}
          </b>
          <p>
            Includes earlier writes that changed this key{first?.basedOn ? ', the matching read' : ''} and the
            selected attempt. The copy renumbers the steps.
          </p>
          <details>
            <summary>Original step numbers</summary>
            <code>{sourceSteps.map((s) => '#' + pad(s)).join(' → ')}</code>
          </details>
        </div>
      )}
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
      <button className="primary wide" onClick={saveReport}>
        <Download />
        Download offline report
      </button>
      <button className="outline wide" onClick={() => download(copy)}>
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
