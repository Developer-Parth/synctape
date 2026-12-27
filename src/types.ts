import { useEffect, useRef } from 'react'
import {
  Bell,
  CalendarDays,
  Waypoints,
  Bot,
  Inbox,
  Headphones,
  Wrench,
  Eye,
  Pencil,
  Flag,
  MessageSquareText,
} from 'lucide-react'
import type { Entry, Frame, Trace } from '../sdk/index.js'

export type Select = (step: number) => void
export interface View {
  trace: Trace
  frames: Frame[]
  agents: string[]
  step: number
  select: Select
}
export const palette = ['#6ce4c2', '#ab9aff', '#ffbe77', '#85c4ff', '#f697c4', '#c9e885']
export const agentIcons = [Bell, CalendarDays, Headphones, Bot, Inbox, Waypoints]
export const kindIcons = { tool: Wrench, read: Eye, write: Pencil, checkpoint: Flag, note: MessageSquareText }
export const statusLabels = { conflict: 'Conflict', blocked: 'Blocked', skipped: 'Skipped', ok: 'OK' }
export const time = (ms: number) =>
  ms >= 60000
    ? Math.floor(ms / 60000) + 'm ' + ((ms % 60000) / 1000).toFixed(1) + 's'
    : (ms / 1000).toFixed(2) + 's'
export const pad = (n: number) => String(n).padStart(2, '0')
export function duration(t: Trace) {
  return t.events.at(-1)?.at ?? 0
}
export const keyOf = (e: Entry) => ('key' in e ? e.key : '')
export function download(t: Trace) {
  downloadBlob(new Blob([JSON.stringify(t)], { type: 'application/json' }), t.id + '.trace.json')
}
export function downloadBlob(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
export function useEventRef<T>(value: T) {
  const ref = useRef(value)
  useEffect(() => {
    ref.current = value
  })
  return ref
}
export const hasServer = document.documentElement.dataset.server === 'on'
