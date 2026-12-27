# Recording and storage

## Install the SDK

To work inside this repository, use `npm ci` and `npm run build`. The examples import the package by its own name. For a separate Node.js project, build a local package in the cloned repository.

```sh
npm ci
npm pack
```

In your own project, install the resulting archive by path and use ES modules.

```sh
npm install ../synctape/developer-parth-synctape-0.1.0.tgz
npx synctape serve
```

The package includes the compiled JavaScript, TypeScript declarations, local API, command line, examples and standalone viewer. Installation from an archive works without a public npm release.

## Choose a store

| Store | Use case | Persistence |
| --- | --- | --- |
| `MemoryStore` | Unit tests and one-off traces | In the current process |
| `FileStore` | One local server | One JSON file per run, replaced atomically |
| `HttpStore` | Several workers on one computer | Through the local server's backing store |
| `MongoStore` | Concurrent workers across processes | One bounded document per run |

The SDK defaults to in-memory storage. The server defaults to a local directory called `.synctape/`. Only one process should write to a file directory. Use HTTP clients to share the running server or use MongoDB directly.

### Local workers

Run `npm start` in the repository. In another process, supply an HTTP store to the SDK.

```js
import { Tape } from '@developer-parth/synctape'
import { HttpStore } from '@developer-parth/synctape/http'

const store = new HttpStore(4317)
const tape = await Tape.create({ name: 'Review queue', store })
await tape.agent('Worker').note('Queue ready', { count: 3 })
console.log(tape.id)
```

