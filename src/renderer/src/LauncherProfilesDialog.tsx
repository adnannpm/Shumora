import { useEffect, useState, type FormEvent } from 'react'
import { Button, Dialog, Field, HStack, Input, Portal, Stack, Text } from '@chakra-ui/react'
import type { LauncherProfile, LauncherProfileInput, LauncherProfilesAPI } from '../../shared/launcher-profiles'
import { useLanguage } from './Language'

export function LauncherProfilesDialog({ api, onClose }: { api: LauncherProfilesAPI; onClose: () => void }) {
  const { t } = useLanguage()
  const [profiles, setProfiles] = useState<LauncherProfile[] | null>(null)
  const [draft, setDraft] = useState<LauncherProfileInput | null>(null)
  const [editingId, setEditingId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void api.list().then(items => {
      if (active) setProfiles(items)
    }).catch(error => {
      if (active) setError(String(error))
    })
    return () => { active = false }
  }, [api])

  function edit(profile?: LauncherProfile) {
    setError('')
    setEditingId(profile?.id)
    setDraft(profile
      ? { name: profile.name, executable: profile.executable, args: profile.args }
      : { name: '', executable: '', args: [] })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || busy) return
    setBusy(true)
    setError('')
    try {
      const updated = await api.save(draft, editingId)
      setProfiles(items => editingId
        ? (items ?? []).map(item => item.id === editingId ? updated : item)
        : [...(items ?? []), updated])
      setDraft(null)
    } catch (error) {
      setError(String(error))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setBusy(true)
    setError('')
    try {
      await api.remove(id)
      setProfiles(items => items?.filter(item => item.id !== id) ?? [])
    } catch (error) {
      setError(String(error))
    } finally {
      setBusy(false)
    }
  }

  return <Dialog.Root open placement="center" scrollBehavior="inside" closeOnInteractOutside={false} onOpenChange={({ open }) => {
    if (!open && !busy) onClose()
  }}>
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header><Dialog.Title>{t('Launcher profiles')}</Dialog.Title></Dialog.Header>
          <Dialog.Body>
            {error && <Text role="alert" color="fg.error" mb="3">{t(error)}</Text>}
            {draft ? <form id="launcher-profile-form" onSubmit={event => void save(event)}>
              <Stack gap="4">
                <Field.Root required>
                  <Field.Label>{t('Profile name')}</Field.Label>
                  <Input autoFocus maxLength={120} value={draft.name} disabled={busy}
                    onChange={event => setDraft({ ...draft, name: event.target.value })} />
                </Field.Root>
                <Field.Root required>
                  <Field.Label>{t('Executable')}</Field.Label>
                  <Input value={draft.executable} disabled={busy}
                    onChange={event => setDraft({ ...draft, executable: event.target.value })} />
                  <Field.HelperText>{t('Enter an executable name or an absolute path.')}</Field.HelperText>
                </Field.Root>
                <Stack gap="2">
                  {draft.args.map((arg, index) => <HStack key={index}>
                    <Input aria-label={t('Argument {number}', { number: index + 1 })} value={arg} disabled={busy}
                      onChange={event => setDraft({ ...draft, args: draft.args.map((value, i) => i === index ? event.target.value : value) })} />
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft({ ...draft, args: draft.args.filter((_, i) => i !== index) })}
                      aria-label={t('Remove argument {number}', { number: index + 1 })}>{t('Remove')}</Button>
                  </HStack>)}
                  <Button size="sm" variant="outline" alignSelf="start" disabled={busy}
                    onClick={() => setDraft({ ...draft, args: [...draft.args, ''] })}>{t('Add argument')}</Button>
                </Stack>
              </Stack>
            </form> : <Stack gap="3">
              {profiles === null && !error && <Text role="status">{t('Loading…')}</Text>}
              {profiles?.length === 0 && <Text color="fg.muted">{t('No launcher profiles yet.')}</Text>}
              {profiles?.map(profile => <HStack key={profile.id} alignItems="start" justifyContent="space-between" borderBottomWidth="1px" pb="3">
                <Stack gap="1" minW="0" overflowWrap="anywhere">
                  <Text fontWeight="medium">{profile.name}</Text>
                  <Text fontSize="sm">{profile.executable}</Text>
                  <Text fontSize="sm" color={profile.unavailableReason ? 'fg.error' : 'fg.muted'}>
                    {profile.unavailableReason ?? t('Executable available')}
                  </Text>
                </Stack>
                <HStack gap="1">
                  <Button size="sm" variant="ghost" disabled={busy} aria-label={t('Edit profile {name}', { name: profile.name })} onClick={() => edit(profile)}>{t('Edit')}</Button>
                  <Button size="sm" variant="ghost" colorPalette="red" disabled={busy} aria-label={t('Delete profile {name}', { name: profile.name })} onClick={() => void remove(profile.id)}>{t('Delete')}</Button>
                </HStack>
              </HStack>)}
            </Stack>}
          </Dialog.Body>
          <Dialog.Footer>
            <Button variant="outline" disabled={busy} onClick={() => {
              if (draft) { setDraft(null); setError('') } else onClose()
            }}>{t(draft ? 'Cancel' : 'Close')}</Button>
            {draft
              ? <Button type="submit" form="launcher-profile-form" loading={busy}>{t('Save profile')}</Button>
              : <Button disabled={busy || profiles === null} onClick={() => edit()}>{t('New profile')}</Button>}
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>
}
