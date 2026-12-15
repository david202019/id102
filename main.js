// IDOSR — bot WhatsApp minimal (Baileys 7)
// Commandes : pfp vi bn8 FRG OVG menu admin stp stv VC rm adm SAM SSAM w9 ndlt
// Liaison par code d'appairage uniquement (un seul téléphone).
import './config.js'
import { admAudio } from './media-adm.js'
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  fetchLatestBaileysVersion,
  DisconnectReason,
  downloadMediaMessage,
  downloadContentFromMessage,
  jidNormalizedUser,
  Browsers
} from '@whiskeysockets/baileys'
import pino from 'pino'
// qrcode-terminal n'est chargé qu'en mode QR (import dynamique plus bas),
// pour que le mode code marche sans npm install après un git pull.
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
const execFileAsync = promisify(execFile)

const SESSION = global.sessionFolder || 'id102Session'
const VO_DIR = './tmp/viewonce'
const STK_DIR = './tmp/stickers'
const MSG_DIR = './tmp/messages'
const AD_DIR = './tmp/antidelete'
const FALLBACK_WA_VERSION = [2, 3000, 1058389374]
fs.mkdirSync(VO_DIR, { recursive: true })
fs.mkdirSync(STK_DIR, { recursive: true })
fs.mkdirSync(MSG_DIR, { recursive: true })
fs.mkdirSync(AD_DIR, { recursive: true })
fs.mkdirSync(MSG_DIR, { recursive: true })

const digitsOf = (jid = '') => String(jid).split('@')[0].split(':')[0].replace(/\D/g, '')
const isOwnerJid = (jid = '') => (global.owner || []).includes(digitsOf(jid))

// Le propriétaire peut arriver en @lid : on retrouve son numéro via les
// JID alternatifs du message, le mapping LID de Baileys, ou le groupe.
async function isOwnerInChat (chatId, sender, isGroup, m) {
  const candidates = [sender, m?.key?.participantAlt, m?.key?.remoteJidAlt, m?.key?.participant, m?.key?.remoteJid].filter(Boolean)
  if (candidates.some(isOwnerJid)) return true
  try {
    const lidMapping = sock?.signalRepository?.lidMapping
    if (lidMapping?.getPNForLID) {
      for (const c of candidates.filter(c => String(c).endsWith('@lid'))) {
        const pn = await lidMapping.getPNForLID(c)
        if (pn && isOwnerJid(pn)) return true
      }
    }
  } catch {}
  if (!isGroup) return false
  try {
    const meta = await sock.groupMetadata(chatId)
    const senderDigits = candidates.map(digitsOf)
    const p = (meta.participants || []).find(x => [x.id, x.jid, x.lid, x.phoneNumber].filter(Boolean).some(id => senderDigits.includes(digitsOf(id))))
    return !!p && [p.id, p.jid, p.phoneNumber].filter(Boolean).some(isOwnerJid)
  } catch { return false }
}

const useQR = false // liaison normale par code d'appairage uniquement, sans QR
let sock = null
let pairingTries = 0
let pairingPrinted = false
let awaitingCode = false
let sessionInvalidated = false
let hadValidSession = false
const geminiLastUseBySender = new Map()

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

// Sauvegarde les médias "voir une fois" reçus, pour vi.
// WhatsApp ne livre plus le view-once aux compagnons web (Ubuntu/Chrome) :
// la session doit être appairée en identité Android (voir browser plus bas).
function unwrapViewOnce (msg) {
  if (!msg) return null
  const inner = msg.ephemeralMessage?.message || msg.deviceSentMessage?.message || msg
  return inner.viewOnceMessage?.message || inner.viewOnceMessageV2?.message || inner.viewOnceMessageV2Extension?.message || null
}

async function cacheViewOnce (m) {
  try {
    if (m.key?.isViewOnce && !m.message) {
      console.log('[IDOSR] View-once reçu sans média (fanout indisponible pour ce compagnon) : ré-appairage en identité Android nécessaire.')
      return
    }
    const inner = unwrapViewOnce(m.message)
    if (!inner) return
    const type = inner.imageMessage ? 'image' : inner.videoMessage ? 'video' : inner.audioMessage ? 'audio' : null
    if (!type) return
    const media = inner.imageMessage || inner.videoMessage || inner.audioMessage
    const buffer = await downloadMediaMessage(m, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage })
    if (!buffer?.length) return
    const id = m.key.id
    fs.writeFileSync(path.join(VO_DIR, `${id}.bin`), buffer)
    fs.writeFileSync(path.join(VO_DIR, `${id}.json`), JSON.stringify({ type, mimetype: media.mimetype || '', chatId: m.key.remoteJid, at: Date.now() }))
    const files = fs.readdirSync(VO_DIR).filter(f => f.endsWith('.bin')).sort()
    while (files.length > 50) {
      const old = files.shift()
      try { fs.unlinkSync(path.join(VO_DIR, old)); fs.unlinkSync(path.join(VO_DIR, old.replace('.bin', '.json'))) } catch {}
    }
    console.log('[IDOSR] View-once mis en cache :', type, id)
  } catch (e) {
    console.log('[IDOSR] cache viewonce :', e?.message || e)
  }
}

// Tout sticker (normal, animé, lottie, audio, éphémère...) est supprimé
// automatiquement, sans commande. Avant suppression, il est mis en cache
// pour que stp (sticker -> image) et stv (sticker -> vidéo) puissent le
// convertir après coup, puisque le sticker disparaît du groupe.
function extractSticker (msg) {
  if (!msg) return null
  const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message || msg.deviceSentMessage?.message || msg
  if (inner.stickerMessage) return inner.stickerMessage
  // Sticker audio : audioStickerMessage > message > stickerMessage (+ audioMessage intégré)
  const audioInner = inner.audioStickerMessage?.message
  if (audioInner?.stickerMessage) return audioInner.stickerMessage
  const lottieInner = inner.lottieStickerMessage?.message
  if (lottieInner?.stickerMessage) return lottieInner.stickerMessage
  return null
}

function isSticker (m) {
  const msg = m.message || {}
  const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg
  return !!(inner.stickerMessage || inner.lottieStickerMessage || inner.audioStickerMessage || inner.audioStickerPackMessage || inner.stickerPackMessage)
}

