import { expect, it } from 'vitest'
import config from '../src-tauri/tauri.conf.json'

it('permits terminal WebAssembly without permitting JavaScript eval or remote scripts', () => {
  const script = /script-src ([^;]+)/.exec(config.app.security.csp)![1]
  expect(script.split(' ')).toContain("'wasm-unsafe-eval'")
  expect(script.split(' ')).toContain("'self'")
  expect(script.split(' ')).not.toContain("'unsafe-eval'")
  expect(script).not.toMatch(/https?:|\*/)
})
