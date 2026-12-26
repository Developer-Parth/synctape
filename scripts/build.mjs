import { build } from 'esbuild'
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'

const result = await build({
  entryPoints: ['src/App.tsx'],
  bundle: true,
  minify: true,
  write: false,
  metafile: true,
  format: 'iife',
  outdir: 'dist/web',
  target: ['es2022'],
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'dataurl' },
  legalComments: 'inline',
})
const js = result.outputFiles.find((f) => f.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script')
const css = result.outputFiles.find((f) => f.path.endsWith('.css')).text
const packages = new Set()
for (const name of Object.keys(result.metafile.inputs)) {
  const match = name.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)
  if (match) packages.add(match[1])
}
const licenses = []
for (const pkg of [...packages].sort()) {
  const dir = 'node_modules/' + pkg
  const license = (await readdir(dir)).find((f) => /^licen[cs]e(\.txt|\.md)?$/i.test(f))
  if (!license) throw Error('No license for ' + pkg)
  licenses.push(pkg + '\n' + (await readFile(dir + '/' + license, 'utf8')))
}
const html = `<!doctype html>
<html lang="en" data-server="off">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e1014">
<meta name="description" content="Replay agent memory, inspect stale writes and compare independent branches.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Crect width='36' height='36' rx='9' fill='%23111518'/%3E%3Cpath fill='%236ce4c2' d='M3 18 11 5h21l-4 6H15l-4 7H3ZM33 18l-8 13H4l4-6h13l4-7h8ZM12 21l4-7h8l-4 7z'/%3E%3C/svg%3E">
<title>SyncTape · Agent replay</title>
<style>${css}</style>
</head>
<body>
<div id="app"><noscript>Enable JavaScript to replay a trace.</noscript></div>
<script>${js}</script>
<!-- Third-party notices
${licenses.join('\n\n').replaceAll('--', '- -')}
-->
</body>
</html>`
await mkdir('dist/web', { recursive: true })
await writeFile('dist/web/index.html', html)
await writeFile('dist/web/.nojekyll', '')
console.log('Standalone viewer:', Math.ceil(Buffer.byteLength(html) / 1024), 'KiB')
