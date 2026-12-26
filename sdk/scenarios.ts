import { Tape, type Store } from './index.js'

/** Both the CLI and the offline viewer execute this same deterministic schedule. */
export async function booking(guard = false, store?: Store, id = guard ? 'booking-guarded' : 'booking-1042') {
  let now = Date.parse('2026-12-21T04:30:00.000Z')
  const clock = () => now
  const tape = await Tape.create({
    id,
    store,
    clock,
    name: guard ? 'Booking with guard' : 'Cancelled booking',
  })
  const intake = tape.agent('Concierge')
  const confirmation = tape.agent('Scheduler')
  const cancel = tape.agent('Support')
  const key = 'booking/1042'
  const slot = { slot: '14:30', day: 'Friday' }
  await intake.note('Booking requested', { request: 'Book Friday at 2:30 PM', id: 1042 })
  now += 350
  await intake.write(key, { ...slot, status: 'pending' }, { expected: 0, title: 'Create booking' })
  now += 450
  const held = await confirmation.read(key, 'Read pending slot')
  now += 350
  await confirmation.tool('Check calendar', slot, { available: true, hold: 'H-32' })
  now += 500
  await intake.checkpoint('Save progress', { next: 'resolve', booking: 1042 })
  now += 350
  await cancel.note('Cancellation received', { request: 'Please cancel my appointment.' })
  now += 300
  const last = await cancel.read(key, 'Check request')
  now += 400
  await cancel.write(
    key,
    { ...slot, status: 'cancelled' },
    { expected: last.version, title: 'Cancel booking' }
  )
  now += 700
  await confirmation.write(
    key,
    { ...slot, status: 'confirmed' },
    { expected: held.version, guard, title: 'Confirm booking' }
  )
  return tape.snapshot()
}

export async function support() {
  let now = Date.parse('2026-12-20T08:00:00.000Z')
  const tape = await Tape.create({ name: 'Issue triage', id: 'triage-0037', clock: () => now })
  const bot = tape.agent('Triage')
  const reviewer = tape.agent('Reviewer')
  const draft = tape.agent('Writer')
  await bot.note('Issue #37 received', { title: 'Chart disappears after resize' })
  now += 550
  await bot.tool('Find similar issues', { issue: 37 }, { candidates: [13] })
  now += 350
  await bot.write('issue/37', { state: 'duplicate', of: 13 }, { expected: 0, title: 'Suggest duplicate' })
  now += 330
  const initial = await draft.read('issue/37', 'Read suggestion')
  now += 440
  const previous = await reviewer.read('issue/37', 'Review suggestion')
  now += 440
  await reviewer.write(
    'issue/37',
    { state: 'open', label: 'regression' },
    { expected: previous.version, title: 'Keep issue open' }
  )
  now += 520
  await draft.write(
    'issue/37',
    { state: 'duplicate', reply: 'See #13' },
    { expected: initial.version, title: 'Attach stale draft' }
  )
  now += 410
  const fresh = await draft.read('issue/37', 'Refresh context')
  now += 410
  await draft.write(
    'draft/37',
    { reply: 'Can you share a reproduction?', sourceVersion: fresh.version },
    { expected: 0, title: 'Save new draft' }
  )
  return tape.snapshot()
}

export async function recovery() {
  let now = Date.parse('2026-12-19T10:00:00.000Z')
  const tape = await Tape.create({ name: 'Resume a report', id: 'report-2048', clock: () => now })
  const worker = tape.agent('Research')
  const editor = tape.agent('Editor')
  await worker.tool('Collect references', { topic: 'Lunar ice' }, { sources: ['A', 'B'] })
  now += 680
  await worker.write('references', ['A', 'B'], { expected: 0, title: 'Store sources' })
  now += 700
  await worker.checkpoint('Prepare handoff', { next: 'compose', reviewed: 2 })
  now += 1000
  await editor.note('Resume from checkpoint', { resumedAt: 3 })
  now += 300
  const refs = await editor.read('references', 'Recover sources')
  now += 800
  await editor.write(
    'report',
    { title: 'Water at the lunar poles', sources: refs.value ?? [] },
    { expected: 0, title: 'Save outline' }
  )
  return tape.snapshot()
}
