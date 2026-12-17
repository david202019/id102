// IDOSR — lanceur : redémarre main.js en cas de crash (sauf sortie propre)
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import path from 'path'
import fs from 'fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// TMPDIR sur disque projet : /tmp (tmpfs Wispbyte) trop petit pour Baileys.
const localTmp = path.join(__dirname, 'tmp', 'local')
try { fs.rmSync(path.join(__dirname, 'tmp', 'pyi'), { recursive: true, force: true }) } catch {}
fs.mkdirSync(localTmp, { recursive: true })
process.env.TMPDIR = localTmp

function start () {
  const args = [path.join(__dirname, 'main.js'), ...process.argv.slice(2)]
  const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, TMPDIR: localTmp } })
  child.on('exit', (code) => {
    if (code === 0) return
    console.log(`[IDOSR] main.js arrêté (code ${code}), redémarrage dans 3s...`)
    setTimeout(start, 3000)
  })
}

console.log('IDOSR — démarrage...')
start()
