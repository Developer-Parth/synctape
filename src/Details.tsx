import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleSlash,
  Copy,
  Database,
  FileSearch,
  GitBranch,
  ListFilter,
  ListTree,
  Search,
  ShieldCheck,
  TriangleAlert,
  X,
} from 'lucide-react'
import { type Frame, type Cell, replay, observed } from '../sdk/index.js'
import { type View, time, pad, keyOf, kindIcons, statusLabels, palette } from './types.js'

export function Agent({ name, agents }: { name: string; agents: string[] }) {
  return (
    <span
      className="agent"
      style={{ '--accent': palette[agents.indexOf(name) % palette.length] } as CSSProperties}
    >
      <i />
      {name}
    </span>
  )
}
export function StatusTag({ frame }: { frame: Frame }) {
  const status = frame.status
  const Icon =
    status === 'conflict'
      ? TriangleAlert
      : status === 'skipped'
        ? CircleSlash
        : status === 'blocked'
          ? ShieldCheck
          : Check
  return (
    <span className={'tag ' + status}>
      <Icon size={13} />
      {statusLabels[status]}
    </span>
  )
}

export function Log({ frames, agents, step, select }: View) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [who, setWho] = useState('all')
  const log = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const visible = frames.filter(
    (f) =>
      (filter === 'all' || (filter === 'findings' ? f.status !== 'ok' : filter === f.event.kind)) &&
      (who === 'all' || agents[+who] === f.event.agent) &&
      [f.event.title, f.event.agent, keyOf(f.event), f.event.kind, f.status, String(f.step)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  useEffect(() => {
    if (!log.current) return
    if (!step) {
      log.current.scrollTop = 0
      return
    }
    if (!selected.current) return
    const top = selected.current.offsetTop
    const bottom = top + selected.current.offsetHeight
    if (top < log.current.scrollTop) log.current.scrollTop = top
    else if (bottom > log.current.scrollTop + log.current.clientHeight)
      log.current.scrollTop = bottom - log.current.clientHeight
  }, [step, filter, query, who])
  const reset = () => {
    setQuery('')
    setFilter('all')
    setWho('all')
  }
  return (
    <section className="panel log" aria-label="Event log">
      <div className="logBar">
        <h2>
          <ListTree />
          Events <span className="count">{visible.length}</span>
        </h2>
        <div className="search">
          <Search size={14} />
          <input
            type="search"
            aria-label="Search events"
            placeholder="Search events"
            onChange={(e) => setQuery(e.target.value)}
            value={query}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery('')}>
              <X size={14} />
            </button>
          )}
        </div>
        <label className="select">
          <ListFilter size={15} />
          <select aria-label="Event filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All events</option>
            <option value="findings">Findings</option>
            {['read', 'write', 'tool', 'note', 'checkpoint'].map((k) => (
              <option key={k} value={k}>
                {k[0].toUpperCase() + k.slice(1)}s
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
      </div>
      <div className="logGrid columnNames">
        <span>#</span>
        <span>Offset</span>
        <label className="who">
          <select aria-label="Filter by agent" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="all">Agent</option>
            {agents.map((agent, i) => (
              <option value={i} key={i}>
                {agent}
              </option>
            ))}
          </select>
          <ChevronDown size={12} />
        </label>
        <span>Action</span>
        <span>Result</span>
      </div>
      <div ref={log} className="rows">
        {visible.map((f) => {
          const e = f.event,
            Icon = kindIcons[e.kind]
          return (
            <button
              className={`logGrid row ${f.status} ${step === f.step ? 'selected' : ''}`}
              key={f.step}
              ref={step === f.step ? selected : null}
              data-step={f.step}
              aria-pressed={step === f.step}
              onClick={() => select(f.step)}
              title={e.title}
            >
              <span className="rowIndex">{pad(f.step)}</span>
              <span className="offset">{time(e.at)}</span>
              <Agent name={e.agent} agents={agents} />
              <span className="action">
                <Icon size={15} />
                <span>{e.title}</span>
              </span>
              <StatusTag frame={f} />
            </button>
          )
        })}
        {!visible.length && (
          <div className="nothing">
            No matching events{' '}
            <button className="link" onClick={reset}>
              Clear filters
            </button>
          </div>
        )}
      </div>
    </section>
  )
}

export function JsonBlock({ data, label }: { data: unknown; label: string }) {
  const [copied, set] = useState(false)
  const content = JSON.stringify(data, null, 2) ?? 'Not set'
  return (
    <div className="json">
      <div className="blockTitle">
        {label}
        {navigator.clipboard && (
          <button
            title="Copy JSON"
            aria-label={'Copy ' + label}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(content)
                set(true)
                setTimeout(() => set(false), 1200)
              } catch {
                window.prompt('Copy JSON', content)
              }
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        )}
      </div>
      <pre>{content}</pre>
    </div>
  )
}

