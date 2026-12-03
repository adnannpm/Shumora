import { useRef, useState } from 'react'
import { Button, Dialog, Portal } from '@chakra-ui/react'
import type { Session } from '../../shared/types'
import { useLanguage } from './Language'

export function TerminalSearch({ sessions, onSelect }: { sessions: Session[]; onSelect: (id: string) => void }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<string | null>(null)
  const term = query.trim().toLowerCase()
  const matches = sessions.filter(({ name, cwd }) => name.toLowerCase().includes(term) || cwd.toLowerCase().includes(term))

  function select(id: string) {
    selected.current = id
    onSelect(id)
    setOpen(false)
  }

  return <Dialog.Root open={open} onOpenChange={({ open }) => {
    if (open) { setQuery(''); selected.current = null }
    setOpen(open)
  }} placement="center" size="sm" initialFocusEl={() => input.current}
    finalFocusEl={() => (selected.current && document.getElementById(`tab-${selected.current}`)) || trigger.current}>
    <Dialog.Trigger asChild>
      <Button ref={trigger} className="sidebar-header-action" size="xs" variant="ghost" aria-label={t('Search terminals')} title={t('Search terminals')}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></svg>
      </Button>
    </Dialog.Trigger>
    <Portal><Dialog.Backdrop /><Dialog.Positioner><Dialog.Content className="terminal-search-dialog">
      <Dialog.Header>
        <Dialog.Title>{t('Search terminals')}</Dialog.Title>
        <Dialog.CloseTrigger asChild><Button size="xs" variant="ghost" aria-label={t('Close')}>×</Button></Dialog.CloseTrigger>
      </Dialog.Header>
      <Dialog.Body>
        <input ref={input} type="search" className="terminal-search-input" aria-label={t('Tab title or folder')} placeholder={t('Tab title or folder')} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || !matches.length) return
          event.preventDefault()
          select(matches[0].id)
        }} />
        {matches.length ? <ul className="terminal-search-results">{matches.map(session => <li key={session.id}>
          <button type="button" onClick={() => select(session.id)}><strong>{session.name}</strong><span title={session.cwd}>{session.cwd}</span></button>
        </li>)}</ul> : <p className="terminal-search-empty" role="status">{t(sessions.length ? 'No matching terminals.' : 'No open sessions')}</p>}
      </Dialog.Body>
    </Dialog.Content></Dialog.Positioner></Portal>
  </Dialog.Root>
}
