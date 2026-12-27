// Node 24 can load the dependency-free replay module directly. The action
// never imports the recording as code or calls the agents named by its events.
import { appendFileSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { MAX_BYTES, parseTrace, replay } from '../sdk/trace.ts'

const env = process.env
function readRecording() {
  const root = realpathSync(env.GITHUB_WORKSPACE || process.cwd())
  const path = realpathSync(resolve(root, env.INPUT_TRACE || ''))
  const local = relative(root, path)
  if (!local || isAbsolute(local) || local.split(sep)[0] === '..') throw Error()
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > MAX_BYTES) throw Error()
  const trace = parseTrace(readFileSync(path, 'utf8'))
  if (trace.events.length === 0) throw Error()
  return trace
}
function check() {
  const policy = env.INPUT_FAIL_ON || 'conflict'
  if (!['conflict', 'finding', 'never'].includes(policy)) {
    console.error('::error::Unknown fail_on policy. Choose conflict, finding or never.')
    process.exitCode = 2
    return
  }
  let trace
  try {
    trace = readRecording()
  } catch {
    // An input, filename or parser error can include private trace content.
    console.error('::error::Expected a readable, nonempty SyncTape trace inside the workspace, up to 2 MiB.')
    process.exitCode = 2
    return
  }
  const { frames, conflicts, blocked } = replay(trace)
  const findings = frames.filter((f) => f.status === 'conflict' || f.status === 'blocked')
  const first = frames.find((f) => f.status === 'conflict')?.step ?? 0
  const fail = policy === 'finding' ? findings.length > 0 : policy === 'conflict' && conflicts > 0
  const result = policy === 'never' ? 'Report' : fail ? 'Failed' : 'Passed'
  const count = frames.length
  const outputs =
    'events=' +
    count +
    '\nconflicts=' +
    conflicts +
    '\nblocked=' +
    blocked +
    '\nfirst_conflict=' +
    first +
    '\n'
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, outputs)
  console.log(
    'SyncTape ' +
      result.toLowerCase() +
      ' | events ' +
      count +
      ' | unsafe ' +
      conflicts +
      ' | blocked ' +
      blocked
  )
  const lines = [
    '## SyncTape · ' + result,
    '',
    '| Events | Unsafe writes | Blocked writes | Policy |',
    '| ---: | ---: | ---: | --- |',
    '| ' + count + ' | ' + conflicts + ' | ' + blocked + ' | ' + policy + ' |',
    '',
  ]
  if (findings.length) {
    lines.push(
      '| Write | Matching read | Previous write | Expected | Current | Result |',
      '| ---: | ---: | ---: | ---: | ---: | --- |'
    )
    for (const f of findings.slice(0, 12)) {
      const row = [
        f.step,
        f.basedOn ?? 'unknown',
        f.before?.step ?? 'none',
        f.event.expected,
        f.before?.version ?? 0,
        f.status,
      ]
      lines.push('| ' + row.join(' | ') + ' |')
    }
    if (findings.length > 12) lines.push('', 'Showing the first 12 of ' + findings.length + ' findings.')
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n')
  if (fail) {
    const step = policy === 'finding' ? findings[0].step : first
    console.error(
      '::error::SyncTape rejected this recording. Inspect write #' + step + ' in the replay viewer.'
    )
    process.exitCode = 1
  }
}
try {
  check()
} catch {
  console.error('::error::SyncTape could not write the check results.')
  process.exitCode = 2
}
