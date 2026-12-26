import { useMemo, useState } from 'react'
import { Plus, ArrowRight, Undo2 } from 'lucide-react'
import { FORMAT, observed, replay, validateTrace, type Trace, type Entry } from '../sdk/index.js'
import { pad } from './types.js'

/** Build an incident interactively without a running agent or a server. */
export function Composer({ finish }: { finish: (trace: Trace) => void }) {
  const [draft, setDraft] = useState<Trace>(() => ({
    id: crypto.randomUUID(),
    format: FORMAT,
    startedAt: new Date().toISOString(),
    name: 'Untitled run',
    events: [],
  }))
  const [name, setName] = useState('')
  const [agent, setAgent] = useState('Agent A')
  const [kind, setKind] = useState<Entry['kind']>('write')
  const [key, setKey] = useState('ticket/1')
  const [title, setTitle] = useState('')
  const [payload, setPayload] = useState('{"status":"open"}')
  const [input, setInput] = useState('{}')
  const [expected, setExpected] = useState('')
  const [guard, setGuard] = useState(true)
  const [error, setError] = useState('')
  const cleanAgent = agent.trim()
  const cleanKey = key.trim()
  const result = useMemo(() => replay(draft), [draft])
  const last = useMemo(() => observed(draft, cleanAgent), [draft, cleanAgent]).get(cleanKey)
  const current = result.memory.get(cleanKey)?.version ?? 0
  const auto = last ? (last.cell?.version ?? 0) : current
  const hasKey = kind === 'read' || kind === 'write'
  const fallback = kind[0].toUpperCase() + kind.slice(1) + (hasKey ? ' ' + cleanKey : '')
  const names = [...new Set(['Agent A', 'Agent B', ...draft.events.map((e) => e.agent)])]
  function addEvent() {
    try {
      const base = { at: draft.events.length * 500, agent: cleanAgent, title: title.trim() || fallback }
      let e: Entry
      if (kind === 'read') e = { ...base, kind, key: cleanKey }
      else if (kind === 'write')
        e = {
          ...base,
          kind,
          key: cleanKey,
          expected: expected === '' ? auto : Number(expected),
          value: JSON.parse(payload),
          guard,
        }
      else if (kind === 'tool') e = { ...base, kind, input: JSON.parse(input), output: JSON.parse(payload) }
      else e = { ...base, kind, data: JSON.parse(payload) }
      const next = { ...draft, events: [...draft.events, e] }
      validateTrace(next)
      setDraft(next)
      setError('')
      setExpected('')
      setTitle('')
    } catch (err) {
      setError(
        err instanceof SyntaxError
          ? 'Use valid JSON. Put plain text inside double quotes.'
          : (err as Error).message
      )
    }
  }
  return (
    <div className="composer">
      <p className="description">
        Build a trace locally. Add events in execution order, 500 ms apart. Nothing is sent to a server.
      </p>
      <label className="field">
        Run name
        <input
          value={name}
          placeholder="Untitled run"
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          addEvent()
        }}
      >
        <div className="two">
          <label className="field">
            Agent
            <input
              maxLength={48}
              required
              list="agents"
              value={agent}
              onChange={(e) => {
                setAgent(e.target.value)
                setExpected('')
              }}
            />
          </label>
          <datalist id="agents">
            {names.map((n) => (
              <option value={n} key={n} />
            ))}
          </datalist>
          <label className="field">
            Action
            <select
              aria-label="Action"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Entry['kind'])
                setExpected('')
              }}
            >
              <option value="write">Write</option>
              <option value="read">Read</option>
              <option value="tool">Tool</option>
              <option value="checkpoint">Checkpoint</option>
              <option value="note">Note</option>
            </select>
          </label>
        </div>
        <div className="two">
          {hasKey && (
            <label className="field">
              Memory key
              <input
                required
                maxLength={128}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value)
                  setExpected('')
                }}
              />
            </label>
          )}
          <label className="field">
            Event title
            <input
              maxLength={144}
              placeholder={fallback}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        </div>
        {kind === 'tool' && (
          <label className="field">
            Input JSON
            <textarea value={input} onChange={(e) => setInput(e.target.value)} />
          </label>
        )}
        {kind !== 'read' && (
          <label className="field">
            {kind === 'tool' ? 'Output' : 'Value'} JSON
            <textarea value={payload} onChange={(e) => setPayload(e.target.value)} spellCheck={false} />
          </label>
        )}
        {kind === 'write' && (
          <>
            <div className="two">
              <label className="field">
                Expected version
                <input
                  type="number"
                  step={1}
                  min={0}
                  max={2000}
                  placeholder={String(auto)}
                  value={expected}
                  onChange={(e) => setExpected(e.target.value)}
                />
              </label>
              <label className="field">
                On conflict
                <select
                  aria-label="On conflict"
                  value={guard ? 'block' : 'overwrite'}
                  onChange={(e) => setGuard(e.target.value === 'block')}
                >
                  <option value="block">Block write</option>
                  <option value="overwrite">Overwrite</option>
                </select>
              </label>
            </div>
            <p className="explain">
              Current version {current}.{' '}
              {last ? 'Last seen by ' + cleanAgent + ': v' + auto + '.' : 'Defaults to the current version.'}
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="outline wide">
          <Plus /> Add event
        </button>
      </form>
      {!!draft.events.length && (
        <>
          <div className="draftTop">
            <b>{draft.events.length} recorded</b>
            <button
              className="link"
              onClick={() => {
                setDraft({ ...draft, events: draft.events.slice(0, -1) })
                setError('')
              }}
            >
              <Undo2 size={14} />
              Undo last
            </button>
          </div>
          <div className="draftEvents">
            {result.frames.slice(-4).map((f) => (
              <div key={f.step}>
                <code>{pad(f.step)}</code>
                <span>
                  {f.event.agent} · {f.event.title}
                </span>
                <b className={f.status === 'conflict' ? 'negative' : 'positive'}>{f.status}</b>
              </div>
            ))}
          </div>
        </>
      )}
      <button
        className="wide primary"
        disabled={!draft.events.length}
        onClick={() => {
          try {
            const t = { ...draft, name: name.trim() || 'Untitled run' }
            validateTrace(t)
            finish(t)
          } catch (err) {
            setError((err as Error).message)
          }
        }}
      >
        Open replay
        <ArrowRight />
      </button>
    </div>
  )
}
