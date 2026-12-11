import { Ghostty } from 'ghostty-web'
import wasmUrl from 'ghostty-web/ghostty-vt.wasm?url'

let modulePromise: Promise<WebAssembly.Module> | undefined

async function compileGhostty() {
  const response = await fetch(new URL(wasmUrl, window.location.href).href)
  if (!response.ok) throw new Error(`Could not load Ghostty WASM (HTTP ${response.status})`)
  return WebAssembly.compile(await response.arrayBuffer())
}

export async function createGhosttyInstance() {
  // Share compiled code, never its mutable WASM heap. A reused instance may
  // contain freed terminal buffers that Ghostty has not cleared.
  modulePromise ??= compileGhostty().catch(error => {
    modulePromise = undefined
    throw error
  })
  const module = await modulePromise
  return new Ghostty(await WebAssembly.instantiate(module, { env: { log: () => {} } }))
}
