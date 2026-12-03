import { useRef, useState } from 'react'
import { Button, Dialog, Portal } from '@chakra-ui/react'
import type { Session } from '../../shared/types'
import type { TerminalSpace } from './terminal-spaces'
import { useLanguage } from './Language'

export function SpaceSidebar({ spaces, active, sessions, collapsed, onCreate, onSpace, onTerminal }: {
  spaces: TerminalSpace[]; active: string | null; sessions: Session[]; collapsed: boolean
  onCreate: (name: string) => void; onSpace: (id: string) => void; onTerminal: (id: string) => void
}) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return <div className="sidebar-spaces">
    <Dialog.Root open={open} onOpenChange={({ open }) => { if (open) setName(''); setOpen(open) }} initialFocusEl={() => input.current} placement="center" size="sm">
      <Dialog.Trigger asChild><Button variant="ghost" aria-label={t('New Space')} title={t('New Space')}><span aria-hidden="true">+</span><span className="sidebar-label">{t('New Space')}</span></Button></Dialog.Trigger>
      <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
        <Dialog.Header><Dialog.Title>{t('New Space')}</Dialog.Title></Dialog.Header>
        <form onSubmit={event => { event.preventDefault(); if (name.trim()) { onCreate(name.trim()); setOpen(false) } }}>
          <Dialog.Body><input className="terminal-search-input" ref={input} aria-label={t('Space name')} placeholder={t('Space name')} maxLength={80} value={name} onChange={e => setName(e.target.value)} /></Dialog.Body>
          <Dialog.Footer><Dialog.CloseTrigger asChild><Button variant="outline">{t('Cancel')}</Button></Dialog.CloseTrigger><Button type="submit" colorPalette="brand" disabled={!name.trim()}>{t('Create Space')}</Button></Dialog.Footer>
        </form>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
    {!spaces.length && !collapsed && <p className="sidebar-spaces-empty">{t('No spaces yet')}</p>}
    {spaces.map(space => <div key={space.id} className="sidebar-space">
      <Button variant="ghost" aria-label={space.name} title={space.name} aria-pressed={active === space.id} onClick={() => onSpace(space.id)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3 7h6l2 2h10v10H3z" /></svg><span className="sidebar-label">{space.name}</span>
      </Button>
      {space.id === active && !collapsed && <div className="sidebar-space-sessions">{space.layout.groups.flatMap(group => group.ids).map(id => {
        const session = sessions.find(item => item.id === id)
        if (!session) return null
        return <Button variant="ghost" key={id} title={session.name} aria-current={space.layout.groups[space.layout.focused].active === id ? 'true' : undefined} onClick={() => onTerminal(id)}><span aria-hidden="true">›</span><span className="sidebar-label">{session.name}</span></Button>
      })}</div>}
    </div>)}
  </div>
}
