export type ThemeMode = 'light' | 'dark'

export interface ThemeColors {
  surface: string
  sidebar: string
  canvas: string
  line: string
  text: string
  muted: string
  accent: string
  accentContrast: string
  focus: string
  selected: string
  selectedText: string
  danger: string
  success: string
  warning: string
}

export interface ThemeManifest {
  schema: 'shumora-theme/v1'
  id: string
  name: string
  version: string
  author: string
  description: string
  mode: ThemeMode
  colors: ThemeColors
}

export interface ThemeRegistryPreview {
  surface: string
  sidebar: string
  canvas: string
  accent: string
  text: string
}

export interface ThemeRegistryEntry {
  id: string
  name: string
  version: string
  author: string
  mode: ThemeMode
  description: string
  repository: string
  ref: string
  manifest: string
  sha256?: string
  tags: string[]
  preview: ThemeRegistryPreview
  installed: boolean
  installedVersion?: string
}

export interface ThemeRegistry {
  schema: 'shumora-theme-registry/v1'
  themes: ThemeRegistryEntry[]
}

export interface ThemeExtensionsAPI {
  catalog(): Promise<ThemeRegistry>
  list(): Promise<ThemeManifest[]>
  install(spec: string): Promise<ThemeManifest>
  importJson(raw: string): Promise<ThemeManifest>
  remove(id: string): Promise<boolean>
}

declare global {
  interface Window {
    themes?: ThemeExtensionsAPI
  }
}
