import { useLanguage } from './Language'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@chakra-ui/react'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import type { PiPackage, PackageInstallation } from '../../shared/packages'
import { PackagePreview } from './PackagePreview'

export function PackageDetails({ item, onBack }: { item: PiPackage; onBack: () => void }) {
  const { t } = useLanguage()
  const [installation, setInstallation] = useState<PackageInstallation>()
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState(false)
  const statusRequest = useRef(0)

  const checkStatus = useCallback(async () => {
    const current = ++statusRequest.current
    setChecking(true); setInstallation(undefined); setError(false)
    try {
      const value = await window.packages.status(item.name)
      if (statusRequest.current === current) setInstallation(value)
    } catch {
      if (statusRequest.current === current) setError(true)
    } finally {
      if (statusRequest.current === current) setChecking(false)
    }
  }, [item.name])
  useEffect(() => {
    void checkStatus()
    return () => { statusRequest.current++ }
  }, [checkStatus])

  return <main className="settings-page flex min-w-0 flex-1 flex-col">
    <header className="toolbar router-toolbar">
      <div className="router-heading">
        <Button size="sm" variant="ghost" aria-label={t('Back to packages')} title={t('Back to packages')} onClick={onBack}><ArrowLeft size={18} aria-hidden="true" /></Button>
        <h1>{item.name}</h1>
      </div>
      <Button size="sm" variant="ghost" aria-label={t('Refresh installation status')} title={t('Refresh installation status')} disabled={checking} onClick={() => void checkStatus()}><RefreshCw size={16} aria-hidden="true" /></Button>
    </header>
    <div className="router-details">
      <h2>{item.name}</h2>
      <p>{item.description || t('No description provided.')}</p>
      <p className="plugin-attribution">{item.author || t('Unknown author')} · {item.version || t('Version unavailable')} · {item.types.join(', ') || t('package')}</p>
      <p className="package-sources">
        <a href={`https://pi.dev/packages/${item.name}`} target="_blank" rel="noopener noreferrer">{t('pi.dev')}</a>
        <a href={`https://www.npmjs.com/package/${item.name}`} target="_blank" rel="noopener noreferrer">{t('npm')}</a>
        {item.repository && <a href={item.repository} target="_blank" rel="noopener noreferrer">{t('Repository')}</a>}
      </p>
      <PackagePreview key={`${item.name}-${item.thumbnail || ''}`} item={item} variant="detail" />
      {error && <p className="plugin-error" role="alert">{t('Cannot verify the personal Pi package installation. Check Pi settings and try again.')}</p>}
    </div>
    <footer className="plugin-detail-footer" aria-label={t('Package actions')}>
      <span className="plugin-action-status" role="status">{checking ? t('Checking installation…') : installation?.installed ? t('Installed · {version} · Personal Pi scope', { version: installation.installedVersion || '' }) : installation?.configured ? t('Configured · installation missing · Personal Pi scope') : installation ? t('Not installed · Personal Pi scope') : null}</span>
    </footer>
  </main>
}
