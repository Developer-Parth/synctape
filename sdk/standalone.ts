import type { Trace } from './trace.js'

// Only static components from a trusted SyncTape build belong in this shell.
// Rebuilding it avoids including any DOM, storage, or other open recordings.
export function standalone(css: string, js: string, notices: string) {
  return `<!doctype html>
<html lang="en" data-server="off">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e1014">
<meta name="description" content="Replay agent memory, inspect stale writes and compare independent branches.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Crect width='36' height='36' rx='9' fill='%23111518'/%3E%3Cpath fill='%236ce4c2' d='M3 18 11 5h21l-4 6H15l-4 7H3ZM33 18l-8 13H4l4-6h13l4-7h8ZM12 21l4-7h8l-4 7z'/%3E%3C/svg%3E">
<title>SyncTape · Agent replay</title>
<style id="synctape-style">${css}</style>
</head>
<body>
<div id="app"><noscript>Enable JavaScript to replay a trace.</noscript></div>
<script id="synctape-engine">${js}</script>
<pre hidden id="synctape-notices">${notices.replace(/\r\n?/g, '\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</pre>
</body>
</html>`
}

/** Embed a previously redacted recording as inert JSON. Never interpolate
 * trace data into the executable bundle, styles, title or attributes. */
export function withRecording(viewer: string, trace: Trace) {
  const json = JSON.stringify(trace)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
  const marker = '<div id="app">'
  if (!viewer.includes(marker) || !viewer.includes('data-server="off"')) throw Error('Missing offline viewer')
  return viewer
    .replace(
      '<head>',
      () =>
        `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">`
    )
    .replace(
      marker,
      () => `<script id="synctape-recording" type="application/json">${json}</script>${marker}`
    )
}
