import { chromium, expect } from '@playwright/test'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    const sessions = ['Left', 'Right'].map((name, index) => ({
      id: String(index + 1), name, cwd: '/workspace', agent: 'shell', status: 'running', generation: 1
    }))
    localStorage.setItem('shumora.terminal-layout', JSON.stringify({
      groups: sessions.map(({ id }) => ({ ids: [id], active: id })),
      focused: 0, orientation: 'right', tree: { orientation: 'right', ratio: 50, first: 0, second: 1 }
    }))
    const listeners = new Set()
    window.emitTerminal = (id, seq, data) => {
      for (const listener of listeners) listener({ type: 'data', id, generation: 1, seq, data })
    }
    window.terminalActions = []
    window.appClipboard = { writeText: value => window.terminalActions.push(['clipboard', value]) }
    window.workspace = {
      list: async () => sessions,
      folder: async () => '/workspace',
      gitStatus: async () => ({ isRepo: false, changes: [] }),
      snapshot: async id => ({
        session: sessions.find(session => session.id === id), seq: 0,
        output: id === '1' ? 'left-only' : '\x1b^',
        truncated: id === '2'
      }),
      onEvent: listener => { listeners.add(listener); return () => listeners.delete(listener) },
      resize: async () => {},
      input: async (...args) => { window.terminalActions.push(['input', ...args]) },
      stop: async (...args) => { window.terminalActions.push(['stop', ...args]) },
      restart: async (...args) => { window.terminalActions.push(['restart', ...args]) },
    }
  })
  await page.goto(process.env.APP_URL || 'http://localhost:5173')
  await page.getByRole('button', { name: 'Got it', exact: true }).click()
  const left = page.getByRole('region', { name: 'Left terminal' })
  const right = page.getByRole('region', { name: 'Right terminal' })
  const open = pane => pane.getByRole('button', { name: 'Open scrollback as text' })
  const field = page.getByRole('textbox', { name: 'Scrollback text', exact: true })
  await expect(open(left)).toBeEnabled()
  await expect(open(right)).toBeEnabled()
  await expect(field).toHaveCount(0)
  await page.evaluate(() => {
    window.emitTerminal('1', 1, '\r\n' + Array.from({ length: 5200 }, (_, i) => 'log ' + i + '\r\n').join('') +
      '\x1b[31mA\x1b[0m\x1b[6GB\r\n\x1b_Ga=T;IMAGE_PAYLOAD\x1b\\\x1bPqSIXEL_PAYLOAD\x1b\\' +
      '\x1b]1337;File=OSC_PAYLOAD\x07<img src=x> 中文 e\u0301 🦀')
    window.emitTerminal('2', 1, 'CLIPPED_PAYLOAD\x1b\\right-only')
  })

  await open(left).click()
  await expect(page.getByRole('dialog', { name: 'Scrollback for Left' })).toBeVisible()
  await expect(field).toBeFocused()
  await expect(field).toHaveJSProperty('readOnly', true)
  const snapshot = await field.inputValue()
  expect(snapshot).toMatch(/log 5199\nA    B\n<img src=x> 中文 e\u0301 🦀$/)
  expect(snapshot).not.toMatch(/left-only|right-only|PAYLOAD|\x1b/)
  await expect(page.getByText(/Some older output may be missing/)).toBeVisible()
  await page.evaluate(() => window.emitTerminal('1', 2, '\r\nlive output'))
  await expect(field).toHaveValue(snapshot)
  await page.keyboard.press('z')
  await expect(field).toHaveValue(snapshot)
  expect(await page.evaluate(() => window.terminalActions)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(left.locator('.ghostty-surface')).toBeFocused()
  await page.keyboard.press('x')
  expect(await page.evaluate(() => window.terminalActions)).toEqual([['input', '1', 'x']])

  await open(right).click()
  await expect(page.getByRole('dialog', { name: 'Scrollback for Right' })).toBeVisible()
  await expect(field).toHaveValue('right-only')
  await expect(page.getByText(/Some older output may be missing/)).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(right.locator('.ghostty-surface')).toBeFocused()

  await page.evaluate(() => window.emitTerminal('1', 3, '\x1b[?1049h\x1b[Halternate only'))
  await open(left).click()
  await expect(field).toHaveValue('alternate only')
  await expect(page.getByText(/Alternate screen only/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(left.locator('.ghostty-surface')).toBeFocused()

  await page.evaluate(() => window.emitTerminal('1', 4, '\x1b[?1049l'))
  await open(left).click()
  expect(await field.inputValue()).toMatch(/live output$/)
  expect(errors).toEqual([])
  console.log('PASS: scrollback isolation, ANSI and image exclusion, truncation, alternate screen, read-only capture and terminal focus.')
} finally {
  await browser.close()
}
