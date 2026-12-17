// Outils de téléchargement (yt-dlp, gallery-dl) : version système si
// présente (Termux), sinon installation locale unique dans ./bin
// (hébergement sans root type Wispbyte) puis réutilisée.
//
// Sur Wispbyte, les binaires autonomes PyInstaller échouent à
// l'extraction (curl_cffi : decompression -1, restrictions /tmp).
// On préfère donc les formes Python : yt-dlp.pyz (zipapp officiel)
// et gallery-dl installé par pip --target, lancés via python3 à
// travers un petit wrapper shell dans ./bin. Le binaire autonome
// reste un repli, avec TMPDIR redirigé dans ./tmp/pyi.
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
const execFileAsync = promisify(execFile)

const BIN_DIR = process.env.IDOSR_BIN_DIR || './bin'
const TMP_DIR = path.resolve('./tmp/local')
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

async function works (cmd, args = ['--version']) {
  try {
    await execFileAsync(cmd, args, { timeout: 30000, env: { ...process.env, TMPDIR: TMP_DIR } })
    return true
  } catch { return false }
}

async function download (url, dest, minSize = 100000) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`téléchargement HTTP ${res.status} (${url})`)
  const part = `${dest}.part`
  fs.writeFileSync(part, Buffer.from(await res.arrayBuffer()))
  if (fs.statSync(part).size < minSize) {
    try { fs.unlinkSync(part) } catch {}
    throw new Error(`fichier téléchargé trop petit (${url})`)
  }
  fs.renameSync(part, dest)
}

function writeWrapper (local, body) {
  fs.writeFileSync(local, `#!/bin/sh\nmkdir -p "${TMP_DIR}"\nexport TMPDIR="${TMP_DIR}"\n${body}\n`)
  fs.chmodSync(local, 0o755)
}

// Forme Python (préférée) : retourne le wrapper, ou null si impossible.
async function provisionPython (name, local) {
  if (!await works('python3', ['--version'])) return null
  const binAbs = path.resolve(BIN_DIR)
  try {
    if (name === 'yt-dlp') {
      const pyz = path.join(BIN_DIR, 'yt-dlp.pyz')
      if (!(fs.existsSync(pyz) && await works('python3', [pyz, '--version']))) {
        console.log('[IDOSR] yt-dlp absent : téléchargement du zipapp Python (une seule fois)…')
        // L'asset « yt-dlp » (sans extension) est le zipapp Python.
        await download('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', pyz)
      }
      writeWrapper(local, `exec python3 "${path.join(binAbs, 'yt-dlp.pyz')}" "$@"`)
    } else if (name === 'gallery-dl') {
      const libs = path.join(BIN_DIR, 'pylibs')
      const env = { ...process.env, PYTHONPATH: path.resolve(libs), TMPDIR: TMP_DIR }
      const test = async () => {
        try { await execFileAsync('python3', ['-m', 'gallery_dl', '--version'], { timeout: 30000, env }); return true } catch { return false }
      }
      if (!await test()) {
        if (!await works('python3', ['-m', 'pip', '--version'])) return null
        console.log('[IDOSR] gallery-dl absent : installation pip locale (une seule fois)…')
        await execFileAsync('python3', ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--target', libs, 'gallery-dl'],
          { timeout: 300000, env: { ...process.env, TMPDIR: TMP_DIR } })
        if (!await test()) return null
      }
      writeWrapper(local, `export PYTHONPATH="${path.resolve(libs)}"\nexec python3 -m gallery_dl "$@"`)
    } else return null
  } catch (e) {
    console.log(`[IDOSR] ${name} (Python) :`, e.message)
    return null
  }
  if (await works(local)) {
    console.log(`[IDOSR] ${name} installé (Python) dans ${local}`)
    return local
  }
  return null
}

async function provision (name) {
  fs.mkdirSync(TMP_DIR, { recursive: true })
  // 1) Outil système (Termux : pkg install yt-dlp) — toujours préféré.
  if (await works(name)) return name
  fs.mkdirSync(BIN_DIR, { recursive: true })
  const local = path.join(BIN_DIR, name)
  // 2) Installation locale déjà présente et fonctionnelle (wrapper ou
  //    ancien binaire ; un binaire PyInstaller cassé échoue ici et
  //    sera remplacé ci-dessous).
  if (fs.existsSync(local) && await works(local)) return local
  // 3) Forme Python via python3 (zipapp / pip --target).
  const py = await provisionPython(name, local)
  if (py) return py
  // 4) Repli : binaire autonome officiel, TMPDIR dans ./tmp/pyi.
  const url = assetUrl(name)
  if (!url) throw new Error(`${name} introuvable et aucun binaire autonome pour ${process.platform}/${process.arch}`)
  const raw = path.join(BIN_DIR, `${name}.bin`)
  console.log(`[IDOSR] ${name} absent : téléchargement du binaire autonome (une seule fois)…`)
  await download(url, raw, 1000000)
  fs.chmodSync(raw, 0o755)
  writeWrapper(local, `exec "${path.resolve(raw)}" "$@"`)
  if (!await works(local)) {
    try { fs.unlinkSync(local); fs.unlinkSync(raw) } catch {}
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
