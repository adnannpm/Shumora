import { expect, it } from 'vitest'
import { capturePreset, restorePresets } from '../src/renderer/src/layout-presets'
import { initialLayout, layoutReducer as reduce, layoutRects, restoreLayout } from '../src/renderer/src/layout'
it('restores tab order, selected tabs, split ratios and focused pane', () => {
  let state = reduce(initialLayout, { type: 'init', ids: ['a', 'b', 'c'] })
  state = reduce(state, { type: 'split', orientation: 'down' })
  state = reduce(state, { type: 'resize', path: '', ratio: 65 })
  expect(restoreLayout(JSON.parse(JSON.stringify(state)), ['a', 'b', 'c'])).toEqual(state)
  const reconciled = restoreLayout(state, ['b', 'c', 'd'])
  expect(reconciled.groups.flatMap(g => g.ids).sort()).toEqual(['b', 'c', 'd'])
  expect(restoreLayout({ ...state, tree: { first: 0 } }, ['a'])).toEqual({ ...initialLayout, groups: [{ ids: ['a'], active: 'a' }] })
  expect(restoreLayout(state, [])).toEqual(initialLayout)
})
it('reorders tabs and moves them between groups without duplicating sessions', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a', 'b', 'c'] })
  s = reduce(s, { type: 'drop', id: 'c', group: 0, before: 'a' })
  expect(s.groups[0].ids).toEqual(['c', 'a', 'b'])
  s = reduce(s, { type: 'split', orientation: 'right' })
  s = reduce(s, { type: 'drop', id: 'a', group: 1, before: 'c' })
  expect(s.groups.map(g => g.ids)).toEqual([['b'], ['a', 'c']])
  s = reduce(s, { type: 'drop', id: 'b', group: 1 })
  expect(s.groups).toEqual([{ ids: ['a', 'c', 'b'], active: 'b' }])
  expect(reduce(s, { type: 'drop', id: 'unknown', group: 0 })).toEqual(s)
})
it('splits by moving a tab, without duplicating session identities', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a', 'b', 'c'] })
  s = reduce(s, { type: 'select', group: 0, id: 'b' })
  s = reduce(s, { type: 'split', orientation: 'right' })
  expect(s.groups.map(g => g.ids)).toEqual([['a', 'c'], ['b']])
  expect(s.focused).toBe(1)
  s = reduce(s, { type: 'select', group: 0, id: 'a' })
  s = reduce(s, { type: 'move', group: 0 })
  expect(s.groups.map(g => g.ids)).toEqual([['c'], ['b', 'a']])
  s = reduce(s, { type: 'merge' })
  expect(s.groups).toHaveLength(1); expect(new Set(s.groups[0].ids).size).toBe(3)
})
it('creates an explicit split partner for a single tab and collapses empty groups', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a'] })
  s = reduce(s, { type: 'split', orientation: 'down', newId: 'b' })
  expect(s.orientation).toBe('down'); expect(s.groups.map(g => g.ids)).toEqual([['a'], ['b']])
  s = reduce(s, { type: 'remove', id: 'a' })
  expect(s.groups.map(g => g.ids)).toEqual([['b']]); expect(s.focused).toBe(0)
  s = reduce(s, { type: 'remove', id: 'b' })
  expect(s.groups).toEqual([{ ids: [], active: '' }])
})
it('adds to the requested group and preserves active tabs on unrelated close', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a', 'b'] })
  s = reduce(s, { type: 'split', orientation: 'right' })
  s = reduce(s, { type: 'add', id: 'c', group: 0 })
  s = reduce(s, { type: 'remove', id: 'b' })
  expect(s.groups[0].active).toBe('c')
  expect(s.groups.flatMap(g => g.ids).sort()).toEqual(['a', 'c'])
})

