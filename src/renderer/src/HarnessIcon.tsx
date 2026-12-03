import type { Session } from '../../shared/types'

export function HarnessIcon({ agent }: { agent: Session['agent'] }) {
  return <svg className="harness-icon" data-harness={agent} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {agent === 'pi' ? <path stroke="#f4ad63" d="M2.5 5.5h11m-8 0v6m4-6v4.75c0 1.5 1.5 1.5 2.5 1" />
      : agent === 'opencode' ? <path stroke="#b7a5ff" d="M3 3h10v10H3zM6 7h4v3H6z" />
      : agent === 'claude' ? <path stroke="#d97757" d="M8 1v14M1 8h14M3 3l10 10M13 3 3 13M5.5 1.5l5 13M14.5 5.5l-13 5" />
      : agent === 'gemini' ? <path fill="#6997f4" stroke="none" d="M8 0a9 9 0 0 0 8 8 9 9 0 0 0-8 8 9 9 0 0 0-8-8 9 9 0 0 0 8-8Z" />
      : agent === 'codex' ? <><rect x="1.5" y="2" width="13" height="12" rx="4" /><path d="m4.5 5.5 2.5 2.5-2.5 2.5M8.5 10.5h3" /></>
      : agent === 'aider' ? <path d="M2.5 13 8 3l5.5 10M4.5 9.5h7" />
      : <path d="m2 4 4 4-4 4m6 0h5" />}
  </svg>
}
