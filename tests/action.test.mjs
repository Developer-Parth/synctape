import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { booking } from '../dist/sdk/scenarios.js'

function run(t, content, policy, source = 'recording.json') {
  const dir = mkdtempSync(join(tmpdir(), 'synctape-action-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const target = join(dir, 'recording.json')
  const output = join(dir, 'out')
  const summary = join(dir, 'summary')
  writeFileSync(target, content)
  writeFileSync(output, '')
  writeFileSync(summary, '')
  if (source === 'outside.json') symlinkSync(process.execPath, join(dir, source), 'file')
  const env = {
    ...process.env,
    GITHUB_WORKSPACE: dir,
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    INPUT_TRACE: source,
    INPUT_FAIL_ON: policy ?? 'conflict',
  }
  const res = spawnSync(process.execPath, ['--experimental-strip-types', 'action/check.mjs'], {
    env,
    encoding: 'utf8',
  })
  return {
    code: res.status,
    logs: res.stdout + res.stderr,
    output: readFileSync(output, 'utf8'),
    summary: readFileSync(summary, 'utf8'),
  }
}
test('GitHub check fails on the unsafe write and reports numeric provenance only', async (t) => {
  const trace = await booking()
  trace.name = 'Private booking'
  trace.events[8].value = { private: 'sensitive payload' }
  const r = run(t, JSON.stringify(trace))
  assert.equal(r.code, 1)
  assert.equal(r.output, 'events=9\nconflicts=1\nblocked=0\nfirst_conflict=9\n')
  assert.ok(r.summary.includes('| 9 | 3 | 8 | 1 | 2 | conflict |'))
  assert.doesNotMatch(
    r.summary + r.logs + r.output,
    /Private booking|sensitive payload|booking\/1042|Scheduler/
  )
})
test('GitHub check distinguishes blocked writes from applied conflicts', async (t) => {
  const trace = JSON.stringify(await booking(true))
  const r = run(t, trace)
  assert.equal(r.code, 0)
  assert.match(r.output, /blocked=1/)
  assert.equal(run(t, trace, 'finding').code, 1)
  assert.equal(run(t, JSON.stringify(await booking()), 'never').code, 0)
})
test('invalid or empty input and unknown policies always fail the action', async (t) => {
  assert.equal(run(t, '{}', 'never').code, 2)
  assert.equal(run(t, JSON.stringify({ ...(await booking()), events: [] }), 'never').code, 2)
  assert.equal(run(t, JSON.stringify(await booking()), 'typo').code, 2)
  if (process.platform !== 'win32') assert.equal(run(t, '{}', 'never', 'outside.json').code, 2)
})
