import { Braces, Pi, Wrench } from 'lucide-react'
import type { Session } from '../../shared/types'

const glyphs: Partial<Record<Session['agent'], string>> = {
  opencode: '\uf121', claude: '\uf005', gemini: '\uf135'
}
const harnessIcons = { pi: Pi, codex: Braces, aider: Wrench }

export function HarnessIcon({ agent }: { agent: Session['agent'] }) {
  const Icon = agent === 'pi' || agent === 'codex' || agent === 'aider' ? harnessIcons[agent] : undefined
  if (Icon) return <Icon className="harness-icon" data-harness={agent} size={14} aria-hidden="true" />
  return <span className="harness-icon nerd-symbol" data-harness={agent} data-glyph={glyphs[agent] ?? '\uf120'} aria-hidden="true" />
}
