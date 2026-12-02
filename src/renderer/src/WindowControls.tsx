import { useEffect, useState } from 'react'
import type { WindowControlsAPI } from '../../shared/window-controls'
import { useLanguage } from './Language'

const report = (error: unknown) => console.warn('Shumora window controls:', error)

export function WindowControls({ controls }: { controls: WindowControlsAPI }) {
  const { t } = useLanguage()
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    let active = true, receivedEvent = false
    const unsubscribe = controls.onMaximizedChange(value => { receivedEvent = true; setMaximized(value) })
    void controls.isMaximized().then(value => { if (active && !receivedEvent) setMaximized(value) }).catch(report)
    return () => { active = false; unsubscribe() }
  }, [controls])
  const actions = [
    { label: t('Minimize window'), action: controls.minimize, icon: <path d="M4 8h8" /> },
    { label: maximized ? t('Restore window') : t('Maximize window'), action: controls.toggleMaximize,
      icon: maximized ? <><rect x="3" y="5" width="8" height="8" rx="1" /><path d="M6 3h6a1 1 0 0 1 1 1v6" /></> : <rect x="4" y="4" width="8" height="8" rx="1" /> },
    { label: t('Close window'), action: controls.close, icon: <path d="m4.5 4.5 7 7m0-7-7 7" /> }
  ]
  return <div className="window-controls" role="group" aria-label={t('Window controls')}>
    {actions.map(({ label, action, icon }, index) => <button key={index} type="button" className={`layout-icon-button${index === 2 ? ' window-close-button' : ''}`} aria-label={label} title={label} onClick={() => void action().catch(report)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true" focusable="false">{icon}</svg>
    </button>)}
  </div>
}
