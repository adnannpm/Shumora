import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Tauri's updater reads this manifest from the latest GitHub Release. Platform
// keys and asset names are fixed by the updater runtime, so keep them explicit.
export const platformKeys = ['linux-x86_64', 'linux-aarch64', 'windows-x86_64', 'darwin-aarch64', 'darwin-x86_64']

export function validateVersion(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Use a stable version such as 2.0.0')
  }
  return version
}

function checkSignature(signature, platform) {
  const text = typeof signature === 'string' ? signature.trim() : ''
  // Tauri writes the .sig file as a single base64 blob that wraps the minisign
  // signature document, and latest.json expects that exact string.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error(`${platform}: signature must be one base64 blob`)
  let decoded = ''
  try {
    decoded = Buffer.from(text, 'base64').toString('utf8')
  } catch {
    throw new Error(`${platform}: signature is not readable base64`)
  }
  if (!decoded.startsWith('untrusted comment:')) throw new Error(`${platform}: signature is not a minisign signature`)
  return text
}

function checkUrl(url, platform) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${platform}: url is not absolute`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`${platform}: url must use https`)
  const name = decodeURIComponent(parsed.pathname.split('/').pop() ?? '')
  if (name !== parsed.pathname.split('/').pop()) throw new Error(`${platform}: url must not be encoded`)
  if (!name || name.includes('..')) throw new Error(`${platform}: url has an invalid asset name`)
  return url
}

export function buildUpdateManifest({ version, notes, pubDate, platforms }) {
  validateVersion(version)
  if (typeof notes !== 'string' || !notes.trim() || /(^|\n)\s*#\s*$/.test(notes)) throw new Error('Release notes are required')
  const date = new Date(pubDate)
  if (Number.isNaN(date.getTime())) throw new Error('pubDate must be an ISO timestamp')
  const entries = Object.entries(platforms)
  if (!entries.length) throw new Error('At least one platform is required')
  const result = {}
  for (const [platform, entry] of entries) {
    if (!platformKeys.includes(platform)) throw new Error(`Unknown updater platform '${platform}'`)
    if (!entry?.url || !entry?.signature) throw new Error(`${platform}: url and signature are required`)
    result[platform] = { signature: checkSignature(entry.signature, platform), url: checkUrl(entry.url, platform) }
  }
  return {
    version,
    notes,
    pub_date: date.toISOString(),
    platforms: result
  }
}

// Compare URL forms so the entry point also matches on Windows and when the
// checkout path contains characters that need percent-encoding.
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  const [version, output, notesFile, specFile, pubDate] = process.argv.slice(2)
  if (!version || !output || !notesFile || !specFile) {
    console.error('usage: update-manifest.mjs <version> <output.json> <notes.md> <spec.json> [pubDate]')
    process.exit(2)
  }
  const spec = JSON.parse(readFileSync(specFile, 'utf8'))
  const platforms = Object.fromEntries(Object.entries(spec).map(([platform, entry]) => [
    platform,
    { url: entry.url, signature: readFileSync(entry.signature, 'utf8') }
  ]))
  const manifest = buildUpdateManifest({
    version,
    notes: readFileSync(notesFile, 'utf8'),
    pubDate: pubDate || new Date().toISOString(),
    platforms
  })
  writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`Wrote ${output} for ${Object.keys(manifest.platforms).join(', ')}`)
}