function Change({ before, after, attempt }: { before?: Cell; after?: Cell; attempt?: { value: unknown } }) {
  return (
    <div className="changes">
      <JsonBlock label={before ? 'Before · v' + before.version : 'Before'} data={before?.value} />
      <ArrowRight size={14} />
      <JsonBlock
        label={attempt ? 'Attempted' : after ? 'After · v' + after.version : 'After'}
        data={attempt ? attempt.value : after?.value}
      />
    </div>
  )
}

function Memory({ trace, step, agents, select }: View) {
  const [scope, setScope] = useState('')
  const shared = replay(trace, step).memory
  const memory = scope
    ? observed(trace, scope, step)
    : new Map([...shared].map(([k, v]) => [k, { cell: v, stale: false, seenAt: v.step }]))
  const [query, setQuery] = useState('')
  const entries = [...memory.entries()].filter(([key]) =>
    key.toLowerCase().includes(query.toLowerCase().trim())
  )
  return (
    <div className="memory">
      <div className="memoryBar">
        <label className="select">
          <Database size={14} />
          <select
            aria-label="Memory scope"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value)
              setQuery('')
            }}
          >
            <option value="">Shared state</option>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
        <b>
          {memory.size} {memory.size === 1 ? 'key' : 'keys'}
        </b>
      </div>
      {scope && (
        <p className="explain">
          Last read or successful write by {scope} through step {pad(step)}.
        </p>
      )}
      {(memory.size > 1 || query) && (
        <input
          aria-label="Search keys"
          type="search"
          placeholder="Search memory keys"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {!entries.length && (
        <div className="nothing">{memory.size ? 'No matching keys' : 'No memory written yet.'}</div>
      )}
      {entries.map(([k, { cell, stale, seenAt }], i) => (
        <details key={scope + '|' + k} open={!i}>
          <summary>
            <ChevronDown size={15} />
            <code>{k}</code>
            <small className={stale ? 'negative' : ''}>
              {stale ? 'Stale · ' : ''}v{cell?.version ?? 0}
            </small>
          </summary>
          <JsonBlock data={cell?.value} label={scope ? 'Observed' : 'Stored value'} />
          {stale && (
            <JsonBlock data={shared.get(k)?.value} label={'Current · v' + (shared.get(k)?.version ?? 0)} />
          )}
          <div className="lastWriter">
            <Agent agents={agents} name={scope || cell!.agent} />
            <button className="link" onClick={() => select(seenAt)}>
              Step {pad(seenAt)} <ArrowUpRight size={14} />
            </button>
          </div>
        </details>
      ))}
    </div>
  )
}

