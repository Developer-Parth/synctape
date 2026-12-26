// Exercise the actual packaged artifact in a browser, including pure file:// use.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { MemoryStore, parseTrace, replay } from '@developer-parth/synctape'
import { createApi } from '@developer-parth/synctape/server'
import { booking } from '../dist/sdk/scenarios.js'

const browser = await chromium.launch({ executablePath:process.env.CHROMIUM_PATH || undefined })
const offline = new URL('../dist/web/index.html',import.meta.url).href
const store = new MemoryStore()
const server = createApi(store)
const failures=[]
let checks=0
const check = msg=>{ console.log('✓',msg);checks++ }
const button = (page,name)=>page.getByRole('button',{name,exact:true})
const click = (page,name)=>button(page,name).click()
const text = (page,s)=>page.getByText(s,{exact:true}).first().waitFor()
const file = (data)=>({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})

async function open(width,uri=offline) {
  const page=await browser.newPage({viewport:{width,height:850},hasTouch:width<700})
  page.setDefaultTimeout(4500)
  page.on('pageerror',err=>failures.push(err.message))
  if(uri===offline) page.on('request',r=>{ if(/^https?:/.test(r.url()))failures.push('Unexpected external request') })
  await page.goto(uri)
  await text(page,'Cancelled booking')
  await page.evaluate(()=>document.fonts.ready)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  return page
}

try {
  const page=await open(1366)
  await text(page,'Stale write detected')
  await click(page,'Read #03')
  await text(page,'Read · v1')
  await click(page,'1 conflict')
  await click(page,'Write #08')
  await click(page,'Memory')
  await page.getByLabel('Memory scope').selectOption('Scheduler')
  await text(page,'Stale · v1')
  assert.match(await page.locator('.memory').innerText(),/cancelled/)
  await click(page,'Inspector')
  check('Provenance links and agent-specific stale memory')

  await click(page,'Replay with guard')
  await text(page,'Compare outcomes')
  assert.match(await page.locator('dialog').innerText(),/confirmed/)
  assert.match(await page.locator('dialog').innerText(),/cancelled/)
  await click(page,'View branch')
  await text(page,'Stale write blocked')
  const [download]=await Promise.all([page.waitForEvent('download'),click(page,'Export trace')])
  const exported=parseTrace(await readFile(await download.path(),'utf8'))
  assert.equal(replay(exported).blocked,1)
  await click(page,'Original run')
  await text(page,'Stale write detected')
  check('Compare, export, original recovery')

  await click(page,'Branch run')
  await page.getByText('Change the value',{exact:true}).click()
  await page.locator('textarea').fill('{')
  await click(page,'Create branch')
  await text(page,'Enter valid JSON.')
  await page.locator('textarea').fill('{"status":"hold"}')
  await page.getByPlaceholder(/replace/).fill('Manual review')
  await click(page,'Create branch')
  await text(page,'Manual review')
  await click(page,'Memory')
  assert.match(await page.locator('.memory').innerText(),/hold/)
  await click(page,'Original run')
  await click(page,'Branch run')
  await page.getByText('Skip this write',{exact:true}).click()
  await click(page,'Create branch')
  await click(page,'View branch')
  assert.match(await page.locator('.inspector').innerText(),/Skipped/)
  check('Invalid JSON handling, replacement and skip branches')

  await click(page,'Original run')
  await click(page,'Restart')
  await page.getByLabel('Playback speed').selectOption('4')
  await click(page,'Play')
  await button(page,'Replay').waitFor()
  await page.keyboard.press('ArrowLeft')
  await text(page,'#08')
  await page.locator('input[type=range]').fill('5')
  await text(page,'Resume state')
  await click(page,'Branch run')
  await click(page,'Create branch')
  await text(page,'5 events')
  check('Transport, keyboard, scrubbing and checkpoint forks')

  await click(page,'Original run')
  await page.getByLabel('Search events').fill('booking')
  assert.equal(await page.locator('.row').count(),6)
  await click(page,'Clear search')
  await page.getByLabel('Event filter').selectOption('findings')
  assert.equal(await page.locator('.row').count(),1)
  await page.getByLabel('Event filter').selectOption('all')
  await page.getByLabel('Filter by agent').selectOption('2')
  assert.equal(await page.locator('.row').count(),3)
  await click(page,'Flow')
  await page.locator('.react-flow__node').first().waitFor()
  await page.locator('.react-flow__node').first().click()
  await text(page,'#01')
  await click(page,'Zoom in')
  await click(page,'Fit')
  await click(page,'Timeline')
  check('Filtering and interactive flow graph')

  const input = page.locator('input[type=file]')
  await input.setInputFiles(file({bad:true}))
  await page.getByRole('alert').waitFor()
  await click(page,'Dismiss')
  const custom = await booking(true,undefined,'external')
  custom.name = '<b>literal markup</b>'
  await input.setInputFiles(file(custom))
  await text(page,custom.name)
  assert.equal(await page.locator('h1 b').count(),0)
  await click(page,'Runs')
  await page.getByText('Issue triage',{exact:true}).click()
  await text(page,'1 blocked')
  await click(page,'Guide')
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({state:'detached'})
  await page.close()
  check('Import validation, literal text, samples and help')

  for(const width of [320,360,390,430,768,960,1440]){
    const screen=await open(width)
    if(width<700) {
      await click(screen,'Events (9)')
      await screen.locator('[data-step="8"]').click()
      await text(screen,'After · v2')
    }
    await click(screen,'Replay with guard')
    await text(screen,'Compare outcomes')
    const fits=await screen.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1)
    assert.ok(fits,'Dialog overflow '+width)
    await click(screen,'View branch')
    await text(screen,'Stale write blocked')
    await screen.close()
    check('Responsive replay at '+width+'px')
  }

  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const live=await open(1280,'http://127.0.0.1:'+server.address().port)
  await click(live,'Save to server')
  await text(live,'Saved on this server.')
  assert.equal((await store.list()).length,1)
  const remote=await booking(true,store,'stored')
  await click(live,'Runs')
  await live.getByText(remote.name,{exact:true}).click()
  await text(live,'Stale write blocked')
  await live.close()
  check('Loopback server can persist and reopen SDK runs')
  assert.deepEqual(failures,[])
  console.log(checks,'browser checks passed.')
} catch(err) {
  console.error('Page errors',failures)
  throw err
} finally {
  server.close()
  await browser.close()
}
