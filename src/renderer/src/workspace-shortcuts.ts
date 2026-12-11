export const workspaceShortcutLabels = {
  nextTab: 'Next tab',
  previousTab: 'Previous tab',
  nextPane: 'Focus next pane',
  previousPane: 'Focus previous pane',
  newTab: 'New tab',
  splitRight: 'Split right',
  splitDown: 'Split down'
} as const

export type WorkspaceAction = keyof typeof workspaceShortcutLabels
export const workspaceActions = Object.keys(workspaceShortcutLabels) as WorkspaceAction[]
type Shortcut = `${'Ctrl' | 'Meta'}+Shift+${string}`
export type WorkspaceShortcuts = Record<WorkspaceAction, Shortcut | null>

export const defaultWorkspaceShortcuts: WorkspaceShortcuts = {
  nextTab: 'Ctrl+Shift+PageDown',
  previousTab: 'Ctrl+Shift+PageUp',
  nextPane: 'Ctrl+Shift+ArrowDown',
  previousPane: 'Ctrl+Shift+ArrowUp',
  newTab: 'Ctrl+Shift+T',
  splitRight: 'Ctrl+Shift+E',
  splitDown: 'Ctrl+Shift+D'
}

const storageKey = 'shumora.workspace-shortcuts'
const shortcutPattern = /^(Ctrl|Meta)\+Shift\+([A-Z0-9]|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End)$/

export function isShortcut(value: unknown): value is Shortcut {
  return typeof value === 'string' && shortcutPattern.test(value)
}

export function isClipboardShortcut(shortcut: Shortcut) {
  return shortcut.endsWith('+C') || shortcut.endsWith('+V')
}

export function getWorkspaceShortcut(event: KeyboardEvent): Shortcut | null {
  if (!event.shiftKey || event.altKey || event.ctrlKey === event.metaKey || event.isComposing) return null
  // Shift changes the printable character on the digit row (for example, 1 to !).
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1]
  const key = digit ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key)
  const shortcut = `${event.ctrlKey ? 'Ctrl' : 'Meta'}+Shift+${key}`
  return isShortcut(shortcut) ? shortcut : null
}

export function loadWorkspaceShortcuts(): WorkspaceShortcuts {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!saved || typeof saved !== 'object') return defaultWorkspaceShortcuts
    const bindings = { ...defaultWorkspaceShortcuts }
    const claimed = new Set<Shortcut>()
    const needsDefault: WorkspaceAction[] = []
    for (const action of workspaceActions) {
      const shortcut: unknown = saved[action]
      if (shortcut === null) {
        bindings[action] = null
      } else if (isShortcut(shortcut) && !isClipboardShortcut(shortcut) && !claimed.has(shortcut)) {
        bindings[action] = shortcut
        claimed.add(shortcut)
      } else {
        needsDefault.push(action)
      }
    }
    for (const action of needsDefault) {
      const shortcut = defaultWorkspaceShortcuts[action]
      bindings[action] = shortcut && !claimed.has(shortcut) ? shortcut : null
    }
    return bindings
  } catch {
    return defaultWorkspaceShortcuts
  }
}

export function saveWorkspaceShortcuts(bindings: WorkspaceShortcuts) {
  window.localStorage.setItem(storageKey, JSON.stringify(bindings))
}

export function workspaceShortcutTarget(event: KeyboardEvent) {
  const target = event.target
  if (!(target instanceof Element)) return false
  if (document.querySelector('dialog[open], :is([role="dialog"], [role="alertdialog"]):not([data-state="closed"], [hidden], [aria-hidden="true"])')) return false
  if (target.closest('[role="menu"], [role="menuitem"], [inert]')) return false
  // Ghostty owns this surface, including any input it uses for IME.
  return !!target.closest('.ghostty-surface') ||
    !target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="spinbutton"]')
}
