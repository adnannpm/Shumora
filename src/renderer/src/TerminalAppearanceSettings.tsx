import { useId, useSyncExternalStore } from 'react'
import { AppSelect } from './AppSelect'
import { useLanguage } from './Language'
import {
  getTerminalAppearance, getTerminalPreferences, setTerminalPreferences,
  subscribeTerminalAppearance, terminalDefaults, terminalFonts, terminalSizes, type TerminalPreferences
} from './theme'

const fontOptions = terminalFonts.map(font => ({ value: font, label: font }))

export function TerminalAppearanceSettings() {
  const { t } = useLanguage()
  const fontId = useId()
  const sizeId = useId()
  const { fontFamily, fontSize, theme } = useSyncExternalStore(subscribeTerminalAppearance, getTerminalAppearance)
  const prefs = getTerminalPreferences()
  const sizeOptions = [
    { value: '0', label: t('Default') },
    ...terminalSizes.map(size => ({ value: String(size), label: `${size} px` }))
  ]
  function change(patch: Partial<TerminalPreferences>) { setTerminalPreferences({ ...prefs, ...patch }) }
  return <fieldset className="terminal-preferences">
    <legend>{t('Terminal appearance')}</legend>
    <div className="terminal-preference-row">
      <label htmlFor={fontId}>{t('Font family')}</label>
      <AppSelect id={fontId} aria-label={t('Font family')} value={prefs.font} options={fontOptions} onChange={value => {
        const font = terminalFonts.find(item => item === value)
        if (font) change({ font })
      }} />
    </div>
    <div className="terminal-preference-row">
      <label htmlFor={sizeId}>{t('Font size')}</label>
      <AppSelect id={sizeId} aria-label={t('Font size')} value={String(prefs.size)} options={sizeOptions} onChange={value => change({ size: Number(value) })} />
    </div>
    <dl className="settings-details"><div><dt>{t('Color palette')}</dt><dd>Tokyo Night</dd></div></dl>
    <pre aria-label={t('Terminal preview')} style={{ fontFamily, fontSize, background: theme.background, color: theme.foreground }}>
      <span style={{ color: theme.green }}>$ </span>git status{'\n'}<span style={{ color: theme.cyan }}>main</span>
    </pre>
    <button type="button" className="terminal-preferences-reset" onClick={() => setTerminalPreferences(terminalDefaults)}>{t('Reset terminal appearance')}</button>
  </fieldset>
}
