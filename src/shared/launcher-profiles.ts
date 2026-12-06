import type { Session } from './types'

export interface LauncherProfileInput {
  name: string
  executable: string
  args: string[]
}

export interface LauncherProfile extends LauncherProfileInput {
  id: string
  unavailableReason: string | null
}

export interface LauncherProfilesAPI {
  list(): Promise<LauncherProfile[]>
  save(profile: LauncherProfileInput, id?: string): Promise<LauncherProfile>
  remove(id: string): Promise<void>
  launch(id: string, cwd?: string): Promise<Session>
}

declare global {
  interface Window {
    launcherProfiles?: LauncherProfilesAPI
  }
}
