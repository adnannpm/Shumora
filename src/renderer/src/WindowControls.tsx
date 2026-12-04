import { useEffect, useState } from 'react'
import { Copy, Minus, Square, X } from 'lucide-react'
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
    { label: t('Minimize window'), action: controls.minimize, Icon: Minus },
    { label: maximized ? t('Restore window') : t('Maximize window'), action: controls.toggleMaximize, Icon: maximized ? Copy : Square },
    { label: t('Close window'), action: controls.close, Icon: X }
  ]
  return <div className="window-controls" role="group" aria-label={t('Window controls')}>
    {actions.map(({ label, action, Icon }, index) => <button key={index} type="button" className="layout-icon-button" aria-label={label} title={label} onClick={() => void action().catch(report)}>
      <Icon size={15} strokeWidth={1.6} aria-hidden="true" focusable="false" />
    </button>)}
  </div>
}