async function downloadToBuffer (mediaMsg, type) {
  const stream = await downloadContentFromMessage(mediaMsg, type)
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function cacheSticker (m) {
  try {
    const sticker = extractSticker(m.message)
    if (!sticker?.mediaKey) return
    const buffer = await downloadToBuffer(sticker, 'sticker')
    if (!buffer?.length) return
    const id = m.key.id
    fs.writeFileSync(path.join(STK_DIR, `${id}.webp`), buffer)
    let hasAudio = false
    if (sticker.audioMessage?.mediaKey) {
      try {
        const audio = await downloadToBuffer(sticker.audioMessage, 'audio')
        if (audio?.length) { fs.writeFileSync(path.join(STK_DIR, `${id}.ogg`), audio); hasAudio = true }
      } catch (e) { console.log('[IDOSR] cache audio sticker :', e?.message || e) }
    }
    const isAnimated = !!sticker.isAnimated || buffer.includes(Buffer.from('ANIM'))
    fs.writeFileSync(path.join(STK_DIR, `${id}.json`), JSON.stringify({
      chatId: m.key.remoteJid, at: Date.now(), mimetype: sticker.mimetype || 'image/webp', isAnimated, hasAudio
    }))
    const files = fs.readdirSync(STK_DIR).filter(f => f.endsWith('.webp')).sort()
    while (files.length > 50) {
      const old = files.shift()
      for (const ext of ['.webp', '.ogg', '.json']) {
        try { fs.unlinkSync(path.join(STK_DIR, old.replace('.webp', ext))) } catch {}
      }
    }
  } catch (e) { console.log('[IDOSR] cache sticker :', e?.message || e) }
}

async function deleteSticker (m) {
  if (!isSticker(m)) return false
  await cacheSticker(m)
  markBotDeleted(m.key.id)
  try {
    await sock.sendMessage(m.key.remoteJid, { delete: m.key })
    console.log('[IDOSR] Sticker supprimé automatiquement dans', m.key.remoteJid)
  } catch (e) {
    console.log('[IDOSR] Suppression sticker impossible (bot admin du groupe ?) :', e?.message || e)
  }
  return true
}

// Retrouve le sticker à convertir : celui cité, sinon le dernier reçu dans ce chat.
async function findSticker (chatId, quoted) {
  if (quoted?.stanzaId && fs.existsSync(path.join(STK_DIR, `${quoted.stanzaId}.webp`))) {
    return quoted.stanzaId
  }
  // Sticker cité encore présent (pas encore supprimé) : on le télécharge.
  const quotedSticker = extractSticker(quoted?.message)
  if (quotedSticker?.mediaKey && quoted?.stanzaId) {
    try {
      const buffer = await downloadToBuffer(quotedSticker, 'sticker')
      if (buffer?.length) {
        fs.writeFileSync(path.join(STK_DIR, `${quoted.stanzaId}.webp`), buffer)
        let hasAudio = false
        if (quotedSticker.audioMessage?.mediaKey) {
          try {
            const audio = await downloadToBuffer(quotedSticker.audioMessage, 'audio')
            if (audio?.length) { fs.writeFileSync(path.join(STK_DIR, `${quoted.stanzaId}.ogg`), audio); hasAudio = true }
          } catch {}
        }
        fs.writeFileSync(path.join(STK_DIR, `${quoted.stanzaId}.json`), JSON.stringify({
          chatId, at: Date.now(), mimetype: quotedSticker.mimetype || 'image/webp',
          isAnimated: !!quotedSticker.isAnimated || buffer.includes(Buffer.from('ANIM')), hasAudio
        }))
        return quoted.stanzaId
      }
    } catch (e) { console.log('[IDOSR] sticker cité :', e?.message || e) }
  }
  try {
    const metas = fs.readdirSync(STK_DIR).filter(f => f.endsWith('.json'))
      .map(f => ({ f, meta: JSON.parse(fs.readFileSync(path.join(STK_DIR, f), 'utf8')) }))
      .filter(x => x.meta.chatId === chatId)
      .sort((a, b) => (b.meta.at || 0) - (a.meta.at || 0))
    if (metas.length) return metas[0].f.replace('.json', '')
  } catch {}
  return null
}

// Conversion via ffmpeg (Termux : pkg install ffmpeg). Sans ffmpeg,
// stp envoie le webp tel quel en image ; stv ne peut pas convertir.
async function convertSticker (id, mode) {
  const base = path.join(STK_DIR, id)
  const meta = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
  const input = `${base}.webp`
  if (mode === 'image') {
    const out = `${base}.png`
    try {
      await execFileAsync('ffmpeg', ['-y', '-i', input, '-frames:v', '1', out])
      return { buffer: fs.readFileSync(out), kind: 'image' }
    } catch {
      return { buffer: fs.readFileSync(input), kind: 'image' }
    }
  }
  const out = `${base}.mp4`
  const scale = 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p'
  const audio = meta.hasAudio && fs.existsSync(`${base}.ogg`) ? `${base}.ogg` : null
  let args
  if (audio) {
    // Sticker avec son : image/anim en boucle + piste audio, durée = audio.
    args = ['-y', '-stream_loop', '-1', '-i', input, '-i', audio,
      '-map', '0:v', '-map', '1:a', '-vf', scale, '-c:v', 'libx264', '-c:a', 'aac',
      '-shortest', '-movflags', '+faststart', out]
  } else if (meta.isAnimated) {
    args = ['-y', '-i', input, '-vf', scale, '-c:v', 'libx264', '-an',
      '-movflags', '+faststart', out]
  } else {
    args = ['-y', '-loop', '1', '-t', '3', '-i', input, '-vf', scale,
      '-c:v', 'libx264', '-an', '-movflags', '+faststart', out]
  }
  await execFileAsync('ffmpeg', args)
  return { buffer: fs.readFileSync(out), kind: 'video' }
}

// Cache des clés de messages reçus, pour VC (effacer le chat pour tout le
// monde). Le bot ne peut effacer que les messages qu'il a vus passer
// pendant qu'il tournait ; les PDF et PPTX sont épargnés.
// Mode SAM : dans un groupe où il est actif, tout message ou sticker reçu
// est effacé pour tout le monde. SSAM l'arrête. État gardé sur disque.
const SAM_FILE = './tmp/sam.json'
let samGroups = {}
try { samGroups = JSON.parse(fs.readFileSync(SAM_FILE, 'utf8')) } catch {}
function setSam (chatId, on) {
  if (on) samGroups[chatId] = true
  else delete samGroups[chatId]
  try { fs.writeFileSync(SAM_FILE, JSON.stringify(samGroups)) } catch {}
}

// Mode ndlt (anti-suppression) : WhatsApp ne permet pas d'empêcher un
// expéditeur d'effacer son message pour tout le monde. Le bot garde donc
// une copie des messages reçus pendant que ndlt est actif, et renvoie le
// contenu dès que l'expéditeur tente de l'effacer. ndlt bascule on/off.
const NDLT_FILE = './tmp/ndlt.json'
let ndltChats = {}
try { ndltChats = JSON.parse(fs.readFileSync(NDLT_FILE, 'utf8')) } catch {}
function setNdlt (chatId, on) {
  if (on) ndltChats[chatId] = true
  else delete ndltChats[chatId]
  try { fs.writeFileSync(NDLT_FILE, JSON.stringify(ndltChats)) } catch {}
}
// Messages effacés par le bot lui-même (stickers, SAM, VC, rm) : ne pas les renvoyer.
const botDeletedIds = new Set()
function markBotDeleted (id) {
  if (!id) return
  botDeletedIds.add(id)
  if (botDeletedIds.size > 5000) botDeletedIds.delete(botDeletedIds.values().next().value)
}

async function cacheAntiDelete (m) {
  try {
    if (!ndltChats[m.key.remoteJid] || m.key.fromMe || !m.message) return
    if (m.message.protocolMessage) return
    const msg = m.message.ephemeralMessage?.message || m.message.viewOnceMessage?.message ||
      m.message.viewOnceMessageV2?.message || m.message.documentWithCaptionMessage?.message || m.message
    const id = m.key.id
    const base = path.join(AD_DIR, id)
    const meta = {
      chatId: m.key.remoteJid,
      sender: m.key.participant || m.key.remoteJid,
      at: Date.now(),
      text: msg.conversation || msg.extendedTextMessage?.text || '',
      caption: '',
      type: 'text',
      mimetype: '',
      fileName: ''
    }
    const mediaTypes = [
      ['imageMessage', 'image'], ['videoMessage', 'video'], ['audioMessage', 'audio'],
      ['stickerMessage', 'sticker'], ['documentMessage', 'document']
    ]
    const sticker = extractSticker(m.message)
    if (sticker?.mediaKey) {
      meta.type = 'sticker'
      meta.mimetype = sticker.mimetype || 'image/webp'
      fs.writeFileSync(`${base}.bin`, await downloadToBuffer(sticker, 'sticker'))
    } else {
      for (const [field, type] of mediaTypes) {
        const media = msg[field]
        if (media?.mediaKey) {
          meta.type = type
          meta.mimetype = media.mimetype || ''
          meta.caption = media.caption || ''
          meta.fileName = media.fileName || ''
          fs.writeFileSync(`${base}.bin`, await downloadToBuffer(media, type))
          break
        }
      }
    }
    if (meta.type === 'text' && !meta.text) return
    fs.writeFileSync(`${base}.json`, JSON.stringify(meta))
    const files = fs.readdirSync(AD_DIR).filter(f => f.endsWith('.json')).sort()
    while (files.length > 300) {
      const old = files.shift()
      for (const ext of ['.json', '.bin']) {
        try { fs.unlinkSync(path.join(AD_DIR, old.replace('.json', ext))) } catch {}
      }
    }
  } catch (e) { console.log('[IDOSR] cache ndlt :', e?.message || e) }
}

async function repostDeleted (chatId, deletedId) {
  try {
    if (!ndltChats[chatId] || botDeletedIds.has(deletedId)) return
    const base = path.join(AD_DIR, deletedId)
    if (!fs.existsSync(`${base}.json`)) return
    const meta = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
    if (meta.chatId !== chatId) return
    const sender = meta.sender
    const phrase = meta.repost ? 'يسحابلك غير حيت نتا ادمن راك مسحتيها؟ هانا رجعتها يلاه مسحها هههه نتا تمسح ونا نرجع تا تخرا لك 🥸' : 'مسحتيه هانا رجعتو ههه'
    const mention = `@${digitsOf(sender)} ${phrase}`
    const buffer = fs.existsSync(`${base}.bin`) ? fs.readFileSync(`${base}.bin`) : null
    let sent = null
    if (meta.type === 'text' || !buffer) {
      sent = await sock.sendMessage(chatId, { text: `${mention}\n${meta.text || meta.caption || ''}`, mentions: [sender] })
    } else if (meta.type === 'image') {
      sent = await sock.sendMessage(chatId, { image: buffer, caption: `${mention}\n${meta.caption || ''}`.trim(), mentions: [sender] })
    } else if (meta.type === 'video') {
      sent = await sock.sendMessage(chatId, { video: buffer, mimetype: meta.mimetype || 'video/mp4', caption: `${mention}\n${meta.caption || ''}`.trim(), mentions: [sender] })
    } else if (meta.type === 'audio') {
      await sock.sendMessage(chatId, { text: mention, mentions: [sender] })
      sent = await sock.sendMessage(chatId, { audio: buffer, mimetype: meta.mimetype || 'audio/ogg; codecs=opus', ptt: true })
    } else if (meta.type === 'sticker') {
      await sock.sendMessage(chatId, { text: mention, mentions: [sender] })
      sent = await sock.sendMessage(chatId, { sticker: buffer })
    } else if (meta.type === 'document') {
      sent = await sock.sendMessage(chatId, {
        document: buffer,
        mimetype: meta.mimetype || 'application/octet-stream',
        fileName: meta.fileName || 'document',
        caption: `${mention}\n${meta.caption || ''}`.trim(),
        mentions: [sender]
      })
    }
    // Le renvoi lui-même est mis en cache : si un admin l'efface aussi,
    // le bot le renvoie encore, avec la phrase des admins.
    if (sent?.key?.id) {
      const newBase = `${AD_DIR}/${sent.key.id.replace(/[^A-Za-z0-9_-]/g, '_')}`
      if (buffer) fs.writeFileSync(`${newBase}.bin`, buffer)
      fs.writeFileSync(`${newBase}.json`, JSON.stringify({ ...meta, repost: true, at: Date.now() }))
    }
    console.log('[IDOSR] ndlt : message effacé renvoyé dans', chatId)
  } catch (e) { console.log('[IDOSR] ndlt renvoi :', e?.message || e) }
}

const msgCacheFile = (chatId) => path.join(MSG_DIR, `${String(chatId).replace(/[^a-zA-Z0-9]/g, '_')}.json`)

function documentInfo (msg) {
  if (!msg) return null
  const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message ||
    msg.viewOnceMessageV2?.message || msg.documentWithCaptionMessage?.message || msg
  const doc = inner.documentMessage
  if (!doc) return null
  return { mimetype: doc.mimetype || '', fileName: doc.fileName || '' }
}

function isKeptDocument (entry) {
  const name = (entry.fileName || '').toLowerCase()
  const mime = entry.mimetype || ''
  return name.endsWith('.pdf') || name.endsWith('.pptx') ||
    mime === 'application/pdf' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}

function cacheMessageKey (m) {
  try {
    if (!m.key?.id || !m.key?.remoteJid || !m.message) return
    const file = msgCacheFile(m.key.remoteJid)
    let entries = []
    try { entries = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
    if (entries.some(e => e.id === m.key.id)) return
    const doc = documentInfo(m.message)
    entries.push({
      id: m.key.id,
      remoteJid: m.key.remoteJid,
      fromMe: !!m.key.fromMe,
      participant: m.key.participant || undefined,
      mimetype: doc?.mimetype || '',
      fileName: doc?.fileName || ''
    })
    if (entries.length > 5000) entries = entries.slice(-5000)
    fs.writeFileSync(file, JSON.stringify(entries))
  } catch (e) { console.log('[IDOSR] cache message :', e?.message || e) }
}

async function wipeChat (chatId, onlyOwn = false) {  const file = msgCacheFile(chatId)
  let entries = []
  try { entries = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
  const kept = []
  let deleted = 0
  let failed = 0
  for (const entry of entries) {
    if (isKeptDocument(entry)) { kept.push(entry); continue }
    // Bot non-admin : WhatsApp ne laisse effacer que ses propres messages.
    if (onlyOwn && !entry.fromMe) { kept.push(entry); continue }
    markBotDeleted(entry.id)
    try {
      await sock.sendMessage(chatId, {
        delete: {
          remoteJid: entry.remoteJid,
          id: entry.id,
          fromMe: entry.fromMe,
          participant: entry.participant
        }
      })
      deleted++
    } catch {
      failed++
      kept.push(entry)
    }
    await new Promise(r => setTimeout(r, 300))
  }
  fs.writeFileSync(file, JSON.stringify(kept))
  console.log(`[IDOSR] VC dans ${chatId} : ${deleted} supprimés, ${failed} échecs, ${kept.length} gardés (PDF/PPTX ou échecs)`)
  return { total: entries.length, deleted, failed, kept: kept.length }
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

function getMentioned (m) {
  return m.message?.extendedTextMessage?.contextInfo?.mentionedJid || []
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
  console.log('[IDOSR] Identité : Web (code d’appairage)')
  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    // Liaison normale : code d'appairage, identité web, sans QR.
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' })
  })
  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr) {
      if (!pairingPrinted) await requestPairingCode()
    }
    if (connection === 'open') {
      hadValidSession = true
      sessionInvalidated = false
      pairingPrinted = false
      awaitingCode = false
      console.log('[IDOSR] Connecté à WhatsApp avec succès.')
      // Après un reboot : le message « att 🔄 » devient « Done ✅ ».
      try {
        if (fs.existsSync('./tmp/reboot-pending.json')) {
          const pending = JSON.parse(fs.readFileSync('./tmp/reboot-pending.json', 'utf8'))
          fs.unlinkSync('./tmp/reboot-pending.json')
          await sock.sendMessage(pending.chatId, {
            text: 'Done ✅',
            edit: { remoteJid: pending.chatId, id: pending.id, fromMe: true }
          })
        }
      } catch (e) {
        console.log('[IDOSR] reboot done :', e.message)
      }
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

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const m of messages) {
      try {
        // Messages reçus pendant que le bot était éteint, livrés à la
        // reconnexion (type append) : on les met en cache pour VC/ndlt,
        // sans exécuter de commande ni supprimer de sticker en retard.
        if (type === 'append') {
          const proto = m.message?.protocolMessage
          if (proto && (proto.type === 0 || proto.type === 'REVOKE') && proto.key?.id) {
            await repostDeleted(m.key.remoteJid, proto.key.id)
            continue
          }
          cacheMessageKey(m)
          await cacheAntiDelete(m)
          continue
        }
        // ndlt : l'expéditeur efface son message pour tout le monde
        const proto = m.message?.protocolMessage
        if (proto && (proto.type === 0 || proto.type === 'REVOKE') && proto.key?.id) {
          await repostDeleted(m.key.remoteJid, proto.key.id)
          continue
        }
        cacheMessageKey(m)
        await cacheAntiDelete(m)
        await cacheViewOnce(m)
        if (!m.message || m.key.fromMe) continue
        // Mode SAM actif dans ce groupe : tout message/sticker est effacé
        // pour tout le monde, sauf SSAM qui arrête le mode.
        if (samGroups[m.key.remoteJid] && m.key.remoteJid?.endsWith('@g.us')) {
          const t = getText(m).trim()
          const c = (t.startsWith(global.prefix) ? t.slice(1).trim() : t).split(/\s+/)[0]?.toLowerCase()
          if (c !== 'ssam') {
            await cacheSticker(m)
            markBotDeleted(m.key.id)
            try { await sock.sendMessage(m.key.remoteJid, { delete: m.key }) } catch {}
            continue
          }
        }
        if (await deleteSticker(m)) continue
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
  const COMMANDS = ['menu', 'admin', 'pfp', 'vi', 'bn8', 'frg', 'ovg', 'stp', 'stv', 'vc', 'rm', 'adm', 'sam', 'ssam', 'w9', 'ndlt', 'sdlt', 'play', 'm3', 'ggl', 'ggl5', 'reboot']
  if (!COMMANDS.includes(cmd)) return
  const quoted = getQuoted(m)
  const reply = (t) => sock.sendMessage(chatId, { text: t }, { quoted: m })
  const owner = await isOwnerInChat(chatId, sender, isGroup, m)
  // Confirmation d'exécution : réaction 🆔 seulement sur le message de
  // la commande, sans réponse et sans expliquer ce qui a été fait.
  // VC et rm : réaction ✔️ seulement.
  const ack = async () => {
    try { await sock.sendMessage(chatId, { react: { text: '🆔', key: m.key } }) } catch {}
  }
  const reactOnly = async () => {
    try { await sock.sendMessage(chatId, { react: { text: '🆔', key: m.key } }) } catch {}
  }
  const reactCheck = async () => {
    try { await sock.sendMessage(chatId, { react: { text: '✔️', key: m.key } }) } catch {}
  }

  // .menu — tout le monde : message exact demandé
  if (cmd === 'menu') {
    await reactOnly()
    await sock.sendMessage(chatId, { text: 'سير تحوا او9' }, { quoted: m })
    return
  }

  // .admin — ouvre le menu des commandes
  if (cmd === 'admin') {
    if (!owner) { console.log('[IDOSR] admin refusé, expéditeur :', sender, m.key.participantAlt || '', m.key.remoteJidAlt || ''); await reply('dir dyalk aw9 mali 5dam 3ndk hhhh'); return }
    await reactOnly()
    await reply(`pfp
vi
bn8
FRG
OVG
stp
stv
VC
rm
adm
SAM
SSAM
w9
ndlt
sdlt
play
m3
ggl
ggl5
reboot
menu
admin`)
    return
  }

  // .pfp — photo de profil de la personne citée
  if (cmd === 'pfp') {
    if (!quoted?.participant) { await reply('Réponds au message de la personne dont tu veux la photo de profil, puis écris pfp'); return }
    try {
      const url = await sock.profilePictureUrl(quoted.participant, 'image')
      await sock.sendMessage(chatId, { image: { url } }, { quoted: m })
      await ack()
    } catch { await reply('Cette personne n’a pas de photo de profil visible.') }
    return
  }

  // vi — revoir un média "voir une fois" (répondre au message, ou dernier reçu dans ce chat)
  if (cmd === 'vi') {
    let base = quoted?.stanzaId ? path.join(VO_DIR, quoted.stanzaId) : null
    if (!base || !fs.existsSync(`${base}.bin`)) {
      // Dernier view-once mis en cache dans ce chat
      try {
        const metas = fs.readdirSync(VO_DIR).filter(f => f.endsWith('.json'))
          .map(f => ({ f, meta: JSON.parse(fs.readFileSync(path.join(VO_DIR, f), 'utf8')) }))
          .filter(x => x.meta.chatId === chatId)
          .sort((a, b) => (b.meta.at || 0) - (a.meta.at || 0))
        if (metas.length) base = path.join(VO_DIR, metas[0].f.replace('.json', ''))
      } catch {}
    }
    if (base && fs.existsSync(`${base}.bin`)) {
      const meta = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
      const buffer = fs.readFileSync(`${base}.bin`)
      if (meta.type === 'video') await sock.sendMessage(chatId, { video: buffer, mimetype: meta.mimetype || 'video/mp4' }, { quoted: m })
      else if (meta.type === 'audio') await sock.sendMessage(chatId, { audio: buffer, mimetype: meta.mimetype || 'audio/ogg', ptt: true }, { quoted: m })
      else await sock.sendMessage(chatId, { image: buffer }, { quoted: m })
      await ack()
      return
    }
    console.log('[IDOSR] vi : aucun média en cache pour', chatId, 'cité :', quoted?.stanzaId || '-')
    await reply('Impossible de récupérer ce média : le bot n’était pas en ligne quand il a été envoyé, ou la session doit être ré-appairée en identité Android. Envoie une nouvelle photo vue une fois pendant que le bot est en ligne, puis réponds avec vi.')
    return
  }

  // stp — sticker -> image ; stv — sticker (avec ou sans son) -> vidéo.
  // Le sticker cité, ou le dernier sticker reçu dans ce chat (mis en cache
  // avant sa suppression automatique).
  if (cmd === 'stp' || cmd === 'stv') {
    const id = await findSticker(chatId, quoted)
    if (!id) { await reply('Aucun sticker trouvé : envoie un sticker, puis écris ' + cmd); return }
    try {
      const { buffer, kind } = await convertSticker(id, cmd === 'stp' ? 'image' : 'video')
      if (kind === 'video') await sock.sendMessage(chatId, { video: buffer, mimetype: 'video/mp4' }, { quoted: m })
      else await sock.sendMessage(chatId, { image: buffer }, { quoted: m })
      await ack()
    } catch (e) {
      console.log('[IDOSR] conversion sticker :', e?.message || e)
      await reply('Conversion impossible : installe ffmpeg dans Termux (pkg install ffmpeg), puis réessaie.')
    }
    return
  }

  // VC — effacer tout le chat pour tout le monde, sauf les PDF et PPTX.
  // Propriétaire, ou admin du groupe. En groupe, le bot doit être admin
  // pour effacer les messages des autres ; en privé, WhatsApp ne permet
  // d'effacer pour tout le monde que ses propres messages.
  if (cmd === 'vc') {
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    // Même si ni le propriétaire ni le bot ne sont admins du groupe, VC
    // efface les messages du bot lui-même pour tout le monde.
    const onlyOwn = isGroup && !await isBotAdmin(chatId)
    await reactCheck()
    const result = await wipeChat(chatId, onlyOwn)
    if (!result.total) {
      await reply('Aucun message en cache dans ce chat : VC ne peut effacer que les messages reçus pendant que le bot tournait.')
      return
    }
    return
  }

  // rm — effacer le message cité pour tout le monde (des deux côtés).
  // Propriétaire, ou admin du groupe. En groupe, le bot doit être admin
  // pour effacer le message de quelqu'un d'autre ; en privé, WhatsApp ne
  // permet d'effacer pour tout le monde que ses propres messages.
  if (cmd === 'rm') {
    if (!quoted?.stanzaId) { await reply('Réponds au message à effacer, puis écris rm'); return }
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    const fromMe = !!quoted.participant && digitsOf(quoted.participant) === digitsOf(sock.user?.id)
    if (isGroup && !fromMe && !await isBotAdmin(chatId)) {
      await reply('Je dois être admin du groupe pour effacer le message de quelqu’un d’autre.')
      return
    }
    markBotDeleted(quoted.stanzaId)
    try {
      await sock.sendMessage(chatId, {
        delete: {
          remoteJid: chatId,
          id: quoted.stanzaId,
          fromMe,
          participant: quoted.participant || undefined
        }
      })
      // Retirer aussi du cache VC pour ne pas retenter plus tard.
      try {
        const file = msgCacheFile(chatId)
        const entries = JSON.parse(fs.readFileSync(file, 'utf8'))
        fs.writeFileSync(file, JSON.stringify(entries.filter(e => e.id !== quoted.stanzaId)))
      } catch {}
      await reactCheck()
    } catch (e) {
      console.log('[IDOSR] rm :', e?.message || e)
      await reply('Impossible d’effacer ce message pour tout le monde.')
    }
    return
  }

  // adm — promouvoir la personne taguée (@) admin du groupe, puis envoyer
  // sa photo de profil avec l'audio du propriétaire.
  if (cmd === 'adm') {
    if (!isGroup) { await reply('Cette commande fonctionne uniquement dans un groupe.'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    const targetRaw = getMentioned(m)[0] || quoted?.participant
    if (!targetRaw) { await reply('Tag la personne avec @, puis écris adm'); return }
    const target = jidNormalizedUser(targetRaw)
    if (!await isBotAdmin(chatId)) {
      await reply('Je dois être admin du groupe pour promouvoir quelqu’un.')
      return
    }
    try {
      await sock.groupParticipantsUpdate(chatId, [target], 'promote')
    } catch (e) {
      console.log('[IDOSR] adm :', e?.message || e)
      await reply('Impossible de promouvoir cette personne.')
      return
    }
    try {
      const url = await sock.profilePictureUrl(target, 'image')
      await sock.sendMessage(chatId, { image: { url }, mentions: [target] }, { quoted: m })
    } catch {}
    await sock.sendMessage(chatId, { audio: admAudio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: m })
    await ack()
    return
  }

  // SAM — activer l'effacement automatique de tout message/sticker du
  // groupe pour tout le monde. SSAM — l'arrêter.
  if (cmd === 'sam' || cmd === 'ssam') {
    if (!isGroup) { await reply('Cette commande fonctionne uniquement dans un groupe.'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    if (cmd === 'sam' && !await isBotAdmin(chatId)) {
      await reply('Je dois être admin du groupe pour effacer les messages des autres.')
      return
    }
    setSam(chatId, cmd === 'sam')
    await ack()
    return
  }

  // w9 — taguer tout le groupe en caché : le message ne montre aucun @,
  // mais tous les membres reçoivent la mention.
  if (cmd === 'w9') {
    if (!isGroup) { await reply('Cette commande fonctionne uniquement dans un groupe.'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    try {
      const meta = await sock.groupMetadata(chatId)
      const mentions = (meta.participants || []).map(p => p.id).filter(Boolean)
      await reactOnly()
      await sock.sendMessage(chatId, { text: '🆔1️⃣0️⃣2️⃣', mentions }, { quoted: m })
    } catch (e) {
      console.log('[IDOSR] w9 :', e?.message || e)
      await reply('Impossible de taguer le groupe.')
    }
    return
  }

  // play <lien> — télécharger la vidéo ou l'image du lien et l'envoyer
  // dans le chat. Utilise yt-dlp (à installer une fois dans Termux :
  // pkg install -y yt-dlp ffmpeg), avec repli en téléchargement direct
  // pour les liens directs vers une image ou une vidéo.
  if (cmd === 'play') {
    let url = text.trim().split(/\s+/)[1]
    if (!url || !/^https?:\/\//i.test(url)) {
      await reply('Utilisation : play <lien>')
      return
    }
    // Les liens de partage Instagram (/share/...) sont résolus vers le lien
    // direct du reel/post : yt-dlp et gallery-dl y arrivent mieux.
    if (/instagram\.com\/share\//i.test(url)) {
      try {
        const res = await fetch(url, { redirect: 'follow' })
        if (res.url && /instagram\.com\/(reel|p|tv)\//i.test(res.url)) {
          url = res.url.split('?')[0]
        }
      } catch {}
    }
    // Cookies optionnels, uniquement sur le téléphone : si un fichier
    // cookies.txt existe dans le dossier du bot, il est passé à yt-dlp et
    // gallery-dl (Instagram bloque souvent les téléchargements anonymes).
    // Il ne doit jamais être partagé ni mis sur GitHub (.gitignore).
    const cookies = fs.existsSync('./cookies.txt') ? './cookies.txt' : null
    const outBase = `${STK_DIR}/play-${Date.now()}`
    const outName = path.basename(outBase)
    let file = null
    try {
      await execFileAsync('yt-dlp', [
        '--no-playlist', '--max-filesize', '50M',
        // YouTube exige un runtime JavaScript ; Node est déjà dans Termux.
        '--js-runtimes', 'node',
        ...(cookies ? ['--cookies', cookies] : []),
        // H.264 + AAC uniquement : WhatsApp ne lit pas l'AV1/VP9 de
        // YouTube (vidéo grise, son seulement).
        '-f', 'bv*[height<=720][vcodec^=avc1]+ba[acodec^=mp4a]/b[height<=720][vcodec^=avc1]/bv*[height<=720]+ba/b[height<=720]/b',
        '-S', 'vcodec:h264,acodec:aac',
        '--merge-output-format', 'mp4',
        '-o', `${outBase}.%(ext)s`, url
      ], { timeout: 180000 })
      // Uniquement le fichier de CE téléchargement, jamais un ancien
      // fichier play-* resté dans le dossier, ni un .part incomplet.
      file = fs.readdirSync(STK_DIR)
        .filter(f => f.startsWith(`${outName}.`) && !/\.(part|ytdl|temp)$/i.test(f))
        .map(f => `${STK_DIR}/${f}`)
        .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0] || null
    } catch (e) {
      console.log('[IDOSR] yt-dlp :', e.message)
    }
    if (!file) {
      // Repli gallery-dl : images et galeries (Instagram, X, Pinterest...)
      try {
        const dir = `${outBase}-dir`
        await execFileAsync('gallery-dl', [
          '-d', dir, '--range', '1',
          ...(cookies ? ['--cookies', cookies] : []),
          url
        ], { timeout: 120000 })
        const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
          e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`])
        file = walk(dir).filter(f => !/\.(part|temp)$/i.test(f))[0] || null
      } catch (e) {
        console.log('[IDOSR] gallery-dl :', e.message)
      }
    }
    if (!file) {
      try {
        const res = await fetch(url)
        const type = res.headers.get('content-type') || ''
        if (res.ok && (type.startsWith('image/') || type.startsWith('video/'))) {
          const ext = type.startsWith('image/') ? 'jpg' : 'mp4'
          file = `${outBase}.${ext}`
          fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
        }
      } catch {}
    }
    if (!file || !fs.existsSync(file)) {
      if (/instagram\.com/i.test(url) && !cookies) {
        await reply("Instagram bloque ce téléchargement sans connexion. Mettez un fichier cookies.txt (exporté depuis votre navigateur connecté à Instagram) dans le dossier du bot sur le téléphone, puis réessayez. Ne partagez jamais ce fichier.")
      } else {
        await reply("Impossible de télécharger ce lien. Vérifiez que yt-dlp est installé : pkg install -y yt-dlp ffmpeg")
      }
      return
    }
    try {
      // WhatsApp lit le mp4 : un webm/mkv/mov téléchargé est remuxé en mp4.
      if (/\.(webm|mkv|mov)$/i.test(file)) {
        const mp4 = `${outBase}.mp4`
        try {
          await execFileAsync('ffmpeg', ['-y', '-i', file, '-c', 'copy', mp4], { timeout: 120000 })
          if (fs.existsSync(mp4) && fs.statSync(mp4).size > 0) {
            try { fs.unlinkSync(file) } catch {}
            file = mp4
          }
        } catch (e) {
          console.log('[IDOSR] play remux :', e.message)
        }
      }
      const buffer = fs.readFileSync(file)
      if (/\.(jpe?g|png|webp)$/i.test(file)) {
        await sock.sendMessage(chatId, { image: buffer })
      } else {
        await sock.sendMessage(chatId, { video: buffer, mimetype: 'video/mp4' })
      }
      await ack()
    } catch (e) {
      console.log('[IDOSR] play envoi :', e.message)
      await reply("Le fichier est téléchargé mais l'envoi a échoué (trop gros ?).")
    } finally {
      try { fs.unlinkSync(file) } catch {}
      try { fs.rmSync(`${outBase}-dir`, { recursive: true, force: true }) } catch {}
      for (const f of fs.readdirSync(STK_DIR).filter(f => f.startsWith(`${outName}.`))) {
        try { fs.unlinkSync(`${STK_DIR}/${f}`) } catch {}
      }
    }
    return
  }

  // m3 <lien> — télécharger la musique d'un lien Spotify, YouTube Music
  // ou YouTube et l'envoyer en audio. Spotify est protégé (DRM) : le bot
  // lit le titre du morceau puis le récupère sur YouTube via yt-dlp.
  if (cmd === 'm3') {
    const url = text.trim().split(/\s+/)[1]
    if (!url || !/^https?:\/\//i.test(url)) {
      await reply('Utilisation : m3 <lien>')
      return
    }
    let target = url
    if (/(open\.spotify\.com|spotify\.link)/i.test(url)) {
      // Les liens courts spotify.link sont résolus vers le lien direct.
      let spUrl = url
      try {
        const r = await fetch(url, { redirect: 'follow' })
        if (r.url) spUrl = r.url
      } catch {}
      const m = spUrl.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/i)
      if (!m || m[1].toLowerCase() !== 'track') {
        await reply("Envoie un lien Spotify d'un morceau (track), pas un album ou une playlist.")
        return
      }
      // oEmbed Spotify ne donne que le titre, sans l'artiste : la recherche
      // YouTube peut ramener un autre morceau du même nom. La page embed
      // du morceau donne titre + artistes, on cherche avec les deux.
      let query = ''
      try {
        const res = await fetch(`https://open.spotify.com/embed/track/${m[2]}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' }
        })
        const html = await res.text()
        const jm = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
        if (jm) {
          const data = JSON.parse(jm[1])
          const entity = data?.props?.pageProps?.state?.data?.entity
            || data?.props?.pageProps?.data?.entity
            || data?.props?.pageProps?.entity
          const title = entity?.name || entity?.title || ''
          let artists = ''
          if (Array.isArray(entity?.artists)) {
            artists = entity.artists.map(a => a?.name).filter(Boolean).join(', ')
          }
          if (!artists && typeof entity?.subtitle === 'string') artists = entity.subtitle
          if (title) query = artists ? `${artists} - ${title}` : title
        }
      } catch {}
      if (!query) {
        try {
          const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(spUrl)}`)
          const data = await res.json()
          if (data?.title) query = data.title
        } catch {}
      }
      if (!query) {
        await reply("Impossible de lire ce lien Spotify.")
        return
      }
      target = `ytsearch1:${query} audio`
    }
    const cookies = fs.existsSync('./cookies.txt') ? './cookies.txt' : null
    const outBase = `${STK_DIR}/m3-${Date.now()}`
    const outName = path.basename(outBase)
    let file = null
    try {
      await execFileAsync('yt-dlp', [
        '--no-playlist', '--max-filesize', '50M',
        '--js-runtimes', 'node',
        ...(cookies ? ['--cookies', cookies] : []),
        // 128K suffit pour WhatsApp et reste léger en données mobiles.
        '-x', '--audio-format', 'm4a', '--audio-quality', '128K',
        '-o', `${outBase}.%(ext)s`, target
      ], { timeout: 180000 })
      file = fs.readdirSync(STK_DIR)
        .filter(f => f.startsWith(`${outName}.`) && !/\.(part|ytdl|temp)$/i.test(f))
        .map(f => `${STK_DIR}/${f}`)
        .sort((a, b) => (b.endsWith('.m4a') - a.endsWith('.m4a'))
          || fs.statSync(b).size - fs.statSync(a).size)[0] || null
    } catch (e) {
      console.log('[IDOSR] m3 yt-dlp :', e.message)
    }
    if (!file || !fs.existsSync(file)) {
      await reply("Impossible de télécharger cette musique. Vérifiez le lien.")
      return
    }
    try {
      await sock.sendMessage(chatId, { audio: fs.readFileSync(file), mimetype: 'audio/mp4', ptt: false })
      await ack()
    } catch (e) {
      console.log('[IDOSR] m3 envoi :', e.message)
      await reply("La musique est téléchargée mais l'envoi a échoué.")
    } finally {
      try {
        for (const f of fs.readdirSync(STK_DIR).filter(f => f.startsWith(`${outName}.`))) {
          try { fs.unlinkSync(`${STK_DIR}/${f}`) } catch {}
        }
      } catch {}
    }
    return
  }

  // ggl <recherche> — résultats détaillés ; ggl5 <recherche> — résumé
  // court, les étapes/points seulement. Recherche DuckDuckGo, sans clé.
  if (cmd === 'ggl' || cmd === 'ggl5') {
    const query = text.trim().split(/\s+/).slice(1).join(' ').slice(0, 300)
    if (!query) {
      await reply(`Utilisation : ${cmd} <recherche>`)
      return
    }
    let results = []
    const clean = s => (s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ').trim()
    const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36', 'Accept-Language': 'ar,fr,en;q=0.9' }
    // 1) Brave Search : résultats web pertinents, toutes les langues.
    try {
      const res = await fetch(`https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`, { headers: UA })
      const html = await res.text()
      const blocks = [...html.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*class="[^"]*svelte[^"]*"[^>]*>(.*?)<\/a>/gs)]
      const titles = [...html.matchAll(/<div[^>]+class="[^"]*title[^"]*"[^>]*>(.*?)<\/div>/gs)]
      const snippets = [...html.matchAll(/<div[^>]+class="[^"]*snippet[^"]*"[^>]*>(.*?)<\/div>/gs)]
      const seen = new Set()
      for (let i = 0; i < titles.length && results.length < 5; i++) {
        const title = clean(titles[i][1])
        const link = blocks.find(b => clean(b[2]).includes(title.slice(0, 20)))?.[1] || ''
        if (!title || seen.has(title)) continue
        seen.add(title)
        results.push({ title, link, snippet: clean(snippets[i]?.[1] || '') })
      }
    } catch (e) {
      console.log('[IDOSR] ggl brave :', e.message)
    }
    // 2) Mojeek si Brave ne donne rien.
    if (!results.length) {
      try {
        const res = await fetch(`https://www.mojeek.com/search?q=${encodeURIComponent(query)}`, { headers: UA })
        const html = await res.text()
        results = [...html.matchAll(/<h2><a[^>]+href="([^"]+)"[^>]*>(.*?)<\/a><\/h2>\s*<p class="s">(.*?)<\/p>/gs)]
          .slice(0, 5)
          .map(m => ({ title: clean(m[2]), link: m[1], snippet: clean(m[3]) }))
          .filter(r => r.title)
      } catch (e) {
        console.log('[IDOSR] ggl mojeek :', e.message)
      }
    }
    // 3) Bing RSS en dernier recours.
    if (!results.length) {
      try {
        const res = await fetch(`https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}`, { headers: UA })
        const xml = await res.text()
        results = [...xml.matchAll(/<item>(.*?)<\/item>/gs)].slice(0, 5).map(m => ({
          title: clean(m[1].match(/<title>(.*?)<\/title>/s)?.[1]),
          link: clean(m[1].match(/<link>(.*?)<\/link>/s)?.[1]),
          snippet: clean(m[1].match(/<description>(.*?)<\/description>/s)?.[1])
        })).filter(r => r.title && r.link)
      } catch (e) {
        console.log('[IDOSR] ggl bing :', e.message)
      }
    }
    // 2) DuckDuckGo HTML si Bing ne donne rien.
    if (!results.length) {
      try {
        const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=wt-wt`, { headers: UA })
        const html = await res.text()
        const links = [...html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)<\/a>/gs)]
        const snippets = [...html.matchAll(/<a[^>]+class="result__snippet"[^>]*>(.*?)<\/a>/gs)]
        results = links.slice(0, 5).map((m, i) => {
          let link = m[1]
          const uddg = link.match(/uddg=([^&]+)/)
          if (uddg) link = decodeURIComponent(uddg[1])
          return { title: clean(m[2]), link, snippet: clean(snippets[i]?.[1] || '') }
        }).filter(r => r.title)
      } catch (e) {
        console.log('[IDOSR] ggl ddg :', e.message)
      }
    }
    if (!results.length) {
      await reply("Aucun résultat pour cette recherche.")
      return
    }
    // Gemini gratuit : il résume les résultats web ci-dessus, sans l'outil
    // Google Search (payant/billing sur les modèles Gemini 3+). La clé reste
    // dans gemini-key.txt sur le téléphone, jamais sur GitHub. Cooldown par
    // personne pour que le groupe ne vide pas le quota gratuit d'un coup.
    const geminiKey = fs.existsSync('./gemini-key.txt') ? fs.readFileSync('./gemini-key.txt', 'utf8').trim() : ''
    const lastGeminiUse = geminiLastUseBySender.get(sender) || 0
    if (geminiKey && Date.now() - lastGeminiUse >= 15000) {
      geminiLastUseBySender.set(sender, Date.now())
      try {
        const sources = results.map((r, i) => `[${i + 1}] ${r.title}\n${r.snippet}\n${r.link}`).join('\n\n')
        const prompt = cmd === 'ggl5'
          ? `Réponds dans la même langue et le même dialecte que la question, uniquement avec les étapes ou points essentiels, numérotés, sans explication. Utilise seulement les sources ci-dessous et cite-les comme [1], [2]. Si elles ne suffisent pas, dis-le en une phrase.\n\nQuestion : ${query}\n\nSources :\n${sources}`
          : `Réponds en détail, étape par étape avec l'explication de chaque étape, dans la même langue et le même dialecte que la question. Utilise seulement les sources ci-dessous et cite-les comme [1], [2]. Si elles ne suffisent pas, dis-le clairement au lieu d'inventer.\n\nQuestion : ${query}\n\nSources :\n${sources}`
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: cmd === 'ggl5' ? 500 : 1200 }
          })
        })
        const data = await res.json()
        const answer = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim()
        if (answer) {
          const links = cmd === 'ggl' ? `\n\nSources :\n${results.map((r, i) => `[${i + 1}] ${r.link}`).join('\n')}` : ''
          await reply(answer + links)
          await ack()
          return
        }
        console.log('[IDOSR] ggl gemini :', JSON.stringify(data?.error || data).slice(0, 200))
      } catch (e) {
        console.log('[IDOSR] ggl gemini :', e.message)
      }
    }
    if (cmd === 'ggl5') {
      await reply(results.map((r, i) => `${i + 1}. ${r.title}`).join('\n'))
    } else {
      await reply(results.map((r, i) => `${i + 1}. *${r.title}*\n${r.snippet}\n${r.link}`).join('\n\n'))
    }
    await ack()
    return
  }

  // reboot — propriétaire uniquement : git pull (mise à jour) puis
  // redémarrage du bot. Le lanceur index.js relance main.js tout seul.
  if (cmd === 'reboot') {
    if (!owner) {
      await reply('Cette commande est réservée au propriétaire.')
      return
    }
    const notice = await sock.sendMessage(chatId, { text: 'att 🔄' })
    if (notice?.key?.id) {
      fs.writeFileSync('./tmp/reboot-pending.json', JSON.stringify({ chatId, id: notice.key.id }))
    }
    try {
      const { stdout } = await execFileAsync('git', ['pull'], { timeout: 60000 })
      console.log('[IDOSR] reboot git pull :', stdout.trim())
    } catch (e) {
      console.log('[IDOSR] reboot git pull :', e.message)
    }
    setTimeout(() => process.exit(1), 1000)
    return
  }

  // ndlt — activer l'anti-suppression dans ce chat ; sdlt — l'arrêter.
  // Tout message, photo ou sticker effacé est renvoyé par le bot.
  if (cmd === 'ndlt' || cmd === 'sdlt') {
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await reply('Cette commande est réservée au propriétaire et aux admins du groupe.')
      return
    }
    setNdlt(chatId, cmd === 'ndlt')
    await ack()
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

  // bn8 — expulser la personne citée
  if (cmd === 'bn8') {
    if (!await needAdmin()) return
    if (!quoted?.participant) { await reply('Réponds au message de la personne à expulser, puis écris bn8'); return }
    const target = jidNormalizedUser(quoted.participant)
    if (digitsOf(target) === digitsOf(sock.user?.id)) { await reply('Je ne peux pas m’expulser moi-même.'); return }
    if (isOwnerJid(target)) { await reply('On n’expulse pas le propriétaire.'); return }
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour expulser quelqu’un.'); return }
    try {
      await sock.groupParticipantsUpdate(chatId, [target], 'remove')
      await ack()
    } catch (e) { await reply('Échec de l’expulsion : ' + (e?.message || 'erreur inconnue')) }
    return
  }

  // FRG — fermer le groupe (seuls les admins peuvent écrire)
  if (cmd === 'frg') {
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour le fermer.'); return }
    await sock.groupSettingUpdate(chatId, 'announcement')
    await ack()
    return
  }

  // OVG — ouvrir le groupe
  if (cmd === 'ovg') {
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await reply('Je dois être admin du groupe pour l’ouvrir.'); return }
    await sock.groupSettingUpdate(chatId, 'not_announcement')
    await ack()
    return
  }
}

process.on('unhandledRejection', (e) => console.log('[IDOSR] unhandledRejection :', e?.message || e))
console.log('IDOSR — bot minimal, commandes : pfp vi bn8 FRG OVG stp stv VC rm adm SAM SSAM w9 ndlt sdlt play m3 ggl ggl5 reboot menu admin')

// Premier lancement : demander les numéros dans Termux et les garder
// uniquement sur le téléphone (local.json, jamais publié sur GitHub).
async function ensureLocalConfig () {
  if (global.botNumberCode && global.owner?.length) return
  const { createInterface } = await import('readline')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const lines = rl[Symbol.asyncIterator]()
  const ask = async (q) => { process.stdout.write(q); const { value } = await lines.next(); return value || '' }
  console.log('Configuration locale (les numéros restent sur ce téléphone, ils ne sont pas publiés) :')
  if (!global.botNumberCode) {
    global.botNumberCode = (await ask('Numéro du bot, format international sans + (ex. 2126...) : ')).replace(/\D/g, '')
  }
  if (!global.owner?.length) {
    const owners = await ask('Numéro(s) du propriétaire, séparés par une virgule : ')
    global.owner = owners.split(',').map(s => s.replace(/\D/g, '')).filter(Boolean)
  }
  rl.close()
  fs.writeFileSync('./local.json', JSON.stringify({ owner: global.owner, botNumberCode: global.botNumberCode }, null, 2))
  console.log('Enregistré dans local.json (local uniquement).')
}

await ensureLocalConfig()
startSocket()
