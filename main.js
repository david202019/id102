// IDOSR — bot WhatsApp minimal (Baileys 7)
// Commandes : .pfp .viewonce .hh .hhh .lkossan .menu .admin
// Liaison par code d'appairage uniquement (un seul téléphone).
import './config.js'
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  fetchLatestBaileysVersion,
  DisconnectReason,
  downloadContentFromMessage,
  jidNormalizedUser,
  Browsers
} from '@whiskeysockets/baileys'
import pino from 'pino'
// qrcode-terminal n'est chargé qu'en mode QR (import dynamique plus bas),
// pour que le mode code marche sans npm install après un git pull.
import fs from 'fs'
import path from 'path'

const SESSION = global.sessionFolder || 'id102Session'
const VO_DIR = './tmp/viewonce'
const FALLBACK_WA_VERSION = [2, 3000, 1058389374]
fs.mkdirSync(VO_DIR, { recursive: true })

const digitsOf = (jid = '') => String(jid).split('@')[0].split(':')[0].replace(/\D/g, '')
const isOwnerJid = (jid = '') => (global.owner || []).includes(digitsOf(jid))

// Le propriétaire peut arriver en @lid : on retrouve son numéro via les métadonnées du groupe
async function isOwnerInChat (chatId, sender, isGroup) {
  if (isOwnerJid(sender)) return true
  if (!isGroup) return false
  try {
    const meta = await sock.groupMetadata(chatId)
    const p = (meta.participants || []).find(x => digitsOf(x.id) === digitsOf(sender) || digitsOf(x.lid || '') === digitsOf(sender))
    return !!p && isOwnerJid(p.phoneNumber || '')
  } catch { return false }
}

const useQR = process.argv.includes('qr')
let sock = null
let pairingTries = 0
let pairingPrinted = false
let awaitingCode = false
let sessionInvalidated = false
let hadValidSession = false

async function getVersion () {
  // La version récupérée peut être périmée (isLatest=false) quand le réseau
  // flanche : se connecter avec une vieille version vaut un 401 immédiat.
  // On réessaie jusqu'à obtenir la vraie dernière version.
  for (let i = 0; i < 3; i++) {
    try {
      const { version, isLatest } = await fetchLatestWaWebVersion()
      if (isLatest) {
        console.log(`[IDOSR] Version WhatsApp : ${version.join('.')} (isLatest=true)`)
        return version
      }
      console.log(`[IDOSR] Version récupérée périmée (${version.join('.')}), nouvel essai ${i + 1}/3...`)
    } catch (e) {
      console.log(`[IDOSR] Échec de la récupération de version (essai ${i + 1}/3) :`, e?.message || e)
    }
    await new Promise(r => setTimeout(r, 2000))
  }
  try {
    const { version } = await fetchLatestBaileysVersion()
    console.log(`[IDOSR] Version Baileys (secours) : ${version.join('.')}`)
    return version
  } catch {
    console.log('[IDOSR] Version de secours utilisée')
    return FALLBACK_WA_VERSION
  }
}

async function requestPairingCode () {
  if (!sock || pairingPrinted || pairingTries >= 5) return
  pairingTries++
  awaitingCode = true
  try {
    const code = await sock.requestPairingCode(global.botNumberCode)
    pairingPrinted = true
    console.log(`\n[CODE DE LIAISON] ${code}\nEntre ce code TOUT DE SUITE (en quelques secondes) dans WhatsApp > Appareils liés > Lier avec un numéro de téléphone (compte ${global.botNumberCode}). Le code expire vite, ne traîne pas.\n`)
  } catch (e) {
    console.log(`[IDOSR] Échec de la demande de code (tentative ${pairingTries}/5) :`, e?.message || e)
    pairingPrinted = false
    awaitingCode = false
  }
}

