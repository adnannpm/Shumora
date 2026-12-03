// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from '../src/renderer/src/Provider'
import { Sidebar } from '../src/renderer/src/Sidebar'
beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('resizes by keyboard, clamps the width, and remembers it across collapse and reload', () => {
  localStorage.setItem('shumora.sidebar-width', '250')
  const props = { page: 'workspace' as const, onPage() {}, collapsed: false, onCollapsedChange() {}, routerInstalled: false }
  const view = render(<Provider><Sidebar {...props} /></Provider>)
  const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
  expect(handle.getAttribute('aria-valuenow')).toBe('250')
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(Number(handle.getAttribute('aria-valuenow'))).toBeGreaterThan(250)
  fireEvent.keyDown(handle, { key: 'End' })
  const max = handle.getAttribute('aria-valuemax')
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(handle.getAttribute('aria-valuenow')).toBe(max)
  view.rerender(<Provider><Sidebar {...props} collapsed /></Provider>)
  expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toBe(handle)
  expect(handle.getAttribute('aria-valuenow')).toBe(handle.getAttribute('aria-valuemin'))
  view.rerender(<Provider><Sidebar {...props} /></Provider>)
  expect(screen.getByRole('separator', { name: 'Resize sidebar' }).getAttribute('aria-valuenow')).toBe(max)
  view.unmount()
  render(<Provider><Sidebar {...props} /></Provider>)
  expect(screen.getByRole('separator', { name: 'Resize sidebar' }).getAttribute('aria-valuenow')).toBe(max)
})
function renderInteractiveSidebar(initiallyCollapsed = false) {
  function InteractiveSidebar() {
    const [collapsed, setCollapsed] = React.useState(initiallyCollapsed)
    return <Sidebar page="workspace" onPage={() => {}} routerInstalled={false} collapsed={collapsed} onCollapsedChange={setCollapsed} search={<button>Search terminals</button>} />
  }
  render(<Provider><InteractiveSidebar /></Provider>)
  return screen.getByRole('separator', { name: 'Resize sidebar' })
}

function startDrag(handle: HTMLElement, clientX: number) {
  // jsdom doesn't provide pointer capture or PointerEvent in all versions.
  Object.defineProperty(handle, 'setPointerCapture', { configurable: true, value: () => {} })
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x })
    Object.defineProperty(event, 'pointerId', { value: 1 })
    fireEvent(handle, event)
  }
  pointer('pointerdown', clientX)
  return pointer
}

it('switches the nav to icons and back before releasing the same drag', () => {
  localStorage.setItem('shumora.sidebar-width', '250')
  const handle = renderInteractiveSidebar()
  const terminals = screen.getByRole('button', { name: 'Terminals' })
  const label = screen.getByText('Terminals')
  const pointer = startDrag(handle, 250)
  pointer('pointermove', 185)
  expect(handle.getAttribute('aria-valuenow')).toBe('185')
  pointer('pointermove', 100)
  expect(label.getAttribute('aria-hidden')).toBe('true')
  expect(terminals.getAttribute('title')).toBe('Terminals')
  expect(screen.queryByRole('button', { name: 'Search terminals' })).toBeNull()
  expect(handle.closest('aside')?.querySelector('header img')).toBeNull()
  expect(screen.getByRole('separator', { name: 'Resize sidebar' })).toBe(handle)
  pointer('pointermove', 210)
  expect(label.getAttribute('aria-hidden')).toBe('false')
  expect(handle.getAttribute('aria-valuenow')).toBe('210')
  expect(screen.getByRole('button', { name: 'Search terminals' })).toBeTruthy()
  expect(handle.closest('aside')?.querySelector('header img')).toBeTruthy()
  pointer('lostpointercapture', 210)
  expect(localStorage.getItem('shumora.sidebar-width')).toBe('210')
})

it('restores the prior width with the button after dragging closed and can drag open from a collapsed sidebar', () => {
  localStorage.setItem('shumora.sidebar-width', '250')
  const handle = renderInteractiveSidebar()
  const pointer = startDrag(handle, 250)
  pointer('pointermove', 100)
  pointer('lostpointercapture', 100)
  fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
  expect(handle.getAttribute('aria-valuenow')).toBe('250')
  fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
  startDrag(handle, 60)('pointermove', 180)
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy()
  expect(handle.getAttribute('aria-valuenow')).toBe('180')
})

it('collapses and expands from the keyboard without losing splitter focus', () => {
  const handle = renderInteractiveSidebar()
  handle.focus()
  fireEvent.keyDown(handle, { key: 'Home' })
  expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy()
  expect(document.activeElement).toBe(handle)
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeTruthy()
})

it('uses a team icon for Council distinct from the router icon in both sidebar layouts', () => {
  const props = { page: 'meeting' as const, onPage() {}, collapsed: false, onCollapsedChange() {}, routerInstalled: true }
  const view = render(<Provider><Sidebar {...props} /></Provider>)
  for (const collapsed of [false, true]) {
    view.rerender(<Provider><Sidebar {...props} collapsed={collapsed} /></Provider>)
    const council = screen.getByRole('button', { name: 'Council' })
    const icon = council.querySelector('svg')!
    expect(icon.querySelector('circle')).toBeTruthy()
    expect(icon.innerHTML).not.toBe(screen.getByRole('button', { name: '9router' }).querySelector('svg')!.innerHTML)
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(council.getAttribute('aria-current')).toBe('page')
  }
})
it.each([false, true])('keeps Settings in the footer and usable when collapsed is %s', collapsed => {
  const onPage = vi.fn()
  render(<Provider><Sidebar page="settings" onPage={onPage} collapsed={collapsed} onCollapsedChange={() => {}} routerInstalled={false} /></Provider>)
  const settings = screen.getByRole('button', { name: 'Settings' })
  expect(settings.closest('footer')).not.toBeNull()
  expect(screen.getByRole('button', { name: 'Library' }).closest('footer')).toBeNull()
  expect(settings.getAttribute('aria-current')).toBe('page')
  expect(settings.getAttribute('title')).toBe(collapsed ? 'Settings' : null)
  fireEvent.click(settings)
  expect(onPage).toHaveBeenCalledWith('settings')
})

it.each([false, true])('keeps the sidebar toggle in the header when collapsed is %s', collapsed => {
  render(<Provider><Sidebar page="workspace" onPage={() => {}} collapsed={collapsed} onCollapsedChange={() => {}} routerInstalled={false} /></Provider>)
  const toggle = screen.getByRole('button', { name: collapsed ? 'Expand sidebar' : 'Collapse sidebar' })
  expect(Boolean(toggle.closest('header')?.querySelector('img'))).toBe(!collapsed)
  expect(toggle.getAttribute('aria-expanded')).toBe(String(!collapsed))
  expect(screen.getByRole('button', { name: 'Settings' }).closest('footer')).toBeTruthy()
})

it('shows 9router integration only when the plugin is installed', () => {
  const props = { page: 'library' as const, onPage() {}, collapsed: false, onCollapsedChange() {} }
  const view = render(<Provider><Sidebar {...props} routerInstalled={false} /></Provider>)
  expect(screen.queryByRole('button', { name: '9router' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Library' }).getAttribute('aria-current')).toBe('page')
  view.rerender(<Provider><Sidebar {...props} routerInstalled /></Provider>)
  expect(screen.getByRole('button', { name: '9router' })).toBeTruthy()
})
