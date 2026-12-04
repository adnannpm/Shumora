import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  await page.addInitScript(theme => {
    localStorage.setItem('shumora.theme', theme)
    const sessions = [1, 2, 3].map(n => ({ id: String(n), name: 'Shell ' + n, cwd: '/project', agent: 'shell', status: 'running', generation: 1 }))
    window.shortcutSmoke = { inputs: [], creates: 0 }
    window.workspace = {
      list: async () => sessions,
      folder: async () => '/project',
      creationFolder: async id => '/live/' + id,
      onEvent: () => () => {},
      gitStatus: async () => ({ isRepo: false, changes: [] }),
      snapshot: async id => ({ session: sessions.find(session => session.id === id), seq: 0, output: 'Terminal ready\r\n' }),
      resize: async () => {},
      input: async (id, data) => { window.shortcutSmoke.inputs.push([id, data]) },
      setNotificationsEnabled: async () => {},
      create: async cwd => {
        const n = 3 + ++window.shortcutSmoke.creates
        const session = { ...sessions[0], id: String(n), name: 'Shell ' + n, cwd }
        sessions.push(session)
        return session
      }
    }
  }, process.env.APP_THEME || 'light')
  await page.goto(process.env.APP_URL || 'http://localhost:5173')
  const gotIt = page.getByRole('button', { name: 'Got it', exact: true })
  await gotIt.click()
  const tab = n => page.getByRole('tab', { name: 'Shell ' + n, exact: true })
  const terminal = n => page.locator('#panel-' + n + ' .ghostty-surface')
  const creates = () => page.evaluate(() => window.shortcutSmoke.creates)
  await tab(1).click()
  await terminal(1).click()
  await expect(terminal(1)).toBeFocused()
  await page.keyboard.press('a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+d')
  const normalInput = [['1', 'a'], ['1', '\x03'], ['1', '\x04']]
  await expect.poll(() => page.evaluate(() => window.shortcutSmoke.inputs)).toEqual(normalInput)

  await page.keyboard.press('Control+Shift+PageDown')
  await expect(tab(2)).toHaveAttribute('aria-selected', 'true')
  await expect(terminal(2)).toBeFocused()
  await page.keyboard.press('Control+Shift+PageUp')
  await expect(terminal(1)).toBeFocused()

  await page.keyboard.press('Control+Shift+E')
  await expect(page.getByRole('tablist')).toHaveCount(2)
  await expect(terminal(1)).toBeFocused()
  await page.getByRole('button', { name: 'Zoom active pane' }).click()
  await expect(page.getByRole('tablist')).toHaveCount(1)
  await terminal(1).click()
  await page.keyboard.press('Control+Shift+ArrowUp')
  await expect(page.getByRole('tablist')).toHaveCount(2)
  await expect(terminal(2)).toBeFocused()
  await page.keyboard.press('Control+Shift+ArrowDown')
  await expect(terminal(1)).toBeFocused()
  await page.keyboard.press('Control+Shift+D')
  await expect(page.getByRole('tablist')).toHaveCount(3)
  await expect(terminal(4)).toBeFocused()
  await expect(page.locator('#panel-4 .pane-cwd')).toHaveText('/live/1')
  assert.equal(await creates(), 1)

  await page.keyboard.down('Control')
  await page.keyboard.down('Shift')
  await page.keyboard.down('T')
  await expect(terminal(5)).toBeFocused()
  await expect(page.locator('#panel-5 .pane-cwd')).toHaveText('/live/4')
  await page.keyboard.down('T')
  await page.keyboard.up('T')
  await page.keyboard.up('Shift')
  await page.keyboard.up('Control')
  assert.equal(await creates(), 2)
  assert.deepEqual(await page.evaluate(() => window.shortcutSmoke.inputs), normalInput)

  await page.locator('#panel-5').getByRole('button', { name: 'Open scrollback as text' }).click()
  const scrollback = page.getByRole('textbox', { name: 'Scrollback text' })
  await expect(scrollback).toBeFocused()
  await page.keyboard.press('Control+Shift+T')
  assert.equal(await creates(), 2)
  await page.keyboard.press('Escape')
  await expect(terminal(5)).toBeFocused()

  const searchTrigger = page.getByRole('button', { name: 'Search terminals', exact: true })
  await searchTrigger.click()
  const dialog = page.getByRole('dialog', { name: 'Search terminals' })
  const search = dialog.getByRole('searchbox')
  await expect(search).toBeFocused()
  await page.keyboard.press('Control+Shift+T')
  await search.press('S')
  await expect(search).toHaveValue('S')
  await dialog.getByRole('button', { name: 'Close', exact: true }).focus()
  await page.keyboard.press('Control+Shift+T')
  assert.equal(await creates(), 2)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(searchTrigger).toBeFocused()

  await tab(5).dblclick()
  const rename = page.getByRole('textbox', { name: 'Rename terminal' })
  await expect(rename).toBeFocused()
  await page.keyboard.press('Control+Shift+T')
  assert.equal(await creates(), 2)
  await page.keyboard.press('Escape')

  const settingsTrigger = page.getByRole('button', { name: 'Settings', exact: true })
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const openWorkspaceSettings = async () => {
    await settingsTrigger.click()
    await settings.getByRole('button', { name: 'Workspace', exact: true }).click()
    await expect(settings.getByRole('combobox', { name: 'Font family' })).toBeVisible()
  }
  await openWorkspaceSettings()
  await page.keyboard.press('Control+Shift+T')
  assert.equal(await creates(), 2)
  const newTab = page.getByRole('textbox', { name: 'New tab', exact: true })
  await newTab.press('Control+Shift+PageDown')
  await expect(page.getByRole('alert')).toHaveText('Already assigned to Next tab.')
  await expect(newTab).toHaveValue('Ctrl+Shift+T')
  await newTab.press('Control+Shift+C')
  await expect(page.getByRole('alert')).toHaveText('This shortcut is reserved for terminal copy and paste.')
  await newTab.press('Control+Shift+Y')
  await expect(newTab).toHaveValue('Ctrl+Shift+Y')
  assert.equal(await creates(), 2)

  await page.reload()
  await openWorkspaceSettings()
  await expect(newTab).toHaveValue('Ctrl+Shift+Y')
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(settingsTrigger).toBeFocused()
  await tab(1).click()
  await terminal(1).click()
  await expect(terminal(1)).toBeFocused()
  await page.keyboard.press('Control+Shift+Y')
  assert.equal(await creates(), 1)
  await openWorkspaceSettings()
  await newTab.press('Delete')
  await expect(newTab).toHaveValue('')
  await page.getByRole('button', { name: 'Reset shortcuts', exact: true }).click()
  await expect(newTab).toHaveValue('Ctrl+Shift+T')
  await page.reload()
  await openWorkspaceSettings()
  await expect(newTab).toHaveValue('Ctrl+Shift+T')
  console.log('PASS: workspace shortcuts, live directory inheritance, zoom, shell input, repeats, dialog focus return, conflicts, persistence, and reset.')
} finally {
  await browser.close()
}
