import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLanguage } from './Language'
import { Button } from '@chakra-ui/react'
import { Inbox, Library, Network, PanelLeftClose, Settings2, SquareTerminal } from 'lucide-react'
import shumoraLogo from './assets/shumora-logo.png'

export type Page = 'workspace' | 'inbox' | '9router' | 'library' | 'settings'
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
const navIcons = { terminal: SquareTerminal, router: Network, library: Library, settings: Settings2, collapse: PanelLeftClose, inbox: Inbox }
function NavIcon({ type }: { type: keyof typeof navIcons }) {
  const Icon = navIcons[type]
  return <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
}
export function Sidebar({ page, onPage, collapsed, onCollapsedChange, routerInstalled, search, agents, inboxCount = 0 }: { page: Page; onPage: (page: Page) => void; collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void; routerInstalled: boolean; search?: ReactNode; agents?: ReactNode; inboxCount?: number }) {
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
      {(!collapsed || page !== 'workspace') && <div className="sidebar-all">
        <Button size="xs" variant="ghost" aria-label={t('All')} title={collapsed ? t('All') : undefined} aria-current={page === 'workspace' ? 'page' : undefined} onClick={() => onPage('workspace')}>
          {collapsed ? <NavIcon type="terminal" /> : t('All')}
        </Button>
      </div>}
      <div className="sidebar-inbox">
        <Button size="xs" variant="ghost" aria-label={t('Agent Inbox')} title={collapsed ? t('Agent Inbox') : undefined}
          aria-current={page === 'inbox' ? 'page' : undefined} aria-description={t('Sessions needing attention: {number}', { number: inboxCount })} onClick={() => onPage('inbox')}>
          <NavIcon type="inbox" /><span className="sidebar-label" aria-hidden="true">{t('Agent Inbox')}</span>
          {inboxCount > 0 && <span className="sidebar-inbox-count" aria-hidden="true">{Math.min(99, inboxCount)}{inboxCount > 99 && '+'}</span>}
        </Button>
      </div>
      {agents}
      <footer className="sidebar-bottom">
        {routerInstalled && <Button variant="ghost" aria-label={t("9router")} title={collapsed ? t("9router") : undefined} aria-current={page === '9router' ? "page" : undefined} onClick={() => onPage('9router')}><NavIcon type="router" /><span className="sidebar-label" aria-hidden={collapsed}>{t("9router")}</span></Button>}
        <Button variant="ghost" aria-label={t("Library")} title={collapsed ? t("Library") : undefined} aria-current={page === 'library' ? "page" : undefined} onClick={() => onPage('library')}><NavIcon type="library" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Library")}</span></Button>
        <Button variant="ghost" aria-label={t("Settings")} title={collapsed ? t("Settings") : undefined} aria-current={page === 'settings' ? "page" : undefined} aria-haspopup="dialog" onClick={event => { event.currentTarget.focus(); onPage('settings') }}><NavIcon type="settings" /><span className="sidebar-label" aria-hidden={collapsed}>{t("Settings")}</span></Button>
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
