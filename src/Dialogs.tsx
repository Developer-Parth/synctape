import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Columns2,
  Check,
  ChevronRight,
  CircleSlash,
  Database,
  Download,
  FileJson,
  FileCheck2,
  HardDrive,
  GitBranch,
  History,
  Laptop,
  Plus,
  Pencil,
  Presentation,
  ShieldCheck,
  X,
} from 'lucide-react'
import { type Fork, type Mode, type Trace, type Json, type RunInfo, replay } from '../sdk/index.js'
import { download, hasServer, pad, useEventRef } from './types.js'

export function Dialog({
  title,
  close,
  children,
  wide = false,
  present = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  present?: boolean
}) {
  const el = useRef<HTMLDialogElement>(null)
  const onClose = useEventRef(close)
  useEffect(() => {
    const node = el.current!
    node.showModal()
    const cancel = (e: Event) => {
      e.preventDefault()
      onClose.current()
    }
    node.addEventListener('cancel', cancel)
    return () => {
      node.removeEventListener('cancel', cancel)
      node.close()
    }
  }, [onClose])
  return (
    <dialog
      ref={el}
      className={present ? 'present' : wide ? 'large' : ''}
      aria-labelledby="modal-title"
      onClick={(e) => {
        if (e.target === el.current) close()
      }}
    >
      <div className="dialogBody">
        <div className="dialogTitle">
          <h2 id="modal-title">{title}</h2>
          <button aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
const options = [
  {
    mode: 'guard',
    title: 'Enable version checks',
    icon: ShieldCheck,
    description: 'Reject stale writes starting here. Keep the recorded inputs for later events.',
  },
  {
    mode: 'skip',
    title: 'Skip this write',
    icon: CircleSlash,
    description: 'Ignore this mutation and replay the remaining recorded events.',
  },
  {
    mode: 'replace',
    title: 'Change the value',
    icon: Pencil,
    description: 'Use the current version, save your JSON and stop at this step.',
  },
  {
    mode: 'resume',
    title: 'Keep up to this step',
    icon: History,
    description: 'Trim later events. Export the branch or resume it with the SDK.',
  },
] as const

export function BranchForm({
  trace,
  step,
  fork,
}: {
  trace: Trace
  step: number
  fork: (options: Fork) => void
}) {
  const event = trace.events[step - 1]
  const write = event?.kind === 'write'
  const [mode, setMode] = useState<Mode>(write || step === 0 ? 'guard' : 'resume')
  const [name, setName] = useState('')
  const [raw, setRaw] = useState(write ? JSON.stringify(event.value, null, 2) : '')
  const [error, setError] = useState('')
  const fallback = trace.name.slice(0, 68) + ' / ' + mode + ' #' + pad(step)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        try {
          const value = mode === 'replace' ? (JSON.parse(raw) as Json) : undefined
          fork({ mode, name: name.trim() || fallback, step, value })
        } catch (err) {
          setError(err instanceof SyntaxError ? 'Enter valid JSON.' : (err as Error).message)
        }
      }}
    >
      <p className="description">
        Step {pad(step)} · {event?.title ?? 'Start of run'}. The original stays intact.
      </p>
      <div className="choices">
        {options.map((o) => {
          const Icon = o.icon
          if (step === 0 && o.mode === 'resume') return null
          if (!write && (o.mode === 'skip' || o.mode === 'replace')) return null
          return (
            <label key={o.mode} className={mode === o.mode ? 'choice chosen' : 'choice'}>
              <input
                type="radio"
                name="mode"
                value={o.mode}
                checked={mode === o.mode}
                onChange={() => {
                  setMode(o.mode)
                  setError('')
                }}
              />
              <Icon size={18} />
              <span>
                <b>{o.title}</b>
                <small>{o.description}</small>
              </span>
              {mode === o.mode && <Check size={16} />}
            </label>
          )
        })}
      </div>
      {mode === 'replace' && (
        <label className="field">
          Replacement JSON
          <textarea value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} />
        </label>
      )}
      <label className="field">
        Branch name
        <input
          maxLength={100}
          value={name}
          placeholder={fallback}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="wide primary">
        <GitBranch />
        Create branch
      </button>
    </form>
  )
}

