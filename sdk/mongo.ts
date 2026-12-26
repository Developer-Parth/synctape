import type { Collection, Db } from 'mongodb'
import { describe, parseTrace, RevisionConflict, validateRevision } from './index.js'
import type { RunInfo, Store, Trace } from './index.js'

interface StoredRun extends RunInfo {
  _id: string
  json: string
}

/** One bounded run per document. A revision filter serializes concurrent appenders.
 * Keep event payloads opaque so JSON numbers, dots and dollar keys round-trip. */
export class MongoStore implements Store {
  private runs: Collection<StoredRun>
  constructor(db: Db, collection = 'synctape_runs') {
    this.runs = db.collection<StoredRun>(collection)
  }
  async get(id: string) {
    const doc = await this.runs.findOne({ _id: id })
    return doc ? parseTrace(doc.json) : undefined
  }
  async list() {
    return this.runs
      .find({}, { projection: { _id: 0, json: 0 } })
      .sort({ startedAt: -1 })
      .toArray() as Promise<RunInfo[]>
  }
  async put(trace: Trace, previous?: number) {
    validateRevision(trace, previous)
    const record = { _id: trace.id, ...describe(trace), json: JSON.stringify(trace) }
    if (previous === undefined) {
      try {
        await this.runs.insertOne(record)
      } catch (error) {
        if ((error as { code?: number }).code === 11000) throw new RevisionConflict()
        throw error
      }
    } else {
      const result = await this.runs.replaceOne({ _id: trace.id, revision: previous }, record)
      if (!result.matchedCount) throw new RevisionConflict()
    }
  }
}
