# SyncTape

A TypeScript recorder and visual debugger for shared memory in multi-agent applications.

A scheduler reads a pending appointment. Support cancels it. The scheduler returns with an old copy and confirms it anyway. SyncTape shows the read, the intervening change and the bad write. Replay the same inputs with a version check to see what would have changed.

## Run locally

Use Node.js 22.13 or newer.

```sh
npm ci
npm run build
npm start
```

Open [the local viewer](http://127.0.0.1:4317) or open `dist/web/index.html` directly for offline use. Choose **Replay with guard** on the booking example to compare the stored outcomes. Only the loopback server exposes the storage API.

## Test

```sh
npm test
npm run demo
```

Set `MONGODB_URI` to a development MongoDB database to include the multi-client integration test. Without it, the local server uses `.synctape/` in a single Node.js process. Keep real secrets and personal data out of recordings.

## License

[MIT](LICENSE)
