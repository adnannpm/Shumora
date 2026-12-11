// Run from the repository root with node scripts/terminal-copy-mode-smoke.mjs.
import { chromium, expect } from '@playwright/test'
import { realpath } from 'node:fs/promises'
import { createServer } from 'vite'

const server = await createServer({
  configFile: 'vite.tauri.config.ts',
  server: { host: '127.0.0.1', port: 0, fs: { allow: [process.cwd(), await realpath('node_modules')] } }
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage()
    await page.addInitScript(theme => {
      localStorage.setItem('shumora.theme', theme)
      const session = { id: 'one', name: 'Copy fixture', cwd: '/project', agent: 'shell', status: 'running', generation: 1 }
      const other = { ...session, id: 'two', name: 'Other fixture' }
      localStorage.setItem('shumora.terminal-layout', JSON.stringify({
        groups: [session, other].map(({ id }) => ({ ids: [id], active: id })),
        focused: 0, orientation: 'right', tree: { orientation: 'right', ratio: 50, first: 0, second: 1 }
      }))
      const listeners = new Set()
      const lines = ['old line', ...Array.from({length: 50}, (_, i) => 'record ' + i),
        '\x1b[31mfirst 界\x1b[0m', 'second']
      let seq = 1
      window.sent = []
      window.copies = []
      window.append = data => {
        seq++
        listeners.forEach(fn => fn({ type: 'data', id: session.id, generation: 1, seq, data }))
      }
      window.appClipboard = { writeText: async text => { window.copies.push(text) } }
      window.workspace = {
        list: async () => [session, other], folder: async () => session.cwd,
        snapshot: async id => ({ session: id === session.id ? session : other, seq: 1,
          output: id === session.id ? lines.join('\r\n') : 'text from another pane' }),
        onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn) },
        resize: async () => {}, input: async (_, data) => window.sent.push(data),
        gitStatus: async () => ({ isRepo: false, changes: [] })
      }
    }, theme)
    await page.goto(server.resolvedUrls.local[0])
    await expect(page.locator('html')).toHaveAttribute('data-webtui-theme', theme === 'light' ? 'catppuccin-latte' : 'tokyo-night')
    const dismiss = page.getByRole('button', { name: 'Got it', exact: true })
    if (await dismiss.count()) await dismiss.click()
    const pane = page.getByRole('region', { name: 'Copy fixture terminal' })
    const other = page.getByRole('region', { name: 'Other fixture terminal' })
    const surface = pane.locator('.ghostty-surface')
    const copyMode = pane.getByRole('group', { name: 'Terminal copy mode' })
    const text = copyMode.getByRole('textbox', { name: 'Terminal output selection' })
    const selected = () => text.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd))
    await expect(pane.getByRole('button', { name: 'Copy mode', exact: true })).toBeEnabled()
    await surface.focus()
    await page.keyboard.press('Control+Shift+Space')
    await expect(copyMode.getByRole('status')).toHaveText('Copy mode active')
    await expect(other.getByRole('group', { name: 'Terminal copy mode' })).toHaveCount(0)
    await expect(text).toBeFocused()
    await expect(text).toHaveValue(/^old line[\s\S]*first 界\nsecond$/)
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await page.keyboard.press('Shift+ArrowDown')
    await expect.poll(selected).toBe('first 界\nsecond')
    if (process.env.COPY_SMOKE_SCREENSHOT_PREFIX) {
      await pane.screenshot({ path: process.env.COPY_SMOKE_SCREENSHOT_PREFIX + '-' + theme + '.png' })
    }
    // The process continues producing new output without changing copied text.
    await page.evaluate(() => window.append('\r\nlive output'))
    await expect.poll(selected).toBe('first 界\nsecond')
    await page.keyboard.press('Control+c')
    await expect(copyMode).toHaveCount(0)
    await expect(surface).toBeFocused()
    await expect.poll(() => page.evaluate(() => window.copies)).toEqual(['first 界\nsecond'])
    await expect.poll(() => page.evaluate(() => window.sent)).toEqual([])

    await page.keyboard.press('Control+Shift+Space')
    await expect(text).toHaveValue(/second\nlive output$/)
    await page.keyboard.press('v')
    await expect.poll(selected).toBe('live output')
    await page.keyboard.press('Escape')
    await expect(copyMode).toHaveCount(0)
    await expect(surface).toBeFocused()
    await expect.poll(() => page.evaluate(() => window.copies)).toEqual(['first 界\nsecond'])
    await page.keyboard.press('Control+c')
    await expect.poll(() => page.evaluate(() => window.sent)).toEqual(['\x03'])

    await page.keyboard.press('Control+Shift+Space')
    await expect(text).toBeFocused()
    await page.keyboard.press('Control+f')
    await expect(copyMode).toHaveCount(0)
    await expect(pane.getByRole('textbox', { name: 'Find in terminal output' })).toBeFocused()
    await pane.getByRole('button', { name: 'Open scrollback as text' }).click()
    await expect(page.getByRole('textbox', { name: 'Scrollback text' })).toHaveValue(/live output$/)
    await page.keyboard.press('Escape')
    await expect(surface).toBeFocused()
    await page.close()
    console.log(`PASS ${theme}: live Ghostty output, keyboard multiline copy and cancel, pane isolation, SIGINT, search and scrollback.`)
  }
} finally {
  await browser?.close()
  await server.close()
}
