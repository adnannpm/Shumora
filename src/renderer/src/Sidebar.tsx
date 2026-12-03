import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLanguage } from './Language'
import { Button } from '@chakra-ui/react'
import shumoraLogo from './assets/shumora-logo.png'

export type Page = 'workspace' | 'meeting' | '9router' | 'library' | 'settings'
const collapsedWidth = 60, collapseThreshold = 140
const defaultWidth = 232, minWidth = 160, maxWidth = 320
const widthKey = 'shumora.sidebar-width'
const clampWidth = (width: number) => Math.max(minWidth, Math.min(maxWidth, Math.round(width)))

function loadSidebarWidth() {
  try {
    const saved = window.localStorage.getItem(widthKey)
    const width = Number(saved)
    if (saved && Number.isFinite(width)) return clampWidth(width)
  } catch { /* Storage may be unavailable. */ }
  return defaultWidth
}
function NavIcon({ type }: { type: 'terminal' | 'council' | 'router' | 'library' | 'settings' | 'collapse' }) {
  const { t } = useLanguage()
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {type === 'terminal' ? <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m7 9 3 3-3 3m6 0h4" /></>
      : type === 'council' ? <><circle cx="9" cy="8" r="3" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6M21 21v-2a6 6 0 0 0-4-5.65" /></>
      : type === 'router' ? <><rect x="8" y="3" width="8" height="6" rx="1" /><rect x="3" y="16" width="6" height="5" rx="1" /><rect x="15" y="16" width="6" height="5" rx="1" /><path d="M12 9v4M6 16v-3h12v3" /></>
      : type === 'library' ? <><path d="M4 4h4v16H4zM10 4h4v16h-4zM17 4l4 15-4 1-4-15" /></>
      : type === 'settings' ? <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="3" fill="var(--sidebar)" /><circle cx="15" cy="17" r="3" fill="var(--sidebar)" /></>
        : <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16m7-11-3 3 3 3" /></>}
  </svg>
}
export function Sidebar({ page, onPage, collapsed, onCollapsedChange, routerInstalled, preview = false, search, agents, view = 'menu', onView }: { page: Page; onPage: (page: Page) => void; collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void; routerInstalled: boolean; preview?: boolean; search?: ReactNode; agents?: ReactNode; view?: 'menu' | 'agents'; onView?: (view: 'menu' | 'agents') => void }) {
  const { t } = useLanguage()
  const [width, setWidth] = useState(loadSidebarWidth)
  const [resizing, setResizing] = useState(false)
  const visibleWidth = collapsed ? collapsedWidth : width
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; expandedWidth: number } | null>(null)
  useEffect(() => {
    if (resizing) return
    try { window.localStorage.setItem(widthKey, String(width)) } catch { /* Storage may be unavailable. */ }
  }, [width, resizing])
  return <aside id="app-sidebar" className={`app-sidebar${collapsed ? ' collapsed' : ''}${resizing ? ' resizing' : ''}`} style={{ width: visibleWidth }} aria-label={t("Main sidebar")}>
    <header className="sidebar-header">
      {!collapsed && <div className="sidebar-brand"><img className="sidebar-logo" src={shumoraLogo} alt="" aria-hidden="true" /><span className="sidebar-label">{t("Shumora")}</span></div>}
      <div className="sidebar-header-actions">
        {!collapsed && search}
        <Button className="sidebar-header-action" size="xs" variant="ghost" aria-label={collapsed ? t("Expand sidebar") : t("Collapse sidebar")} title={collapsed ? t("Expand sidebar") : t("Collapse sidebar")} aria-expanded={!collapsed} onClick={() => onCollapsedChange(!collapsed)}><span className={`collapse-icon ${collapsed ? 'expanded-direction' : ''}`}><NavIcon type="collapse" /></span></Button>
      </div>
    </header>
    <nav aria-label={t("Main navigation")} className="sidebar-navigation">
      {onView && <div className="sidebar-view-switch" role="group" aria-label={t('Sidebar view')}>
        <Button size="xs" variant="ghost" aria-label={t('Menu')} title={t('Menu')} aria-pressed={view === 'menu'} onClick={() => onView('menu')}><span aria-hidden="true">☰</span><span className="sidebar-label">{t('Menu')}</span></Button>
        <Button size="xs" variant="ghost" aria-label={t('Agents')} title={t('Agents')} aria-pressed={view === 'agents'} onClick={() => onView('agents')}><NavIcon type="terminal" /><span className="sidebar-label">{t('Agents')}</span></Button>
      </div>}
      {view === 'agents' ? agents : <div className="sidebar-links">
      <div className="sidebar-group" role="group" aria-label={t("Workspace")}><div className="sidebar-group-label" aria-hidden="true">{!collapsed && t("Workspace")}</div>
      <Button variant="ghost" aria-label={t("Terminals")} title={collapsed ? t("Terminals") : undefined} aria-current={page === 'workspace' ? "page" : undefined} onClick={() => onPage('workspace')}><NavIcon type="terminal" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Terminals")}</span></Button>
      <Button disabled={preview} variant="ghost" aria-label={t("Council")} title={collapsed ? t("Council") : undefined} aria-current={page === 'meeting' ? "page" : undefined} onClick={() => onPage('meeting')}><NavIcon type="council" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Council")}</span></Button>
      </div>
      {routerInstalled && <div className="sidebar-group" role="group" aria-label={t("Integrations")}><div className="sidebar-group-label" aria-hidden="true">{!collapsed && t("Integrations")}</div>
      <Button variant="ghost" aria-label={t("9router")} title={collapsed ? t("9router") : undefined} aria-current={page === '9router' ? "page" : undefined} onClick={() => onPage('9router')}><NavIcon type="router" /><span className="sidebar-label" aria-hidden={collapsed}>{t("9router")}</span></Button>
      </div>}
      <div className="sidebar-group" role="group" aria-label={t("Manage")}><div className="sidebar-group-label" aria-hidden="true">{!collapsed && t("Manage")}</div>
      <Button variant="ghost" aria-label={t("Library")} title={collapsed ? t("Library") : undefined} aria-current={page === 'library' ? "page" : undefined} onClick={() => onPage('library')}><NavIcon type="library" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Library")}</span></Button>
      </div>
      </div>}
      <footer className="sidebar-bottom">
        <Button variant="ghost" aria-label={t("Settings")} title={collapsed ? t("Settings") : undefined} aria-current={page === 'settings' ? "page" : undefined} onClick={() => onPage('settings')}><NavIcon type="settings" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Settings")}</span></Button>
      </footer>
    </nav>
    <div className="sidebar-resize-handle" role="separator" tabIndex={0} aria-label={t('Resize sidebar')} aria-controls="app-sidebar" aria-orientation="vertical" aria-valuemin={collapsedWidth} aria-valuemax={maxWidth} aria-valuenow={visibleWidth}
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: visibleWidth, expandedWidth: width }
        setResizing(true)
      }}
      onPointerMove={event => {
        const gesture = drag.current
        if (!gesture || gesture.pointerId !== event.pointerId) return
        const next = gesture.startWidth + event.clientX - gesture.startX
        const nextCollapsed = next < collapseThreshold
        onCollapsedChange(nextCollapsed)
        setWidth(nextCollapsed ? gesture.expandedWidth : clampWidth(next))
      }}
      onLostPointerCapture={event => {
        if (drag.current?.pointerId !== event.pointerId) return
        drag.current = null
        setResizing(false)
      }}
      onKeyDown={event => {
        if (drag.current || !['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        if (event.key === 'Home' || (event.key === 'ArrowLeft' && width === minWidth)) {
          onCollapsedChange(true)
        } else if (event.key === 'End') {
          setWidth(maxWidth)
          onCollapsedChange(false)
        } else if (collapsed) {
          if (event.key === 'ArrowRight') onCollapsedChange(false)
        } else {
          setWidth(clampWidth(width + (event.key === 'ArrowLeft' ? -8 : 8)))
        }
      }} />
  </aside>
}