// Sauvegarde les médias "voir une fois" reçus, pour .viewonce
async function cacheViewOnce (m) {
  try {
    const msg = m.message || {}
    const inner = msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message
    if (!inner) return
    const type = inner.imageMessage ? 'image' : inner.videoMessage ? 'video' : inner.audioMessage ? 'audio' : null
    if (!type) return
    const media = inner.imageMessage || inner.videoMessage || inner.audioMessage
    const stream = await downloadContentFromMessage(media, type)
    let buffer = Buffer.alloc(0)
    for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk])
    if (!buffer.length) return
    const id = m.key.id
    fs.writeFileSync(path.join(VO_DIR, `${id}.bin`), buffer)
    fs.writeFileSync(path.join(VO_DIR, `${id}.json`), JSON.stringify({ type, mimetype: media.mimetype || '' }))
    // Garde max 20 fichiers
    const files = fs.readdirSync(VO_DIR).filter(f => f.endsWith('.bin')).sort()
    while (files.length > 20) {
      const old = files.shift()
      try { fs.unlinkSync(path.join(VO_DIR, old)); fs.unlinkSync(path.join(VO_DIR, old.replace('.bin', '.json'))) } catch {}
    }
  } catch (e) {
    console.log('[IDOSR] cache viewonce :', e?.message || e)
  }
}

// Tout sticker (normal, animé, lottie, éphémère...) est supprimé automatiquement, sans commande.
function isSticker (m) {
  const msg = m.message || {}
  const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg
  return !!(inner.stickerMessage || inner.lottieStickerMessage)
}

async function deleteSticker (m) {
  if (!isSticker(m)) return false
  try {
    await sock.sendMessage(m.key.remoteJid, { delete: m.key })
    console.log('[IDOSR] Sticker supprimé automatiquement dans', m.key.remoteJid)
  } catch (e) {
    console.log('[IDOSR] Suppression sticker impossible (bot admin du groupe ?) :', e?.message || e)
  }
  return true
}

function getText (m) {
  const msg = m.message || {}
  return msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || ''
}

function getQuoted (m) {
  const ctx = m.message?.extendedTextMessage?.contextInfo
  if (!ctx?.quotedMessage) return null
  return { message: ctx.quotedMessage, stanzaId: ctx.stanzaId, participant: ctx.participant, mentionedJid: ctx.mentionedJid || [] }
}

async function isGroupAdmin (chatId, jid) {
  try {
    const meta = await sock.groupMetadata(chatId)
    const me = (meta.participants || []).find(p => {
      const ids = [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean).map(digitsOf)
      return ids.includes(digitsOf(jid)) || (p.phoneNumber && digitsOf(p.phoneNumber) === digitsOf(jid))
    })
    return !!me && (me.admin === 'admin' || me.admin === 'superadmin')
  } catch { return false }
}

async function isBotAdmin (chatId) {
  try {
    const meta = await sock.groupMetadata(chatId)
    const botJids = [sock.user?.id, sock.user?.lid, sock.user?.jid].filter(Boolean)
    const me = (meta.participants || []).find(p => botJids.some(b => digitsOf(b) === digitsOf(p.id) || digitsOf(b) === digitsOf(p.phoneNumber || '')))
    return !!me && (me.admin === 'admin' || me.admin === 'superadmin')
  } catch { return false }
}

async function handleSessionInvalid () {
  if (sessionInvalidated) return
  sessionInvalidated = true
  console.log('[IDOSR] Session invalide (401) : sauvegarde et nouveau code de liaison...')
  try {
    const backup = `${SESSION}-invalide-${new Date().toISOString().replace(/[:.]/g, '-')}`
    fs.renameSync(SESSION, backup)
    console.log(`[IDOSR] Ancienne session sauvegardée : ${backup}`)
  } catch { try { fs.rmSync(SESSION, { recursive: true, force: true }) } catch {} }
  pairingPrinted = false
  pairingTries = 0
  awaitingCode = false
  await startSocket()
}

