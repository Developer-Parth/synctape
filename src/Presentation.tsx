import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Database,
  CalendarDays,
  ShieldCheck,
  ShieldOff,
  Timer,
  Eye,
} from 'lucide-react'
import { branch, observed, replay, type Cell, type Trace } from '../sdk/index.js'
import { pad, time } from './types.js'

/** This story only uses the bundled recording. Its cards read the very same
 * frames as the inspector. No user trace or tool is loaded by the demo URL. */
export function Presentation({ sample, inspect }: { sample: Trace; inspect: () => void }) {
  const [page, setPage] = useState(0)
  const [guard, setGuard] = useState(true)
  const { conflict, read, cancellation, remembered, protectedWrite } = useMemo(() => {
    const { frames } = replay(sample)
    const conflict = frames.find((f) => f.status === 'conflict')!
    const read = frames[conflict.basedOn! - 1]
    const cancellation = frames[conflict.before!.step - 1]
    const remembered = observed(sample, conflict.event.agent, cancellation.step).get('booking/1042')!.cell!
    const alternative = branch(sample, { mode: 'guard', step: conflict.step, id: 'preview-guarded' })
    const protectedWrite = replay(alternative).frames[conflict.step - 1]
    return { conflict, read, cancellation, remembered, protectedWrite }
  }, [sample])
  const attempt = guard ? protectedWrite : conflict
  const scenes = [
    {
      label: 'The incident',
      title: 'Why did a cancelled booking come back?',
      explanation:
        'Support cancelled a Friday appointment. Just ' +
        (conflict.event.at - cancellation.event.at) +
        '\u00a0ms later, the scheduler confirmed it. Let’s replay the two decisions.',
      left: 'After cancellation',
      right: 'After confirmation',
      a: conflict.before!,
      b: conflict.after!,
      caption: 'One booking, two agents writing to it.',
      offset: conflict.event.at,
    },
    {
      label: 'The read',
      title: 'The scheduler checks the booking.',
      explanation:
        'The appointment is pending. The scheduler remembers its version, then checks the calendar for an open slot.',
      left: 'Scheduler saw',
      right: 'Shared booking',
      a: read.before!,
      b: read.before!,
      caption: 'Both copies agree at read #' + pad(read.step) + '.',
      offset: read.event.at,
    },
    {
      label: 'The race',
      title: 'Support gets a cancellation.',
      explanation:
        'The customer changes their mind. Support updates the shared record while the scheduler still holds its earlier copy.',
      left: 'Scheduler remembers',
      right: 'Shared booking',
      a: remembered,
      b: cancellation.after!,
      caption: 'Write #' + pad(cancellation.step) + ' leaves the scheduler one version behind.',
      offset: cancellation.event.at,
    },
    {
      label: 'The overwrite',
      title: 'The stale write wins.',
      explanation:
        'The calendar has space. The scheduler confirms the appointment using version ' +
        remembered.version +
        '. The store accepts the write even though the booking has changed.',
      left: 'Before write #' + pad(conflict.step),
      right: 'After write #' + pad(conflict.step),
      a: conflict.before!,
      b: conflict.after!,
      caption: 'The confirmation overwrites the cancellation.',
      offset: conflict.event.at,
    },
    {
      label: 'The fix',
      title: 'Check the version before writing.',
      explanation:
        'Replay the same write with the version check on or off. The scheduler expects v' +
        remembered.version +
        ', but the latest record is v' +
        conflict.before!.version +
        '.',
      left: 'Original outcome',
      right: 'Replay outcome',
      a: conflict.after!,
      b: attempt.after!,
      caption:
        attempt.status === 'blocked'
          ? 'Write blocked. The booking stays cancelled.'
          : 'Write accepted. The booking is confirmed again.',
      offset: attempt.event.at,
    },
  ]
  const current = scenes[page]
  const last = page === scenes.length - 1
  const end = scenes.length - 1
  useEffect(() => {
    function navigate(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'ArrowLeft') setPage((p) => Math.max(0, p - 1))
      else if (e.key === 'ArrowRight') setPage((p) => Math.min(end, p + 1))
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', navigate)
    return () => window.removeEventListener('keydown', navigate)
  }, [end])
  const leftIsAgent = page === 1 || page === 2
  return (
    <section className="story" aria-label="Booking walkthrough">
      <div className="storyProgress" aria-label={'Part ' + (page + 1) + ' of ' + scenes.length}>
        {scenes.map(({ label }, i) => (
          <button
            key={label}
            aria-label={'Show ' + label.toLowerCase()}
            aria-current={i === page ? 'step' : undefined}
            className={i <= page ? 'lit' : ''}
            onClick={() => setPage(i)}
          />
        ))}
      </div>
      <div className="storyScene" aria-live="polite">
        <div className="storyMeta">
          <span>
            {pad(page + 1)} / {pad(scenes.length)} &nbsp; {current.label}
          </span>
          <span>
            <Timer size={16} />
            {time(current.offset)}
          </span>
        </div>
        <h3>{current.title}</h3>
        <p>{current.explanation}</p>
        <div className="storyVisual">
          <BookingCard cell={current.a} label={current.left} agent={leftIsAgent} />
          <ArrowRight className="storyArrow" />
          <BookingCard cell={current.b} label={current.right} />
        </div>
        <div className="storyResult">
          <span className={page === 3 || (last && !guard) ? 'negative' : last ? 'positive' : ''}>
            {current.caption}
          </span>
          {last && (
            <button
              type="button"
              role="switch"
              aria-label="Version check"
              aria-checked={guard}
              onClick={() => setGuard(!guard)}
            >
              {guard ? <ShieldCheck /> : <ShieldOff />} Version check {guard ? 'on' : 'off'}
              <i />
            </button>
          )}
        </div>
      </div>
      <div className="storyActions">
        <button
          className="outline"
          aria-label="Previous part"
          onClick={() => setPage(page - 1)}
          disabled={page === 0}
        >
          <ArrowLeft /> Back
        </button>
        <button className="primary" onClick={() => (last ? inspect() : setPage(page + 1))}>
          {last ? (
            <>
              Inspect original <Eye />
            </>
          ) : (
            <>
              Next <ArrowRight />
            </>
          )}
        </button>
      </div>
    </section>
  )
}

function BookingCard({ cell, label, agent = false }: { cell: Cell; label: string; agent?: boolean }) {
  const status = (cell.value as { status: string }).status
  return (
    <div className={'bookingCard ' + status}>
      <div>
        {agent ? <CalendarDays size={18} /> : <Database size={18} />}
        <code>v{cell.version}</code>
      </div>
      <span>{label}</span>
      <strong>{status}</strong>
    </div>
  )
}
