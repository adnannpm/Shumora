import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { ghosttyWebLifecycle } from './scripts/ghostty-web-lifecycle'
export default defineConfig({
  main: { plugins: [externalizeDepsPlugin()] },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    plugins: [ghosttyWebLifecycle(), react(), tailwindcss()],
    optimizeDeps: { exclude: ['ghostty-web'] }
  }
})