async function startSocket () {
  const { state, saveCreds } = await useMultiFileAuthState(SESSION)
  const version = await getVersion()
  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    // Identité navigateur standard : un nom personnalisé ('IDOSR') peut faire
    // rejeter la liaison par code par les versions récentes de WhatsApp.
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' })
  })
  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr) {
      if (useQR) {
        // Mode QR : scanne le QR avec WhatsApp > Appareils liés > Lier un appareil
        pairingPrinted = true
        console.log('\n[QR] Scanne ce code avec WhatsApp :\n')
        const { default: qrcode } = await import('qrcode-terminal')
        qrcode.generate(qr, { small: true })
      } else if (!pairingPrinted) {
        await requestPairingCode()
      }
    }
    if (connection === 'open') {
      hadValidSession = true
      sessionInvalidated = false
      pairingPrinted = false
      awaitingCode = false
      console.log('[IDOSR] Connecté à WhatsApp avec succès.')
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      const reason = lastDisconnect?.error?.message || ''
      console.log(`[IDOSR] Déconnecté : raison=${code} ${reason}`)
      if (code === 516) {
        // WhatsApp refuse la liaison d'un appareil compagnon pour certains
        // comptes Business (erreur 516 juste après pair-success, puis 401).
        // Ni un nouveau code ni un QR ne corrigent ça côté bot, et boucler
        // les tentatives peut prolonger le blocage : on s'arrête proprement.
        console.log('[IDOSR] Erreur 516 : WhatsApp bloque la liaison pour ce compte (cas connu sur WhatsApp Business). Arrêt sans réessayer. Ne relance pas en boucle ; réessaie plus tard, une seule fois.')
        process.exit(0)
      }
      if (code === 401) { await handleSessionInvalid(); return }
      // Si la connexion tombe pendant l'attente du code / du scan, l'ancien code est mort :
      // on autorise un code / QR tout neuf à la prochaine connexion.
      if (awaitingCode || useQR) pairingPrinted = false
      if (awaitingCode && (code === 428 || code === 515)) {
        console.log('[IDOSR] Reconnexion, un nouveau code va s’afficher...')
        setTimeout(() => startSocket(), 3000)
        return
      }
      if (!sessionInvalidated) setTimeout(() => startSocket(), 5000)
    }
  })

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      try {
        if (!m.message || m.key.fromMe) continue
        if (await deleteSticker(m)) continue
        await cacheViewOnce(m)
        await handleCommand(m)
      } catch (e) { console.log('[IDOSR] message :', e?.message || e) }
    }
  })
}

