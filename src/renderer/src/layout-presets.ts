import { readSplitTree, type SplitTree } from './layout'

export const layoutPresetsKey = 'shumora.layout-presets'
export const presetNameLimit = 80
export interface LayoutPreset { name: string; tree: SplitTree }

// Renumber the pane slots in split-tree order and copy only geometry.
export function capturePreset(tree: SplitTree): SplitTree {
  let slot = 0
  function capture(node: SplitTree): SplitTree {
    if (typeof node === 'number') return slot++
    const { orientation, ratio, first, second } = node
    return { orientation, ratio, first: capture(first), second: capture(second) }
  }
  return capture(tree)
}

export function hasPresetName(presets: LayoutPreset[], name: string): boolean {
  return presets.some(preset => preset.name.toLowerCase() === name.toLowerCase())
}

export function restorePresets(saved: unknown): LayoutPreset[] {
  if (!Array.isArray(saved)) return []
  const presets: LayoutPreset[] = []
  for (const entry of saved) {
    if (!entry || typeof entry.name !== 'string') continue
    const name = entry.name.trim()
    if (!name || name.length > presetNameLimit || hasPresetName(presets, name)) continue
    const tree = readSplitTree(entry.tree)
    if (tree !== undefined) presets.push({ name, tree: capturePreset(tree) })
  }
  return presets
}
