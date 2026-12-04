import { useSyncExternalStore } from 'react'
import { useLanguage } from './Language'
import {
  getTerminalAppearance, getTerminalPreferences, setTerminalPreferences,
  subscribeTerminalAppearance, terminalDefaults, terminalFonts, terminalSizes, type TerminalPreferences
} from './theme'

export function TerminalAppearanceSettings() {
  const { t } = useLanguage()
  const { fontFamily, fontSize, theme } = useSyncExternalStore(subscribeTerminalAppearance, getTerminalAppearance)
  const prefs = getTerminalPreferences()
  function change(patch: Partial<TerminalPreferences>) { setTerminalPreferences({ ...prefs, ...patch }) }
  return <fieldset className="terminal-preferences">
    <legend>{t('Terminal appearance')}</legend>
    <label>{t('Font family')}<select value={prefs.font} onChange={e => {
      const font = terminalFonts.find(font => font === e.target.value)
      if (font) change({ font })
    }}>
      {terminalFonts.map(font => <option key={font}>{font}</option>)}
    </select></label>
    <label>{t('Font size')}<select value={prefs.size} onChange={e => change({ size: Number(e.target.value) })}>
      <option value={0}>{t('Default')}</option>{terminalSizes.map(size => <option key={size} value={size}>{size} px</option>)}
    </select></label>
    <dl className="settings-details"><div><dt>{t('Color palette')}</dt><dd>Tokyo Night</dd></div></dl>
    <pre aria-label={t('Terminal preview')} style={{ fontFamily, fontSize, background: theme.background, color: theme.foreground }}>
      <span style={{ color: theme.green }}>$ </span>git status{'\n'}<span style={{ color: theme.cyan }}>main</span>
    </pre>
    <button type="button" onClick={() => setTerminalPreferences(terminalDefaults)}>{t('Reset terminal appearance')}</button>
  </fieldset>
}
