import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import config from '../src-tauri/tauri.conf.json'

it('uses the Shumora icon for the Tauri app', () => {
  const png = readFileSync(new URL(config.bundle.icon[0], new URL('../src-tauri/', import.meta.url)))
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  expect(png.readUInt32BE(16)).toBe(1024)
  expect(png.readUInt32BE(20)).toBe(1024)
})
