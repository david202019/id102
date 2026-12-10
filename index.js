// id102 — lanceur : redémarre main.js en cas de crash (sauf sortie propre)
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import path from 'path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function start () {
  const args = [path.join(__dirname, 'main.js'), ...process.argv.slice(2)]
  const child = spawn(process.execPath, args, { stdio: 'inherit' })
  child.on('exit', (code) => {
    if (code === 0) return
    console.log(`[id102] main.js arrêté (code ${code}), redémarrage dans 3s...`)
    setTimeout(start, 3000)
  })
}

console.log('id102 — démarrage...')
start()
