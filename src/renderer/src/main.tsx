import { createRoot } from 'react-dom/client'
import App from './App'
import { Provider } from './Provider'
import { ReleaseNotesProvider } from './ReleaseNotes'
import './style.css'
async function start() {
  const node = document.getElementById('root')!
  const tauriPreview = '__TAURI_INTERNALS__' in window
  try {
    if (tauriPreview) {
      const { installTauriHost } = await import('./hosts/tauri')
      await installTauriHost()
    }
    createRoot(node).render(<Provider><ReleaseNotesProvider><App tauriPreview={tauriPreview} /></ReleaseNotesProvider></Provider>)
  } catch (error) {
    node.setAttribute('role', 'alert')
    node.textContent = `Could not start Shumora: ${String(error)}`
  }
}
void start()
