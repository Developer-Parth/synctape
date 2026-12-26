import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  Background,
  ReactFlow,
  Handle,
  Position,
  MarkerType,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  ChartGantt,
  Network,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  RotateCcw,
  ChevronDown,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { type View, time, pad, duration, agentIcons, kindIcons, palette } from './types.js'
import type { Frame } from '../sdk/index.js'
import '@xyflow/react/dist/style.css'

const accent = (color: string) => ({ '--accent': color }) as CSSProperties
const shortNames = new Map([
  ['Booking requested', 'Request'],
  ['Cancellation received', 'Message'],
  ['Read pending slot', 'Read slot'],
  ['Check request', 'Check'],
  ['Check calendar', 'Calendar'],
  ['Cancel booking', 'Cancel'],
  ['Confirm booking', 'Confirm'],
  ['Create booking', 'Create'],
  ['Save progress', 'Save state'],
  ['Read pending booking', 'Read'],
  ['Save confirmation task', 'Save'],
  ['Scheduler exited', 'Exit'],
  ['Resume after restart', 'Resume'],
  ['Confirm after restart', 'Confirm'],
])
function compact(title: string, room: number) {
  const short = shortNames.get(title) ?? title
  if (short.length * 6 + 41 <= room) return short
  const word = short.split(' ')[0]
  if (word.length * 6 + 40 <= room) return word
  return ''
}

