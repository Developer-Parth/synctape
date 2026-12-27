# Why did a cancelled booking come back?

A 90-second demonstration of a race between agents that share memory.

## Prepare

Open the [guided demo](https://developer-parth.github.io/synctape/#demo) on your phone or a projector. Keep a copy of the [standalone viewer](https://github.com/Developer-Parth/synctape/raw/refs/heads/gh-pages/index.html) for rooms with weak Wi-Fi. The book icon opens **Guide → Start guided demo** from the saved file. All data is fictional.

## Present from your phone

Tap **Next** or use the arrow keys. Each of the five screens reads the sample recording. Allow about 15 seconds per screen and leave 15 seconds to try the switch.

1. **The incident**. Ask how an appointment could be confirmed 700 milliseconds after cancellation.
2. **The read**. Point out that both records start at version 1.
3. **The race**. Support has version 2. The scheduler still remembers version 1.
4. **The overwrite**. Without a check, the scheduler saves a confirmation at version 3.
5. **The fix**. Toggle **Version check** off, then on. The guarded branch blocks the stale write. The customer’s cancellation at version 2 survives.

Select **Inspect original** to open the actual trace. For a technical audience, you can use the debugger directly with the script below.

## Present from the debugger

Start at [the original run](https://developer-parth.github.io/synctape/) and set playback to 0.5×.

| Time | Action | What to say |
| --- | --- | --- |
| 0–15 s | Start playback. | “A customer cancelled an appointment. Less than a second later our scheduler confirmed it. Which agent made the mistake?” |
| 15–30 s | Open **Read #03** in the conflict inspector. | “The scheduler saw a pending booking at version one. Then it asked the calendar about availability.” |
| 30–45 s | Tap **1 conflict → Write #08**. Choose **Memory → Scheduler**. | “Support has cancelled it. The shared record is now version two, but the scheduler still has version one.” |
| 45–60 s | Return to **Inspector** and tap **1 conflict**. | “The scheduler's last write replaced the cancellation. Both agents acted on what they knew.” |
| 60–75 s | Tap **Replay with guard**. | “Same events, same order. This time the store checks the version before accepting the write.” |
| 75–90 s | Compare both outcomes and choose **View branch**. | “The booking stays cancelled. The trace gives me a repeatable test for that failure. I can run it every time I change my agents.” |

## Show the database experiment

Open [Restarted scheduler](https://developer-parth.github.io/synctape/#restart) or select it under **Runs**. This is a separate recording made with MongoDB 7 and scripted Node.js workers. The inputs are fictional. The process exit, restart, and database reads are real.

1. Select event **03**. The worker has recorded a task to confirm the booking and the version it expects.
2. Select **04** to see the supervisor record the worker's exit. The original worker has stopped.
3. At **06**, Support saves the cancellation. At **07**, a fresh process recovers the task.
4. At **08**, the scheduler's old value overwrites the cancellation. Select **Replay with guard**.
5. [Compare both recordings](https://developer-parth.github.io/synctape/#compare). The first difference is at step 8. Tap **A · Conflict** or **B · Blocked** to inspect the same step in either run.
6. Open [GitHub Actions](https://github.com/Developer-Parth/synctape/actions/workflows/ci.yml) to compare that prediction with a fresh pair of actual runs. The workflow checks final memory and the status of every event. It also exports the two recordings.

The sample includes a controlled process exit after an acknowledged checkpoint. It does not simulate losing the database itself or failing midway through an external operation.

## If someone asks about MongoDB

The SDK stores a whole bounded run per document. An agent supplies the version of the memory key it read. Separately, the store uses a document revision to protect each append. If another worker changes the run first, the SDK reloads the latest history and re-evaluates the original expected key version. It never re-executes the external tool in that retry.

For a live database demo, start the server with a development MongoDB URI, run `npm run live -- --unsafe`, and open the newly listed run. The browser-only sample works without any database. The live demo uses deterministic workers so the failure can be reproduced without a model key.

## Turn the failure into a test case

Return to the booking example. Choose **Isolate write** on step 9 and expand **Original step numbers**. Explain why steps 2, 3, 8 and 9 preserve the conflict. Select **Inspect redacted copy** and **Replay with guard**. The smaller example still blocks the final write. Download it as a fixture for the [GitHub Action](github-action.md) after reviewing the remaining structure.

## Invite feedback

Ask the developer which failure in their own agent system they find hardest to reproduce. Use **Runs → New recording** to sketch that sequence together. Use fictional values throughout.
