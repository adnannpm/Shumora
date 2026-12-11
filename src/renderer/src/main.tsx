import { createRoot } from 'react-dom/client'
import App from './App'
import { Provider } from './Provider'
import { ReleaseNotesProvider } from './ReleaseNotes'
import { installTauriHost } from './hosts/tauri'
import './style.css'
async function start() {
  const node = document.getElementById('root')!
  try {
    // Browser-only smoke tests inject a mock workspace into the Vite dev page.
    if (!import.meta.env.DEV || !window.workspace) await installTauriHost()
    createRoot(node).render(<Provider><ReleaseNotesProvider deferStartup><App tauriPreview /></ReleaseNotesProvider></Provider>)
  } catch (error) {
    node.setAttribute('role', 'alert')
    node.textContent = `Could not start Shumora: ${String(error)}`
  }
}
void start()
