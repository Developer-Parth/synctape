# Check an agent trace in GitHub Actions

SyncTape reads one local JSON recording, checks each write against the version the agent expected, and adds a report to the workflow summary. It runs without a model key, MongoDB service or npm install. The action only needs the trace file.

## Try it on GitHub

Open [the verified example run](https://github.com/Developer-Parth/synctape/actions/runs/52066897211) and scroll to the job summary. The original restart records one unsafe write at step 8. The guarded replay records one blocked write and no unsafe writes.

To repeat it on a phone, open [Verify SyncTape](https://github.com/Developer-Parth/synctape/actions/workflows/ci.yml), select **Run workflow**, choose your branch and start the run. This needs write access to that repository. The workflow also saves both worker recordings, the package and an offline viewer. Download `synctape-restart-report` and open the HTML inside for a redacted replay of the worker restart from that job.

## Add a check to another repository

This example assumes your test already writes a trace at `reports/checkout.trace.json`. Replace the test command and path with yours. For a quick trial with a committed, fictional fixture, omit the install and test steps and point `trace` at that fixture.

```yaml
name: Check recorded agent writes
on: [pull_request, workflow_dispatch]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - run: npm ci
      - run: npm run test:agents
      - name: Check the checkout recording
        id: tape
        uses: Developer-Parth/synctape@b30f7dafeed01677ac0b59986f1d3a914734825c11f7ce1bb39faa50fe316369
        with:
          trace: reports/checkout.trace.json
          fail_on: conflict
```

The example pins the action to [the tested implementation](https://github.com/Developer-Parth/synctape/commit/b30f7dafeed01677ac0b59986f1d3a914734825c11f7ce1bb39faa50fe316369). This project's [own workflow](../.github/workflows/ci.yml) uses `./` to test the action from its checkout.

## Choose what fails the job

| `fail_on` | Stale write applied | Stale write blocked |
| --- | --- | --- |
| `conflict` (default) | Fail | Pass |
| `finding` | Fail | Fail |
| `never` | Report | Report |

All policies reject missing, invalid or empty recordings, files over 2 MiB, unknown policies and files outside the workspace. A clean recording only covers the events your application captured.

## Read a result

| Write | Matching read | Previous write | Expected | Current | Result |
| ---: | ---: | ---: | ---: | ---: | --- |
| 8 | 2 | 6 | 1 | 2 | conflict |

The scheduler at step 8 still expected the version it read at step 2. The successful write at step 6 had already advanced the version. Download your own recording if your workflow saves it, open the [viewer](https://developer-parth.github.io/synctape/), then select **Import** and the flagged write.

The job exposes numeric outputs `events`, `conflicts`, `blocked` and `first_conflict`. The last is zero if the recording has no unsafe writes. The summary lists at most twelve findings. It omits agent names, memory keys, tool arguments and payloads. Your other workflow steps control what else gets logged. Keep private recordings out of public artifacts.