Open **Runs → Local server** in the [local viewer](http://127.0.0.1:4317) and select the run. The viewer checks for new revisions about once per second. Press an arrow key to pause and inspect the log. Select **Follow** to return to the latest event. A static HTML file has no server connection.

### MongoDB

Start a disposable local database with Docker if needed.

```sh
docker run --rm --name synctape-dev -p 127.0.0.1:27017:27017 mongo:7.0
```

Use another terminal to start the app. Keep connection strings with credentials in your local environment.

```sh
export MONGODB_URI=mongodb://127.0.0.1:27017
export MONGODB_DB=synctape
npm start
```

Run `npm run live` in a third terminal. It writes through HTTP to the active server. To use MongoDB from a worker directly, install the `mongodb` driver in that worker and connect to the same database.

```js
import { MongoClient } from 'mongodb'
import { MongoStore } from '@developer-parth/synctape/mongo'
import { Tape } from '@developer-parth/synctape'

const client = new MongoClient(process.env.MONGODB_URI)
try {
  await client.connect()
  const db = client.db(process.env.MONGODB_DB || 'synctape')
  const store = new MongoStore(db)
  const t = await Tape.create({ name: 'Stock check', store })
  const agent = t.agent('Inventory')
  await agent.write('quantity', 2, { expected: 0 })
  await agent.checkpoint('Count saved', { next: 'notify', order: 42 })
  console.log(t.id)
} finally {
  await client.close()
}
```

The default collection is `synctape_runs`. SyncTape stores a revision and a JSON string containing the trace. Every append uses a conditional single-document replacement on the run ID and revision. A concurrent writer that loses this race reloads the run and tries the append again, up to 15 retries. The agent's original expected key version remains unchanged.

These are two distinct checks. The revision protects the log from lost events. The key version protects the shared value from a stale decision. A guard in SyncTape cannot roll back a separate application database or an already-sent message.

## Capture tools and resume work

```js
const agent = tape.agent('Calendar')
const result = await agent.capture(
  'Check slot',
  { slot: '14:30' },
  async () => ({ available: true, internalNotes: 'Excluded from the trace' }),
  response => ({ available: response.available })
)
console.log(result.available)
await agent.checkpoint('Slot checked', { next: 'reserve', id: 'slot-32' })
```

The second argument is the exact input to log. The last function chooses the recorded output. The caller receives the original result. An exception records failure and elapsed time without including the exception text. If writing the log fails after the tool succeeds, the external operation may already have happened. Use an idempotency key for tools with side effects. Avoid blindly retrying them.

After a restart, reopen the store and use the previously saved ID.

```js
const restored = await Tape.resume(store, runId)
const checkpoint = await restored.lastCheckpoint('Calendar')
if (checkpoint) {
  console.log(checkpoint.data)
  const alternative = await restored.fork({ mode: 'resume', step: checkpoint.step })
  await alternative.agent('Calendar').note('Continuation started')
}
```

The checkpoint holds application data. Your worker decides which work to resume. It should also inspect events after the checkpoint if any. The recorder cannot restore an arbitrary process, reconstruct an unlogged action or provide exactly-once delivery to external services.

### Reproduce a restart

After a build, run `npm run recovery` with a development MongoDB URI or a dedicated file directory. The example runs without the HTTP server. It creates two new runs with random IDs. Each scheduler process reads the booking and saves its expected version before terminating with exit code 23. The parent waits for this exit, records a cancellation, then starts a fresh scheduler with only the run ID and guard policy as task inputs.

Both schedules use the same order. The unguarded one ends at confirmed v3 and the guarded one at cancelled v2. The test compares the status of every event and the final memory of the guarded run with the projected branch. The two independent runs have different timestamps and IDs.

The directory `$SYNCTAPE_DIR/exports/<unique-id>/` contains `original.trace.json` and `guarded.trace.json`, even when the live store is MongoDB. The default root is `.synctape`. Import either JSON file to inspect it. The [browser sample](../examples/restart.json) was captured from a MongoDB run. It has no client data, database address or connection string.

## Compare recordings

```js
import { compareRuns, parseTrace } from '@developer-parth/synctape'
import { readFile } from 'node:fs/promises'

const load = async file => parseTrace(await readFile(file, 'utf8'))
const before = await load('examples/restart.json')
const after = await load('examples/restart-guarded.json')
const result = compareRuns(before, after)
console.log(result.firstDifference)  // 8
console.log(result.changes[0].kind)  // changed
```

The engine compares events by position. It ignores run metadata, each event's top-level time offset, JSON object property order and omitted false skip flags. Titles, recorded tool output, nested timestamps and array order count. If the recordings have a common prefix, the first extra event is the first difference. Matching event sequences return `null`.

Final memory is compared separately by key. A key can be added, removed, changed in value, or revised when its value is unchanged but its writer or version changed. A missing key differs from a key holding JSON null. An extra note can shift later events without changing final memory. No heuristic realignment is attempted.

The SDK includes key names and cells in `changes`. The CLI prints just the change types and numeric results. Treat full SDK results as private data.

## HTTP API

The server listens on `127.0.0.1`. It has no user authentication. Keep it private and use a trusted local machine. Requests use JSON. POST bodies need the `application/json` content type. A stored run ID cannot be overwritten through import.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/health` | Liveness response |
| GET | `/api/runs` | Run metadata and revisions |
| POST | `/api/runs` | Insert a [trace](format.md) and return it with 201 |
| GET | `/api/runs/{id}` | Whole trace with a revision ETag. An unchanged conditional request yields 304 |
| POST | `/api/runs/{id}/record` | Record one observation with server-assigned time and return the committed result |
| POST | `/api/runs/{id}/events` | Append a JSON object containing `revision` and `event` |
| POST | `/api/runs/{id}/branches` | Save a child with `mode`, `step` and optional `id`, `name`, `value` |

Revision is the current number of events. An outdated append returns 409. Reload the current trace before deciding how to continue. Validation errors return 400. Missing runs return 404. Oversized bodies return 413.

### Record from another language

Send a [v1 event](format.md) to `POST /api/runs/{id}/record` without `at` or `skip`. The server assigns the time and retries a concurrent append using the original expected key version. A write requires `expected`. Omitting `guard` enables version checks. A tool event stores supplied data and never executes a tool.

A successful append returns HTTP 201 with `step` and `status`. Check the status even after a 201. An attempted write can be recorded as blocked. Reads and writes also return the resulting key version and value. A missing key has version zero and no value field. Writes may include `basedOn`, the matching read step. A timeout after sending a request is ambiguous. Inspect the run before retrying.

```sh
curl -H 'Content-Type: application/json' --data '{"agent":"Inspector","title":"Check booking","kind":"read","key":"booking/1042"}' http://127.0.0.1:4317/api/runs/booking-1042/record
```

The run must already exist. For a local example, import the sample first.

### Import the included incident

```sh
curl -H 'Content-Type: application/json' --data-binary @examples/booking.json http://127.0.0.1:4317/api/runs
curl -H 'Content-Type: application/json' --data '{"mode":"guard","step":9}' http://127.0.0.1:4317/api/runs/booking-1042/branches
```

### Environment

| Variable | Default | Scope |
| --- | --- | --- |
| `PORT` | `4317` | Server and live example |
| `SYNCTAPE_DIR` | `.synctape` | Local files when MongoDB is disabled, plus recovery exports |
| `MONGODB_URI` | Unset | Server, booking and recovery examples, and optional integration test |
| `MONGODB_DB` | `synctape` | Server, booking and recovery examples. Tests use an isolated collection in `synctape_test` |
| `CHROMIUM_PATH` | Playwright default | Optional local browser test override |

## Project map

- [Trace engine](../sdk/trace.ts) defines validation, replay, observations and branch semantics.
- [Recorder](../sdk/index.ts) handles read and write events, tool capture and checkpoints.
- [Server](../server/api.ts) serves the viewer and local JSON endpoints.
- [Viewer](../src/App.tsx) renders recordings and follows live updates.
- [Browser tests](../tests/browser.mjs) exercise the packaged file and server.
