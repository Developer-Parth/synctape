# Trace format

A SyncTape v1 trace is a UTF-8 JSON object. The [validator and replay engine](../sdk/trace.ts) define the contract. See [the complete booking example](../examples/booking.json).

```json
{
  "format": "synctape/1",
  "id": "run-42",
  "name": "Ticket handoff",
  "startedAt": "2026-12-20T10:00:00.000Z",
  "events": [
    { "at": 0, "agent": "Desk", "kind": "write", "title": "Open ticket", "key": "ticket", "expected": 0, "guard": true, "value": "open" },
    { "at": 100, "agent": "Review", "kind": "read", "title": "Review ticket", "key": "ticket" }
  ]
}
```

## Required fields

Every event has an agent name, a title, a kind and an integer offset `at` in milliseconds from `startedAt`. Offsets are nondecreasing. Events with equal offsets retain their array order. Steps are one-based. Step zero denotes an empty state.

| Kind | Additional fields | Meaning |
| --- | --- | --- |
| `read` | `key` | Observe the value produced by the preceding events. |
| `write` | `key`, `value`, `expected`, `guard`, optional `skip` | Attempt a versioned write. |
| `note` | `data` | Attach a JSON observation. |
| `checkpoint` | `data` | Record a resumable application cursor or decision. |
| `tool` | `input`, `output` | Record a tool result. Playback never invokes it. |

IDs use ASCII letters, numbers, underscores or hyphens and start with a letter or number. The maximum length is 80. Run names allow 100 characters, agents 48, keys 128 and event titles 144. Time offsets may span up to 365 days. Input is limited to 2 MiB of UTF-8, 2,000 events, 32 agents and 24 nested payload levels. Use plain JSON values with finite numbers. Omit unsupported properties.

## Replay rules

Memory is a map from keys to versioned values. A missing key has version zero. The first successful write creates version one. A stored JSON null is a real value with its own version. A blocked or skipped write leaves both the version and value unchanged.

| Condition | Result |
| --- | --- |
| `skip` is true | Skipped, regardless of expected version |
| Expected version matches | Applied, version increments |
| Version differs and guard is true | Blocked, state preserved |
| Version differs and guard is false | Conflict, overwrite applied and version increments |

The optional `origin` object contains the parent ID, step and mode of a branch. A branch is a standalone trace. Load the parent into the same viewer session to compare both. Runs imported from other people carry self-reported provenance.

- `guard` enables checks at and after the selected step, keeping recorded attempts.
- `skip` omits the selected mutation while retaining its place in the sequence.
- `replace` supplies a new value at the selected write, using the current version and dropping later events.
- `resume` keeps events through the selected step. A caller may append new events afterward.

The expected versions in subsequent attempts stay fixed in a simulated branch. Matching a numeric version cannot prove that a changed history represents what a model would have chosen. Use the branch as a test case. Re-run the application to validate new behavior.

## Redacted recordings

A redacted copy is a standard v1 trace. It keeps each event kind, order, agent grouping, key grouping, expected version, guard choice and skip status. The same stale writes, blocked attempts, matching reads and preceding writes can be replayed.

- Each run gets a new random ID, a generic name and no parent pointer.
- Agents and keys are numbered in order of first appearance. Titles become generic event labels.
- All recorded values, notes, checkpoint data and tool inputs and outputs are replaced with JSON null. The copy cannot restore application state.
- The recording starts at the Unix epoch and events are spaced 250 milliseconds apart. These times say nothing about the original performance.

Redaction retains event counts, dependency patterns and version numbers. Those may themselves be sensitive. There is no guarantee of anonymity. Review every report before posting it. Use the original, private recording for value comparisons and recovery.

### Isolate one stale write

`isolateWrite(source, step)` accepts a one-based step with a conflict or blocked status. It returns a redacted `trace` and a separate `sourceSteps` list. The CLI and browser export only the trace.

For a selected key, its current version is exactly the number of preceding writes that took effect. Keep those writes, the selected agent's matching read if present, and the selected attempt. Other keys, unrelated reads, no-op attempts, checkpoints and external tool results are omitted. The projected version and status at the selected attempt remain unchanged. Previous writes that applied despite conflicts are still needed to reconstruct the version.

For the sample booking the retained steps are 2, 3, 8 and 9. In the reduced trace the read becomes step 2 and the conflict becomes step 4. An attempt with no matching read stays unattributed. This reproduces version checking only. It cannot explain why an external agent chose a value.
