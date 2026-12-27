# Record Python workers

The [Python client](../python/synctape.py) uses the Python 3.10+ standard library. It talks only to the SyncTape server on the same computer. The server owns the event clock, version checks, retries for competing writes and persistent storage. The static website cannot accept live writes.

## Try a booking

From the repository root, build the server and start it.

```sh
npm ci
npm run build
npm start
```

Run the example in another terminal.

```sh
python3 python/demo.py
```

Open [the local viewer](http://127.0.0.1:4317) and choose **Runs → Local server → Python handoff**. The calendar tool's private field is left out of the trace. The final write is blocked and the stored status stays cancelled.

## Use your own worker

Copy `python/synctape.py` beside your script or put the repository's `python/` directory on your Python import path. No pip installation is required.

```python
from synctape import Tape

tape = Tape.create("Ticket handoff")
reviewer = tape.agent("Reviewer")
bot = tape.agent("Triage")
reviewer.write("ticket", "open", expected=0)
cached = bot.read("ticket")
bot.checkpoint("Pending assignment", {"expected": cached["version"]})
reviewer.write("ticket", "resolved", expected=1)

attempt = bot.write("ticket", "assigned", expected=cached["version"])
assert attempt["status"] == "blocked"
assert attempt["value"] == "resolved"
print(tape.id)
```

Use `Tape.resume(run_id)` from a second Python process. Both `create` and `resume` accept a keyword argument `port` for a custom server port. You can also use `Tape.resume(new HttpStore(4317), runId)` in Node. Pass only the run ID between processes and use different agent names for different workers.

```python
from synctape import Tape

run_id = input("Run ID? ").strip()
restored = Tape.resume(run_id)
saved = restored.last_checkpoint("Triage")
if saved:
    alternative = restored.fork("resume", saved["step"])
    alternative.agent("Reviewer").note("Manual review queued")
```

A branch is a separate run. Inspect events after a checkpoint before resuming work. Do not repeat a tool call just because the client failed to receive an acknowledgement.

## Capture a synchronous operation

```python
result = bot.capture(
    "Look up ticket",
    {"ticket": 37},
    lambda: {"state": "open", "internal_notes": "not for the log"},
    lambda response: {"state": response["state"]},
)
```

Only the explicit input and output projection are recorded, along with duration and success. The caller gets the full return value. If the operation raises, the client attempts to record a failure without the exception text, then propagates the error. If logging fails after the operation completed, the operation may already have had an effect.

For async frameworks, await your operation yourself and use `agent.tool(title, inputs, output)` with the fields you want to record. The HTTP client is synchronous. Use `asyncio.to_thread` for it when you need to keep an event loop responsive.

## Data and errors

- Use JSON values with string keys. Store integers larger than the exact JavaScript safe range as strings.
- A read of a missing key has version 0. A stored null has a positive version and a value of `None`.
- The result of a recorded write can be `ok`, `blocked` or `conflict`. Inspect `status` before acting. The default guard blocks outdated writes.
- `RecordingError.status` is the HTTP error code or `None` if the result is ambiguous. There is no automatic resubmission of an HTTP request.
- You can save a portable recording using `json.dump(tape.snapshot(), file, ensure_ascii=False, separators=(",", ":"))` with a UTF-8 text file. Review the contents before sharing it.

The [integration test](../tests/python.test.mjs) runs a TypeScript writer and two separate Python processes against the same server. GitHub Actions runs it with MongoDB 7.
