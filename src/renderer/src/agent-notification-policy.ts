import type { AgentActivity } from '../../shared/types'
import type { Layout } from './layout'

export const notificationPreferenceKey = 'shumora.agent-notifications'

export function agentNotificationsEnabled() {
  try { return window.localStorage.getItem(notificationPreferenceKey) !== 'false' } catch { return true }
}

export function viewingAgent(id: string, view: {
  page: string; layout: Layout; zoomed: boolean; settingsOpen: boolean
}, windowActive: boolean) {
  return windowActive && view.page === 'workspace' && !view.settingsOpen &&
    view.layout.groups.some((group, index) => group.active === id && (!view.zoomed || index === view.layout.focused))
}

export function notifyWaitingTransition(previous: AgentActivity | null | undefined, activity: AgentActivity | null,
  enabled: boolean, viewed: boolean) {
  return enabled && !viewed && activity === 'waiting' && previous !== 'waiting'
}