export function Runs({
  items,
  active,
  open,
  loadFile,
  openRemote,
  compose,
  report,
  saved,
  compare,
}: {
  items: Trace[]
  active: Trace
  open: (trace: Trace) => void
  loadFile: () => void
  openRemote: (id: string) => void
  report: () => void
  saved: () => void
  compose: () => void
  compare: () => void
}) {
  const [remote, setRemote] = useState<RunInfo[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!hasServer) return
    const ctrl = new AbortController()
    fetch('/api/runs', { signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then(setRemote)
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true)
      })
    return () => ctrl.abort()
  }, [])
  return (
    <>
      <p className="description">Runs stay in this tab until you save or export them.</p>
      <div className="runList">
        <div className="recordingTools">
          <button className="newRun" onClick={compose}>
            <Plus />
            New recording
          </button>
          <button className="newRun" onClick={compare}>
            <Columns2 /> Compare recordings
          </button>
          <button className="newRun" onClick={report}>
            <FileCheck2 />
            Export for a bug report
          </button>
          <button className="newRun" onClick={saved}>
            <HardDrive />
            Saved on device
          </button>
        </div>
        <h3>In this tab</h3>
        {items.map((t) => {
          const f = replay(t)
          const Icon = t.origin ? GitBranch : FileJson
          return (
            <button key={t.id} onClick={() => open(t)}>
              <Icon size={18} />
              <span>
                <b>{t.name}</b>
                <small>
                  {t.events.length} event{t.events.length === 1 ? '' : 's'} · {f.conflicts} conflict
                  {f.conflicts === 1 ? '' : 's'} · {f.blocked} blocked
                </small>
              </span>
              {active.id === t.id ? <Check className="positive" /> : <ChevronRight />}
            </button>
          )
        })}
        {hasServer && (
          <>
            <h3>Local server</h3>
            {failed ? (
              <p role="alert">Unable to reach storage.</p>
            ) : !remote.length ? (
              <p className="description">No saved runs on this server yet.</p>
            ) : (
              remote.map((t) => (
                <button key={'server-' + t.id} onClick={() => openRemote(t.id)}>
                  <Database />
                  <span>
                    <b>{t.name}</b>
                    <small>
                      {t.id} · {t.revision} events
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))
            )}
          </>
        )}
      </div>
      <button className="outline wide" onClick={loadFile}>
        <FileJson />
        Import trace
      </button>
    </>
  )
}

export function Guide({ sample, present }: { sample: Trace; present: () => void }) {
  return (
    <div className="guide">
      <p>
        SyncTape replays what agents read, wrote and observed. Select a marker to see the state immediately
        after that event.
      </p>
      <button className="primary wide" onClick={present}>
        <Presentation />
        Start guided demo
      </button>
      <h3>Try the booking incident</h3>
      <ol>
        <li>
          Choose <b>Cancelled booking</b> from Runs. The scheduler reads version 1 at step 3.
        </li>
        <li>Support cancels the booking at step 8 and creates version 2.</li>
        <li>
          Select step 9. The scheduler still expects version 1. Choose <b>Replay with guard</b> to block the
          overwrite and compare outcomes.
        </li>
      </ol>
      <h3>Replay a worker restart</h3>
      <p>
        Open <b>Runs → Restarted scheduler</b> for a recorded MongoDB run. The worker exits after checkpoint
        #03. Support cancels at #06. A new process restores the earlier version and tries to confirm at #08.
      </p>
      <p>
        Choose <b>Runs → Compare recordings</b> and select <b>Restart with guard</b> to compare the separate
        database runs. Tap either event under the first difference to inspect it.
      </p>
      <h3>Replay controls</h3>
      <p>
        <kbd>Space</kbd> Play or pause &nbsp; <kbd>←</kbd> <kbd>→</kbd> Step through events &nbsp;{' '}
        <kbd>Home</kbd> Start &nbsp; <kbd>End</kbd> Finish
      </p>
      <p>
        Playback compresses idle gaps longer than 2 seconds. Closely spaced markers shift for readability. The
        log shows the recorded offsets. Flow shows up to 12 nearby events.
      </p>
      <h3>Use your own data</h3>
      <p>
        Try <b>Runs → New recording</b> to build a scenario in your browser. Open <b>Memory</b> and choose an
        agent to see if its last observation is stale.
      </p>
      <p>
        Use the TypeScript SDK or import a synctape/1 JSON file, up to 2 MiB and 2,000 events. A branch
        replays logged inputs. It never calls a model, sends a message or executes a tool.
      </p>
      <p className="privacy">
        <Laptop size={18} /> Files stay in memory unless you export or save them. Use Runs → Saved on device
        to keep a browser copy. Export saves the full recording. Use Runs → Export for a bug report for a
        redacted copy.
      </p>
      <button className="outline wide" onClick={() => download(sample)}>
        <Download />
        Download sample JSON
      </button>
      {!hasServer && /^https?:$/.test(location.protocol) && (
        <a className="outline wide offlineLink" href={location.pathname} download="SyncTape.html">
          <Download size={16} />
          Download offline viewer
        </a>
      )}
    </div>
  )
}
