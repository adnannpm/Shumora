import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { ghosttyWebLifecycle } from './scripts/ghostty-web-lifecycle'

export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  plugins: [ghosttyWebLifecycle(), react(), tailwindcss(), {
    name: 'shumora-tauri-csp',
    // Tauri injects its own CSP, including the native IPC source. Retain Electron's policy in its own build.
    transformIndexHtml: html => html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
  }],
  build: { outDir: resolve('out/tauri-renderer'), emptyOutDir: true }
})
