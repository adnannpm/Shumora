import { isAppTheme, type AppTheme } from './Appearance'
import { isLanguage, type Language } from './Language'
import { terminalFonts, terminalSizes, type TerminalPreferences } from './theme'
import { isClipboardShortcut, isShortcut, workspaceActions, type WorkspaceShortcuts } from './workspace-shortcuts'

const format = 'shumora.workspace-preferences'
const version = 1
export const maxWorkspacePreferencesBytes = 16 * 1024

export interface WorkspacePreferences {
  language: Language
  theme: AppTheme
  terminal: TerminalPreferences
  shortcuts: WorkspaceShortcuts
}

export class PreferencesFileError extends Error {
  constructor(readonly reason: 'invalid' | 'unsupported' | 'too-large') {
    super(reason)
  }
}

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export function readWorkspacePreferences(json: string): WorkspacePreferences {
  if (new TextEncoder().encode(json).length > maxWorkspacePreferencesBytes) throw new PreferencesFileError('too-large')
  let file: unknown
  try { file = JSON.parse(json) } catch { throw new PreferencesFileError('invalid') }
  if (!record(file, ['format', 'version', 'preferences']) || file.format !== format) throw new PreferencesFileError('invalid')
  if (file.version !== version) throw new PreferencesFileError('unsupported')
  const value = file.preferences
  if (!record(value, ['language', 'theme', 'terminal', 'shortcuts']) || !isLanguage(value.language) || !isAppTheme(value.theme)) {
    throw new PreferencesFileError('invalid')
  }
  const { terminal, shortcuts } = value
  if (!record(terminal, ['font', 'size']) || !record(shortcuts, workspaceActions)) throw new PreferencesFileError('invalid')
  const font = terminalFonts.find(option => terminal.font === option)
  const size = [0, ...terminalSizes].find(option => terminal.size === option)
  if (!font || size === undefined) throw new PreferencesFileError('invalid')
  const bindings = {} as WorkspaceShortcuts
  const claimed = new Set<string>()
  for (const action of workspaceActions) {
    const binding = shortcuts[action]
    if (binding !== null && (!isShortcut(binding) || isClipboardShortcut(binding) || claimed.has(binding))) {
      throw new PreferencesFileError('invalid')
    }
    if (binding !== null) claimed.add(binding)
    bindings[action] = binding
  }
  return { language: value.language, theme: value.theme, terminal: { font, size }, shortcuts: bindings }
}

export function writeWorkspacePreferences({ language, theme, terminal, shortcuts }: WorkspacePreferences): string {
  // Do not serialize storage objects or caller-supplied extra fields.
  const preferences = {
    language,
    theme,
    terminal: { font: terminal.font, size: terminal.size },
    shortcuts: Object.fromEntries(workspaceActions.map(action => [action, shortcuts[action]]))
  }
  const json = JSON.stringify({ format, version, preferences }, null, 2) + '\n'
  readWorkspacePreferences(json)
  return json
}
