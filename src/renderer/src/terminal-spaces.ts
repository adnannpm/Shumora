import { initialLayout, isSavedLayout, layoutReducer, restoreLayout, type Layout, type LayoutAction } from './layout'

export const spacesKey = 'shumora.terminal-spaces'
export interface TerminalSpace { id: string; name: string; rootFolder?: string; layout: Layout }
export interface SpacesState { active: string | null; spaces: TerminalSpace[] }
export const initialSpaces: SpacesState = { active: null, spaces: [] }

export function readLegacyWorkspace(storage: Storage) {
  function read(key: string): unknown {
    const value = storage.getItem(key)
    return value === null ? undefined : JSON.parse(value)
  }
  try {
    const saved = read(spacesKey)
    if (saved !== undefined) {
      return { saved, legacy: undefined, invalid: !isSavedSpaces(saved) }
    }
    const legacy = read('shumora.terminal-layout')
    return { saved: undefined, legacy, invalid: legacy !== undefined && !isSavedLayout(legacy) }
  } catch (error) {
    if (error instanceof SyntaxError) return { invalid: true }
    throw error
  }
}

function isSavedSpaces(value: unknown): value is SpacesState {
  if (!value || typeof value !== 'object') return false
  const { active, spaces } = value as SpacesState
  if (!Array.isArray(spaces)) return false
  const spaceIds = new Set<string>()
  const tabIds = new Set<string>()
  for (const space of spaces) {
    if (!space || typeof space.id !== 'string' || !space.id || spaceIds.has(space.id) ||
      typeof space.name !== 'string' || !space.name.trim() || !isSavedLayout(space.layout, tabIds)) return false
    spaceIds.add(space.id)
  }
  return spaces.length ? typeof active === 'string' && spaceIds.has(active) : active === null
}

type SpacesAction =
  | { type: 'restore'; ids: string[]; legacy?: unknown; saved?: unknown }
  | { type: 'create-space'; id: string; name: string; rootFolder: string }
  | { type: 'select-space'; id: string }
  | { type: 'edit-space'; id: string; name: string; rootFolder?: string }
  | { type: 'close-space'; id: string }
  | { type: 'move-tab'; id: string; destination: string }
  | { type: 'locate'; id: string }
  | { type: 'layout'; spaceId?: string; action: LayoutAction }

export function spacesReducer(state: SpacesState, action: SpacesAction): SpacesState {
  switch (action.type) {
    case 'restore': {
      const saved = action.saved as Partial<SpacesState> | null | undefined
      const remaining = new Set(action.ids)
      const spaces: TerminalSpace[] = []
      for (const space of Array.isArray(saved?.spaces) ? saved.spaces : []) {
        if (!space || typeof space.id !== 'string' || !space.id || typeof space.name !== 'string' || !space.name.trim() || spaces.some(s => s.id === space.id)) continue
        const ids = new Set<string>()
        if (Array.isArray(space.layout?.groups)) for (const group of space.layout.groups) {
          if (Array.isArray(group?.ids)) for (const id of group.ids) if (remaining.has(id)) ids.add(id)
        }
        ids.forEach(id => remaining.delete(id))
        spaces.push({
          id: space.id,
          name: space.name.slice(0, 80),
          rootFolder: typeof space.rootFolder === 'string' && space.rootFolder.trim() ? space.rootFolder : undefined,
          layout: restoreLayout(space.layout, [...ids])
        })
      }
      if (remaining.size) {
        const fallback = spaces.find(space => space.id === 'default')
        if (fallback) fallback.layout = restoreLayout(fallback.layout, [...fallback.layout.groups.flatMap(group => group.ids), ...remaining])
        else spaces.unshift({ id: 'default', name: 'Default', layout: restoreLayout(action.legacy, [...remaining]) })
      }
      return { spaces, active: spaces.find(s => s.id === saved?.active)?.id ?? spaces[0]?.id ?? null }
    }
    case 'create-space': return { active: action.id, spaces: [...state.spaces, { id: action.id, name: action.name, rootFolder: action.rootFolder, layout: initialLayout }] }
    case 'select-space': return state.spaces.some(s => s.id === action.id) ? { ...state, active: action.id } : state
    case 'edit-space': return { ...state, spaces: state.spaces.map(space => space.id === action.id ? { ...space, name: action.name, rootFolder: action.rootFolder } : space) }
    case 'close-space': {
      const spaces = state.spaces.filter(space => space.id !== action.id || space.layout.groups.some(group => group.ids.length))
      return { spaces, active: spaces.some(space => space.id === state.active) ? state.active : spaces[0]?.id ?? null }
    }
    case 'move-tab': {
      const source = state.spaces.find(space => space.layout.groups.some(group => group.ids.includes(action.id)))
      const destination = state.spaces.find(space => space.id === action.destination)
      if (!source || !destination || source === destination) return state
      return {
        active: destination.id,
        spaces: state.spaces.map(space => {
          if (space === source) return { ...space, layout: layoutReducer(space.layout, { type: 'remove', id: action.id }) }
          if (space === destination) return { ...space, layout: layoutReducer(space.layout, { type: 'add', id: action.id, group: space.layout.focused }) }
          return space
        })
      }
    }
    case 'locate': {
      const space = state.spaces.find(s => s.layout.groups.some(g => g.ids.includes(action.id)))
      if (!space) return state
      return spacesReducer({ ...state, active: space.id }, { type: 'layout', action: { type: 'select', group: space.layout.groups.findIndex(g => g.ids.includes(action.id)), id: action.id } })
    }
    case 'layout': {
      const op = action.action
      if (op.type === 'remove') return { ...state, spaces: state.spaces.map(s => s.layout.groups.some(g => g.ids.includes(op.id)) ? { ...s, layout: layoutReducer(s.layout, op) } : s) }
      if (op.type === 'add' && state.spaces.some(space => space.layout.groups.some(group => group.ids.includes(op.id)))) return state
      const target = action.spaceId ?? state.active
      if (!target) {
        if (op.type !== 'add') return state
        return { active: 'default', spaces: [{ id: 'default', name: 'Default', layout: layoutReducer(initialLayout, op) }] }
      }
      return { ...state, spaces: state.spaces.map(s => s.id === target ? { ...s, layout: layoutReducer(s.layout, op) } : s) }
    }
  }
}
