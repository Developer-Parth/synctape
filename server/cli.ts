#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MongoClient } from 'mongodb'
import {
  branch,
  compareRuns,
  isolateWrite,
  parseTrace,
  redactTrace,
  replay,
  type Store,
} from '../sdk/index.js'
import { withRecording } from '../sdk/standalone.js'
import { MongoStore } from '../sdk/mongo.js'
import { booking } from '../sdk/scenarios.js'
import { createApi, FileStore } from './api.js'

async function main() {
  const [command = 'serve', path, candidate] = process.argv.slice(2)
  if (command === 'report' && path) {
    try {
      const trace = parseTrace(readFileSync(path, 'utf8'))
      if (!trace.events.length) throw Error()
      const report =
        candidate === undefined ? redactTrace(trace) : isolateWrite(trace, Number(candidate)).trace
      const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')
      process.stdout.write(withRecording(html, report))
    } catch {
      console.error('Could not build report. Check the recording, selected step and built viewer.')
      process.exitCode = 2
    }
    return
  }
  if ((command === 'redact' || command === 'repro') && path) {
    try {
      const input = parseTrace(readFileSync(path, 'utf8'))
      const trace = command === 'repro' ? isolateWrite(input, Number(candidate)).trace : redactTrace(input)
      console.log(JSON.stringify(trace))
    } catch {
      console.error(
        command === 'repro'
          ? 'Expected a valid trace and a one-based conflict or blocked write step.'
          : 'Could not redact. Check the trace file and its format.'
      )
      process.exitCode = 2
    }
    return
  }
  if (command === 'diff' && path && candidate) {
    const before = parseTrace(readFileSync(path, 'utf8'))
    const after = parseTrace(readFileSync(candidate, 'utf8'))
    const diff = compareRuns(before, after)
    // Keep keys, agent names and payloads out of automated comparison logs.
    console.log(JSON.stringify({ ...diff, changes: diff.changes.map(({ kind }) => kind) }, null, 2))
    if (diff.firstDifference !== null || diff.changes.length) process.exitCode = 1
    return
  }
  if (['check', 'guard', 'inspect'].includes(command) && path) {
    const trace = parseTrace(readFileSync(path, 'utf8'))
    if (command === 'guard') {
      console.log(JSON.stringify(branch(trace, { mode: 'guard', step: 0 })))
      return
    }
    const { memory, conflicts, blocked, frames } = replay(trace)
    if (command === 'check') {
      console.log(
        `${frames.length} event${frames.length === 1 ? '' : 's'}, ${conflicts} unsafe write${conflicts === 1 ? '' : 's'}, ${blocked} blocked`
      )
      if (conflicts) process.exitCode = 1
    } else {
      console.log(
        JSON.stringify(
          {
            conflicts,
            blocked,
            memory: Object.fromEntries(memory),
            findings: frames.filter((f) => f.status !== 'ok'),
          },
          null,
          2
        )
      )
    }
    return
  }
  if (command === 'demo') {
    console.log(JSON.stringify(await booking()))
    return
  }
  if (command !== 'serve') {
    console.log(
      'Usage: synctape serve | demo | check FILE | guard FILE | inspect FILE | redact FILE | repro FILE STEP | report FILE [STEP] | diff BEFORE AFTER'
    )
    if (!['--help', '-h', 'help'].includes(command)) process.exitCode = 2
    return
  }
  const port = Number(process.env.PORT || 4317)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port')
  const uri = process.env.MONGODB_URI
  const client = uri ? new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }) : null
  let store: Store
  if (client) {
    await client.connect()
    store = new MongoStore(client.db(process.env.MONGODB_DB || 'synctape'))
  } else store = new FileStore(resolve(process.env.SYNCTAPE_DIR || '.synctape'))
  const api = createApi(store)
  api.once('error', () => {
    console.error('Could not bind the local viewer. Check PORT.')
    process.exitCode = 2
    void client?.close()
  })
  api.listen(port, '127.0.0.1', () =>
    console.log(`SyncTape at http://127.0.0.1:${port} (${client ? 'MongoDB' : 'local files'})`)
  )
  const stop = () =>
    api.close(() => {
      void client?.close()
    })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}

main().catch((err) => {
  console.error(
    process.env.MONGODB_URI
      ? 'Could not start SyncTape. Check database access and configuration.'
      : err.message
  )
  process.exitCode = 2
})