function Lanes({ agents, frames, trace, step, select }: View) {
  const area = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(760)
  useEffect(() => {
    const target = area.current!
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect.width))
    observer.observe(target)
    return () => observer.disconnect()
  }, [])
  const dense = size < 510
  const laneHeight = dense ? 47 : 58
  const margin = dense ? 16 : 29
  const span = Math.max(1, duration(trace))
  const width = Math.max(size, (frames.length - 1) * (dense ? 29 : 42) + 2 * margin)
  const lanes = agents.map((a) => frames.filter((f) => f.event.agent === a))
  // Resolve coincident timestamps without falsifying the timestamps in the ruler.
  const points: number[] = []
  const space = dense ? 29 : 36
  for (const f of frames) {
    const i = f.step - 1
    const actual = margin + (f.event.at / span) * (width - margin * 2)
    const upper = width - margin - (frames.length - 1 - i) * space
    points.push(Math.min(upper, Math.max(actual, (points[i - 1] ?? -space) + space)))
  }
  const coords = frames.map((f) => ({
    x: points[f.step - 1],
    y: (agents.indexOf(f.event.agent) + 0.5) * laneHeight,
  }))
  const selected = frames[step - 1]
  const lineX = coords[step - 1]?.x ?? 0
  const selectedLane = selected ? agents.indexOf(selected.event.agent) : -1
  const numTicks = Math.max(2, Math.min(80, Math.round(width / (dense ? 70 : 115))))
  const gridTicks = Array.from(
    { length: numTicks + 1 },
    (_, i) => margin + ((width - 2 * margin) * i) / numTicks
  )
  const scroll = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroll.current!
    if (lineX < el.scrollLeft + margin || lineX > el.scrollLeft + size - margin) {
      el.scrollLeft = Math.max(0, lineX - size / 2)
    }
    if (selectedLane >= 0) {
      const y = selectedLane * laneHeight
      if (y < el.scrollTop || y + laneHeight + 32 > el.scrollTop + el.clientHeight) el.scrollTop = y
    }
  }, [lineX, selectedLane, size, laneHeight])
  return (
    <div className="lanes" style={{ '--lane-height': laneHeight + 'px' } as CSSProperties}>
      <div className="trackLabels">
        <div className="rulerTitle">Agents</div>
        <div ref={labels} className="labelsScroll">
          {agents.map((agent, i) => {
            const Icon = agentIcons[i % agentIcons.length]
            return (
              <div className="laneName" key={agent} style={accent(palette[i % palette.length])}>
                <span className="agentIcon">
                  <Icon size={16} />
                </span>
                <span title={agent}>{agent}</span>
              </div>
            )
          })}
        </div>
      </div>
      <div className="trackArea" ref={area}>
        <div
          ref={scroll}
          className="laneScroll"
          onScroll={(e) => {
            if (labels.current) labels.current.scrollTop = e.currentTarget.scrollTop
          }}
        >
          <div className="gridInk" style={{ width }}>
            <div className="timeRuler">
              {gridTicks.map((x, i) => (
                <span style={{ left: x }} key={i}>
                  {Number(((span * i) / numTicks / 1000).toFixed(2))}s
                </span>
              ))}
              <i className="playCap" style={{ left: lineX }} />
            </div>
            <div className="tracks">
              {gridTicks.map((x) => (
                <i className="gridStroke" style={{ left: x }} key={x} />
              ))}
              <svg
                className="connectors"
                aria-hidden="true"
                width={width}
                height={laneHeight * agents.length}
              >
                {frames.slice(1).map((f, i) => {
                  const a = coords[i],
                    b = coords[i + 1]
                  if (a.y === b.y) return null
                  const c = (a.x + b.x) / 2
                  return (
                    <path
                      key={i}
                      d={`M${a.x},${a.y} C${c},${a.y} ${c},${b.y} ${b.x},${b.y}`}
                      fill="none"
                      stroke={f.status === 'conflict' ? '#ee827a' : '#647083'}
                      strokeWidth="1.4"
                      opacity={f.step <= step ? 0.74 : 0.32}
                      strokeDasharray="3 3"
                    />
                  )
                })}
              </svg>
              <i className="playLine" style={{ left: lineX }} />
              {lanes.map((lane, i) => (
                <div className="lane" key={agents[i]} style={accent(palette[i % palette.length])}>
                  {lane.map((f, j) => {
                    const x = points[f.step - 1]
                    const next = lane[j + 1]
                    const previous = lane[j - 1]
                    const reverse =
                      !next && x > width - 90 && (!previous || x - points[previous.step - 1] > 238)
                    const room = reverse
                      ? 118
                      : Math.min(152, (next ? points[next.step - 1] - 23 : width - 8) - x + 14)
                    const Icon = kindIcons[f.event.kind]
                    const label =
                      pad(f.step) + ' · ' + f.event.agent + ' · ' + f.event.title + ' · ' + time(f.event.at)
                    const text = dense ? '' : compact(f.event.title, room)
                    return (
                      <button
                        aria-label={label}
                        title={label}
                        className={`cue ${reverse && !dense ? 'reverse' : ''} ${f.status} ${step === f.step ? 'current' : ''} ${step < f.step ? 'future' : ''}`}
                        style={{ left: x, maxWidth: text ? room : undefined }}
                        aria-pressed={step === f.step}
                        key={f.step}
                        onClick={() => select(f.step)}
                      >
                        <Icon size={14} />
                        {text && <span>{text}</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

type GraphNode = Node<{ frame: Frame; color: string }, 'event'>
function EventNode({ data, selected }: NodeProps<GraphNode>) {
  const { frame: f, color } = data
  const Icon = kindIcons[f.event.kind]
  return (
    <div className={`graphNode ${selected ? 'chosen' : ''} ${f.status}`} style={accent(color)}>
      <Handle type="target" position={Position.Left} />
      <small>
        {pad(f.step)} / {f.event.agent}
      </small>
      <b>
        <Icon size={14} />
        <span>{f.event.title}</span>
      </b>
      <Handle type="source" position={Position.Right} />
    </div>
  )
}
const nodeTypes = { event: EventNode }
function Flow({ agents, frames, step, select }: View) {
  const controls = useReactFlow()
  const { nodes, edges } = useMemo(() => {
    const amount = window.matchMedia('(max-width:720px)').matches ? 4 : 12
    const windowFrom = Math.max(0, Math.min(step - amount / 2, frames.length - amount))
    const slice = frames.slice(windowFrom, windowFrom + amount)
    const nodes: GraphNode[] = slice.map((f, i) => ({
      id: String(f.step),
      type: 'event',
      selected: f.step === step,
      selectable: false,
      position: { x: Math.floor(i / 2) * 218 + (i % 2) * 37, y: (i % 2) * 114 },
      data: { frame: f, color: palette[agents.indexOf(f.event.agent) % palette.length] },
    }))
    const edges: Edge[] = []
    for (const f of slice) {
      const add = (source: number, strong: boolean) => {
        if (source <= windowFrom) return
        const color = strong ? (f.status === 'conflict' ? '#ff8882' : '#6ce4c2') : '#515863'
        edges.push({
          id: source + '-' + f.step,
          source: String(source),
          target: String(f.step),
          type: 'smoothstep',
          style: { stroke: color, strokeWidth: strong ? 2 : 1.2 },
          markerEnd: { type: MarkerType.ArrowClosed, color },
          animated: strong && f.step === step,
        })
      }
      add(f.step - 1, false)
      const from = f.before?.step ?? f.basedOn
      if (from && from !== f.step - 1) add(from, true)
    }
    return { nodes, edges }
  }, [agents, frames, step])
  const first = nodes[0]?.id
  useEffect(() => {
    const handle = requestAnimationFrame(() => {
      void controls.fitView({ padding: 0.1, maxZoom: 1 })
    })
    return () => cancelAnimationFrame(handle)
  }, [first, controls])
  return (
    <div className="flow">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        colorMode="dark"
        minZoom={0.1}
        maxZoom={1.6}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        fitView
        onNodeClick={(_, node) => select(Number(node.id))}
        zoomOnScroll={false}
        preventScrolling={false}
      >
        <Background gap={16} size={1.1} color="#333842" />
      </ReactFlow>
      <div className="zoom">
        <button aria-label="Zoom out" onClick={() => void controls.zoomOut()}>
          <ZoomOut />
        </button>
        <button onClick={() => void controls.fitView({ padding: 0.1, maxZoom: 1 })}>Fit</button>
        <button aria-label="Zoom in" onClick={() => void controls.zoomIn()}>
          <ZoomIn />
        </button>
      </div>
      {frames.length > nodes.length && (
        <span className="windowLabel">
          Steps {first}–{nodes.at(-1)?.id}
        </span>
      )}
    </div>
  )
}
interface Props extends View {
  playing: boolean
  toggle: () => void
  speed: number
  setSpeed: (n: number) => void
}
export function Timeline(p: Props) {
  const [flow, setFlow] = useState(false)
  const { step, frames, select, speed, setSpeed, toggle, playing } = p
  const end = frames.length
  const at = frames[step - 1]?.event.at ?? 0
  return (
    <section className="panel timeline" aria-label="Replay timeline">
      <div className="timelineTop">
        <div className="tabs">
          <button className={!flow ? 'active' : ''} onClick={() => setFlow(false)}>
            <ChartGantt /> Timeline
          </button>
          <button className={flow ? 'active' : ''} onClick={() => setFlow(true)}>
            <Network /> Flow
          </button>
        </div>
        <div className="legend">
          {(['read', 'write', 'tool', 'checkpoint'] as const).map((k) => {
            const Icon = kindIcons[k]
            return (
              <span key={k}>
                <Icon size={13} />
                {k}
              </span>
            )
          })}
        </div>
        <span className="narrowOnly mono">{time(at)}</span>
      </div>
      {flow ? (
        <ReactFlowProvider>
          <Flow {...p} />
        </ReactFlowProvider>
      ) : (
        <Lanes {...p} />
      )}
      <div className="controls">
        <div className="transport">
          <button title="Restart" aria-label="Restart" onClick={() => select(0)}>
            <RotateCcw />
          </button>
          <button
            title="Previous event (←)"
            aria-label="Previous event"
            disabled={!step}
            onClick={() => select(step - 1)}
          >
            <SkipBack />
          </button>
          <button
            aria-label={playing ? 'Pause' : step === end ? 'Replay' : 'Play'}
            title="Play or pause (Space)"
            className="play"
            onClick={toggle}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button
            title="Next event (→)"
            aria-label="Next event"
            disabled={step === end}
            onClick={() => select(step + 1)}
          >
            <SkipForward />
          </button>
        </div>
        <div className="counter">
          <strong>{pad(step)}</strong> / {pad(end)}
        </div>
        <input
          type="range"
          min="0"
          max={end}
          value={step}
          onChange={(e) => select(Number(e.target.value))}
          aria-label="Scrub events"
          style={{ '--progress': (100 * step) / Math.max(end, 1) + '%' } as CSSProperties}
        />
        <div className="elapsed">
          {time(at)} <span>/ {time(duration(p.trace))}</span>
        </div>
        <label className="speed">
          <select aria-label="Playback speed" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {[0.25, 0.5, 1, 1.5, 2, 4].map((n) => (
              <option value={n} key={n}>
                {n}×
              </option>
            ))}
          </select>
          <ChevronDown size={13} />
        </label>
      </div>
    </section>
  )
}
