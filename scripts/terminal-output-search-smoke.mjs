// Run from the repository root with node scripts/terminal-output-search-smoke.mjs.
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const server = await createServer({ configFile: 'vite.tauri.config.ts', server: { host: '127.0.0.1', port: 0 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  const page = await browser.newPage()
  await page.addInitScript(() => {
    const session = { id: 'one', name: 'Search fixture', cwd: '/project', agent: 'shell', status: 'running', generation: 1 }
    const listeners = new Set()
    const lines = Array.from({ length: 5200 }, (_, i) => i === 4900 || i === 5199 ? 'wide 界 \x1b[31mneedle\x1b[0m' : 'record ' + i)
    window.sent = []
    window.append = data => listeners.forEach(fn => fn({ type: 'data', id: session.id, generation: 1, seq: 2, data }))
    window.workspace = {
      list: async () => [session], folder: async () => session.cwd,
      snapshot: async () => ({ session, seq: 1, output: lines.join('\r\n') }),
      onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn) },
      resize: async () => {}, input: async (_, data) => window.sent.push(data),
      gitStatus: async () => ({ isRepo: false, changes: [] })
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  const dismiss = page.getByRole('button', { name: 'Got it', exact: true })
  if (await dismiss.count()) await dismiss.click()
  await page.getByRole('button', { name: 'Find output' }).click()
  const search = page.getByRole('search', { name: 'Find in terminal output' })
  const input = search.getByRole('textbox')
  await expect(input).toBeFocused()
  await input.pressSequentially('needle')
  const status = search.getByRole('status')
  await expect(status).toHaveText('1/2')
  const highlighted = () => page.locator('.pane-output-highlights').evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    return pixels.some((value, i) => i % 4 === 3 && value > 0)
  })
  await expect.poll(highlighted).toBe(true)
  await input.press('Enter')
  await expect(status).toHaveText('2/2')
  await input.press('Shift+Enter')
  await expect(status).toHaveText('1/2')
  await input.fill('[31m')
  await expect(status).toHaveText('No matches')
  await expect(search.getByRole('button', { name: 'Next match' })).toBeDisabled()
  await expect.poll(highlighted).toBe(false)
  await input.fill('needle')
  await page.evaluate(() => window.append('\r\nnew needle'))
  await expect(status).toHaveText('1/3')
  await search.getByRole('button', { name: 'Previous match' }).click()
  await expect(status).toHaveText('3/3')
  await page.keyboard.press('Escape')
  const surface = page.locator('.ghostty-surface:visible')
  await expect(surface).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.sent)).toEqual([])
  await page.keyboard.press('Control+f')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('')
  await search.getByRole('button', { name: 'Close output search' }).click()
  await expect(surface).toBeFocused()
  await page.keyboard.type('s')
  await expect.poll(() => page.evaluate(() => window.sent.join(''))).toBe('s')
  console.log('PASS: focused pane, long scrollback, highlights, ANSI, navigation, live output, focus and input isolation')
} finally {
  await browser?.close()
  await server.close()
}
