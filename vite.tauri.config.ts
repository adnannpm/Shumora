import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { ghosttyWebLifecycle } from './scripts/ghostty-web-lifecycle'

export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  plugins: [ghosttyWebLifecycle(), react(), tailwindcss()],
  build: { outDir: resolve('out/tauri-renderer'), emptyOutDir: true }
})
