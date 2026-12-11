import { ArrowUpRight, CircleAlert, CircleCheck, Inbox, MessageSquare } from 'lucide-react'
import type { Session } from '../../shared/types'
import { HarnessIcon } from './HarnessIcon'
import { useLanguage } from './Language'
import type { TerminalSpace } from './terminal-spaces'

const sections = [
  { key: 'waiting', label: 'Waiting for input', icon: MessageSquare },
  { key: 'error', label: 'Agent error', icon: CircleAlert },
  { key: 'done', label: 'Recently completed', icon: CircleCheck }
] as const

type InboxActivity = typeof sections[number]['key']
type InboxEntry = { session: Session; space: string; group: number }
type InboxEntries = Record<InboxActivity, InboxEntry[]>

export function buildAgentInbox(spaces: TerminalSpace[], sessions: Session[], unread: string[]): InboxEntries {
  const byId = new Map(sessions.map(session => [session.id, session]))
  const newUpdates = new Set(unread)
  const result: InboxEntries = { waiting: [], error: [], done: [] }
  for (const space of spaces) {
    space.layout.groups.forEach((group, index) => {
      for (const id of group.ids) {
        const session = byId.get(id)
        if (!session) continue
        const entry = { session, space: space.name, group: index + 1 }
        if (session.activity === 'waiting' && session.status === 'running') result.waiting.push(entry)
        if (session.activity === 'error') result.error.push(entry)
        if (session.activity === 'done' && newUpdates.has(id)) result.done.push(entry)
      }
    })
  }
  return result
}

export function AgentInbox({ entries, select }: { entries: InboxEntries; select: (id: string) => void }) {
  const { t } = useLanguage()
  const populated = sections.filter(({ key }) => entries[key].length)
  return <main className="agent-inbox flex min-w-0 flex-1 flex-col" aria-labelledby="agent-inbox-title">
    <header className="toolbar"><h1 id="agent-inbox-title">{t('Agent Inbox')}</h1></header>
    <div className="agent-inbox-content min-h-0 flex-1 overflow-auto">
      {populated.length === 0 ? <div className="agent-inbox-empty">
        <Inbox size={23} aria-hidden="true" />
        <h2>{t('No agents need attention')}</h2>
        <p>{t('Waiting agents, errors, and unread completions appear here.')}</p>
      </div> : populated.map(({ key, label, icon: Icon }) =>
        <section key={key} className="agent-inbox-section" aria-labelledby={`agent-inbox-${key}`} data-activity={key}>
          <header><Icon size={15} aria-hidden="true" /><h2 id={`agent-inbox-${key}`}>{t(label)}</h2><span aria-hidden="true">{entries[key].length}</span></header>
          <ul>{entries[key].map(({ session, space, group }) => <li key={session.id}>
            <button type="button" className="agent-inbox-entry" onClick={() => select(session.id)}>
              <HarnessIcon agent={session.agent} />
              <span className="min-w-0"><strong>{session.name}</strong><small>{space} · {t('Session group {number}', { number: group })}</small></span>
              <ArrowUpRight className="agent-inbox-arrow" size={15} aria-hidden="true" />
            </button>
          </li>)}</ul>
        </section>
      )}
    </div>
  </main>
}
