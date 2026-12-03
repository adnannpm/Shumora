import { readFileSync } from 'node:fs'

export const nativeVersionFiles = {
  cargo: 'src-tauri/Cargo.toml',
  lock: 'src-tauri/Cargo.lock',
  tauri: 'src-tauri/tauri.conf.json'
}

export function readNativeVersions() {
  return {
    cargo: readFileSync(nativeVersionFiles.cargo, 'utf8'),
    lock: readFileSync(nativeVersionFiles.lock, 'utf8'),
    tauri: JSON.parse(readFileSync(nativeVersionFiles.tauri, 'utf8'))
  }
}

export function updateNativeVersions({ cargo, lock, tauri }, current, next) {
  const version = /^(name = "shumora-tauri"\r?\nversion = ")([^"]+)(")/m
  function replace(text) {
    if (version.exec(text)?.[2] !== current) throw new Error('Cargo and package versions must match')
    return text.replace(version, (_, prefix, _old, suffix) => prefix + next + suffix)
  }
  if (tauri.version !== current) throw new Error('Tauri and package versions must match')
  return { cargo: replace(cargo), lock: replace(lock), tauri: { ...tauri, version: next } }
}

export function parseVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) throw new Error('Use a stable version such as 0.2.0 (no v prefix).')
  const parts = value.split('.').map(Number)
  if (!parts.every(Number.isSafeInteger)) throw new Error('Version exceeds safe integer range')
  return parts
}
export function validateRelease({ version, lockVersion, notes }) {
  parseVersion(version)
  if (version !== lockVersion) throw new Error('Package and lock versions must match')
  const content = notes.replace(/^#+.*$/gm, '').trim()
  if (!content || /\b(?:TODO|TBD)\b|\[ \]/i.test(notes)) throw new Error('Finish the release notes before building: no empty notes, TODOs or unchecked items.')
  return notes
}
