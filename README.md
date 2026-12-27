# SyncTape

**Find the read that led to a bad write.** SyncTape records how agents use shared memory. Replay a run, inspect each agent's last observation, and test what would happen if a stale write were rejected.

[**Start the guided demo**](https://developer-parth.github.io/synctape/#demo) · [Replay a MongoDB restart](https://developer-parth.github.io/synctape/#restart) · [Open the debugger](https://developer-parth.github.io/synctape/) · [Download the offline viewer](https://github.com/Developer-Parth/synctape/raw/refs/heads/gh-pages/index.html) · [SDK and API guide](docs/recording.md) · [90-second walkthrough](docs/demo.md)

[![Verify SyncTape](https://github.com/Developer-Parth/synctape/actions/workflows/ci.yml/badge.svg)](https://github.com/Developer-Parth/synctape/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-71e6c0)](LICENSE)

[![The SyncTape viewer shows three agent lanes, a nine-event timeline and the exact write that overwrote a cancellation.](docs/replay.png)](https://developer-parth.github.io/synctape/)

## Try a failure in under a minute

On a phone or projector, [start the five-step demo](https://developer-parth.github.io/synctape/#demo). On the last screen, toggle **Version check** to compare the same write twice. Choose **Inspect original** to investigate the trace.

A scheduler reads a pending appointment. A support agent cancels it. The scheduler finishes a calendar check and confirms the appointment using its old copy.

1. Open the [demo](https://developer-parth.github.io/synctape/) and select **Read #03** in the inspector. The scheduler read version 1.
2. Select **1 conflict**, then **Write #08**. Select **Memory → Scheduler**. Compare the scheduler's pending booking with the cancelled value now in storage.
3. Tap **Replay with guard**. The original ends at version 3, confirmed. The branch rejects the outdated write and stays at version 2, cancelled.
4. Use **Runs → New recording** to construct your own incident on a phone or computer.

The examples use scripted workers and fictional data. Playback applies recorded inputs. It never repeats a tool call, contacts a model or changes the original run.

## See an actual process restart

[Open the MongoDB recording](https://developer-parth.github.io/synctape/#restart). A scheduler saves a checkpoint and exits with code 23. Support cancels while the scheduler is down. A replacement process reads the saved version and tries to confirm anyway.

Tap **Read #02** to inspect the original observation. Choose **1 conflict → Write #06** to see the cancellation. Tap **Replay with guard** to test the fix. The hosted viewer uses the [exported recording](examples/restart.json) and never connects to a database.

To reproduce it directly on GitHub, open [Verify SyncTape](https://github.com/Developer-Parth/synctape/actions/workflows/ci.yml) and select a successful run. The **Restart a scheduler against MongoDB** step runs the experiment twice with separate processes. The `synctape-restart-traces` artifact contains both JSON files. The `synctape-restart-report` artifact opens the reduced incident directly in an offline viewer. Repository maintainers can also choose **Run workflow** on `main`.

## What ships

| Component | Purpose |
| --- | --- |
| Timeline and flow graph | Scrub an ordered log, filter by agent, and jump to prior reads and writes. |
| Memory inspector | Compare the shared value with the last value an agent read or successfully wrote. |
| Branches | Enable guards, omit a write, substitute JSON or start a new continuation from a checkpoint. |
| TypeScript SDK | Instrument work across agent frameworks with a common event format. |
| [Python client](docs/python.md) | Record Python and TypeScript workers in one run using the local server. |
| Local server | Watch a run as workers append events. Use files on disk or a MongoDB collection. |
| CLI | Compare recordings, inspect incidents or generate a guarded branch. |
| [GitHub Action](docs/github-action.md) | Fail a check on stale writes and show the read and write steps in the job summary. |

## Run from source

Use Node.js 22.13 or newer and npm. The test workflow uses Node 24.

```sh
git clone https://github.com/Developer-Parth/synctape.git
cd synctape
npm ci
npm run build
npm start
```

Open [the local viewer](http://127.0.0.1:4317). In a second terminal, run the example and choose the new run under **Runs → Local server**.

```sh
npm run live -- --unsafe
npm run live
```

The first command deliberately permits one stale write in a fictional booking. The second uses the default guard. Scrubbing pauses live updates. Choose **Follow** to catch up.

For the [worker restart example](examples/restart.mjs), run `npm run recovery`. It writes two new recordings to the configured store and exports JSON to the directory printed in the terminal. The cross-language tests use Python 3.10+ when available. CI requires them and uses Python 3.12. Set `MONGODB_URI` to a development database to use MongoDB. For the default file store, stop the local server first or use a separate `SYNCTAPE_DIR`.

For a static viewer, open `dist/web/index.html` directly. It includes the application, fonts, icons and examples. Recordings stay in the current tab by default. Use **Runs → Saved on device → Save current recording** for an explicit snapshot or use **Export** for a portable file.

### Keep a recording on your phone

1. Select **Runs → New recording** or **Import** to load a trace.
2. Select **Runs → Saved on device → Save current recording**. This saves a snapshot, including the values, in the current browser.
3. After a reload, return to **Runs → Saved on device** and choose the recording. If the tab already has a different version of that ID, SyncTape opens the snapshot as a separate copy.

The browser can clear site data. Storage is unencrypted and shared by pages on the same origin. Avoid saving sensitive data, especially on a shared device. Use **Export** to keep a file outside browser storage. Removing a saved copy leaves open tabs and exported files intact.

## Record your own agents

For Python 3.10 or newer, start the server as above and run `python3 python/demo.py`. The [Python guide](docs/python.md) shows how two processes can share a run without a separate Python dependency.

### TypeScript and JavaScript

After building, run this as an ES module from the repository, or [install a local package](docs/recording.md#install-the-sdk).

```js
import { Tape, replay } from '@developer-parth/synctape'
import { writeFile } from 'node:fs/promises'

const tape = await Tape.create({ name: 'Shared ticket' })
const reviewer = tape.agent('Reviewer')
const bot = tape.agent('Triage')

await reviewer.write('ticket', 'open', { expected: 0 })
const cached = await bot.read('ticket')
await reviewer.write('ticket', 'closed', { expected: 1 })

const attempt = await bot.write('ticket', 'assigned', { expected: cached.version })
console.log(attempt.status)  // blocked

const trace = await tape.snapshot()
console.log(replay(trace).memory.get('ticket').value)  // closed
await writeFile('ticket.trace.json', JSON.stringify(trace))
```

Import the file into the viewer. For another process, pass an [HTTP or MongoDB store](docs/recording.md#choose-a-store) to `Tape.create`. The guard covers writes performed through the SDK. An outside system needs its own version check before any external side effect.

## Command line

```sh
node dist/server/cli.js demo > booking.trace.json
node dist/server/cli.js inspect booking.trace.json
node dist/server/cli.js guard booking.trace.json > fixed.trace.json
node dist/server/cli.js check fixed.trace.json
```

`check` exits with 0 for no unsafe writes, 1 for an applied conflict, and 2 for invalid input. Blocked attempts are reported separately. The [sample JSON](examples/booking.json) deliberately fails the unguarded check.

## Compare independent runs

[Compare the two MongoDB recordings](https://developer-parth.github.io/synctape/#compare). Both scheduler processes restarted from the same saved version. Choose **A · Conflict** or **B · Blocked** to open the first event where the runs differ.

To check the debugger's prediction, select **A · Conflict → Replay with guard → View branch**. Open **Runs → Compare recordings** and choose **Restart with guard** for Run B. The projected branch and the independently recorded run have the same events and final memory once you ignore timing.

Use **Import** twice to compare two recordings of your own. They need different run IDs. The CLI can compare files directly even when they share an ID.

```sh
node dist/server/cli.js diff examples/restart.json examples/restart-guarded.json
node dist/server/cli.js guard examples/restart.json > prediction.trace.json
node dist/server/cli.js diff prediction.trace.json examples/restart-guarded.json
```

The first command exits with 1 and reports step 8. The second comparison exits with 0 because the guarded replay matches the separate worker run. Invalid input exits with 2. Add the [GitHub Action](docs/github-action.md) to report stale writes on a pull request.

## Tests

After building the app, run the following checks.

```sh
npm test
npx playwright install --only-shell chromium
npm run test:browser
```

The cross-language tests use Python 3.10+ when available. CI requires them and uses Python 3.12. Set `MONGODB_URI` to a development database to run the MongoDB integration test. CI runs it in a temporary MongoDB 7 service. The browser checks use the built viewer and local server. See [contributing](CONTRIBUTING.md) for details.

## Prepare a bug report

In the viewer, choose **Runs → Export for a bug report**. Review the issue summary and open **Preview redacted JSON**. You can download the exact copy or inspect it as a new recording. The toolbar's **Export** button always saves the full original.

```sh
node dist/server/cli.js redact examples/restart.json > review.trace.json
```

For a smaller reproduction, select **Isolate write** in the inspector. The booking example shrinks from nine events to four. Choose **Original step numbers** to see the mapping, then **Inspect redacted copy → Replay with guard** to check the fix against the reduced recording.

```sh
node dist/server/cli.js repro examples/booking.json 9 > reduced.trace.json
node dist/server/cli.js guard reduced.trace.json > reduced-guarded.trace.json
node dist/server/cli.js check reduced-guarded.trace.json
```

### Send a self-contained report

Choose **Download offline report** to save the redacted recording and viewer together. Open the resulting HTML in a browser to step through the incident without a server, account or separate data file. The same feature is available from the CLI.

```sh
node dist/server/cli.js report examples/booking.json 9 > booking-report.html
```

Omit the step number to include all events with values removed. The report still contains the standard fictional examples. To exchange data without sending an HTML file, use the redacted JSON option instead.

The SDK also exports `redactTrace(trace)`. It replaces identifying labels, removes payloads and discards timing. The sequence of actions and version numbers are still visible. Review that structure before sharing. See [what redaction keeps](docs/format.md#redacted-recordings).

## Scope and privacy

- A trace holds up to 2 MiB, 2,000 events and 32 distinct agents. Each run has its own memory.
- The inspector shows observations explicitly recorded through the SDK. Private model reasoning is outside the trace.
- A replay uses the original order, inputs and expected versions. A different decision by an external agent would require a new recording.
- Trace files are plain JSON. Keep personal information, credentials and confidential tool results out of them. Review exports before sharing.
- The local API is intended for a trusted machine. Keep it on loopback.

[MIT license](LICENSE) · [Trace format](docs/format.md) · [Project map](docs/recording.md#project-map)
