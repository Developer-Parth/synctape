import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { standalone } from '../sdk/standalone.js'

// Read only the immutable build components. Never serialize a user's current tab.
export function viewerHtml() {
  function source(id: string) {
    const value = document.getElementById(id)?.textContent
    if (!value) throw Error('Viewer resource unavailable')
    return value
  }
  return standalone(source('synctape-style'), source('synctape-engine'), source('synctape-notices'))
}

export function ViewerDownload({ primary = false }: { primary?: boolean }) {
  const [url, setUrl] = useState<string | null>()
  useEffect(() => {
    try {
      const href = URL.createObjectURL(new Blob([viewerHtml()], { type: 'text/html;charset=utf-8' }))
      setUrl(href)
      return () => URL.revokeObjectURL(href)
    } catch {
      setUrl(null)
    }
  }, [])
  if (url === null)
    return <p role="alert">The viewer file could not be prepared. Reopen the page and try again.</p>
  if (!url) return null
  return (
    <a
      className={(primary ? 'primary' : 'outline') + ' wide offlineLink'}
      href={url}
      download="SyncTape.html"
    >
      <Download size={16} />
      Download offline viewer
    </a>
  )
}

export function Offline() {
  return (
    <div className="guide offlineGuide">
      <p>
        Save SyncTape as a single HTML file. It includes the debugger, all five examples and the guided demo.
        Your own recordings stay separate.
      </p>
      <ViewerDownload primary />
      <h3>Before presenting</h3>
      <ol>
        <li>
          Open <b>SyncTape.html</b> in a browser that runs local JavaScript.
        </li>
        <li>
          Tap the book icon, then <b>Start guided demo</b>.
        </li>
        <li>Turn off Wi-Fi and rehearse the version check on the last screen.</li>
      </ol>
      <p>
        Use <b>Export</b> to save an individual recording, or <b>Isolate write</b> to take a redacted incident
        with you.
      </p>
    </div>
  )
}