async function handleCommand (m) {
  const chatId = m.key.remoteJid
  const isGroup = chatId?.endsWith('@g.us')
  const sender = isGroup ? (m.key.participant || '') : chatId
  const text = getText(m).trim()
  // Commandes sans point : "menu" suffit, ".menu" marche aussi.
  const clean = text.startsWith(global.prefix) ? text.slice(1).trim() : text
  const [rawCmd, ...args] = clean.split(/\s+/)
  const cmd = (rawCmd || '').toLowerCase()
  const COMMANDS = ['menu', 'admin', 'pfp', 'viewonce', 'hh', 'hhh', 'lkossan']
  if (!COMMANDS.includes(cmd)) return
  const quoted = getQuoted(m)
  const reply = (t) => sock.sendMessage(chatId, { text: t }, { quoted: m })
  const owner = await isOwnerInChat(chatId, sender, isGroup)

  // .menu — tout le monde : message exact demandé
  if (cmd === 'menu') {
    await sock.sendMessage(chatId, { text: 'سير تحوا او9' }, { quoted: m })
    return
  }

  // .admin — ouvre le menu des commandes
  if (cmd === 'admin') {
    await reply(`— Menu IDOSR —
pfp (répondre à un message) : photo de profil de la personne
viewonce (répondre à une photo vue une fois) : la revoir normalement
hh (répondre à un message) : expulser la personne
hhh : fermer le groupe
lkossan 7l lbab : ouvrir le groupe
menu : ...
Stickers : supprimés automatiquement, sans commande`)
    return
  }

  // .pfp — photo de profil de la personne citée
  if (cmd === 'pfp') {
    if (!quoted?.participant) { await reply('Réponds au message de la personne dont tu veux la photo de profil, puis écris pfp'); return }
    try {
      const url = await sock.profilePictureUrl(quoted.participant, 'image')
      await sock.sendMessage(chatId, { image: { url }, caption: 'Photo de profil' }, { quoted: m })
    } catch { await reply('Cette personne n’a pas de photo de profil visible.') }
    return
  }

  // .viewonce — revoir un média "voir une fois"
  if (cmd === 'viewonce') {
    if (!quoted?.stanzaId) { await reply('Réponds à la photo / vidéo vue une fois, puis écris viewonce'); return }
    const base = path.join(VO_DIR, quoted.stanzaId)
    if (fs.existsSync(`${base}.bin`)) {
      const meta = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
      const buffer = fs.readFileSync(`${base}.bin`)
      if (meta.type === 'video') await sock.sendMessage(chatId, { video: buffer, mimetype: meta.mimetype || 'video/mp4' }, { quoted: m })
      else if (meta.type === 'audio') await sock.sendMessage(chatId, { audio: buffer, mimetype: meta.mimetype || 'audio/ogg' }, { quoted: m })
      else await sock.sendMessage(chatId, { image: buffer }, { quoted: m })
      return
    }
    // Dernier recours : téléchargement direct du message cité
    try {
      const qmsg = quoted.message
      const inner = qmsg.viewOnceMessage?.message || qmsg.viewOnceMessageV2?.message || qmsg
      const type = inner.imageMessage ? 'image' : inner.videoMessage ? 'video' : inner.audioMessage ? 'audio' : null
      if (!type) throw new Error('pas de média')
      const media = inner.imageMessage || inner.videoMessage || inner.audioMessage
      const stream = await downloadContentFromMessage(media, type)
      let buffer = Buffer.alloc(0)
      for await (const chunk of stream) buffer = Buffer.concat([buffer, chunk])
      if (!buffer.length) throw new Error('vide')
      if (type === 'video') await sock.sendMessage(chatId, { video: buffer }, { quoted: m })
      else if (type === 'audio') await sock.sendMessage(chatId, { audio: buffer }, { quoted: m })
      else await sock.sendMessage(chatId, { image: buffer }, { quoted: m })
    } catch {
      await reply('Impossible de récupérer ce média : il a déjà été ouvert, il a expiré, ou le bot n’était pas en ligne quand il a été envoyé. Envoie une nouvelle photo vue une fois (sans l’ouvrir) pendant que le bot est en ligne.')
    }
    return
  }

  // Les commandes suivantes : groupe uniquement, admins + propriétaire uniquement
  const needAdmin = async () => {
    if (!isGroup) { await reply('Cette commande fonctionne uniquement dans un groupe.'); return false }
    if (owner) return true
    if (await isGroupAdmin(chatId, sender)) return true
    await reply('Cette commande est réservée aux admins du groupe.')
    return false
  }

  // .hh — expulser la personne citée
  if (cmd === 'hh') {
    if (!await needAdmin()) return
    if (!quoted?.participant) { await reply('Réponds au message de la personne à expulser, puis écris hh'); return }
    const target = jidNormalizedUser(quoted.participant)
    if (digitsOf(target) === digitsOf(sock.user?.id)) { await reply('Je ne peux pas m’expulser moi-même.'); return }
    if (isOwnerJid(target)) { await reply('On n’expulse pas le propriétaire.'); return }
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour expulser quelqu’un.'); return }
    try {
      await sock.groupParticipantsUpdate(chatId, [target], 'remove')
      await reply(`@${digitsOf(target)} a été expulsé(e) du groupe.`)
    } catch (e) { await reply('Échec de l’expulsion : ' + (e?.message || 'erreur inconnue')) }
    return
  }

  // .hhh — fermer le groupe (seuls les admins peuvent écrire)
  if (cmd === 'hhh') {
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour le fermer.'); return }
    await sock.groupSettingUpdate(chatId, 'announcement', true)
    await reply('Groupe fermé : seuls les admins peuvent écrire.')
    return
  }

  // .lkossan 7l lbab — ouvrir le groupe
  if (cmd === 'lkossan') {
    if (args.join(' ').toLowerCase() !== '7l lbab') { await reply('Usage : lkossan 7l lbab'); return }
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour l’ouvrir.'); return }
    await sock.groupSettingUpdate(chatId, 'announcement', false)
    await reply('Groupe ouvert : tout le monde peut écrire.')
    return
  }
}

process.on('unhandledRejection', (e) => console.log('[IDOSR] unhandledRejection :', e?.message || e))
console.log('IDOSR — bot minimal, commandes : pfp viewonce hh hhh lkossan menu admin')
startSocket()
