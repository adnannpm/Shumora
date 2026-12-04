import { useId, useRef, useState } from 'react'
import { ChevronRight, Ellipsis, Plus } from 'lucide-react'
import { Button, Dialog, Menu, Portal } from '@chakra-ui/react'
import type { Session } from '../../shared/types'
import type { TerminalSpace } from './terminal-spaces'
import { useLanguage } from './Language'
import { HarnessIcon } from './HarnessIcon'

export function SpaceSidebar({ spaces, active, sessions, collapsed, onCreate, onRename, onClose, onSpace, onTerminal }: {
  spaces: TerminalSpace[]; active: string | null; sessions: Session[]; collapsed: boolean
  onCreate: (name: string) => void; onRename: (id: string, name: string) => void; onClose: (id: string) => Promise<void>; onSpace: (id: string) => void; onTerminal: (id: string) => void
}) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<TerminalSpace | null>(null)
  const [confirmClose, setConfirmClose] = useState<TerminalSpace | null>(null)
  const [closing, setClosing] = useState(false)
  const [folded, setFolded] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const dockId = useId()
  return <section className="sidebar-spaces" aria-label={t('Spaces')}>
    <div className="sidebar-spaces-heading"><span className="sidebar-label" aria-hidden="true">{t('Spaces')}</span>
    {!collapsed && <span is="separator" className="mx-1 min-w-0 flex-1" aria-hidden="true" />}
    <Dialog.Root open={open} onOpenChange={({ open }) => { if (open) { setEditing(null); setName('') }; setOpen(open) }} initialFocusEl={() => input.current} placement="center" size="sm">
      <Dialog.Trigger asChild><Button className="space-add" size="xs" variant="ghost" aria-label={t('New Space')} title={t('New Space')}><Plus size={15} aria-hidden="true" /></Button></Dialog.Trigger>
      <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
        <Dialog.Header><Dialog.Title>{t(editing ? 'Rename Space' : 'New Space')}</Dialog.Title></Dialog.Header>
        <form onSubmit={event => { event.preventDefault(); if (name.trim()) { if (editing) onRename(editing.id, name.trim()); else onCreate(name.trim()); setOpen(false) } }}>
          <Dialog.Body><input className="terminal-search-input" ref={input} aria-label={t('Space name')} placeholder={t('Space name')} maxLength={80} value={name} onChange={e => setName(e.target.value)} /></Dialog.Body>
          <Dialog.Footer><Dialog.CloseTrigger asChild><Button variant="outline">{t('Cancel')}</Button></Dialog.CloseTrigger><Button type="submit" colorPalette="brand" disabled={!name.trim()}>{t(editing ? 'Rename' : 'Create Space')}</Button></Dialog.Footer>
        </form>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root></div>
    {!spaces.length && !collapsed && <p className="sidebar-spaces-empty">{t('No spaces yet')}</p>}
    {spaces.map(space => {
      const expanded = !folded.includes(space.id)
      const selected = active === space.id
      const sessionsId = `${dockId}-${space.id}`
      return <div key={space.id} className="sidebar-space" role="group" aria-label={space.name} data-active={selected}>
        <div className="sidebar-space-row">
          <Button className="space-select" variant="ghost" aria-label={space.name} title={space.name} aria-pressed={selected} onClick={() => onSpace(space.id)}>
            {collapsed && <span className="nerd-symbol" aria-hidden="true">{'\uf07b'}</span>}
            <span className="sidebar-label">{space.name}</span>
          </Button>
          {!collapsed && <>
            <Button className="space-row-action" variant="ghost" aria-label={t('Toggle {name}', { name: space.name })} aria-expanded={expanded} aria-controls={sessionsId} onClick={() => setFolded(list => list.includes(space.id) ? list.filter(id => id !== space.id) : [...list, space.id])}>
              <ChevronRight className="space-chevron" size={12} aria-hidden="true" />
            </Button>
            <Menu.Root onSelect={({ value }) => {
              if (value === 'rename') { setEditing(space); setName(space.name); setOpen(true) }
              else setConfirmClose(space)
            }}>
              <Menu.Trigger asChild><Button className="space-row-action ml-auto" variant="ghost" aria-label={t('Actions for {name}', { name: space.name })}><Ellipsis size={14} aria-hidden="true" /></Button></Menu.Trigger>
              <Portal><Menu.Positioner><Menu.Content><Menu.Item value="rename">{t('Rename Space')}</Menu.Item><Menu.Item value="close">{t('Close Space')}</Menu.Item></Menu.Content></Menu.Positioner></Portal>
            </Menu.Root>
          </>}
        </div>
        <div id={sessionsId} hidden={!expanded || collapsed}>
          {expanded && !collapsed && space.layout.groups.map((group, index) => group.ids.length > 0 &&
            <div className="sidebar-space-sessions grid gap-0.5" key={index} role="group" aria-label={t('Session group {number}', { number: index + 1 })}>
              {group.ids.map(id => {
                const session = sessions.find(item => item.id === id)
                if (!session) return null
                const focused = selected && space.layout.focused === index && group.active === id
                return <Button variant="ghost" key={id} title={session.name} aria-current={focused ? 'true' : undefined} onClick={() => onTerminal(id)}>
                  <HarnessIcon agent={session.agent} /><span className="sidebar-label">{session.name}</span>
                </Button>
              })}
            </div>
          )}
        </div>
      </div>
    })}
    <Dialog.Root role="alertdialog" open={!!confirmClose} onOpenChange={({ open }) => { if (!open && !closing) setConfirmClose(null) }} placement="center" size="sm">
      <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
        <Dialog.Header><Dialog.Title>{t('Close {name}?', { name: confirmClose?.name ?? '' })}</Dialog.Title></Dialog.Header>
        <Dialog.Body><Dialog.Description>{t('Closing this Space also closes its open terminals.')}</Dialog.Description></Dialog.Body>
        <Dialog.Footer>
          <Dialog.CloseTrigger asChild><Button disabled={closing} variant="outline">{t('Cancel')}</Button></Dialog.CloseTrigger>
          <Button colorPalette="red" loading={closing} disabled={closing} onClick={async () => {
            if (!confirmClose) return
            setClosing(true)
            try { await onClose(confirmClose.id) } finally { setClosing(false); setConfirmClose(null) }
          }}>{t('Close Space')}</Button>
        </Dialog.Footer>
      </Dialog.Content></Dialog.Positioner></Portal>
    </Dialog.Root>
  </section>
}
