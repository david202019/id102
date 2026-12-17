// Corrige l'identité Android de Baileys : companion_platform_id doit valoir
// "e" (Android) et l'affichage "Chrome (Android)", sinon WhatsApp refuse
// l'appairage (bad-request) et le QR tourne sans jamais lier.
import fs from 'fs'
const base = './node_modules/@whiskeysockets/baileys/lib'
function patch (file, from, to) {
  const p = `${base}/${file}`
  let t = fs.readFileSync(p, 'utf8')
  if (t.includes(to)) { console.log('déjà patché :', file); return }
  if (!t.includes(from)) { console.log('motif introuvable :', file); return }
  fs.writeFileSync(p, t.replace(from, to))
  console.log('patché :', file)
}
patch('Utils/companion-reg-client-utils.js',
  "export const getCompanionPlatformId = (browser) => {\n    return getCompanionWebClientType(browser).toString();\n};",
  "export const getCompanionPlatformId = (browser) => {\n    if (browser[1]?.toLocaleLowerCase().includes('android')) return 'e';\n    return getCompanionWebClientType(browser).toString();\n};")
patch('Socket/socket.js',
  "content: `${browser[1]} (${browser[0]})`",
  "content: browser[1]?.toLocaleLowerCase().includes('android') ? 'Chrome (Android)' : `${browser[1]} (${browser[0]})`")
patch('Utils/validate-connection.js',
  "        osVersion: '0.1',\n        device: 'Desktop',",
  "        osVersion: config.browser[1].toLocaleLowerCase().includes('android') ? (config.browser[2] || '15') : '0.1',\n        device: config.browser[1].toLocaleLowerCase().includes('android') ? 'Android' : 'Desktop',")
console.log('Patch Android terminé.')
