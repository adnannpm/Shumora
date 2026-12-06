// @vitest-environment jsdom
import React, { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AppSelect } from '../src/renderer/src/AppSelect'

afterEach(cleanup)

const sampleOptions = [
  { value: 'jetbrains', label: 'JetBrains Mono' },
  { value: 'disabled', label: 'Unavailable Font', disabled: true },
  { value: 'geist', label: 'Geist Mono' }
] as const

function Harness({ initial = 'jetbrains', onChange }: { initial?: string; onChange?: (value: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <div>
      <AppSelect
        aria-label="Font family"
        value={value}
        options={sampleOptions}
        onChange={next => { setValue(next); onChange?.(next) }}
      />
      <button type="button">Outside</button>
    </div>
  )
}

it('opens on click, commits selection, and closes on outside mousedown', () => {
  const onChange = vi.fn()
  render(<Harness onChange={onChange} />)
  const trigger = screen.getByRole('combobox', { name: 'Font family' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.textContent).toContain('JetBrains Mono')

  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('listbox', { name: 'Font family' })).toBeTruthy()
  expect(screen.getByRole('option', { name: 'JetBrains Mono' }).getAttribute('aria-selected')).toBe('true')

  fireEvent.click(screen.getByRole('option', { name: 'Unavailable Font' }))
  expect(onChange).not.toHaveBeenCalled()
  expect(trigger.getAttribute('aria-expanded')).toBe('true')

  fireEvent.click(screen.getByRole('option', { name: 'Geist Mono' }))
  expect(onChange).toHaveBeenCalledWith('geist')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.textContent).toContain('Geist Mono')

  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside' }))
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('supports keyboard navigation, skips disabled options, and closes on Escape', () => {
  const onChange = vi.fn()
  render(<Harness onChange={onChange} />)
  const trigger = screen.getByRole('combobox', { name: 'Font family' })

  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('option', { name: 'JetBrains Mono' }).getAttribute('data-highlighted')).toBe('true')

  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  expect(screen.getByRole('option', { name: 'Geist Mono' }).getAttribute('data-highlighted')).toBe('true')
  expect(trigger.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: 'Geist Mono' }).id)

  fireEvent.keyDown(trigger, { key: 'Enter' })
  expect(onChange).toHaveBeenCalledWith('geist')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')

  fireEvent.keyDown(trigger, { key: 'Home' })
  expect(screen.getByRole('option', { name: 'JetBrains Mono' }).getAttribute('data-highlighted')).toBe('true')
  fireEvent.keyDown(trigger, { key: 'End' })
  expect(screen.getByRole('option', { name: 'Geist Mono' }).getAttribute('data-highlighted')).toBe('true')
  fireEvent.keyDown(trigger, { key: 'Escape' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})
