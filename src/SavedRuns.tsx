import { useEffect, useState } from 'react'
import { Check, Download, HardDrive, Save, Trash2 } from 'lucide-react'
import type { Trace } from '../sdk/index.js'
import { download } from './types.js'
import { listSnapshots, loadSnapshot, removeSnapshot, saveSnapshot, type Snapshot } from './localRecords.js'

export function SavedRuns({
  active,
  runs,
  open,
}: {
  active: Trace
  runs: Trace[]
  open: (trace: Trace) => void
}) {
  const [items, setItems] = useState<Snapshot[]>([])
  const [busy, setBusy] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [saved, setSaved] = useState('')
  const [removing, setRemoving] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    listSnapshots()
      .then((data) => {
        if (live) setItems(data)
      })
      .catch(() => {
        if (live) setUnavailable(true)
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [])
  async function run(work: () => Promise<void>, message: string) {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch {
      setError(message)
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    const item = await saveSnapshot(active)
    setItems((old) => [item, ...old])
    setSaved(item.id)
    setRemoving('')
  }
  async function restore(id: string) {
    const trace = await loadSnapshot(id)
    const existing = runs.find((t) => t.id === trace.id)
    if (existing && JSON.stringify(existing) !== JSON.stringify(trace)) {
      // Make room for an older snapshot alongside an active, more recent run.
      trace.id = crypto.randomUUID()
      trace.name = trace.name.slice(0, 84) + ' / saved copy'
    }
    try {
      open(trace)
    } catch (err) {
      setError((err as Error).message)
    }
  }
  async function remove(id: string) {
    await removeSnapshot(id)
    setItems((old) => old.filter((x) => x.id !== id))
    if (saved === id) setSaved('')
    setRemoving('')
  }
  if (unavailable)
    return (
      <>
        <p role="alert">Browser storage is unavailable. Export a JSON file to keep your recording.</p>
        <button className="primary wide moreKeys" onClick={() => download(active)}>
          <Download />
          Export full JSON
        </button>
      </>
    )
  return (
    <section className="savedRuns">
      <p className="description">
        Save a snapshot in this browser, including all values. Browser storage is unencrypted and can be
        cleared. Keep sensitive data out and export a separate backup for important runs.
      </p>
      <div className="currentlySaving">
        <HardDrive size={18} />
        <span>
          <small>Current recording</small>
          <b>{active.name}</b>
        </span>
      </div>
      <button
        className="primary wide"
        disabled={busy || !!saved}
        onClick={() => void run(save, 'Could not save. Check available browser storage or export the trace.')}
      >
        {saved ? (
          <>
            <Check />
            Saved on this device
          </>
        ) : (
          <>
            <Save />
            Save current recording
          </>
        )}
      </button>
      {error && <p role="alert">{error}</p>}
      <h3>Saved copies ({items.length})</h3>
      {!items.length && (
        <p className="description">
          {busy ? 'Checking browser storage…' : 'No saved recordings in this browser.'}
        </p>
      )}
      {items.map((item) => (
        <div key={item.id} className="savedItem">
          <button
            className="restoreRun"
            disabled={busy}
            aria-label={'Open saved ' + item.name}
            onClick={() =>
              void run(
                () => restore(item.id),
                'This saved copy is missing or invalid. Reopen the list or import a backup.'
              )
            }
          >
            <b>{item.name}</b>
            <small>
              {item.count} event{item.count === 1 ? '' : 's'} · {new Date(item.saved).toLocaleString()}
            </small>
          </button>
          <button
            className="outline forgetRun"
            disabled={busy}
            title="Remove saved copy"
            aria-label={'Remove saved ' + item.name}
            onClick={() => setRemoving(item.id)}
          >
            <Trash2 />
          </button>
          {removing === item.id && (
            <div className="removePrompt">
              <p>Remove this browser copy? Open runs and exported files stay intact.</p>
              <div className="buttons">
                <button className="outline" onClick={() => setRemoving('')} disabled={busy}>
                  Keep copy
                </button>
                <button
                  className="outline negative"
                  onClick={() => void run(() => remove(item.id), 'Could not remove this snapshot.')}
                  disabled={busy}
                >
                  Remove copy
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}
