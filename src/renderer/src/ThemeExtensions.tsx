import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Button } from '@chakra-ui/react'
import { Check, Download, ExternalLink, Palette, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useAppearance } from './Appearance'
import { useLanguage } from './Language'
import type { ThemeManifest, ThemeRegistryEntry } from '../../shared/themes'

function ThemeSwatchPreview({
  surface,
  sidebar,
  canvas,
  accent,
  text,
  label
}: {
  surface: string
  sidebar: string
  canvas: string
  accent: string
  text: string
  label: string
}) {
  return (
    <div
      className="mb-3 overflow-hidden rounded border"
      style={{ background: surface, borderColor: canvas, color: text }}
      aria-hidden="true"
    >
      <div className="grid h-20 grid-cols-[56px_1fr]">
        <div className="flex flex-col gap-1.5 p-2" style={{ background: sidebar }}>
          <span className="h-1.5 w-7 rounded-sm opacity-80" style={{ background: text }} />
          <span className="h-1.5 w-9 rounded-sm" style={{ background: accent }} />
          <span className="h-1.5 w-6 rounded-sm opacity-35" style={{ background: text }} />
        </div>
        <div className="flex flex-col justify-between p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[10px] tracking-wider uppercase opacity-80">{label}</span>
            <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: accent }} />
          </div>
          <div className="space-y-1 rounded p-1.5" style={{ background: canvas }}>
            <div className="h-1.5 w-2/3 rounded-sm opacity-85" style={{ background: text }} />
            <div className="h-1.5 w-1/2 rounded-sm opacity-45" style={{ background: text }} />
          </div>
        </div>
      </div>
    </div>
  )
}

function githubRepoHref(repository: string): string | null {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
    ? `https://github.com/${repository}`
    : null
}