interface DetailProps extends View {
  tab: 'detail' | 'memory'
  setTab: (tab: 'detail' | 'memory') => void
  compare: () => void
  openBranch: () => void
  isolate: () => void
  parentAvailable: boolean
}
export function Inspector(p: DetailProps) {
  const { step, frames, agents, select, tab, setTab, compare, parentAvailable, openBranch } = p
  const f = frames[step - 1],
    e = f?.event
  const unsafe = f?.status === 'conflict'
  const blocked = f?.status === 'blocked'
  const warn = unsafe || blocked
  const key = e && keyOf(e)
  const Kind = e && kindIcons[e.kind]
  return (
    <section className="panel inspector" aria-label="Event inspector">
      <div className="tabs">
        <button className={tab === 'detail' ? 'active' : ''} onClick={() => setTab('detail')}>
          <FileSearch />
          Inspector
        </button>
        <button className={tab === 'memory' ? 'active' : ''} onClick={() => setTab('memory')}>
          <Database />
          Memory
        </button>
        <span className="mono muted">#{pad(step)}</span>
      </div>
      {tab === 'memory' ? (
        <Memory {...p} />
      ) : !f ? (
        <div className="nothing">Press play or select an event to inspect it.</div>
      ) : (
        <div className="details" key={step}>
          <div className="detailTitle">
            <h2>{e.title}</h2>
            <StatusTag frame={f} />
          </div>
          <div className="detailMeta">
            <Agent agents={agents} name={e.agent} />
            <i />
            <span>
              <Kind size={13} />
              {e.kind}
            </span>
            <i />
            <time>{time(e.at)}</time>
          </div>
          {key && (
            <div className="keyPath">
              <Database size={14} />
              <code>{key}</code>
            </div>
          )}
          {warn && e.kind === 'write' && (
            <div className={'warning ' + f.status}>
              <div>
                {unsafe ? <TriangleAlert size={16} /> : <ShieldCheck size={17} />}
                <b>{unsafe ? 'Stale write detected' : 'Stale write blocked'}</b>
              </div>
              <p>
                {e.agent} expected <b>v{e.expected}</b>
                {f.before ? (
                  <>
                    {' '}
                    but {f.before.agent} had already written <b>v{f.before.version}</b>.
                  </>
                ) : (
                  <> but the key did not exist.</>
                )}{' '}
                {unsafe ? 'The newer value was overwritten.' : 'The stored value was preserved.'}
              </p>
              <div className="jump">
                {f.basedOn && (
                  <button onClick={() => select(f.basedOn!)}>
                    Read #{pad(f.basedOn)}
                    <ArrowUpRight />
                  </button>
                )}
                {f.before && (
                  <button onClick={() => select(f.before!.step)}>
                    Write #{pad(f.before.step)}
                    <ArrowUpRight />
                  </button>
                )}
                <button onClick={p.isolate}>
                  Isolate write <ArrowUpRight />
                </button>
              </div>
            </div>
          )}
          {e.kind === 'write' && (
            <>
              {!warn && (
                <div className="versions">
                  <span>
                    Expected <b>v{e.expected}</b>
                  </span>
                  <span>
                    Found <b>v{f.before?.version ?? 0}</b>
                  </span>
                  <span>{e.skip ? 'Skipped' : e.guard ? 'Guard on' : 'Guard off'}</span>
                </div>
              )}
              <Change
                before={f.before}
                after={f.after}
                attempt={blocked || e.skip ? { value: e.value } : undefined}
              />
            </>
          )}
          {e.kind === 'read' && (
            <>
              <JsonBlock
                label={f.before ? 'Read · v' + f.before.version : 'Missing · v0'}
                data={f.before?.value}
              />
              {f.before && (
                <button className="link" onClick={() => select(f.before!.step)}>
                  Written by {f.before.agent} at #{pad(f.before.step)} <ArrowUpRight size={14} />
                </button>
              )}
            </>
          )}
          {e.kind === 'tool' && (
            <>
              <JsonBlock label="Input" data={e.input} />
              <JsonBlock label="Output" data={e.output} />
            </>
          )}
          {(e.kind === 'note' || e.kind === 'checkpoint') && (
            <JsonBlock label={e.kind === 'checkpoint' ? 'Resume state' : 'Payload'} data={e.data} />
          )}
          {parentAvailable ? (
            <button className="outline wide" onClick={compare}>
              <CheckCircle2 />
              Compare with parent
            </button>
          ) : (
            <button className="outline wide" onClick={openBranch}>
              <GitBranch />
              Branch from this step
            </button>
          )}
        </div>
      )}
    </section>
  )
}
