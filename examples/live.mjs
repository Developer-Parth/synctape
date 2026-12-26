// Start the viewer with npm start in another terminal first.
import { setTimeout as wait } from 'node:timers/promises'
import { Tape } from '@developer-parth/synctape'
import { HttpStore } from '@developer-parth/synctape/http'

const store = new HttpStore(Number(process.env.PORT || 4317))
const tape = await Tape.create({ name: 'Live booking ' + new Date().toISOString().slice(11, 19), store })
const desk = tape.agent('Concierge')
const calendar = tape.agent('Scheduler')
const support = tape.agent('Support')
const key = 'booking/1042'

await desk.note('Booking requested', { slot: '14:30' })
console.log('Open Runs in the local viewer and select', tape.id)
await wait(4000)
await desk.write(key, { status: 'pending' }, { expected: 0, title: 'Create booking' })
await wait(1800)
const pending = await calendar.read(key, 'Read pending slot')
await calendar.capture(
  'Check calendar',
  { slot: '14:30' },
  async () => {
    await wait(1600)
    return { available: true, privateNote: 'This field stays with the caller.' }
  },
  (result) => ({ available: result.available })
)
await desk.checkpoint('Handoff', { next: 'resolve', booking: 1042 })
await wait(2000)
const current = await support.read(key, 'Cancellation received')
await wait(1500)
await support.write(key, { status: 'cancelled' }, { expected: current.version, title: 'Cancel booking' })
await wait(2400)
const result = await calendar.write(
  key,
  { status: 'confirmed' },
  {
    expected: pending.version,
    guard: !process.argv.includes('--unsafe'),
    title: 'Confirm booking',
  }
)
console.log('Scheduler:', result.status, 'Stored:', result.after.value)
