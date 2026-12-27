import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  ArrowUpLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Columns2,
  Database,
  Download,
  FolderOpen,
  GitBranch,
  HardDrive,
  History,
  ListTree,
  ShieldCheck,
  TriangleAlert,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { MAX_BYTES, type Fork, type Trace, branch, parseTrace, replay } from '../sdk/index.js'
import { booking, support, recovery } from '../sdk/scenarios.js'
import guardedRecording from '../examples/restart-guarded.json' with { type: 'json' }
import restartRecording from '../examples/restart.json' with { type: 'json' }
import { Offline } from './Offline.js'
import { SavedRuns } from './SavedRuns.js'
import { BugReport } from './BugReport.js'
import { Composer } from './Composer.js'
import { Timeline } from './Timeline.js'
import { Inspector, Log } from './Details.js'
import { Compare, PairPicker } from './Compare.js'
import { BranchForm, Dialog, Guide, Runs } from './Dialogs.js'
import { download, duration, hasServer, time, useEventRef } from './types.js'
import { Presentation } from './Presentation.js'
import './app.css'
import './presentation.css'

const protectedSample = parseTrace(JSON.stringify(guardedRecording))
const restartSample = parseTrace(JSON.stringify(restartRecording))

type Modal =
  | 'offline'
  | 'repro'
  | 'saved'
  | 'report'
  | 'pair'
  | 'demo'
  | 'runs'
  | 'branch'
  | 'compare'
  | 'guide'
  | 'compose'
  | null