it('splits the focused pane up to four and preserves the remaining tree on close', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a'] })
  s = reduce(s, { type: 'split', orientation: 'right', newId: 'b' })
  s = reduce(s, { type: 'split', orientation: 'down', newId: 'c' })
  s = reduce(s, { type: 'focus', group: 0 })
  s = reduce(s, { type: 'split', orientation: 'down', newId: 'd' })
  expect(s.groups.map(g => g.ids)).toEqual([['a'], ['b'], ['c'], ['d']])
  expect(layoutRects(s.tree).panes).toEqual({
    0: { left: 0, top: 0, width: 50, height: 50 },
    1: { left: 50, top: 0, width: 50, height: 50 },
    2: { left: 50, top: 50, width: 50, height: 50 },
    3: { left: 0, top: 50, width: 50, height: 50 }
  })
  expect(reduce(s, { type: 'split', orientation: 'right', newId: 'e' })).toBe(s)
  s = reduce(s, { type: 'remove', id: 'b' })
  expect(s.groups.map(g => g.ids)).toEqual([['a'], ['c'], ['d']])
  expect(s.tree).toEqual({ orientation: 'right', ratio: 50, first: { orientation: 'down', ratio: 50, first: 0, second: 2 }, second: 1 })
})
it('resizes only the requested split and clamps its ratio', () => {
  let s = reduce(initialLayout, { type: 'init', ids: ['a'] })
  s = reduce(s, { type: 'split', orientation: 'right', newId: 'b' })
  s = reduce(s, { type: 'split', orientation: 'down', newId: 'c' })
  s = reduce(s, { type: 'resize', path: 'second', ratio: 90 })
  expect(s.tree).toEqual({ orientation: 'right', ratio: 50, first: 0, second: { orientation: 'down', ratio: 75, first: 1, second: 2 } })
})

it('stores only named geometry and rejects invalid preset trees', () => {
  const tree = { orientation: 'down' as const, ratio: 60, first: 2, second: 0, sessionId: 'old-session-id' }
  const geometry = { orientation: 'down', ratio: 60, first: 0, second: 1 }
  expect(capturePreset(tree)).toEqual(geometry)
  expect(restorePresets([
    { name: ' Two panes ', tree, command: 'private' },
    { name: 'two panes', tree: 0 },
    { name: 'Invalid ratio', tree: { ...tree, ratio: 90 } },
    { name: 'Repeated slot', tree: { ...tree, first: 0 } },
    { name: 'Missing orientation', tree: { ...tree, orientation: undefined } },
    { name: 'Single pane', tree: 0 },
  ])).toEqual([{ name: 'Two panes', tree: geometry }, { name: 'Single pane', tree: 0 }])
})

it('fits a larger preset with background tabs and collapses unfilled slots', () => {
  let state = reduce(initialLayout, { type: 'init', ids: ['a', 'b', 'c'] })
  state = reduce(state, { type: 'split', group: 0, orientation: 'right' })
  const tree = {
    orientation: 'down' as const, ratio: 65, first: { orientation: 'right' as const, ratio: 35, first: 0, second: 1 },
    second: { orientation: 'right' as const, ratio: 55, first: 2, second: 3 },
  }
  const applied = reduce(state, { type: 'apply-preset', tree })
  expect(applied.groups).toEqual([
    { ids: ['b'], active: 'b' },
    { ids: ['a'], active: 'a' },
    { ids: ['c'], active: 'c' },
  ])
  expect(applied.focused).toBe(1)
  expect(applied.tree).toEqual({ ...tree, second: 2 })
  expect(reduce(initialLayout, { type: 'apply-preset', tree })).toBe(initialLayout)
})

it('combines surplus groups in the last slot and keeps the focused tab selected', () => {
  let state = reduce(initialLayout, { type: 'init', ids: ['a', 'b'] })
  state = reduce(state, { type: 'split', group: 0, orientation: 'right', newId: 'c' })
  state = reduce(state, { type: 'split', group: 1, orientation: 'down', newId: 'd' })
  state = reduce(state, { type: 'split', group: 0, orientation: 'down', newId: 'e' })
  state = reduce(state, { type: 'select', group: 2, id: 'd' })
  const tree = { orientation: 'down' as const, ratio: 45, first: 0, second: 1 }
  const applied = reduce(state, { type: 'apply-preset', tree })
  expect(applied.groups).toEqual([
    { ids: ['a', 'b'], active: 'a' },
    { ids: ['e', 'c', 'd'], active: 'd' },
  ])
  expect(applied.focused).toBe(1)
  expect(applied.tree).toEqual(tree)
})
