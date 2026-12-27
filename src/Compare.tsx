import { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, Database, ArrowUpRight, ArrowLeftRight } from 'lucide-react'
import { compareRuns, replay, type Trace } from '../sdk/index.js'
import { JsonBlock } from './Details.js'
import { pad, statusLabels } from './types.js'

type OpenRun = (t: Trace, step?: number) => void

export function Compare({
  parent,
  child,
  open,
  pair = false,
}: {
  parent: Trace
  child: Trace
  open: OpenRun
  pair?: boolean
}) {
  const { left, right, firstDifference, changes } = useMemo(() => compareRuns(parent, child), [parent, child])
  const labels = pair ? ['Run A', 'Run B'] : ['Original', 'Branch']
  const [limit, setLimit] = useState(12)
  return (
    <>
      {!pair && (
        <p className="description">
          Final memory across both runs. The branch begins at step {pad(child.origin!.step)}.
        </p>
      )}
      <div className="compare runStats">
        {[parent, child].map((t, i) => {
          const r = i ? right : left
          return (
            <div key={t.id}>
              {!pair && (
                <>
                  <small>{labels[i]}</small>
                  <h3>{t.name}</h3>
                </>
              )}
              <span className={r.conflicts ? 'negative' : 'positive'}>
                {r.conflicts} unsafe · {r.blocked} blocked
              </span>
            </div>
          )
        })}
      </div>
      {pair && (
        <div className="firstDifference" aria-live="polite">
          {firstDifference === null ? (
            <span className="positive">
              <CheckCircle2 size={15} /> Events match apart from timing.
            </span>
          ) : (
            <>
              <b>First difference · #{pad(firstDifference)}</b>
              <div className="compare">
                {[parent, child].map((run, i) => {
                  const event = run.events[firstDifference - 1]
                  const frame = event ? replay(run, firstDifference).frames[firstDifference - 1] : null
                  const status =
                    frame &&
                    (event.kind === 'write' && frame.status === 'ok' ? 'Applied' : statusLabels[frame.status])
                  return frame ? (
                    <button
                      key={run.id}
                      aria-label={'Inspect ' + labels[i] + ' step ' + firstDifference}
                      onClick={() => open(run, firstDifference)}
                    >
                      <span>
                        <b className={frame.status === 'conflict' ? 'negative' : 'positive'}>
                          {i ? 'B' : 'A'} · {status}
                        </b>
                        <span className="diffEvent">{event.title}</span>
                        {event.kind === 'write' && (
                          <span className="diffGuard">Guard {event.guard ? 'on' : 'off'}</span>
                        )}
                      </span>
                      <ArrowUpRight size={14} />
                    </button>
                  ) : (
                    <span key={run.id}>Run ended</span>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}
      <div className="diffs">
        {changes.length === 0 && (
          <p className="emptyDiff">
            <CheckCircle2 size={18} />
            No final memory differences.
          </p>
        )}
        {changes.slice(0, limit).map(({ key, before, after, kind }) => (
          <div key={key}>
            <div className="keyPath">
              <Database size={14} />
              <code>{key}</code>
              <span className="diffKind">{kind}</span>
            </div>
            <div className="compare">
              {[before, after].map((v, i) => (
                <div key={i}>
                  <JsonBlock label={labels[i] + ' · v' + (v?.version ?? 0)} data={v?.value} />
                  {v && (
                    <p className="lastWriter">
                      {v.agent} · #{pad(v.step)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
        {changes.length > limit && (
          <button className="outline wide moreKeys" onClick={() => setLimit((n) => n + 12)}>
            Show more keys ({changes.length - limit} left)
          </button>
        )}
      </div>
      <div className="buttons">
        <button className="outline" onClick={() => open(parent)}>
          {pair ? 'View run A' : 'View original'}
        </button>
        <button className="primary" onClick={() => open(child)}>
          {pair ? 'View run B' : 'View branch'} <ArrowRight />
        </button>
      </div>
    </>
  )
}

export function PairPicker({
  items,
  active,
  preferred,
  open,
}: {
  items: Trace[]
  active: Trace
  preferred: Trace
  open: OpenRun
}) {
  const [a, setA] = useState(active)
  const [b, setB] = useState(preferred)
  function picker(label: string, run: Trace, other: Trace, change: (t: Trace) => void) {
    return (
      <label className="field">
        {label}
        <select
          aria-label={label}
          value={run.id}
          onChange={(e) => change(items.find((t) => t.id === e.target.value)!)}
        >
          {items.map((t) => (
            <option key={t.id} value={t.id} disabled={t.id === other.id}>
              {t.name} · {t.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <>
      <p className="description">
        Compare events in order, ignoring time offsets. Select the first difference to open that step.
      </p>
      <div className="pickRuns">
        {picker('Run A', a, b, setA)}
        <button
          className="outline"
          aria-label="Swap runs"
          title="Swap runs"
          onClick={() => {
            setA(b)
            setB(a)
          }}
        >
          <ArrowLeftRight />
        </button>
        {picker('Run B', b, a, setB)}
      </div>
      <Compare key={a.id + ':' + b.id} parent={a} child={b} pair open={open} />
    </>
  )
}
