// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { HarnessIcon } from '../src/renderer/src/HarnessIcon'
import type { LaunchHarness } from '../src/shared/terminal-agent'

afterEach(cleanup)

const harnesses: LaunchHarness[] = ['pi', 'opencode', 'claude', 'codex', 'gemini', 'aider']

it('renders monochrome brand SVG logos for all supported AI coding harnesses', () => {
  for (const agent of harnesses) {
    const { container, unmount } = render(<HarnessIcon agent={agent} />)
    const svg = container.querySelector(`svg.harness-icon[data-harness="${agent}"]`)
    expect(svg).toBeTruthy()
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.getAttribute('fill')).toBe('currentColor')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0)
    unmount()
  }
})

it('renders the terminal Nerd Font glyph for shell sessions', () => {
  const { container } = render(<HarnessIcon agent="shell" />)
  const icon = container.querySelector('span.harness-icon.nerd-symbol[data-harness="shell"]')
  expect(icon).toBeTruthy()
  expect(icon?.getAttribute('aria-hidden')).toBe('true')
  expect(icon?.getAttribute('data-glyph')).toBe('\uf120')
})
