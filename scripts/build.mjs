import { standalone } from '../dist/sdk/standalone.js'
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
const notices = ['SyncTape', await readFile('LICENSE', 'utf8'), ...licenses].join('\n\n')
const html = standalone(css, js, notices)
await mkdir('dist/web', { recursive: true })
await writeFile('dist/web/index.html', html)
await writeFile('dist/web/.nojekyll', '')
console.log('Standalone viewer:', Math.ceil(Buffer.byteLength(html) / 1024), 'KiB')