export function ThemeExtensions() {
  const { t } = useLanguage()
  const {
    installedThemes,
    activeCustomThemeId,
    selectCustomTheme,
    refreshThemes,
    installTheme,
    importThemeToml,
    removeTheme
  } = useAppearance()

  const [catalog, setCatalog] = useState<ThemeRegistryEntry[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [search, setSearch] = useState('')
  const [modeFilter, setModeFilter] = useState<'all' | 'dark' | 'light'>('all')
  const fileInput = useRef<HTMLInputElement>(null)
  const [packageInput, setPackageInput] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null)

  const loadCatalog = useCallback(async () => {
    if (!window.themes) return
    setLoadingCatalog(true)
    setCatalogError('')
    try {
      const registry = await window.themes.catalog()
      setCatalog(registry.themes)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : String(error))
    } finally {
      setLoadingCatalog(false)
    }
  }, [])

  useEffect(() => {
    void refreshThemes()
    void loadCatalog()
  }, [refreshThemes, loadCatalog])

  const query = search.trim().toLocaleLowerCase()
  const matchesFilter = (item: { id: string; name: string; author: string; description: string; mode: 'dark' | 'light'; tags?: string[] }) => {
    if (modeFilter !== 'all' && item.mode !== modeFilter) return false
    if (!query) return true
    const haystack = [item.id, item.name, item.author, item.description, item.mode, ...(item.tags ?? [])]
      .join(' ')
      .toLocaleLowerCase()
    return haystack.includes(query)
  }

  const catalogById = new Map<string, ThemeRegistryEntry>(catalog.map(item => [item.id, item]))
  const visibleInstalled = installedThemes.filter(item =>
    matchesFilter({ ...item, tags: catalogById.get(item.id)?.tags })
  )
  const visibleCatalog = catalog.filter(matchesFilter)
  const installedById = new Map<string, ThemeManifest>(installedThemes.map(item => [item.id, item]))

  async function handleInstall(spec: string, key = spec) {
    const trimmed = spec.trim()
    if (!trimmed) return
    setBusyId(key)
    setFeedback(null)
    try {
      const installed = await installTheme(trimmed)
      setPackageInput('')
      setFeedback({ text: `${t('Installed theme')}: ${installed.name} (v${installed.version}).` })
      await loadCatalog()
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : String(error), error: true })
    } finally {
      setBusyId(null)
    }
  }

  async function handleDirectSubmit(event: FormEvent) {
    event.preventDefault()
    await handleInstall(packageInput, '__direct__')
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setBusyId('__import__')
    setFeedback(null)
    try {
      if (!file.name.endsWith('.toml')) throw new Error(t('Choose a .toml theme file.'))
      if (file.size > 64 * 1024) throw new Error(t('Theme file exceeds the 64 KiB limit.'))
      const installed = await importThemeToml(await file.text())
      setFeedback({ text: `${t('Imported theme')}: ${installed.name} (v${installed.version}).` })
      await loadCatalog()
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : String(error), error: true })
    } finally {
      setBusyId(null)
    }
  }

  async function handleRemove(theme: ThemeManifest) {
    setBusyId(theme.id)
    setFeedback(null)
    try {
      await removeTheme(theme.id)
      setFeedback({ text: `${t('Removed theme')}: ${theme.name}.` })
      await loadCatalog()
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : String(error), error: true })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2">
            <Palette size={17} aria-hidden="true" />
            {t('Theme extensions')}
          </h2>
          <p className="text-sm text-[var(--muted)]">
            {t('Browse UI themes from the Shumora registry, install by package name or GitHub repo, or import a local TOML theme.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileInput} type="file" accept=".toml" aria-label={t('Import theme TOML')} hidden
            onChange={event => void handleImport(event)} />
          <button type="button" box-="round" shear-="both" className="inline-flex min-h-9 items-center gap-2 px-3! text-sm text-[var(--text)] [--box-border-width:1px] before:h-full! before:w-full! hover:bg-[var(--focus-bg)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus)] disabled:opacity-50"
            disabled={busyId !== null} aria-busy={busyId === '__import__'} onClick={() => fileInput.current?.click()}>
            <Upload size={14} aria-hidden="true" />
            {t('Import TOML')}
          </button>
          <Button
            size="sm"
            variant="outline"
            aria-label={t('Refresh themes')}
            title={t('Refresh themes')}
            loading={loadingCatalog}
            onClick={() => { void refreshThemes(); void loadCatalog() }}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-[1fr_auto]">
        <div className="router-control-actions plugin-filters">
          <input
            type="search"
            aria-label={t('Search themes')}
            placeholder={t('Search themes…')}
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <select
            aria-label={t('Theme mode')}
            value={modeFilter}
            onChange={event => setModeFilter(event.target.value as 'all' | 'dark' | 'light')}
          >
            <option value="all">{t('All modes')}</option>
            <option value="dark">{t('Dark')}</option>
            <option value="light">{t('Light')}</option>
          </select>
        </div>
        <form onSubmit={event => void handleDirectSubmit(event)} className="flex items-center gap-2">
          <input
            type="text"
            aria-label={t('Install theme by package or GitHub repository')}
            placeholder="cherry-blossom-dark / owner/repo"
            value={packageInput}
            onChange={event => setPackageInput(event.target.value)}
            className="h-9 min-w-[220px] rounded border border-[var(--line)] bg-[var(--canvas)] px-3 text-xs text-[var(--text)]"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            loading={busyId === '__direct__'}
            disabled={!packageInput.trim()}
          >
            <Download size={14} aria-hidden="true" />
            {t('Install')}
          </Button>
        </form>
      </div>

      {feedback && (
        <p
          role={feedback.error ? 'alert' : 'status'}
          className={`rounded border px-3 py-2 text-xs ${
            feedback.error
              ? 'border-[var(--danger)] text-[var(--danger)]'
              : 'border-[var(--line)] bg-[var(--canvas)] text-[var(--text)]'
          }`}
        >
          {feedback.text}
        </p>
      )}

      {visibleInstalled.length > 0 && (
        <section aria-label={t('Installed themes')} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold tracking-wider uppercase text-[var(--muted)]">
              {t('Installed themes')} ({visibleInstalled.length})
            </h3>
            {activeCustomThemeId && (
              <Button size="xs" variant="outline" onClick={() => selectCustomTheme(null)}>
                {t('Reset to built-in theme')}
              </Button>
            )}
          </div>
          <div className="plugin-library-grid">
            {visibleInstalled.map(theme => {
              const isActive = activeCustomThemeId === theme.id
              return (
                <article
                  key={theme.id}
                  className="flex flex-col justify-between rounded border border-[var(--line)] bg-[var(--canvas)] p-4"
                >
                  <div>
                    <ThemeSwatchPreview
                      surface={theme.colors.surface}
                      sidebar={theme.colors.sidebar}
                      canvas={theme.colors.canvas}
                      accent={theme.colors.accent}
                      text={theme.colors.text}
                      label={theme.id}
                    />
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--text)]">{theme.name}</h4>
                      <span className="text-[11px] text-[var(--muted)]">
                        {theme.mode} · v{theme.version}
                      </span>
                    </div>
                    {theme.description && (
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{theme.description}</p>
                    )}
                    <p className="mt-1.5 text-[11px] text-[var(--muted)]">@{theme.author}</p>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                    {isActive ? (
                      <Button size="xs" variant="outline" onClick={() => selectCustomTheme(null)}>
                        <Check size={13} aria-hidden="true" />
                        {t('Active')}
                      </Button>
                    ) : (
                      <Button size="xs" variant="outline" onClick={() => selectCustomTheme(theme.id)}>
                        {t('Activate')}
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      loading={busyId === theme.id}
                      onClick={() => void handleRemove(theme)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      {t('Remove')}
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <section aria-label={t('Theme catalog')} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-wider uppercase text-[var(--muted)]">
            {t('Registry catalog')}
          </h3>
          <span className="text-[11px] text-[var(--muted)]">
            CLI: <code>shumora install --package &lt;name&gt;</code>
          </span>
        </div>

        {catalogError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded border border-[var(--line)] bg-[var(--canvas)] p-3 text-xs text-[var(--muted)]">
            <span>{t('Could not load theme catalog.')} ({catalogError})</span>
            <Button size="xs" variant="outline" onClick={() => void loadCatalog()}>
              {t('Try again')}
            </Button>
          </div>
        )}

        {!catalogError && loadingCatalog && catalog.length === 0 && (
          <p role="status" className="text-xs text-[var(--muted)]">{t('Loading theme catalog…')}</p>
        )}

        {!catalogError && !loadingCatalog && visibleCatalog.length === 0 && (
          <p role="status" className="text-xs text-[var(--muted)]">{t('No matching themes.')}</p>
        )}

        {visibleCatalog.length > 0 && (
          <div className="plugin-library-grid">
            {visibleCatalog.map(entry => {
              const local = installedById.get(entry.id)
              const isInstalled = Boolean(local || entry.installed)
              const isActive = activeCustomThemeId === entry.id
              const repoHref = githubRepoHref(entry.repository)
              return (
                <article
                  key={entry.id}
                  className="flex flex-col justify-between rounded border border-[var(--line)] bg-[var(--canvas)] p-4"
                >
                  <div>
                    <ThemeSwatchPreview
                      surface={entry.preview.surface}
                      sidebar={entry.preview.sidebar}
                      canvas={entry.preview.canvas}
                      accent={entry.preview.accent}
                      text={entry.preview.text}
                      label={entry.id}
                    />
                    <div className="flex items-baseline justify-between gap-2">
                      <h4 className="text-sm font-semibold text-[var(--text)]">{entry.name}</h4>
                      <span className="text-[11px] text-[var(--muted)]">
                        {entry.mode} · v{entry.version}
                      </span>
                    </div>
                    {entry.description && (
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{entry.description}</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--muted)]">
                      <span>@{entry.author}</span>
                      {repoHref && (
                        <a
                          href={repoHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline underline-offset-2"
                        >
                          {entry.repository}
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                    {!isInstalled ? (
                      <Button
                        size="xs"
                        variant="outline"
                        loading={busyId === entry.id}
                        onClick={() => void handleInstall(entry.id)}
                      >
                        <Download size={13} aria-hidden="true" />
                        {t('Install')}
                      </Button>
                    ) : isActive ? (
                      <Button size="xs" variant="outline" onClick={() => selectCustomTheme(null)}>
                        <Check size={13} aria-hidden="true" />
                        {t('Active')}
                      </Button>
                    ) : (
                      <Button size="xs" variant="outline" onClick={() => selectCustomTheme(entry.id)}>
                        {t('Activate')}
                      </Button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
