// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GitAskPassModal } from '../src/renderer/src/GitAskPassModal'
import { Provider } from '../src/renderer/src/Provider'
import type { GitAskPassRequest } from '../src/shared/types'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('GitAskPassModal UI', () => {
  it('displays modal on askpass event and submits reply', async () => {
    let askPassListener: ((req: GitAskPassRequest) => void) | undefined
    const gitAskPassReply = vi.fn(async () => {})

    window.workspace = {
      onGitAskPass: (callback: (req: GitAskPassRequest) => void) => {
        askPassListener = callback
        return () => { askPassListener = undefined }
      },
      gitAskPassReply
    } as any

    render(<Provider><GitAskPassModal /></Provider>)

    // Initially not visible
    expect(screen.queryByText(/SSH Key Passphrase/)).toBeNull()

    // Trigger askpass request
    askPassListener?.({
      requestId: 'req-123',
      prompt: "Enter passphrase for key '/home/hakim/.ssh/id_rsa': ",
      key: '/home/hakim/.ssh/id_rsa'
    })

    // Now modal should be visible
    expect(await screen.findByText('SSH Key Passphrase')).toBeTruthy()
    expect(screen.getByText('/home/hakim/.ssh/id_rsa')).toBeTruthy()

    const input = screen.getByPlaceholderText(/Enter passphrase…/) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'my-passphrase' } })

    const submitBtn = screen.getByRole('button', { name: 'Unlock & Continue' })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(gitAskPassReply).toHaveBeenCalledWith({
        requestId: 'req-123',
        passphrase: 'my-passphrase',
        remember: true
      })
    })

    // Modal closes
    await waitFor(() => {
      expect(screen.queryByText('SSH Key Passphrase')).toBeNull()
    })
  })

  it('handles cancel button', async () => {
    let askPassListener: ((req: GitAskPassRequest) => void) | undefined
    const gitAskPassReply = vi.fn(async () => {})

    window.workspace = {
      onGitAskPass: (callback: (req: GitAskPassRequest) => void) => {
        askPassListener = callback
        return () => { askPassListener = undefined }
      },
      gitAskPassReply
    } as any

    render(<Provider><GitAskPassModal /></Provider>)

    askPassListener?.({
      requestId: 'req-cancel',
      prompt: "Enter passphrase for key '/home/hakim/.ssh/id_rsa': ",
      key: '/home/hakim/.ssh/id_rsa'
    })

    expect(await screen.findByText('SSH Key Passphrase')).toBeTruthy()

    const cancelBtn = screen.getByRole('button', { name: 'Cancel' })
    fireEvent.click(cancelBtn)

    await waitFor(() => {
      expect(gitAskPassReply).toHaveBeenCalledWith({
        requestId: 'req-cancel',
        canceled: true
      })
    })

    await waitFor(() => {
      expect(screen.queryByText('SSH Key Passphrase')).toBeNull()
    })
  })

  it('allows submitting an empty passphrase and clicking skip key', async () => {
    let askPassListener: ((req: GitAskPassRequest) => void) | undefined
    const gitAskPassReply = vi.fn(async () => {})

    window.workspace = {
      onGitAskPass: (callback: (req: GitAskPassRequest) => void) => {
        askPassListener = callback
        return () => { askPassListener = undefined }
      },
      gitAskPassReply
    } as any

    render(<Provider><GitAskPassModal /></Provider>)

    // 1. Test empty passphrase submission
    askPassListener?.({
      requestId: 'req-empty',
      prompt: "Enter passphrase for key '/home/hakim/.ssh/id_rsa': ",
      key: '/home/hakim/.ssh/id_rsa'
    })

    const submitBtn = await screen.findByRole('button', { name: 'Unlock & Continue' })
    // Button should NOT be disabled when passphrase is empty
    expect(submitBtn.hasAttribute('disabled')).toBe(false)
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(gitAskPassReply).toHaveBeenCalledWith({
        requestId: 'req-empty',
        passphrase: '',
        remember: true
      })
    })

    // 2. Test Skip Key button
    askPassListener?.({
      requestId: 'req-skip',
      prompt: "Enter passphrase for key '/home/hakim/.ssh/id_rsa': ",
      key: '/home/hakim/.ssh/id_rsa'
    })

    const skipBtn = await screen.findByRole('button', { name: 'Skip Key' })
    fireEvent.click(skipBtn)

    await waitFor(() => {
      expect(gitAskPassReply).toHaveBeenCalledWith({
        requestId: 'req-skip',
        skip: true,
        remember: true
      })
    })
  })
})
