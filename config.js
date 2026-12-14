// IDOSR — configuration
// Aucun numéro n'est publié dans ce dépôt : les numéros sont lus depuis
// local.json (sur le téléphone uniquement, ignoré par git), ou demandés
// au premier lancement puis enregistrés dans local.json.
import fs from 'fs'
let local = {}
try { local = JSON.parse(fs.readFileSync('./local.json', 'utf8')) } catch {}
global.owner = Array.isArray(local.owner) ? local.owner.map(String) : []
global.botNumberCode = local.botNumberCode ? String(local.botNumberCode) : ''
global.botName = 'IDOSR'
global.prefix = '.'
global.sessionFolder = 'id102Session'
