// Run after npm run build. Optional MONGODB_URI persists both schedules.
import { MongoClient } from 'mongodb'
import { MongoStore } from '@developer-parth/synctape/mongo'
import { replay } from '@developer-parth/synctape'
import { booking } from '../dist/sdk/scenarios.js'

const client = process.env.MONGODB_URI ? new MongoClient(process.env.MONGODB_URI) : null
try {
  const store = client ? new MongoStore(client.db(process.env.MONGODB_DB || 'synctape')) : undefined
  for (const guard of [false, true]) {
    const trace = await booking(guard, store, crypto.randomUUID())
    const { frames, memory } = replay(trace)
    const last = frames.at(-1)
    console.log(trace.id, last.status, memory.get('booking/1042').value.status)
  }
} finally {
  await client?.close()
}
