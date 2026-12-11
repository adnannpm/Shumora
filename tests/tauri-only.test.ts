import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('uses Tauri for development and builds without the Electron runtime or packaging dependencies', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  expect(pkg.scripts.dev).toContain('tauri:preview')
  expect(pkg.scripts.build).toContain('tauri:build')
  expect(pkg.main).toBeUndefined()
  for (const name of ['electron', 'electron-builder', 'electron-vite', 'electron-updater', 'node-pty']) {
    expect(pkg.dependencies[name] ?? pkg.devDependencies[name]).toBeUndefined()
    expect(lock.packages[`node_modules/${name}`]).toBeUndefined()
  }
  expect(existsSync('electron.vite.config.ts')).toBe(false)
  expect(existsSync('src/preload')).toBe(false)
  expect(existsSync('src/main')).toBe(false)
})
