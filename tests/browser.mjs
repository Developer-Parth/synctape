// Exercise the actual packaged artifact in a browser, including pure file:// use.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { MemoryStore, parseTrace, replay, Tape } from '@developer-parth/synctape'
import { createApi } from '@developer-parth/synctape/server'
import { booking } from '../dist/sdk/scenarios.js'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const offline = new URL('../dist/web/index.html', import.meta.url).href
const store = new MemoryStore()
const server = createApi(store)
const failures = []
let checks = 0
const check = (msg) => {
  console.log('✓', msg)
  checks++
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const text = (page, s) => page.getByText(s, { exact: true }).first().waitFor()
const file = (data) => ({
  name: 'sample.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(data)),
})

async function open(width, uri = offline) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 700 })
  page.setDefaultTimeout(4500)
  page.on('pageerror', (err) => failures.push(err.message))
  if (uri === offline)
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) failures.push('Unexpected external request')
    })
  await page.goto(uri)
  await text(page, 'Cancelled booking')
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  return page
}

try {
  const page = await open(1366)
  await text(page, 'Stale write detected')
  await click(page, 'Read #03')
  await text(page, 'Read · v1')
  await click(page, '1 conflict')
  await click(page, 'Write #08')
  await click(page, 'Memory')
  await page.getByLabel('Memory scope').selectOption('Scheduler')
  await text(page, 'Stale · v1')
  assert.match(await page.locator('.memory').innerText(), /cancelled/)
  await click(page, 'Inspector')
  check('Provenance links and agent-specific stale memory')

  await click(page, 'Replay with guard')
  await text(page, 'Compare outcomes')
  assert.match(await page.locator('dialog').innerText(), /confirmed/)
  assert.match(await page.locator('dialog').innerText(), /cancelled/)
  await click(page, 'View branch')
  await text(page, 'Stale write blocked')
  const [download] = await Promise.all([page.waitForEvent('download'), click(page, 'Export trace')])
  const exported = parseTrace(await readFile(await download.path(), 'utf8'))
  assert.equal(replay(exported).blocked, 1)
  await click(page, 'Original run')
  await text(page, 'Stale write detected')
  check('Compare, export, original recovery')

  await click(page, 'Branch run')
  await page.getByText('Change the value', { exact: true }).click()
  await page.locator('textarea').fill('{')
  await click(page, 'Create branch')
  await text(page, 'Enter valid JSON.')
  await page.locator('textarea').fill('{"status":"hold"}')
  await page.getByPlaceholder(/replace/).fill('Manual review')
  await click(page, 'Create branch')
  await text(page, 'Manual review')
  await click(page, 'Memory')
  assert.match(await page.locator('.memory').innerText(), /hold/)
  await click(page, 'Original run')
  await click(page, 'Branch run')
  await page.getByText('Skip this write', { exact: true }).click()
  await click(page, 'Create branch')
  await click(page, 'View branch')
  assert.match(await page.locator('.inspector').innerText(), /Skipped/)
  check('Invalid JSON handling, replacement and skip branches')

  await click(page, 'Original run')
  await click(page, 'Restart')
  await click(page, 'Branch run')
  assert.equal(await page.getByText('Keep up to this step').count(), 0)
  await click(page, 'Create branch')
  await text(page, 'Compare outcomes')
  await click(page, 'View branch')
  await text(page, '1 blocked')
  await click(page, 'Original run')
  await click(page, 'Restart')
  check('Branch before the first event without producing an empty trace')
  await page.getByLabel('Playback speed').selectOption('4')
  await click(page, 'Play')
  await button(page, 'Replay').waitFor()
  await page.keyboard.press('ArrowLeft')
  await text(page, '#08')
  await page.locator('input[type=range]').fill('5')
  await text(page, 'Resume state')
  await click(page, 'Branch run')
  await click(page, 'Create branch')
  await text(page, '5 events')
  check('Transport, keyboard, scrubbing and checkpoint forks')

  await click(page, 'Original run')
  await page.getByLabel('Search events').fill('booking')
  assert.equal(await page.locator('.row').count(), 6)
  await click(page, 'Clear search')
  await page.getByLabel('Event filter').selectOption('findings')
  assert.equal(await page.locator('.row').count(), 1)
  await page.getByLabel('Event filter').selectOption('all')
  await page.getByLabel('Filter by agent').selectOption('2')
  assert.equal(await page.locator('.row').count(), 3)
  await click(page, 'Flow')
  await page.locator('.react-flow__node').first().waitFor()
  await page.locator('.react-flow__node').first().click()
  await text(page, '#01')
  await click(page, 'Zoom in')
  await click(page, 'Fit')
  await click(page, 'Timeline')
  check('Filtering and interactive flow graph')

  const input = page.locator('input[type=file]')
  await input.setInputFiles(file({ bad: true }))
  await page.getByRole('alert').waitFor()
  await click(page, 'Dismiss')
  const custom = await booking(true, undefined, 'external')
  custom.name = '<b>literal markup</b>'
  await input.setInputFiles(file(custom))
  await text(page, custom.name)
  assert.equal(await page.locator('h1 b').count(), 0)
  await click(page, 'Runs')
  await page.getByText('Issue triage', { exact: true }).click()
  await text(page, '1 blocked')
  await click(page, 'Guide')
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.close()
  check('Import validation, literal text, samples and help')

  for (const width of [320, 360, 390, 430, 768, 960, 1440]) {
    const screen = await open(width)
    if (width < 700) {
      await click(screen, 'Events (9)')
      await screen.locator('[data-step="8"]').click()
      await text(screen, 'After · v2')
    }
    await click(screen, 'Replay with guard')
    await text(screen, 'Compare outcomes')
    const fits = await screen.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1)
    assert.ok(fits, 'Dialog overflow ' + width)
    await click(screen, 'View branch')
    await text(screen, 'Stale write blocked')
    await screen.close()
    check('Responsive replay at ' + width + 'px')
  }

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1280, 720],
  ]) {
    const demo = await open(width)
    await demo.setViewportSize({ width, height })
    await demo.goto(offline + '#demo')
    await demo.getByRole('heading', { name: 'Why did a cancelled booking come back?' }).waitFor()
    const dialog = demo.locator('dialog')
    const cards = dialog.locator('.bookingCard strong')
    const versionCheck = dialog.getByRole('switch', { name: 'Version check' })
    for (let step = 1; step <= 5; step++) {
      assert.equal(
        await dialog.evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
        ),
        true,
        'Presentation overflow at ' + width + ' step ' + step
      )
      if (step === 3) assert.deepEqual(await cards.allTextContents(), ['pending', 'cancelled'])
      if (step === 2) await demo.keyboard.press('ArrowRight')
      else if (step < 5) await click(demo, 'Next')
    }
    assert.deepEqual(await cards.allTextContents(), ['confirmed', 'cancelled'])
    await versionCheck.click()
    assert.deepEqual(await cards.allTextContents(), ['confirmed', 'confirmed'])
    await versionCheck.click()
    assert.deepEqual(await cards.allTextContents(), ['confirmed', 'cancelled'])
    await click(demo, 'Inspect original')
    await text(demo, 'Stale write detected')
    await click(demo, 'Guide')
    await click(demo, 'Start guided demo')
    await click(demo, 'Show the fix')
    await versionCheck.waitFor()
    await demo.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    await demo.close()
    check('Guided presentation, keyboard and version switch at ' + width + 'px')
  }

  const recovery = await open(390)
  await recovery.goto(offline + '#restart')
  await text(recovery, 'Restarted scheduler')
  await click(recovery, 'Read #02')
  await text(recovery, 'Read · v1')
  await click(recovery, '1 conflict')
  await click(recovery, 'Write #06')
  await text(recovery, 'After · v2')
  await click(recovery, 'Replay with guard')
  await click(recovery, 'View branch')
  await text(recovery, 'Stale write blocked')
  await recovery.close()
  check('Replay a MongoDB worker restart from the dedicated link')

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1280, 720],
  ]) {
    const pair = await open(width)
    await pair.setViewportSize({ width, height })
    await pair.goto(offline + '#compare')
    const dialog = pair.locator('dialog')
    await text(pair, 'First difference · #08')
    await text(pair, 'A · Conflict')
    await text(pair, 'B · Blocked')
    await text(pair, 'Guard off')
    await text(pair, 'Guard on')
    assert.deepEqual(
      await dialog
        .locator('pre')
        .allTextContents()
        .then((lines) => lines.map((raw) => JSON.parse(raw).status)),
      ['confirmed', 'cancelled']
    )
    assert.equal(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
    await click(pair, 'Swap runs')
    await text(pair, 'A · Blocked')
    await click(pair, 'Inspect Run A step 8')
    await text(pair, 'Stale write blocked')
    await click(pair, 'Runs')
    await click(pair, 'Compare recordings')
    await click(pair, 'Inspect Run B step 8')
    await text(pair, 'Stale write detected')
    await click(pair, 'Replay with guard')
    await click(pair, 'View branch')
    await click(pair, 'Runs')
    await click(pair, 'Compare recordings')
    const guardedId = await dialog
      .getByLabel('Run B', { exact: true })
      .locator('option')
      .evaluateAll((nodes) => nodes.find((o) => o.textContent.startsWith('Restart with guard ·')).value)
    await dialog.getByLabel('Run B', { exact: true }).selectOption(guardedId)
    await text(pair, 'Events match apart from timing.')
    await text(pair, 'No final memory differences.')
    await pair.close()
    check('Compare separate MongoDB recordings and match the predicted branch at ' + width + 'px')
  }

  const isolated = await open(320)
  await click(isolated, 'Isolate write')
  await text(isolated, '9 events reduced to 4')
  const reducedDialog = isolated.locator('dialog')
  assert.equal(await reducedDialog.getByLabel('Report scope').inputValue(), '9')
  await reducedDialog.getByText('Original step numbers').click()
  await text(isolated, '#02 → #03 → #08 → #09')
  assert.equal(await reducedDialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
  await reducedDialog.getByLabel('Report scope').selectOption('0')
  assert.match(await reducedDialog.innerText(), /9 events /)
  await reducedDialog.getByLabel('Report scope').selectOption('9')
  const [reproFile] = await Promise.all([
    isolated.waitForEvent('download'),
    click(isolated, 'Download redacted JSON'),
  ])
  const repro = parseTrace(await readFile(await reproFile.path(), 'utf8'))
  assert.equal(repro.events.length, 4)
  assert.equal(replay(repro).frames[3].basedOn, 2)
  await click(isolated, 'Inspect redacted copy')
  await text(isolated, 'Read #02')
  await click(isolated, 'Replay with guard')
  await click(isolated, 'View branch')
  await text(isolated, 'Stale write blocked')
  await click(isolated, 'Isolate write')
  assert.match(await reducedDialog.innerText(), /Inspect write #04 .*blocked/)
  await isolated.close()
  check('Isolate a write from a phone, inspect the original steps and guard the redacted file')

  const report = await open(360)
  await click(report, 'Runs')
  await click(report, 'Export for a bug report')
  const reportDialog = report.locator('dialog')
  assert.match(await reportDialog.innerText(), /Matching read #03/)
  await reportDialog.locator('summary').click()
  const preview = await reportDialog.getByLabel('Redacted JSON', { exact: true }).textContent()
  assert.doesNotMatch(preview, /Scheduler|Support|booking|appointment|Friday|H-32/)
  assert.equal(await reportDialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
  const [redactedDownload] = await Promise.all([
    report.waitForEvent('download'),
    click(report, 'Download redacted JSON'),
  ])
  const reportCopy = parseTrace(await readFile(await redactedDownload.path(), 'utf8'))
  assert.deepEqual(reportCopy, JSON.parse(preview))
  assert.equal(replay(reportCopy).conflicts, 1)
  assert.match(redactedDownload.suggestedFilename(), /^redacted-/)
  await click(report, 'Inspect redacted copy')
  await text(report, 'Redacted recording')
  await text(report, 'Read #03')
  await click(report, 'Runs')
  await report.getByText('Cancelled booking', { exact: true }).click()
  await report.getByRole('heading', { name: 'Confirm booking', exact: true }).waitFor()
  await report.close()
  check('Redacted export matches the preview, preserves provenance and leaves the original intact')

  const previouslyLoaded = await open(360)
  await previouslyLoaded.context().setOffline(true)
  await previouslyLoaded.goto(offline + '#offline')
  await text(previouslyLoaded, 'Take SyncTape offline')
  const [standaloneFile] = await Promise.all([
    previouslyLoaded.waitForEvent('download'),
    previouslyLoaded.getByRole('link', { name: 'Download offline viewer' }).click(),
  ])
  assert.equal(standaloneFile.suggestedFilename(), 'SyncTape.html')
  assert.ok(
    (await readFile(await standaloneFile.path())).equals(await readFile(new URL(offline))),
    'Offline build differs'
  )
  await previouslyLoaded.close()
  check('Save an exact standalone build on a phone after the network is gone')

  const bundle = await open(390)
  const privateTrace = await booking(false, undefined, 'confidential-run-019')
  privateTrace.name = 'Client private label 4783'
  privateTrace.events[8].value = { private: 'restricted-body-7738' }
  privateTrace.events[8].title = 'Internal task 5178'
  const otherTrace = await booking(true, undefined, 'unrelated-private-2281')
  otherTrace.name = 'Unrelated run 7304'
  const upload = bundle.locator('input[type=file]')
  await upload.setInputFiles(file(otherTrace))
  await text(bundle, otherTrace.name)
  await upload.setInputFiles(file(privateTrace))
  await text(bundle, privateTrace.name)
  await click(bundle, 'Isolate write')
  const [reportHtml] = await Promise.all([
    bundle.waitForEvent('download'),
    click(bundle, 'Download offline report'),
  ])
  assert.equal(reportHtml.suggestedFilename(), 'SyncTape-report.html')
  const temp = await mkdtemp(join(tmpdir(), 'synctape-report-'))
  try {
    const browserReport = join(temp, 'viewer.html')
    await reportHtml.saveAs(browserReport)
    const raw = await readFile(browserReport, 'utf8')
    assert.doesNotMatch(
      raw,
      /confidential-run-019|private label 4783|restricted-body-7738|Internal task 5178|unrelated-private-2281|Unrelated run 7304/
    )
    assert.ok(raw.includes('synctape-notices'))
    const source = join(temp, 'input.json')
    await writeFile(source, JSON.stringify(privateTrace))
    const html = execFileSync(process.execPath, ['dist/server/cli.js', 'report', source, '9'], {
      encoding: 'utf8',
      maxBuffer: 4000000,
    })
    assert.doesNotMatch(
      html,
      /confidential-run-019|private label 4783|restricted-body-7738|Internal task 5178/
    )
    const cliReport = join(temp, 'from-cli.html')
    await writeFile(cliReport, html)
    await bundle.context().setOffline(true)
    for (const path of [browserReport, cliReport]) {
      await bundle.goto(pathToFileURL(path).href)
      await text(bundle, 'Redacted recording')
      await text(bundle, '4 events')
      await text(bundle, 'Read #02')
      await click(bundle, 'Replay with guard')
      await click(bundle, 'View branch')
      await text(bundle, 'Stale write blocked')
      assert.equal(await bundle.locator('html').getAttribute('data-server'), 'off')
      await click(bundle, 'Guide')
      const [cleanViewer] = await Promise.all([
        bundle.waitForEvent('download'),
        bundle.getByRole('link', { name: 'Download offline viewer' }).click(),
      ])
      assert.ok(
        (await readFile(await cleanViewer.path())).equals(await readFile(new URL(offline))),
        'A report did not return a clean viewer'
      )
    }
    check(
      'Offline browser and CLI reports start at the reduced trace, omit private content and replay without a network'
    )
  } finally {
    await bundle.close()
    await rm(temp, { force: true, recursive: true })
  }

  const builder = await open(360)
  await click(builder, 'Runs')
  await click(builder, 'New recording')
  const form = builder.locator('dialog')
  await form.getByLabel('Run name').fill('Phone example')
  await click(builder, 'Add event')
  await form.getByLabel('Agent', { exact: true }).fill('Agent B')
  await form.getByLabel('Action', { exact: true }).selectOption('read')
  await click(builder, 'Add event')
  await form.getByLabel('Action', { exact: true }).selectOption('write')
  await form.getByLabel('Agent', { exact: true }).fill('Agent A')
  await form.getByLabel('Value JSON').fill('{"status":"cancelled"}')
  await click(builder, 'Add event')
  await form.getByLabel('Agent', { exact: true }).fill('Agent B')
  await form.getByLabel('Value JSON').fill('{"status":"closed"}')
  await form.getByLabel('On conflict').selectOption('overwrite')
  await click(builder, 'Add event')
  await text(builder, '4 recorded')
  await click(builder, 'Undo last')
  await text(builder, '3 recorded')
  await click(builder, 'Add event')
  await click(builder, 'Open replay')
  await text(builder, 'Phone example')
  await text(builder, 'Stale write detected')
  await click(builder, 'Replay with guard')
  await text(builder, 'Compare outcomes')
  assert.match(await builder.locator('dialog').innerText(), /cancelled/)
  await builder.close()
  check('Create and correct a recording entirely on a phone viewport')

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const localUrl = 'http://127.0.0.1:' + server.address().port
  const saved = await open(320, localUrl)
  const pickSaved = async (p) => {
    await click(p, 'Runs')
    await click(p, 'Saved on device')
  }
  assert.deepEqual(await saved.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)), [])
  const deviceRecording = await booking(false, undefined, 'my-test-snapshot')
  deviceRecording.name = 'Test on phone'
  const importSaved = (data) => saved.locator('input[type=file]').setInputFiles(file(data))
  await importSaved(deviceRecording)
  await text(saved, 'Test on phone')
  await pickSaved(saved)
  await text(saved, 'No saved recordings in this browser.')
  await click(saved, 'Save current recording')
  await button(saved, 'Open saved Test on phone').waitFor()
  assert.equal(await saved.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
  assert.equal((await store.list()).length, 0)
  await saved.reload()
  await text(saved, 'Cancelled booking')
  await pickSaved(saved)
  await click(saved, 'Open saved Test on phone')
  await saved.getByRole('heading', { name: 'Test on phone' }).waitFor()
  await text(saved, 'Stale write detected')
  check('Device-only snapshot reopens after a reload with no server write')
  await saved.reload()
  const newer = structuredClone(deviceRecording)
  newer.name = 'Another recording'
  newer.events.at(-1).guard = true
  await importSaved(newer)
  await text(saved, 'Another recording')
  await pickSaved(saved)
  await click(saved, 'Open saved Test on phone')
  await text(saved, 'Test on phone / saved copy')
  await text(saved, 'Stale write detected')
  await pickSaved(saved)
  await click(saved, 'Remove saved Test on phone')
  await click(saved, 'Keep copy')
  await click(saved, 'Remove saved Test on phone')
  await click(saved, 'Remove copy')
  await text(saved, 'No saved recordings in this browser.')
  await click(saved, 'Close')
  await text(saved, 'Stale write detected')
  await click(saved, 'Runs')
  await saved.locator('dialog').getByText('Another recording', { exact: true }).click()
  await text(saved, 'Stale write blocked')
  await saved.close()
  check('Restore a conflicting snapshot as a copy and remove only its stored version')
  const denied = await open(390, localUrl)
  await denied.evaluate(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('storage unavailable')
      },
    })
  )
  await pickSaved(denied)
  await denied.locator('dialog').getByRole('alert').waitFor()
  const [backup] = await Promise.all([denied.waitForEvent('download'), click(denied, 'Export full JSON')])
  assert.equal(parseTrace(await readFile(await backup.path(), 'utf8')).events.length, 9)
  await denied.close()
  check('Offer a full local backup if browser storage is unavailable')
  const live = await open(1280, localUrl)
  await click(live, 'Save to server')
  await text(live, 'Saved on this server.')
  assert.equal((await store.list()).length, 1)
  const remote = await booking(true, store, 'stored')
  await click(live, 'Runs')
  await live.getByText(remote.name, { exact: true }).click()
  await text(live, 'Stale write blocked')
  check('Loopback server can persist and reopen SDK runs')
  const writer = await Tape.resume(store, remote.id, () => Date.parse(remote.startedAt) + 5000)
  await writer.agent('Support').note('Completed from another worker')
  await live.getByRole('heading', { name: 'Completed from another worker' }).waitFor()
  await click(live, 'Previous event')
  await button(live, 'Follow live updates').waitFor()
  await writer.agent('Support').note('Another event')
  await click(live, 'Follow live updates')
  await live.getByRole('heading', { name: 'Another event' }).waitFor()
  await live.close()
  check('Following receives updates and pauses on manual inspection')
  assert.deepEqual(failures, [])
  console.log(checks, 'browser checks passed.')
} catch (err) {
  console.error('Page errors', failures)
  throw err
} finally {
  server.close()
  await browser.close()
}
