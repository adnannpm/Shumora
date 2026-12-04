import { useSyncExternalStore } from 'react'
import { useLanguage } from './Language'
import {
  displayPalettes, getTerminalAppearance, getTerminalPreferences, setTerminalPreferences,
  subscribeTerminalAppearance, terminalDefaults, terminalFonts, terminalSizes, type TerminalPreferences
} from './theme'

export function TerminalAppearanceSettings() {
  const { t } = useLanguage()
  const { fontFamily, fontSize, theme, filter } = useSyncExternalStore(subscribeTerminalAppearance, getTerminalAppearance)
  const prefs = getTerminalPreferences()
  function change(patch: Partial<TerminalPreferences>) { setTerminalPreferences({ ...prefs, ...patch }) }
  return <fieldset className="terminal-preferences">
    <legend>{t('Terminal appearance')}</legend>
    <label>{t('Font family')}<select value={prefs.font} onChange={e => change({ font: e.target.value })}>
      <option value="">{t('Default')}</option>{terminalFonts.map(font => <option key={font}>{font}</option>)}
    </select></label>
    <label>{t('Font size')}<select value={prefs.size} onChange={e => change({ size: Number(e.target.value) })}>
      <option value={0}>{t('Default')}</option>{terminalSizes.map(size => <option key={size} value={size}>{size} px</option>)}
    </select></label>
    <label>{t('Color palette')}<select value={prefs.palette} onChange={e => change({ palette: e.target.value as TerminalPreferences['palette'] })}>
      {Object.keys(displayPalettes).map(name => <option value={name} key={name}>{t(name)}</option>)}
    </select></label>
    <pre aria-label={t('Terminal preview')} style={{ fontFamily, fontSize, filter, background: theme.background, color: theme.foreground }}>
      <span style={{ color: theme.green }}>$ </span>git status{'\n'}<span style={{ color: theme.cyan }}>main</span>
    </pre>
    <button type="button" onClick={() => setTerminalPreferences(terminalDefaults)}>{t('Reset terminal appearance')}</button>
  </fieldset>
}
