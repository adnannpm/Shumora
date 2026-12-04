import { expect, it } from 'vitest'
import { initialSpaces, spacesReducer } from '../src/renderer/src/terminal-spaces'

it('keeps a new Space empty and preserves existing split layout and tab ownership', () => {
  const legacy = { groups: [{ ids: ['b'], active: 'b' }, { ids: ['a'], active: 'a' }], focused: 1, orientation: 'right', tree: { orientation: 'right', ratio: 60, first: 0, second: 1 } }
  let state = spacesReducer(initialSpaces, { type: 'restore', ids: ['a','b'], legacy })
  expect(state.spaces[0]).toMatchObject({ name: 'Default', layout: legacy })
  state = spacesReducer(state, { type: 'create-space', id: 'work', name: 'Work' })
  expect(state.active).toBe('work')
  expect(state.spaces[1].layout.groups[0].ids).toEqual([])
  state = spacesReducer(state, { type: 'layout', spaceId: 'work', action: { type: 'add', group: 0, id: 'c' } })
  state = spacesReducer(state, { type: 'locate', id: 'a' })
  expect(state.active).toBe('default')
  state = spacesReducer(initialSpaces, { type: 'restore', ids: ['a','b','c'], saved: JSON.parse(JSON.stringify(state)) })
  expect(state.spaces.map(s => s.layout.groups.flatMap(g => g.ids))).toEqual([['b','a'], ['c']])
  state = spacesReducer(state, { type: 'layout', action: { type: 'remove', id: 'c' } })
  expect(state.spaces[1].layout.groups[0].ids).toEqual([])
})

it('starts with no spaces when there is nothing to migrate', () => {
  expect(spacesReducer(initialSpaces, { type: 'restore', ids: [] })).toEqual(initialSpaces)
})