const modalLinks = new Map<string, Modal>([
  ['#demo', 'demo'],
  ['#compare', 'pair'],
  ['#offline', 'offline'],
])
type Notice = { text: string; bad?: boolean }
function App({ samples, report }: { samples: Trace[]; report?: Trace }) {
  const [runs, setRuns] = useState(report ? [report, ...samples] : samples)
  const [trace, setTrace] = useState(
    ['#restart', '#compare'].includes(location.hash) ? restartSample : (report ?? samples[0])
  )
  const [step, setStep] = useState(trace.events.length)
  const [speed, setSpeed] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [modal, setModal] = useState<Modal>(modalLinks.get(location.hash) ?? null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [serverId, setServerId] = useState('')
  const [follow, setFollow] = useState(false)
  const [showLog, setShowLog] = useState(false)
  const [tab, setTab] = useState<'detail' | 'memory'>('detail')
  const file = useRef<HTMLInputElement>(null)
  const result = useMemo(() => replay(trace), [trace])
  const { frames, conflicts, blocked } = result
  const parent = runs.find((t) => t.id === trace.origin?.id)
  const agents = useMemo(() => [...new Set(trace.events.map((e) => e.agent))], [trace])
  const end = frames.length
  function select(n: number) {
    setFollow(false)
    setPlaying(false)
    setStep(Math.max(0, Math.min(end, n)))
  }
  useEffect(() => {
    const navigate = () => {
      const target = modalLinks.get(location.hash)
      if (location.hash === '#restart' || target === 'pair') open(restartSample)
      if (target) {
        setPlaying(false)
        setModal(target)
      } else setModal((old) => (old === 'demo' || old === 'pair' || old === 'offline' ? null : old))
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  function show(kind: Modal) {
    if (modal && modal === modalLinks.get(location.hash) && kind !== modal && location.protocol !== 'file:') {
      history.replaceState(null, '', location.pathname + location.search)
    }
    setPlaying(false)
    setModal(kind)
    setNotice(null)
  }
  function toggle() {
    setFollow(false)
    if (playing) {
      setPlaying(false)
      return
    }
    if (step === end) setStep(0)
    setPlaying(true)
  }
  function open(t: Trace, at = t.events.length) {
    if (location.hash === '#restart' && t.id !== restartSample.id && location.protocol !== 'file:') {
      history.replaceState(null, '', location.pathname + location.search)
    }
    show(null)
    setFollow(false)
    setTrace(t)
    setStep(at)
    setShowLog(false)
    setTab('detail')
  }
  function add(t: Trace) {
    if (!t.events.length) throw new Error('This run has no events yet.')
    const existing = runs.find((r) => r.id === t.id)
    if (existing && JSON.stringify(existing) === JSON.stringify(t)) {
      open(existing)
      return
    }
    if (existing) throw new Error('Run ID already in use. Use a new ID for a different recording.')
    if (runs.length >= 40) throw new Error('40 runs open. Export your work and reload to clear this session.')
    setRuns((old) => [t, ...old])
    open(t)
  }
  function fork(options: Fork) {
    const child = branch(trace, options)
    add(child)
    if (options.mode === 'guard') setStep(Math.min(end, Math.max(1, options.step)))
    if (options.mode === 'skip') setStep(options.step)
    if (options.mode === 'guard' || options.mode === 'skip') setModal('compare')
    else setNotice({ text: 'Branch created. Export to keep this run.' })
  }
  async function readFile(f?: File) {
    if (!f) return
    show(null)
    try {
      if (f.size > MAX_BYTES) throw new Error('Select a JSON trace up to 2 MiB.')
      add(parseTrace(await f.text()))
      setNotice({ text: 'Trace opened in this tab.' })
    } catch (err) {
      setNotice({ text: (err as Error).message, bad: true })
    }
  }
  async function openRemote(id: string) {
    show(null)
    try {
      const r = await fetch('/api/runs/' + encodeURIComponent(id))
      if (!r.ok) throw new Error('Could not load the run.')
      const next = parseTrace(await r.text())
      const existing = runs.find((t) => t.id === id)
      if (
        existing &&
        next.events.length >= existing.events.length &&
        JSON.stringify({ ...next, events: next.events.slice(0, existing.events.length) }) ===
          JSON.stringify(existing)
      ) {
        setRuns((old) => old.map((t) => (t.id === id ? next : t)))
        open(next)
      } else add(next)
      setServerId(id)
      setFollow(true)
    } catch (err) {
      setNotice({ text: (err as Error).message, bad: true })
    }
  }
  async function save() {
    setSaving(true)
    try {
      const res = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(trace),
      })
      if (!res.ok) throw Error((await res.json()).error || 'Could not save')
      setServerId(trace.id)
      setNotice({ text: 'Saved on this server.' })
    } catch (err) {
      setNotice({ text: (err as Error).message, bad: true })
    } finally {
      setSaving(false)
    }
  }
  useEffect(() => {
    if (!hasServer || !follow || serverId !== trace.id || modal) return
    const ctrl = new AbortController()
    let timer: number
    async function refresh() {
      try {
        const r = await fetch('/api/runs/' + encodeURIComponent(serverId), {
          signal: ctrl.signal,
          headers: { 'If-None-Match': '"' + trace.events.length + '"' },
        })
        if (r.status === 304) {
          timer = window.setTimeout(refresh, 1000)
          return
        }
        if (!r.ok) throw Error('Run unavailable. Following paused.')
        const next = parseTrace(await r.text())
        if (ctrl.signal.aborted) return
        if (
          next.events.length <= trace.events.length ||
          JSON.stringify({ ...next, events: next.events.slice(0, trace.events.length) }) !==
            JSON.stringify(trace)
        )
          throw Error('Run history changed. Following paused.')
        setRuns((old) => old.map((t) => (t.id === serverId ? next : t)))
        setTrace(next)
        setStep(next.events.length)
      } catch (err) {
        if (ctrl.signal.aborted) return
        setFollow(false)
        setNotice({ text: (err as Error).message, bad: true })
      }
    }
    timer = window.setTimeout(refresh, 800)
    return () => {
      ctrl.abort()
      window.clearTimeout(timer)
    }
  }, [serverId, trace, follow, modal])
  useEffect(() => {
    if (!playing) return
    if (step >= end) {
      setPlaying(false)
      return
    }
    const delay = frames[step].event.at - (frames[step - 1]?.event.at ?? 0)
    const timer = setTimeout(() => setStep((n) => n + 1), Math.max(180, Math.min(2000, delay)) / speed)
    return () => clearTimeout(timer)
  }, [step, frames, end, playing, speed])
  useEffect(() => {
    if (!notice || notice.bad) return
    const timer = setTimeout(() => setNotice(null), 3500)
    return () => clearTimeout(timer)
  }, [notice])
  const keys = useEventRef((e: KeyboardEvent) => {
    if (
      modal ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target as Element)?.closest('input,textarea,select,[contenteditable="true"]')
    )
      return
    switch (e.key) {
      case 'ArrowLeft':
        select(step - 1)
        break
      case 'ArrowRight':
        select(step + 1)
        break
      case 'Home':
        select(0)
        break
      case 'End':
        select(end)
        break
      case ' ':
        if ((e.target as Element)?.closest('button')) return
        toggle()
        break
      default:
        return
    }
    e.preventDefault()
  })
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [keys])
  const view = { trace, frames, step, agents, select }
  const loadFile = () => file.current?.click()
  const jump = () => {
    const matches = frames.filter((f) => f.status === (conflicts ? 'conflict' : 'blocked'))
    const target = matches.find((f) => f.step > step) ?? matches[0]
    if (target) {
      select(target.step)
      setShowLog(false)
      setTab('detail')
    }
  }
  function guard() {
    try {
      const first = frames.find((f) => f.status === 'conflict')!
      fork({ step: first.step, mode: 'guard', name: trace.name.slice(0, 78) + ' / Guarded' })
    } catch (err) {
      setNotice({ text: (err as Error).message, bad: true })
    }
  }
  const isSample = samples.some((t) => t.id === trace.id)
  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        void readFile(e.dataTransfer.files[0])
      }}
    >
      <header>
        <nav>
          <div className="brand">
            <svg aria-hidden="true" viewBox="0 0 36 36" fill="none">
              <path d="M3 18 11 5h21l-4 6H15l-4 7H3ZM33 18l-8 13H4l4-6h13l4-7h8Z" fill="currentColor" />
              <path d="m12 21 4-7h8l-4 7z" fill="currentColor" />
            </svg>
            SyncTape
          </div>
          <i className="divider" />
          <button className="switch" onClick={() => show('runs')}>
            <FolderOpen />
            Runs
            <ChevronDown size={14} />
          </button>
          <div className="spacer" />
          <button className="quiet" aria-label="Guide" title="Guide" onClick={() => show('guide')}>
            <BookOpen />
            <span>Guide</span>
          </button>
          {hasServer && serverId === trace.id && (
            <button
              className={follow ? 'quiet live' : 'quiet'}
              title={follow ? 'Pause live updates' : 'Follow live updates'}
              aria-label={follow ? 'Pause live updates' : 'Follow live updates'}
              aria-pressed={follow}
              onClick={() => {
                setPlaying(false)
                setFollow(!follow)
                setStep(end)
              }}
            >
              <Activity />
              <span>{follow ? 'Following' : 'Follow'}</span>
            </button>
          )}
          {hasServer && serverId !== trace.id && (
            <button
              disabled={saving}
              className="quiet"
              aria-label="Save to server"
              title="Save to server"
              onClick={() => void save()}
            >
              <HardDrive />
              <span>Save</span>
            </button>
          )}
          <i className="divider compactHide" />
          <button
            className="quiet"
            aria-label="Export trace"
            title="Export full JSON"
            onClick={() => download(trace)}
          >
            <Download />
            <span>Export</span>
          </button>
          <button className="outline import" aria-label="Import trace" title="Import JSON" onClick={loadFile}>
            <Upload />
            <span>Import</span>
          </button>
          <input
            type="file"
            accept=".json,application/json"
            ref={file}
            hidden
            onChange={(e) => {
              void readFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </nav>
      </header>
      <main>
        <div className="runHeading">
          <div className="runInfo">
            {parent && (
              <button onClick={() => open(parent)} className="link back">
                <ArrowUpLeft size={14} /> Original run
              </button>
            )}
            <div className="runName">
              <h1>{trace.name}</h1>
              {conflicts ? (
                <button className="finding conflict" onClick={jump}>
                  <TriangleAlert />
                  {conflicts} conflict{conflicts !== 1 ? 's' : ''}
                </button>
              ) : blocked ? (
                <button className="finding blocked" onClick={jump}>
                  <ShieldCheck />
                  {blocked} blocked
                </button>
              ) : (
                <span className="finding blocked">
                  <CheckCircle2 />
                  Clean
                </span>
              )}
            </div>
            <div className="metadata">
              <span className="runId" title={trace.id}>
                {isSample ? 'Sample' : trace.origin ? 'Branch' : 'Run'} / {trace.id.slice(0, 16)}
              </span>
              <i />
              <span>
                <Users />
                {agents.length} agent{agents.length !== 1 ? 's' : ''}
              </span>
              <span>
                <Activity />
                {end} event{end !== 1 ? 's' : ''}
              </span>
              <span>
                <Clock3 />
                {time(duration(trace))}
              </span>
            </div>
          </div>
          <div className="runActions">
            {!!conflicts && (
              <button className="primary runGuard" onClick={guard}>
                <ShieldCheck />
                Replay with guard
              </button>
            )}
            {parent && (
              <button className="outline" aria-label="Compare" onClick={() => show('compare')}>
                <Columns2 />
                <span>Compare</span>
              </button>
            )}
            <button className="outline" aria-label="Branch run" onClick={() => show('branch')}>
              <GitBranch />
              <span>
                Branch<span className="compactHide"> run</span>
              </span>
            </button>
          </div>
        </div>
        <Timeline
          {...view}
          key={trace.id}
          playing={playing}
          speed={speed}
          setSpeed={setSpeed}
          toggle={toggle}
        />
        {!!conflicts && (
          <button className="primary wide mobileGuard" onClick={guard}>
            <ShieldCheck />
            Replay with guard
          </button>
        )}
        <div className="mobileSwitch">
          <button
            className={!showLog && tab === 'detail' ? 'active' : ''}
            onClick={() => {
              setShowLog(false)
              setTab('detail')
            }}
          >
            <History /> Inspector
          </button>
          <button
            className={!showLog && tab === 'memory' ? 'active' : ''}
            onClick={() => {
              setShowLog(false)
              setTab('memory')
            }}
          >
            <Database /> Memory
          </button>
          <button className={showLog ? 'active' : ''} onClick={() => setShowLog(true)}>
            <ListTree /> Events ({end})
          </button>
        </div>
        <div className={'lower ' + (showLog ? 'showLog' : 'showDetails')}>
          <Log
            key={'log-' + trace.id}
            {...view}
            select={(n) => {
              select(n)
              setShowLog(false)
              setTab('detail')
            }}
          />
          <Inspector
            key={'details-' + trace.id}
            {...view}
            parentAvailable={!!parent}
            compare={() => show('compare')}
            openBranch={() => show('branch')}
            isolate={() => show('repro')}
            tab={tab}
            setTab={setTab}
          />
        </div>
        <footer>
          <span>
            <Database size={13} />
            {hasServer ? 'Local server' : 'Runs in this tab'}
          </span>
          <span>
            {playing
              ? 'Playing'
              : trace.id === restartSample.id || trace.id === protectedSample.id
                ? 'MongoDB recording'
                : isSample
                  ? 'Recorded example'
                  : 'Export to keep a copy'}
          </span>
          <span>SyncTape v0.1.0</span>
        </footer>
      </main>
      {dragging && (
        <div className="dropZone">
          <FileDrop />
        </div>
      )}
      {notice && (
        <div className={'notice ' + (notice.bad ? 'bad' : '')} role={notice.bad ? 'alert' : 'status'}>
          {notice.bad ? <TriangleAlert /> : <CheckCircle2 />}
          {notice.text}
          <button aria-label="Dismiss" onClick={() => setNotice(null)}>
            <X />
          </button>
        </div>
      )}
      {modal && (
        <Dialog
          title={
            {
              demo: 'SyncTape · Booking incident',
              offline: 'Take SyncTape offline',
              runs: 'Runs',
              pair: 'Compare recordings',
              report: 'Export for a bug report',
              repro: 'Isolate write',
              saved: 'Saved on device',
              guide: 'Replay guide',
              branch: 'Branch run',
              compare: 'Compare outcomes',
              compose: 'New recording',
            }[modal]
          }
          close={() => show(null)}
          wide={modal === 'compare' || modal === 'pair'}
          present={modal === 'demo'}
        >
          {modal === 'runs' && (
            <Runs
              compose={() => show('compose')}
              compare={() => show('pair')}
              report={() => show('report')}
              saved={() => show('saved')}
              items={runs}
              active={trace}
              open={open}
              loadFile={loadFile}
              openRemote={(id) => void openRemote(id)}
            />
          )}
          {modal === 'pair' && (
            <PairPicker
              items={runs}
              active={trace}
              preferred={
                trace.id === restartSample.id
                  ? protectedSample
                  : trace.id === protectedSample.id
                    ? restartSample
                    : (parent ?? runs.find((t) => t.id !== trace.id)!)
              }
              open={open}
            />
          )}
          {modal === 'offline' && <Offline />}
          {modal === 'saved' && <SavedRuns active={trace} runs={runs} open={add} />}
          {(modal === 'report' || modal === 'repro') && (
            <BugReport trace={trace} open={add} initialStep={modal === 'repro' ? step : 0} />
          )}
          {modal === 'compose' && <Composer finish={add} />}
          {modal === 'guide' && <Guide sample={samples[0]} present={() => show('demo')} />}
          {modal === 'demo' && <Presentation sample={samples[0]} inspect={() => open(samples[0])} />}
          {modal === 'branch' && <BranchForm trace={trace} step={step} fork={fork} />}
          {modal === 'compare' && parent && <Compare parent={parent} child={trace} open={open} />}
        </Dialog>
      )}
    </div>
  )
}
function FileDrop() {
  return (
    <span>
      <Upload /> Drop a SyncTape JSON file
    </span>
  )
}
const root = createRoot(document.getElementById('app')!)
Promise.all([booking(), support(), recovery(), restartSample, protectedSample])
  .then((samples) => {
    const raw = document.getElementById('synctape-recording')?.textContent
    const report = raw ? parseTrace(raw) : undefined
    if (report && (!report.events.length || samples.some((t) => t.id === report.id)))
      throw Error('Invalid embedded recording')
    root.render(<App samples={samples} report={report} />)
  })
  .catch(() =>
    root.render(<p>SyncTape could not open the recordings. Use a current browser with JavaScript enabled.</p>)
  )
