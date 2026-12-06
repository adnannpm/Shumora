import { useId, useRef, useState } from 'react'
import { ChevronRight, Ellipsis, Plus } from 'lucide-react'
import { Button, Dialog, Menu, Portal } from '@chakra-ui/react'
import type { Session } from '../../shared/types'
import type { TerminalSpace } from './terminal-spaces'
import { useLanguage } from './Language'
import { HarnessIcon } from './HarnessIcon'

export function SpaceSidebar({ spaces, active, sessions, collapsed, defaultFolder, onCreate, onEdit, onClose, onSpace, onTerminal }: {
  spaces: TerminalSpace[]; active: string | null; sessions: Session[]; collapsed: boolean; defaultFolder: string
  onCreate: (name: string, rootFolder: string) => void; onEdit: (id: string, name: string, rootFolder?: string) => void; onClose: (id: string) => Promise<void>; onSpace: (id: string) => void; onTerminal: (id: string) => void
}) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [rootFolder, setRootFolder] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [folderError, setFolderError] = useState('')
  const [editing, setEditing] = useState<TerminalSpace | null>(null)
  const [confirmClose, setConfirmClose] = useState<TerminalSpace | null>(null)
  const [closing, setClosing] = useState(false)
  const [folded, setFolded] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const dockId = useId()
  async function chooseRoot() {
    setChoosing(true)
    setFolderError('')
    try {
      const selected = await window.workspace.chooseFolder(rootFolder || defaultFolder)
      if (selected) setRootFolder(selected)
    } catch (error) {
      setFolderError(String(error))
    } finally {
      setChoosing(false)
    }
  }
  function openEditor(space: TerminalSpace | null) {
    setEditing(space)
    setName(space?.name ?? '')
    setRootFolder(space ? space.rootFolder ?? '' : defaultFolder)
    setFolderError('')
    setOpen(true)
  }
  const canSave = !choosing && !!name.trim() && (!!editing || !!rootFolder)
  function saveSpace(event: React.FormEvent) {
    event.preventDefault()
    if (!canSave) return
    if (editing) onEdit(editing.id, name.trim(), rootFolder || undefined)
    else onCreate(name.trim(), rootFolder)
    setOpen(false)
  }
  return <section className="sidebar-spaces" aria-label={t('Spaces')}>
    <div className="sidebar-spaces-heading"><span className="sidebar-label" aria-hidden="true">{t('Spaces')}</span>
    {!collapsed && <span is="separator" className="mx-1 min-w-0 flex-1" aria-hidden="true" />}
    <Dialog.Root open={open} onOpenChange={({ open }) => {
      if (open) openEditor(null)
      else if (!choosing) setOpen(false)
    }} initialFocusEl={() => input.current} placement="center" size="sm">
      <Dialog.Trigger asChild><Button className="space-add" disabled={!defaultFolder} size="xs" variant="ghost" aria-label={t('New Space')} title={t('New Space')}><Plus size={15} aria-hidden="true" /></Button></Dialog.Trigger>
      <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content>
        <Dialog.Header><Dialog.Title>{t(editing ? 'Edit Space' : 'New Space')}</Dialog.Title></Dialog.Header>
        <form onSubmit={saveSpace}>
          <Dialog.Body display="grid" gap="3"><input className="terminal-search-input" ref={input} aria-label={t('Space name')} placeholder={t('Space name')} maxLength={80} value={name} onChange={e => setName(e.target.value)} />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
              <label className="col-span-2" htmlFor="space-root-folder">{t('Root folder')}</label>
              <output className="wrap-anywhere" id="space-root-folder" title={rootFolder}>{rootFolder || t('Use active terminal folder')}</output>
              <Button type="button" size="xs" variant="outline" disabled={choosing} onClick={() => void chooseRoot()}>{t('Choose folder')}</Button>
            </div>
            {folderError && <p role="alert">{folderError}</p>}
          </Dialog.Body>
          <Dialog.Footer><Dialog.CloseTrigger asChild><Button variant="outline">{t('Cancel')}</Button></Dialog.CloseTrigger><Button type="submit" colorPalette="brand" disabled={!canSave}>{t(editing ? 'Save' : 'Create Space')}</Button></Dialog.Footer>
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
          <Button className="space-select" variant="ghost" aria-label={space.name} title={space.rootFolder || space.name} aria-pressed={selected} onClick={() => onSpace(space.id)}>
            {collapsed && <span className="nerd-symbol" aria-hidden="true">{'\uf07b'}</span>}
            <span className="sidebar-label">{space.name}</span>
          </Button>
          {!collapsed && <>
            <Button className="space-row-action" variant="ghost" aria-label={t('Toggle {name}', { name: space.name })} aria-expanded={expanded} aria-controls={sessionsId} onClick={() => setFolded(list => list.includes(space.id) ? list.filter(id => id !== space.id) : [...list, space.id])}>
              <ChevronRight className="space-chevron" size={12} aria-hidden="true" />
            </Button>
            <Menu.Root onSelect={({ value }) => {
              if (value === 'edit') openEditor(space)
              else setConfirmClose(space)
            }}>
              <Menu.Trigger asChild><Button className="space-row-action ml-auto" variant="ghost" aria-label={t('Actions for {name}', { name: space.name })}><Ellipsis size={14} aria-hidden="true" /></Button></Menu.Trigger>
              <Portal><Menu.Positioner><Menu.Content><Menu.Item value="edit">{t('Edit Space')}</Menu.Item><Menu.Item value="close">{t('Close Space')}</Menu.Item></Menu.Content></Menu.Positioner></Portal>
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
