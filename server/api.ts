import { createServer, type IncomingMessage } from 'node:http'
import { readFileSync } from 'node:fs'
import {
  branch,
  InvalidTrace,
  MAX_BYTES,
  RevisionConflict,
  RunNotFound,
  Tape,
  validateEntry,
  validateTrace,
} from '../sdk/index.js'
import type { Fork, Store } from '../sdk/index.js'
export { FileStore } from './file.js'

class RequestError extends Error {
  constructor(
    public code: number,
    message: string
  ) {
    super(message)
  }
}
async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new RequestError(415, 'Send application/json')
  const buffers = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BYTES) throw new RequestError(413, 'Maximum body is 2 MiB')
    buffers.push(chunk)
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(buffers).toString())
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error()
    return data as Record<string, unknown>
  } catch {
    throw new InvalidTrace('Expected a JSON object')
  }
}

/** Let clients in any language use the SDK's append and conflict semantics.
 * No callback or external tool is executed here. Only committed results return.
 */
async function record(tape: Tape, input: Record<string, unknown>) {
  if ('at' in input || 'skip' in input)
    throw new InvalidTrace('The server assigns time. Skipping a write requires a branch.')
  const event: unknown = { ...(input.kind === 'write' ? { guard: true } : {}), ...input, at: 0 }
  validateEntry(event)
  const agent = tape.agent(event.agent)
  if (event.kind === 'read') {
    return { status: 'ok', ...(await agent.read(event.key, event.title)) }
  }
  if (event.kind === 'write') {
    const frame = await agent.write(event.key, event.value, {
      title: event.title,
      expected: event.expected,
      guard: event.guard,
    })
    return {
      step: frame.step,
      status: frame.status,
      version: frame.after?.version ?? 0,
      value: frame.after?.value,
      basedOn: frame.basedOn,
    }
  }
  const frame =
    event.kind === 'checkpoint'
      ? await agent.checkpoint(event.title, event.data)
      : event.kind === 'tool'
        ? await agent.tool(event.title, event.input, event.output)
        : await agent.note(event.title, event.data)
  return { step: frame.step, status: frame.status }
}

/** Local development server. No CORS, file path lookups or remote tools. */
export function createApi(store: Store, html?: string) {
  return createServer(async (req, res) => {
    const send = (status: number, json: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(json))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    )
    try {
      const host = req.headers.host ?? ''
      const port = req.socket.localPort
      if (
        ![`localhost:${port}`, `127.0.0.1:${port}`].includes(host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        return send(403, { error: 'Local requests only' })
      const path = (req.url ?? '').split('?')[0]
      if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
        const page = html ?? readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end(page.replace('data-server="off"', 'data-server="on"'))
      }
      if (req.method === 'GET' && path === '/api/health') return send(200, { ok: true })
      if (path === '/api/runs') {
        if (req.method === 'GET') return send(200, await store.list())
        if (req.method === 'POST') {
          const trace = await body(req)
          validateTrace(trace)
          await store.put(trace)
          return send(201, trace)
        }
      }
      const match = /^\/api\/runs\/([\w-]{1,80})(?:\/(events|branches|record))?$/.exec(path)
      if (match) {
        const [, id, action] = match
        if (req.method === 'POST' && action === 'record') {
          const data = await body(req)
          const tape = await Tape.resume(store, id)
          return send(201, await record(tape, data))
        }
        const run = await store.get(id)
        if (!run) throw new RunNotFound()
        if (!action && req.method === 'GET') {
          const tag = '"' + run.events.length + '"'
          res.setHeader('ETag', tag)
          if (req.headers['if-none-match'] === tag) {
            res.writeHead(304)
            return res.end()
          }
          return send(200, run)
        }
        if (req.method === 'POST' && action === 'events') {
          const { revision, event } = await body(req)
          if (revision !== run.events.length) throw new RevisionConflict()
          validateEntry(event, run.events.at(-1)?.at)
          run.events.push(event)
          await store.put(run, revision as number)
          return send(201, { revision: run.events.length })
        }
        if (req.method === 'POST' && action === 'branches') {
          const input = await body(req)
          const child = branch(run, input as unknown as Fork)
          await store.put(child)
          return send(201, child)
        }
      }
      send(404, { error: 'Unknown route' })
    } catch (err) {
      if (err instanceof InvalidTrace) send(400, { error: err.message })
      else if (err instanceof RevisionConflict) send(409, { error: err.message })
      else if (err instanceof RunNotFound) send(404, { error: err.message })
      else if (err instanceof RequestError) send(err.code, { error: err.message })
      else send(500, { error: 'Storage or viewer unavailable' })
    }
  })
}
