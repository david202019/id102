// Outils de téléchargement (yt-dlp, gallery-dl) : version système si
// présente (Termux), sinon binaire autonome téléchargé une fois dans
// ./bin (hébergement sans root type Wispbyte) puis réutilisé.
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
const execFileAsync = promisify(execFile)

const BIN_DIR = process.env.IDOSR_BIN_DIR || './bin'
const cache = new Map()

function assetUrl (name) {
  if (process.platform !== 'linux') return null
  if (name === 'yt-dlp') {
    const asset = { x64: 'yt-dlp_linux', arm64: 'yt-dlp_linux_aarch64', arm: 'yt-dlp_linux_armv7l' }[process.arch]
    return asset ? `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}` : null
  }
  if (name === 'gallery-dl' && process.arch === 'x64') {
    // Épinglé : les releases récentes ne publient plus le .bin Linux.
    return 'https://github.com/mikf/gallery-dl/releases/download/v1.29.3/gallery-dl.bin'
  }
  return null
}

async function works (cmd) {
  try {
    await execFileAsync(cmd, ['--version'], { timeout: 20000 })
    return true
  } catch { return false }
}

async function provision (name) {
  // 1) Outil système (Termux : pkg install yt-dlp) — toujours préféré.
  if (await works(name)) return name
  // 2) Binaire local déjà téléchargé.
  const local = path.join(BIN_DIR, name)
  if (fs.existsSync(local) && await works(local)) return local
  // 3) Téléchargement unique du binaire autonome officiel.
  const url = assetUrl(name)
  if (!url) throw new Error(`${name} introuvable et aucun binaire autonome pour ${process.platform}/${process.arch}`)
  fs.mkdirSync(BIN_DIR, { recursive: true })
  const part = `${local}.part`
  console.log(`[IDOSR] ${name} absent : téléchargement du binaire autonome (une seule fois)…`)
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`${name} : téléchargement HTTP ${res.status}`)
  fs.writeFileSync(part, Buffer.from(await res.arrayBuffer()))
  if (fs.statSync(part).size < 1000000) {
    try { fs.unlinkSync(part) } catch {}
    throw new Error(`${name} : fichier téléchargé trop petit`)
  }
  fs.chmodSync(part, 0o755)
  fs.renameSync(part, local)
  if (!await works(local)) {
    try { fs.unlinkSync(local) } catch {}
    throw new Error(`${name} : binaire téléchargé non fonctionnel`)
  }
  console.log(`[IDOSR] ${name} installé dans ${local}`)
  return local
}

// Retourne le chemin/nom à exécuter ; les appels simultanés partagent
// le même téléchargement, et un échec n'est pas mis en cache.
export function ensureTool (name) {
  if (!cache.has(name)) {
    cache.set(name, provision(name).catch(e => { cache.delete(name); throw e }))
  }
  return cache.get(name)
}
