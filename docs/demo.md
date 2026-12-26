# Why did a cancelled booking come back?

A 90-second demonstration of a race between agents that share memory.

## Prepare

Open [SyncTape](https://developer-parth.github.io/synctape/) on your phone. Keep a copy of the [standalone viewer](https://github.com/Developer-Parth/synctape/raw/refs/heads/gh-pages/index.html) for rooms with weak Wi-Fi. Choose **Runs → Cancelled booking** and set playback to 0.5×. All data is fictional.

## Show it

| Time | Action | What to say |
| --- | --- | --- |
| 0–15 s | Start playback. | “A customer cancelled an appointment. Less than a second later our scheduler confirmed it. Which agent made the mistake?” |
| 15–30 s | Open **Read #03** in the conflict inspector. | “The scheduler saw a pending booking at version one. Then it asked the calendar about availability.” |
| 30–45 s | Tap **1 conflict → Write #08**. Choose **Memory → Scheduler**. | “Support has cancelled it. The shared record is now version two, but the scheduler still has version one.” |
| 45–60 s | Return to **Inspector** and tap **1 conflict**. | “The scheduler's last write replaced the cancellation. Both agents acted on what they knew.” |
| 60–75 s | Tap **Replay with guard**. | “Same events, same order. This time the store checks the version before accepting the write.” |
| 75–90 s | Compare both outcomes and choose **View branch**. | “The booking stays cancelled. The trace gives me a repeatable test for that failure. I can run it every time I change my agents.” |

## If someone asks about MongoDB

The SDK stores a whole bounded run per document. An agent supplies the version of the memory key it read. Separately, the store uses a document revision to protect each append. If another worker changes the run first, the SDK reloads the latest history and re-evaluates the original expected key version. It never re-executes the external tool in that retry.

For a live database demo, start the server with a development MongoDB URI, run `npm run live -- --unsafe`, and open the newly listed run. The browser-only sample works without any database. The live demo uses deterministic workers so the failure can be reproduced without a model key.

## Invite feedback

Ask the developer which failure in their own agent system they find hardest to reproduce. Use **Runs → New recording** to sketch that sequence together. Use fictional values throughout.
