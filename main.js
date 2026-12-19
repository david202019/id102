// IDOSR — bot WhatsApp minimal (Baileys 7)
// Commandes : menu admin mfhmtx psps pfp kick close open img vid wipe del
// delmine promote lock unlock tagall antidelete antideleteoff play music reboot stop add
// Liaison par code d'appairage uniquement (un seul téléphone).
import './config.js'
import { admAudio } from './media-adm.js'
import { ensureTool } from './tools.js'
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  fetchLatestBaileysVersion,
  DisconnectReason,
  downloadMediaMessage,
  downloadContentFromMessage,
  prepareWAMessageMedia,
  generateWAMessageFromContent,
  jidNormalizedUser,
  Browsers
} from '@whiskeysockets/baileys'
import pino from 'pino'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import crypto from 'crypto'
const execFileAsync = promisify(execFile)

const SESSION = process.env.SESSION_DIR || global.sessionFolder || 'id102Session'
const STK_DIR = './tmp/stickers'
const MSG_DIR = './tmp/messages'
const AD_DIR = './tmp/antidelete'
const FALLBACK_WA_VERSION = [2, 3000, 1058389374]
// Wispbyte : /tmp est un tmpfs minuscule, l'upload Baileys y échouait en
// ENOSPC. Tout le temporaire part sur le disque du projet (./tmp/local).
const LOCAL_TMP = path.resolve('./tmp/local')
try { fs.rmSync('./tmp/pyi', { recursive: true, force: true }) } catch {}
fs.mkdirSync(LOCAL_TMP, { recursive: true })
process.env.TMPDIR = LOCAL_TMP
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

// Liaison web par code d'appairage uniquement, sans QR.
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

// Tout sticker (normal, animé, lottie, audio, éphémère...) est supprimé
// automatiquement, sans commande. Avant suppression, il est mis en cache
// pour que img (sticker -> image) et vid (sticker -> vidéo) puissent le
// convertir après coup, puisque le sticker disparaît du groupe.
function extractSticker (msg) {
  if (!msg) return null
  const inner = msg.ephemeralMessage?.message || msg.deviceSentMessage?.message || msg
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
  const inner = msg.ephemeralMessage?.message || msg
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
// img envoie le webp tel quel en image ; vid ne peut pas convertir.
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

// vts — vidéo -> sticker avec son (audioStickerMessage). Le sticker est
// un WebP animé 512x512 et le son un Ogg Opus séparé, liés dans le même
// message ; l'EXIF du WebP porte le sha256 du son (tag 0x5741), comme
// les stickers créés par WhatsApp. Durée plafonnée à 20 secondes.
const VTS_MAX_SECONDS = 20
const VTS_MAX_BYTES = 950 * 1024

function addSoundStickerExif (webp, audio) {
  const meta = JSON.stringify({
    'sticker-pack-id': 'idosr-vts',
    'sticker-pack-name': 'IDOSR',
    'sticker-pack-publisher': 's7_osly',
    emojis: ['🔊'],
    'sound-sha256': crypto.createHash('sha256').update(audio).digest('base64')
  })
  const json = Buffer.from(meta, 'utf8')
  // TIFF big-endian minimal : un tag 0x5741 ("WA") pointant sur le JSON.
  const header = Buffer.alloc(8 + 2 + 12 + 4)
  header.write('MM', 0, 'ascii')
  header.writeUInt16BE(42, 2)
  header.writeUInt32BE(8, 4) // offset du premier IFD
  header.writeUInt16BE(1, 8) // un seul tag
  header.writeUInt16BE(0x5741, 10)
  header.writeUInt16BE(7, 12) // type UNDEFINED
  header.writeUInt32BE(json.length, 14)
  header.writeUInt32BE(header.length, 18) // offset des données
  header.writeUInt32BE(0, 22) // pas d'IFD suivant
  const exifData = Buffer.concat([header, json])
  const chunk = Buffer.alloc(8 + exifData.length + (exifData.length % 2))
  chunk.write('EXIF', 0, 'ascii')
  chunk.writeUInt32LE(exifData.length, 4)
  exifData.copy(chunk, 8)
  const out = Buffer.concat([webp, chunk])
  // Drapeau EXIF dans l'en-tête VP8X (premier chunk d'un WebP animé).
  const vp8x = out.indexOf(Buffer.from('VP8X'))
  if (vp8x >= 0 && vp8x + 12 < out.length) out[vp8x + 8] |= 0x08
  out.writeUInt32LE(out.length - 8, 4) // taille RIFF
  return out
}

async function convertVideoToSoundSticker (videoBuffer) {
  const id = 'vts-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
  const input = path.join(STK_DIR, id + '.mp4')
  const audioPath = path.join(STK_DIR, id + '.ogg')
  fs.writeFileSync(input, videoBuffer)
  try {
    let duration = VTS_MAX_SECONDS
    let hasAudio = true
    try {
      const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', input])
      const probe = JSON.parse(stdout)
      duration = Math.min(parseFloat(probe.format?.duration) || VTS_MAX_SECONDS, VTS_MAX_SECONDS)
      hasAudio = (probe.streams || []).some(s => s.codec_type === 'audio')
    } catch {}
    if (!hasAudio) { const e = new Error('no-audio'); e.code = 'NO_AUDIO'; throw e }
    const seconds = Math.max(1, Math.ceil(duration))
    await execFileAsync('ffmpeg', ['-y', '-i', input, '-t', String(duration), '-vn', '-map', '0:a:0',
      '-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1', '-f', 'ogg', audioPath])
    const audio = fs.readFileSync(audioPath)
    // Animation : on baisse fps/qualité jusqu'à tenir sous la limite.
    let sticker = null
    for (const [fps, quality] of [[15, 60], [12, 50], [10, 40], [8, 30], [6, 25], [5, 20]]) {
      const out = path.join(STK_DIR, id + '.webp')
      await execFileAsync('ffmpeg', ['-y', '-i', input, '-t', String(duration), '-an',
        '-vf', `fps=${fps},scale=512:512:force_original_aspect_ratio=increase,crop=512:512`,
        '-c:v', 'libwebp_anim', '-loop', '0', '-q:v', String(quality), '-f', 'webp', out])
      sticker = fs.readFileSync(out)
      if (sticker.length <= VTS_MAX_BYTES) break
    }
    if (!sticker?.length) throw new Error('webp vide')
    // Forme d'onde (64 valeurs) pour l'affichage du son.
    let waveform = Buffer.alloc(64)
    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', audioPath, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
        { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 })
      const samples = Math.floor(stdout.length / 2)
      for (let i = 0; i < 64; i++) {
        let peak = 0
        const from = Math.floor(samples * i / 64)
        const to = Math.max(from + 1, Math.floor(samples * (i + 1) / 64))
        for (let j = from; j < to && j < samples; j++) peak = Math.max(peak, Math.abs(stdout.readInt16LE(j * 2)))
        waveform[i] = Math.min(100, Math.round(peak / 32768 * 100))
      }
    } catch {}
    return { sticker: addSoundStickerExif(sticker, audio), audio, seconds, waveform }
  } finally {
    for (const ext of ['.mp4', '.ogg', '.webp']) {
      try { fs.unlinkSync(path.join(STK_DIR, id + ext)) } catch {}
    }
  }
}

async function sendSoundSticker (chatId, sound, quotedMsg) {
  const upload = { upload: sock.waUploadToServer }
  const { audioMessage } = await prepareWAMessageMedia(
    { audio: sound.audio, mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: sound.seconds }, upload)
  const { stickerMessage } = await prepareWAMessageMedia(
    { sticker: sound.sticker, isAnimated: true, width: 512, height: 512 }, upload)
  const content = {
    audioStickerMessage: {
      message: { stickerMessage: { ...stickerMessage, audioMessage: { ...audioMessage, waveform: sound.waveform } } }
    }
  }
  const msg = generateWAMessageFromContent(chatId, content, { userJid: sock.user.id, quoted: quotedMsg })
  await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id })
  return msg
}

// Cache des clés de messages reçus, pour wipe (effacer le chat pour tout le
// monde). Le bot ne peut effacer que les messages qu'il a vus passer
// pendant qu'il tournait ; les PDF et PPTX sont épargnés.
// Mode lock : dans un groupe où il est actif, tout message ou sticker reçu
// est effacé pour tout le monde. unlock l'arrête. État gardé sur disque.
const SAM_FILE = './tmp/sam.json'
let samGroups = {}
try { samGroups = JSON.parse(fs.readFileSync(SAM_FILE, 'utf8')) } catch {}
function setSam (chatId, on) {
  if (on) samGroups[chatId] = true
  else delete samGroups[chatId]
  try { fs.writeFileSync(SAM_FILE, JSON.stringify(samGroups)) } catch {}
}

// Mode antidelete (anti-suppression) : WhatsApp ne permet pas d'empêcher un
// expéditeur d'effacer son message pour tout le monde. Le bot garde donc
// une copie des messages reçus pendant que antidelete est actif, et renvoie le
// contenu dès que l'expéditeur tente de l'effacer. antidelete/antideleteoff.
const NDLT_FILE = './tmp/ndlt.json'
let ndltChats = {}
try { ndltChats = JSON.parse(fs.readFileSync(NDLT_FILE, 'utf8')) } catch {}
function setNdlt (chatId, on) {
  if (on) ndltChats[chatId] = true
  else delete ndltChats[chatId]
  try { fs.writeFileSync(NDLT_FILE, JSON.stringify(ndltChats)) } catch {}
}
// Messages effacés par le bot lui-même (stickers, lock, wipe, del) : ne pas les renvoyer.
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
    const msg = m.message.ephemeralMessage?.message || m.message.documentWithCaptionMessage?.message || m.message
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
  } catch (e) { console.log('[IDOSR] cache antidelete :', e?.message || e) }
}

async function repostDeleted (chatId, deletedId) {
  try {
    if (!ndltChats[chatId] || botDeletedIds.has(deletedId)) return
    const base = path.join(AD_DIR, deletedId)
    if (!fs.existsSync(`${base}.json`)) return
    const meta = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'))
    if (meta.chatId !== chatId) return
    const sender = meta.sender
    const phrase = meta.repost ? 'ys7ablik ghir 7it nta admin rak msa7tiha? hana rja3tha yalah msa7ha hhhh nta tmsa7 w ana nrja3 ta tkhra lik' : 'msa7tih hana rja3to hhh'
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
    console.log('[IDOSR] antidelete : message effacé renvoyé dans', chatId)
  } catch (e) { console.log('[IDOSR] antidelete renvoi :', e?.message || e) }
}

const msgCacheFile = (chatId) => path.join(MSG_DIR, `${String(chatId).replace(/[^a-zA-Z0-9]/g, '_')}.json`)

function documentInfo (msg) {
  if (!msg) return null
  const inner = msg.ephemeralMessage?.message || msg.documentWithCaptionMessage?.message || msg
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
  console.log(`[IDOSR] wipe dans ${chatId} : ${deleted} supprimés, ${failed} échecs, ${kept.length} gardés (PDF/PPTX ou échecs)`)
  return { total: entries.length, deleted, failed, kept: kept.length }
}

function unwrapMessage (msg) {
  let cur = msg || {}
  for (let i = 0; i < 5; i++) {
    const inner = cur.ephemeralMessage?.message || cur.deviceSentMessage?.message ||
      cur.viewOnceMessage?.message || cur.viewOnceMessageV2?.message ||
      cur.viewOnceMessageV2Extension?.message || cur.documentWithCaptionMessage?.message
    if (!inner) break
    cur = inner
  }
  return cur
}

function textOfMessage (msg) {
  const inner = unwrapMessage(msg)
  return inner.conversation || inner.extendedTextMessage?.text ||
    inner.imageMessage?.caption || inner.videoMessage?.caption ||
    inner.documentMessage?.caption || ''
}

function getText (m) {
  return textOfMessage(m.message)
}

function getQuoted (m) {
  const msg = unwrapMessage(m.message)
  const holder = msg.extendedTextMessage || msg.imageMessage || msg.videoMessage ||
    msg.documentMessage || msg.audioMessage || msg.stickerMessage || {}
  const ctx = holder.contextInfo
  if (!ctx?.quotedMessage) return null
  return {
    message: ctx.quotedMessage,
    text: textOfMessage(ctx.quotedMessage),
    stanzaId: ctx.stanzaId,
    participant: ctx.participant,
    // Certaines formes LID mettent l'auteur ailleurs : on garde tout.
    participantAlt: ctx.participantAlt || ctx.remoteJidAlt || null,
    mentionedJid: ctx.mentionedJid || []
  }
}

function getMentioned (m) {
  return unwrapMessage(m.message).extendedTextMessage?.contextInfo?.mentionedJid || []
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
  console.log(`[IDOSR] Session : ${SESSION}`)
  sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    browser: Browsers.ubuntu('Chrome'),
    logger: pino({ level: 'silent' })
  })
  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr && !pairingPrinted) await requestPairingCode()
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
            text: 'salina ✅',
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
      if (awaitingCode) pairingPrinted = false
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
        // reconnexion (type append) : on les met en cache pour wipe/antidelete,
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
        // antidelete : l'expéditeur efface son message pour tout le monde
        const proto = m.message?.protocolMessage
        if (proto && (proto.type === 0 || proto.type === 'REVOKE') && proto.key?.id) {
          await repostDeleted(m.key.remoteJid, proto.key.id)
          continue
        }
        if (!m.message || m.key.fromMe) continue
        if (await blockPrivateStranger(m)) continue
        cacheMessageKey(m)
        await cacheAntiDelete(m)
        // Mode lock actif dans ce groupe : tout message/sticker est effacé
        // pour tout le monde, sauf unlock qui arrête le mode.
        if (samGroups[m.key.remoteJid] && m.key.remoteJid?.endsWith('@g.us')) {
          const t = getText(m).trim()
          const c = (t.startsWith(global.prefix) ? t.slice(1).trim() : t).split(/\s+/)[0]?.toLowerCase()
          if (c !== 'unlock') {
            const isCmd = COMMANDS.includes(c)
            if (isCmd) { try { await sock.sendMessage(m.key.remoteJid, { react: { text: '🔄', key: m.key } }) } catch {} }
            await cacheSticker(m)
            markBotDeleted(m.key.id)
            try { await sock.sendMessage(m.key.remoteJid, { delete: m.key }) } catch {}
            if (isCmd) { try { await sock.sendMessage(m.key.remoteJid, { react: { text: '❌', key: m.key } }) } catch {} }
            continue
          }
        }
        if (await deleteSticker(m)) continue
        if (await handlePspsFollowUp(m)) continue
        await handleCommand(m)
      } catch (e) { console.log('[IDOSR] message :', e?.message || e) }
    }
  })
}

const COMMANDS = ['menu', 'admin', 'mfhmtx', 'psps', 'profile', 'insta', 'pfp', 'kick', 'close', 'open', 'img', 'vid', 'vts', 'wipe', 'del', 'delmine', 'promote', 'lock', 'unlock', 'tagall', 'antidelete', 'antideleteoff', 'play', 'music', 'reboot', 'stop', 'add']
const MENU_TEXT = `- menu: Command list
- admin: Owner's orders
- pfp: Don't try it
- kick: Don't try it
- close: lock the group
- open: Open the group
- img: sticker to image
- vid: sticker to video
- vts: video to sound sticker
- wipe: Delete group messages
- del: Delete message
- delmine: Delete bot messages
- lock: Message lock
- unlock: Open messages
- antidelete: Delete ban
- antideleteoff: Stop deletion
- play: Video download
- music: Music download
- mfhmtx: Explain commands
- psps: Ask bot`
const HELP_TEXT = `- menu: kaywrik lista dyal lcommandes
- admin: kaywri lcommandes dyal lowner
- mfhmtx: kaychra7 lik kol commande dyalach
- psps: kteb psps w soalek, w lbot yjawbek b bzaf dyal API kaytbdlou (Groq, Gemini, OpenRouter, Mistral, Cerebras); jawb 3la jawab dyalo bach tkamal lhadra bla ma t3awd psps; tsawra b caption psps, wla jawb 3la tsawra b soalek, w lbot yqra chno fiha w yjawbek
- pfp: jawb 3la message dyal chi wa7d, w lbot ysift tsawrat profil dyalo
- kick: jawb 3la message dyal chi wa7d, w lbot ykhrajo men lgroupe
- close: kayssad lgroupe, ghir ladmine li yqadro yktbo
- open: kay7al lgroupe, kolchi yqdar ykteb
- img: kay7awel sticker l tsawra
- vid: kay7awel sticker l video
- vts: sift video b caption vts wla jawb 3la video b vts, w lbot y7awlo l sticker b sawt (tal 20 tanya)
- wipe: kaymsa7 messages dyal lgroupe l kolchi, ghir pdf w pptx li kaybqaw
- del: jawb 3la message, w lbot ymsa7o l kolchi
- delmine: kaymsa7 ghir messages dyal lbot
- promote: tagi chi wa7d, w lbot ytal3o admin
- lock: ay message tsift f lgroupe kaytmsa7 direct
- unlock: kay7bas lock, w messages kaybqaw
- tagall: kaytagi kolchi f lgroupe bla ma ybanou smiyathom, w kayjawb b lol
- antidelete: ila chi wa7d msa7 message l kolchi, lbot kayrja3o
- antideleteoff: kay7bas antidelete
- play: 7at lien, w lbot yjib lik video wla tsawra dyalo
- music: 7at lien, w lbot yjib lik lmosi9a dyalo b sawt
- reboot: lbot kaydir mise a jour w kayt3awd ytchaghal, ghir lowner
- stop: kayssad lgroupe w kaykhraj kolchi ghir lowner w lbot, ghir lowner
- add: kayzid a3da2 l lgroupe, numero wa7d f kol satr
- profile: ghir lowner f prive, kteb profile w numero b code dyal lblad, w lbot yjib tsawrat profil WhatsApp w statut ila kanou baynin
- insta: ghir lowner f prive, kteb insta w lien wla username dyal compte Instagram, w lbot yjib tsawrat profil dyalo`
const ADMIN_TEXT = `- promote: Admin UP
- reboot: Update and restart
- tagall: Don't try it
- stop: Don't try it
- promote: Admin UP
- add: Add members`


// psps — conversation avec le bot, reponse courte en darija latine via plusieurs API IA en rotation.
// "psps <question>" demarre ; repondre (citer) a la reponse du bot continue
// la conversation avec le contexte, sans reecrire psps. Le bot cite chaque
// question. Les cles restent locales (groq-key.txt, gemini-key.txt,
// openrouter-key.txt, mistral-key.txt, cerebras-key.txt ou variables
// d'environnement, ignores par Git), jamais dans le code.
const GROQ_COOLDOWN_MS = 1000
const groqLastBySender = new Map()
let groqBusy = false

// Contexte des conversations psps, par id du message de reponse du bot.
// Garde sur disque (tmp/, ignore par Git) pour survivre a un reboot.
const PSPS_FILE = './tmp/psps.json'
let pspsThreads = {}
try { pspsThreads = JSON.parse(fs.readFileSync(PSPS_FILE, 'utf8')) } catch {}
function savePspsThread (chatId, sentId, history) {
  if (!chatId || !sentId) return
  pspsThreads[`${chatId}:${sentId}`] = { chatId, at: Date.now(), history: history.slice(-12) }
  const keys = Object.keys(pspsThreads)
  if (keys.length > 200) {
    keys.sort((a, b) => (pspsThreads[a].at || 0) - (pspsThreads[b].at || 0))
    for (const k of keys.slice(0, keys.length - 200)) delete pspsThreads[k]
  }
  try { fs.writeFileSync(PSPS_FILE, JSON.stringify(pspsThreads)) } catch {}
}
function getPspsThread (chatId, quotedId) {
  if (!quotedId) return null
  if (chatId && pspsThreads[`${chatId}:${quotedId}`]) return pspsThreads[`${chatId}:${quotedId}`]
  // Le chatId peut arriver sous une autre forme (LID vs numero) : on
  // retrouve le fil par le seul id du message cite.
  const suffix = `:${quotedId}`
  const key = Object.keys(pspsThreads).find(k => k.endsWith(suffix))
  return key ? pspsThreads[key] : null
}

// Le message cite vient-il du bot ? On compare toutes les formes d'id :
// numero, LID, device suffix (2127...:12@s.whatsapp.net).
function isBotParticipant (participant) {
  if (!participant) return false
  const digits = digitsOf(participant)
  if (!digits) return false
  const mine = [sock?.user?.id, sock?.user?.lid, sock?.user?.jid, global.botNumberCode]
    .filter(Boolean).map(digitsOf)
  return mine.includes(digits)
}

// Nom affiche dans le profil WhatsApp du bot (ex. "delta 4") : c'est
// cette identite que psps doit utiliser, jamais celle du modele IA.
// Baileys expose le contact du compte connecte dans sock.user ; selon
// la liaison, le nom arrive dans notify, name, verifiedName ou username.
function botProfileName () {
  const user = sock?.user || {}
  for (const raw of [user.notify, user.name, user.verifiedName, user.username]) {
    const name = String(raw || '').replace(/[\r\n"«»`]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
    // '~' est le nom temporaire pose par Baileys pendant l'appairage.
    if (name && name !== '~' && !/^chat\s*gpt$/i.test(name)) return name
  }
  return 'IDOSR'
}

function isIdentityQuestion (q) {
  const t = String(q || '').toLowerCase()
  return /(chkoun|chkon|chkun|شكون).{0,15}(nta|nti|نتا|نتي|أنت|انت)/.test(t) ||
    /(nta|nti|نتا|نتي).{0,10}(chkoun|chkon|chkun|شكون)/.test(t) ||
    /(chno|chnou|شنو|ما).{0,10}(smiytek|smitek|سميتك|اسمك)/.test(t) ||
    /من أنت|من انت|qui es[- ]tu|ton nom|your name|who are you/.test(t)
}
// Question d'identite : reponse selon qui demande. L'owner entend
// "ana delta 5 machi delta 4", les autres "nta sou9k?" en rigolant.
function identityAnswer (q, owner) {
  const arabic = /[\u0600-\u06FF]/.test(String(q || ''))
  if (owner) return arabic ? 'انا delta 5 ماشي delta 4' : 'ana delta 5 machi delta 4'
  return arabic ? 'نتا سوقك؟' : 'nta sou9k?'
}

// Le nom du profil ne doit jamais apparaitre dans les reponses
// (l'identite est repondue localement ci-dessous, sans le nom). Les modeles ont tendance a signer
// chaque reponse ("Delta v1.19.1. ...") et a imiter les anciens
// messages du contexte : on retire donc ces prefixes/signatures de
// la reponse ET de l'historique envoye, sinon le defaut se repete.
function escapeRegExp (value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
function cleanPspsAnswer (text, profileName = botProfileName()) {
  let answer = String(text || '').trim()
  const namePattern = escapeRegExp(profileName).replace(/ /g, '\\s+')
  const names = `(?:${namePattern}|delta\\s*4|delta(?!\\s*5\\b)|idosr|chat\\s*gpt|gemini|mistral|groq|openrouter|cerebras)`
  const version = `(?:\\s*(?:version\\s*)?v?\\d+(?:\\.\\d+){1,3})?`
  // Prefixe/signature en debut de reponse, repete si besoin :
  // "Delta v1.19.1. ...", "ana delta 4 : ...", "v1.19.1 - ..."
  const prefix = new RegExp(
    `^[\\s*_>#-]*(?:(?:ana|je suis|i am|i'm)\\s+)?${names}${version}\\s*(?:[.:：\\-–—|]+\\s*|\\n\\s*)`,
    'i'
  )
  const versionPrefix = /^[\s*_>#-]*(?:version\s*)?v\d+(?:\.\d+){1,3}\s*(?:[.:：\-–—|]+\s*|\n\s*)/i
  for (let i = 0; i < 5; i++) {
    const cleaned = answer.replace(prefix, '').replace(versionPrefix, '').trim()
    if (cleaned === answer) break
    answer = cleaned
  }
  // Presentation de soi au milieu d'une phrase : on la retire au lieu
  // de la remplacer par le nom du profil (ancien comportement).
  answer = answer
    .replace(/\bdiha\s+f\s*krk\b[.!؟?\s]*/gi, '')
    .replace(/ديها\s*فكرك[.!؟?\s]*/g, '')
    .replace(new RegExp(`\\b(?:ana|je suis|i am|i'm)\\s+${names}${version}\\s*[,.:;-]?\\s*`, 'gi'), '')
    .replace(new RegExp(`\\bsmiyti\\s+(?:hiya\\s+)?${names}${version}\\s*[,.:;-]?\\s*`, 'gi'), '')
    .replace(/^[\s,.:;-]+/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  // Signature en fin de reponse : "jawab. - Delta v1.19.1"
  answer = answer
    .replace(new RegExp(`\\s*(?:[\\-–—|]\\s*|\\n\\s*)(?:ana\\s+)?${names}${version}[.!\\s]*$`, 'i'), '')
    .replace(new RegExp(`\\s+${names}\\s*(?:version\\s*)?v\\d+(?:\\.\\d+){1,3}[.!\\s]*$`, 'i'), '')
    .replace(new RegExp(`([.!?])\\s+(?:${namePattern}|delta\\s*4)${version}[.!\\s]*$`, 'i'), '$1')
    .trim()
  // Une reponse reduite au seul nom/version ("Delta v1.19.1.") est
  // vide : l'appelant la traitera comme reponse vide et essaiera le
  // fournisseur suivant au lieu de l'envoyer telle quelle.
  if (new RegExp(`^${names}${version}[.!\\s]*$`, 'i').test(answer)) return ''
  return answer
}

// Fournisseurs IA de psps : rotation a chaque question pour varier les
// reponses, repli automatique sur le suivant si erreur/429/vide.
// Toutes les cles restent locales (fichier ignore par Git ou variable
// d'environnement), jamais dans le code. Un fournisseur sans cle est
// simplement ignore ; un seul suffit pour que psps marche.
const AI_PROVIDERS = [
  { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1/chat/completions', model: 'openai/gpt-oss-20b', env: 'GROQ_API_KEY', file: './groq-key.txt', extra: { reasoning_effort: 'low' } },
  { id: 'gemini', label: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', env: 'GEMINI_API_KEY', file: './gemini-key.txt', extra: {} },
  { id: 'openrouter', label: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', model: process.env.OPENROUTER_MODEL || 'openrouter/free', env: 'OPENROUTER_API_KEY', file: './openrouter-key.txt', extra: {} },
  { id: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1/chat/completions', model: process.env.MISTRAL_MODEL || 'mistral-small-latest', env: 'MISTRAL_API_KEY', file: './mistral-key.txt', extra: {} },
  { id: 'cerebras', label: 'Cerebras', url: 'https://api.cerebras.ai/v1/chat/completions', model: process.env.CEREBRAS_MODEL || 'gpt-oss-120b', env: 'CEREBRAS_API_KEY', file: './cerebras-key.txt', extra: {} }
]
let aiRotation = 0
function providerKey (provider) {
  const envKey = (process.env[provider.env] || '').trim()
  if (envKey) return envKey
  try {
    return fs.readFileSync(provider.file, 'utf8').split(/\r?\n/).map(x => x.trim()).find(Boolean) || ''
  } catch { return '' }
}
function availableProviders () {
  return AI_PROVIDERS.map(p => ({ ...p, key: providerKey(p) })).filter(p => p.key)
}

function isTimeQuestion (q) {
  const t = String(q || '').toLowerCase()
  return /(ch7al|c7al|sh7al|شحال).{0,12}(sa3a|sa3at|ساعة|الوقت|lwaqt|waqt)/.test(t) ||
    /(sa3a|ساعة|الوقت|lwaqt).{0,12}(daba|دابا|الآن|الان)/.test(t) ||
    /quelle heure|what time|tarikh|التاريخ|شنو النهار|chno nhar/.test(t)
}

function localTimeAnswer () {
  const nowText = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Casablanca', dateStyle: 'full', timeStyle: 'short'
  }).format(new Date())
  return `daba ${nowText} f lMaghrib`
}


// psps vision : tsawra b caption "psps ...", wla jawb (citer) 3la
// tsawra b soal, w lbot yqra lktaba w lmo7tawa dyalha w yjawb b
// darija latine. Gemini vision lowel, Groq vision (Llama 4 Scout) f
// repli ila Gemini ma kaynach wla ta7et. Tsawra katnzel b Baileys w
// kattsift base64 data URL, b limite dyal l7ajm bach ma tkonch kbira
// 3la lAPI wla 3la lhost.
const PSPS_IMAGE_MAX_BYTES = 8 * 1024 * 1024
const PSPS_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
const PSPS_DEFAULT_IMAGE_QUESTION = 'chno kayn f had tsawra? qra lktaba li fiha w jawb 3la lmo7tawa dyalha'

function imageMediaOf (msg) {
  const inner = unwrapMessage(msg)
  const media = inner.imageMessage
  if (media && (media.mediaKey || media.url || media.directPath)) return media
  // Document image (tsawra mrsla k fichier) : nafs lmo3alaja.
  const doc = inner.documentMessage
  if (doc && String(doc.mimetype || '').startsWith('image/') && (doc.mediaKey || doc.url || doc.directPath)) return doc
  return null
}

function fileLengthNumber (value) {
  if (value == null) return 0
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value) || 0
  if (typeof value.toNumber === 'function') { try { return value.toNumber() } catch { return 0 } }
  if (typeof value.low === 'number') return (value.high || 0) * 4294967296 + (value.low >>> 0)
  return Number(value) || 0
}

// Tsawra dyal lmessage nafsso lowla, sinon tsawra li mjawb 3liha.
function extractPspsImage (m, quoted = getQuoted(m)) {
  const own = imageMediaOf(m?.message)
  if (own) return { media: own, messageObj: m, fromQuoted: false }
  const quotedMedia = quoted ? imageMediaOf(quoted.message) : null
  if (quotedMedia) {
    return {
      media: quotedMedia,
      fromQuoted: true,
      messageObj: {
        key: {
          remoteJid: m.key.remoteJid,
          id: quoted.stanzaId,
          fromMe: isBotParticipant(quoted.participant) || isBotParticipant(quoted.participantAlt),
          participant: quoted.participant || undefined
        },
        message: quoted.message
      }
    }
  }
  return null
}

async function downloadPspsImage (source, downloadImpl = null) {
  if (!source?.media) { const e = new Error('no-image'); e.code = 'IMAGE_DOWNLOAD'; throw e }
  const declared = fileLengthNumber(source.media.fileLength)
  if (declared > PSPS_IMAGE_MAX_BYTES) { const e = new Error('image-too-large'); e.code = 'IMAGE_TOO_LARGE'; throw e }
  let buffer
  let mimetype = String(source.media.mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase()
  try {
    if (downloadImpl) {
      const got = await downloadImpl(source)
      buffer = Buffer.isBuffer(got) ? got : got?.buffer
      if (got?.mimetype) mimetype = String(got.mimetype).split(';')[0].trim().toLowerCase()
    } else {
      try {
        buffer = await downloadMediaMessage(source.messageObj, 'buffer', {}, {
          logger: pino({ level: 'silent' }),
          reuploadRequest: sock?.updateMediaMessage
        })
      } catch {
        buffer = await downloadToBuffer(source.media, 'image')
      }
    }
  } catch (e) {
    if (e?.code === 'IMAGE_TOO_LARGE') throw e
    console.log('[IDOSR] psps vision telechargement :', e?.message || e)
    const err = new Error('image-download'); err.code = 'IMAGE_DOWNLOAD'; throw err
  }
  if (!buffer?.length) { const e = new Error('image-empty'); e.code = 'IMAGE_DOWNLOAD'; throw e }
  if (buffer.length > PSPS_IMAGE_MAX_BYTES) { const e = new Error('image-too-large'); e.code = 'IMAGE_TOO_LARGE'; throw e }
  if (!PSPS_IMAGE_MIMES.includes(mimetype)) mimetype = 'image/jpeg'
  return { buffer, mimetype, dataUrl: `data:${mimetype};base64,${buffer.toString('base64')}` }
}

async function askGroq (question, sender = '', fetchImpl = globalThis.fetch, history = [], image = null, opts = {}) {
  const q = String(question || '').trim().slice(0, 1000) || (image ? PSPS_DEFAULT_IMAGE_QUESTION : '')
  if (!q) { const e = new Error('no-question'); e.code = 'NO_QUESTION'; throw e }
  if (!image) {
    // La question de l'heure se repond localement : pas d'appel IA,
    // donc jamais de "ma 3reftch" ni d'erreur reseau pour ca.
    if (isTimeQuestion(q)) return localTimeAnswer()
    if (isIdentityQuestion(q)) return identityAnswer(q, opts.owner ?? isOwnerJid(sender))
  }
  const providers = availableProviders()
  let ordered
  if (image) {
    // Vision : Gemini lowel, Groq vision f repli. Les autres
    // fournisseurs texte ma kaychoufouch tsawra, ma kaytsiftouch liha.
    const gemini = providers.find(p => p.id === 'gemini')
    const groq = providers.find(p => p.id === 'groq')
    ordered = [
      gemini && { ...gemini, model: process.env.GEMINI_VISION_MODEL || gemini.model, extra: {} },
      groq && { ...groq, model: process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct', extra: {} }
    ].filter(Boolean)
    if (!ordered.length) { const e = new Error('no-vision-key'); e.code = 'NO_VISION_KEY'; throw e }
  } else {
    if (!providers.length) { const e = new Error('no-key'); e.code = 'NO_KEY'; throw e }
    // Rotation : chaque question commence par le fournisseur suivant,
    // puis essaie les autres en repli si erreur/429/reponse vide.
    const start = aiRotation % providers.length
    aiRotation = (aiRotation + 1) % 1000000
    ordered = providers.map((_, i) => providers[(start + i) % providers.length])
  }
  const senderKey = digitsOf(sender) || String(sender || 'unknown')
  // Rythme psps : on attend un peu au lieu de refuser (cooldown/busy),
  // sinon la question "3lach?" tombe elle aussi en erreur.
  for (let i = 0; i < 40 && groqBusy; i++) await new Promise(r => setTimeout(r, 250))
  const waitMs = GROQ_COOLDOWN_MS - (Date.now() - (groqLastBySender.get(senderKey) || 0))
  if (waitMs > 0) await new Promise(r => setTimeout(r, Math.min(waitMs, GROQ_COOLDOWN_MS)))
  groqLastBySender.set(senderKey, Date.now())
  groqBusy = true
  const profileName = botProfileName()
  // L'historique est nettoye avant envoi : les anciens messages signes
  // "Delta v1.19.1." apprenaient au modele a recommencer a chaque fois.
  const past = (Array.isArray(history) ? history : [])
    .filter(h => (h?.role === 'user' || h?.role === 'assistant') && String(h.content || '').trim())
    .slice(-12)
    .map(h => ({
      role: h.role,
      content: (h.role === 'assistant'
        ? cleanPspsAnswer(String(h.content).trim().slice(0, 1000), profileName)
        : String(h.content).trim().slice(0, 1000))
    }))
    .filter(h => h.content)
  const nowText = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Casablanca', dateStyle: 'full', timeStyle: 'short'
  }).format(new Date())
  const system = `Nta bot WhatsApp dyal mosa3ada f had lgroup. Jawb dima jawab manti9i w mofid 3la soal. Ton dyalek ytbadel m3a lhadra : ila lhadra fiha dahk wla tflya, jawb b dahk w khfif ; ila soal ma39oul wla jiddi, jawb b jiddiya w wadah, bla dahk zayd. ${(opts.owner ?? isOwnerJid(sender)) ? 'Li kaysoalek daba howa lowner dyalek : ila soalek chkoun nta wla chno smiytek, gol lih ana delta 5 machi delta 4, w kamal lhadra 3adi.' : 'Ila soalek chi wa7d chkoun nta wla chno smiytek, jawbo b dahk : nta sou9k? w safi, bla ma tgol smiytek.'} Bla ma tsigni jawabek w bla numero version. Ma tgol abadan ana ChatGPT wla ay smiya dyal modele. Ila messages li fato fihom smiya, version wla "diha f krk", ma t3awdhomch abadan. Jawb ghir b darija latine (horof latiniya, bla horof arabiya), jawab qasir w wadah, 3la qad soal. Kamal lhadra b contexte dyal messages li fato. Ma tktebch markdown twil. Lwaqt daba f lMaghrib: ${nowText}. ` +
    'Ila soalek chi wa7d 3lach golti chi haja wla 3lach ma jawbtich, fasar lih sabab b wadah, w ma t3awdch nafs ljoumla li golti qbal. ' +
    'Ma tgolch ghir "ma 3reftch" : ila ma 3reftich b sah, gol chno naqsek w a3ti ahsan jawab momkin.' +
    (image ? ' Kayna tsawra m3a soal : choufha mzyan, qra ay ktaba fiha, w jawb 3la soal 3la 7sab chno bayn fiha b sah. Ila lktaba ma baynach mzyan, golha b wadah w ma tkhtara3ch.' : '')
  let lastError = null
  try {
    for (const provider of ordered) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 30000)
      try {
        const res = await fetchImpl(provider.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.key}` },
          signal: controller.signal,
          body: JSON.stringify({
            model: provider.model,
            temperature: 0.7,
            max_tokens: 800,
            ...provider.extra,
            messages: [
              { role: 'system', content: system },
              ...past,
              image
                ? { role: 'user', content: [{ type: 'text', text: q }, { type: 'image_url', image_url: { url: image.dataUrl } }] }
                : { role: 'user', content: q }
            ]
          })
        })
        if (!res?.ok) {
          let detail = ''
          try { detail = String(await res.text()).slice(0, 200) } catch {}
          console.log(`[IDOSR] psps ${provider.label} status=${res?.status} ${detail}`)
          const e = new Error(provider.id + '-' + (res?.status || 'error'))
          e.code = res?.status === 429 ? 'COOLDOWN' : 'AI_ERROR'
          e.status = res?.status
          e.provider = provider.label
          throw e
        }
        const data = await res.json()
        const rawContent = data?.choices?.[0]?.message?.content
        const textContent = Array.isArray(rawContent)
          ? rawContent.map(part => part?.text || '').join('')
          : String(rawContent || '')
        const answer = cleanPspsAnswer(textContent.trim().slice(0, 1200), profileName)
        if (!answer) {
          console.log(`[IDOSR] psps ${provider.label} reponse vide finish=${data?.choices?.[0]?.finish_reason || '?'}`)
          const e = new Error('empty'); e.code = 'AI_ERROR'; e.provider = provider.label; throw e
        }
        console.log(`[IDOSR] psps reponse via ${provider.label} (${provider.model})`)
        return answer
      } catch (e) {
        lastError = e
        if (e?.name === 'AbortError') { lastError = new Error('timeout'); lastError.code = 'AI_ERROR'; lastError.provider = provider.label }
        console.log(`[IDOSR] psps echec ${provider.label} :`, lastError?.message || lastError)
      } finally {
        clearTimeout(timer)
      }
    }
    throw lastError || new Error('ai-error')
  } finally {
    groqBusy = false
  }
}

function groqErrorText (e) {
  if (e?.code === 'NO_KEY') return 'psps ma khdamach daba: khass lowner y7at cle wa7da 3la l9al f groq-key.txt wla gemini-key.txt wla openrouter-key.txt 3la lhost dyal lbot'
  if (e?.status === 429) return 'ma qdrtch njawb daba, lAPI gal tsna chwiya (erreur 429, bzaf dyal las2ila); 3awd jarreb chwiya men ba3d'
  if (e?.code === 'COOLDOWN') return 'tsna chwiya w 3awd solni, ma tktarch las2ila f marra wa7da'
  if (e?.code === 'NO_QUESTION') return 'kteb soalek: psps chno bghiti ta3raf?'
  if (e?.code === 'NO_VISION_KEY') return 'psps vision ma khdamach daba: khass lowner y7at cle Gemini wla Groq 3la lhost dyal lbot bach nqdar nchouf tsawra'
  if (e?.code === 'IMAGE_TOO_LARGE') return 'had tsawra kbira bzaf 3liya, sift tsawra sghar men 8 MB w 3awd jarreb'
  if (e?.code === 'IMAGE_DOWNLOAD') return 'ma qdrtch nzel had tsawra daba, 3awd sift-ha w jarreb men ba3d'
  if (e?.status) return `ma qdrtch njawb daba, lAPI rja3 b erreur ${e.status}; 3awd jarreb chwiya men ba3d`
  return 'ma qdrtch njawb daba, lconnexion m3a lAPI ma kamlatx; 3awd jarreb chwiya men ba3d'
}

// Repondre (citer) a une reponse psps du bot continue la conversation :
// pas besoin de reecrire psps, le contexte suit, et le bot cite la
// question. Les autres commandes citees (del, pfp...) restent des commandes.
async function handlePspsFollowUp (m, deps = {}) {
  const chatId = m.key.remoteJid
  if (!chatId || m.key.fromMe) return false
  const quoted = getQuoted(m)
  if (!quoted) return false
  const text = getText(m).trim()
  const clean = text.startsWith(global.prefix) ? text.slice(1).trim() : text
  const [rawFirst, ...rest] = clean.split(/\s+/)
  const first = (rawFirst || '').toLowerCase()
  if (COMMANDS.includes(first) && first !== 'psps') return false
  let thread = getPspsThread(chatId, quoted.stanzaId)
  const imageSource = extractPspsImage(m, quoted)
  if (!thread) {
    // Repli : citer n'importe quel message texte du bot continue la
    // conversation, meme si le fil n'est pas retrouve (reboot, tmp
    // perdu, stanzaId different). Le texte cite devient le contexte,
    // donc "3lach golti hadchi?" s'explique au lieu de se repeter.
    const fromBot = isBotParticipant(quoted.participant) || isBotParticipant(quoted.participantAlt)
    if (fromBot && quoted.text?.trim()) {
      thread = { history: [{ role: 'assistant', content: quoted.text.trim().slice(0, 1000) }] }
    } else if (imageSource?.fromQuoted && clean) {
      // Jawb 3la tsawra b "psps soal" wla ghir b soal : vision.
      thread = { history: [] }
    } else {
      return false
    }
  }
  const question = (first === 'psps' ? rest.join(' ') : clean).trim()
  if (!question && !imageSource) return false
  const sender = chatId.endsWith('@g.us') ? (m.key.participant || '') : chatId
  const react = async (t) => { try { await sock.sendMessage(chatId, { react: { text: t, key: m.key } }) } catch {} }
  await react('🔄')
  let failed = false
  const historyQuestion = imageSource ? `[tsawra] ${question || PSPS_DEFAULT_IMAGE_QUESTION}` : question
  try {
    const image = imageSource ? await downloadPspsImage(imageSource, deps.downloadImageImpl || null) : null
    const answer = await askGroq(question, sender, deps.fetchImpl || globalThis.fetch, thread.history || [], image, { owner: await isOwnerInChat(chatId, sender, chatId.endsWith('@g.us'), m) })
    const sent = await sock.sendMessage(chatId, { text: answer }, { quoted: m })
    savePspsThread(chatId, sent?.key?.id, [
      ...(thread.history || []),
      { role: 'user', content: historyQuestion },
      { role: 'assistant', content: answer }
    ])
  } catch (e) {
    failed = true
    const errText = groqErrorText(e)
    const sent = await sock.sendMessage(chatId, { text: errText }, { quoted: m })
    // Le message d'erreur fait partie du fil : citer ce message et
    // demander "3lach?" doit continuer, pas rester sans reponse.
    savePspsThread(chatId, sent?.key?.id, [
      ...(thread.history || []),
      { role: 'user', content: historyQuestion },
      { role: 'assistant', content: errText }
    ])
  } finally {
    await react(failed ? '❌' : '✅')
  }
  return true
}

// Private chat: ghir lowner li yqdar yahdar m3a lbot. Ay wa7d akhor
// kayt7dar direct, bla jawab.
async function blockPrivateStranger (m) {
  const chatId = m.key.remoteJid || ''
  if (chatId.endsWith('@g.us') || m.key.fromMe) return false
  if (!chatId.endsWith('@s.whatsapp.net') && !chatId.endsWith('@lid')) return true
  if (await isOwnerInChat(chatId, chatId, false, m)) return false
  try { await sock.updateBlockStatus(chatId, 'block') } catch (e) { console.log('[IDOSR] block prive :', e?.message || e) }
  return true
}


// profile / insta — commandes privees du proprietaire uniquement.
function parseInstaUsername (input = '') {
  let v = String(input).trim()
  const m = v.match(/instagram\.com\/([^/?#\s]+)/i)
  if (m) v = decodeURIComponent(m[1])
  v = v.replace(/^@/, '').replace(/\/$/, '')
  if (['p','reel','reels','tv','stories','explore','accounts'].includes(v.toLowerCase())) return ''
  return /^[A-Za-z0-9._]{1,30}$/.test(v) ? v : ''
}
function instaCookieHeader () {
  try {
    if (!fs.existsSync('./cookies.txt')) return null
    const pairs = []
    for (let line of fs.readFileSync('./cookies.txt', 'utf8').split(/\r?\n/)) {
      // HttpOnly cookies (sessionid) are written "#HttpOnly_.instagram.com ..."
      if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length)
      else if (!line || line.startsWith('#')) continue
      const p = line.split('\t')
      if (p.length >= 7 && /instagram\.com$/i.test(p[0].replace(/^\./, ''))) pairs.push(p[5] + '=' + p[6])
    }
    return pairs.length ? pairs.join('; ') : null
  } catch { return null }
}
// Les URLs CDN Instagram portent la taille dans stp=dst-jpg_s150x150.
// On essaie s1080x1080 et sans stp, et on garde la version la plus
// lourde en octets : un 200 ne garantit pas une image plus grande,
// le CDN peut renvoyer la petite version quand meme.
async function upgradeInstaPic (url, fetchImpl = globalThis.fetch) {
  const candidates = [...new Set([
    String(url).replace(/s(150|240|320)x\1/g, 's1080x1080'),
    String(url).replace(/([?&])stp=[^&]*&?/, '$1').replace(/[?&]$/, ''),
    url
  ])]
  let best = url, bestSize = -1
  for (const candidate of candidates) {
    try {
      const res = await fetchImpl(candidate, { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.instagram.com/' } })
      if (!res?.ok) continue
      const size = (await res.arrayBuffer()).byteLength
      if (size > bestSize) { best = candidate; bestSize = size }
    } catch {}
  }
  console.log('[IDOSR] insta pic upgrade :', bestSize, 'octets')
  return best
}
async function fetchInstaProfilePic (username, fetchImpl = globalThis.fetch) {
  const cookie = instaCookieHeader()
  const csrf = cookie?.match(/csrftoken=([^;]+)/)?.[1]
  const base = {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'x-ig-app-id': '936619743392459',
    'x-asbd-id': '129477',
    'x-ig-www-claim': '0',
    'x-requested-with': 'XMLHttpRequest',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    referer: `https://www.instagram.com/${username}/`,
    'accept-language': 'fr-FR,fr;q=0.9,en;q=0.8',
    ...(cookie ? { cookie } : {}),
    ...(csrf ? { 'x-csrftoken': csrf } : {})
  }
  const errors = []
  const apiUrls = [
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`
  ]
  for (const url of apiUrls) {
    try {
      const res = await fetchImpl(url, { headers: { ...base, accept: 'application/json' } })
      if (!res?.ok) { errors.push('api ' + res?.status); continue }
      const j = await res.json()
      const u = j?.data?.user
      const pic = u?.profile_pic_url_hd || u?.profile_pic_url
      // Verifier que la reponse concerne bien le compte demande, sinon
      // on risque de renvoyer la photo du compte connecte (cookies).
      if (pic && String(u?.username || '').toLowerCase() === username.toLowerCase()) { console.log('[IDOSR] insta @' + username + ' ok via api'); return pic }
      errors.push(pic ? 'api wrong user @' + (u?.username || '?') : 'api no pic')
    } catch (e) { errors.push('api ' + e.message) }
  }
  // Recherche Instagram : web_profile_info renvoie parfois 404 pour un
  // compte qui existe (prive ou filtre), topsearch le retrouve quand meme.
  try {
    const res = await fetchImpl(`https://www.instagram.com/web/search/topsearch/?query=${encodeURIComponent(username)}`, { headers: { ...base, accept: 'application/json' } })
    if (res?.ok) {
      const j = await res.json()
      const hit = (j?.users || []).map(x => x?.user).find(u => String(u?.username || '').toLowerCase() === username.toLowerCase())
      if (hit) {
        // La photo de topsearch est petite (150x150, floue). Avec l'id
        // du compte, users/<id>/info/ donne la version HD.
        const id = hit.pk || hit.id
        if (id) {
          // Pas d'user-agent mobile avec une session web : Instagram
          // peut declencher un checkpoint de securite sur le compte.
          const attempts = [
            [`https://i.instagram.com/api/v1/users/${id}/info/`, base],
            [`https://www.instagram.com/api/v1/users/${id}/info/`, base]
          ]
          for (const [infoUrl, headers] of attempts) {
            try {
              const r = await fetchImpl(infoUrl, { headers: { ...headers, accept: 'application/json' } })
              if (!r?.ok) { errors.push('info ' + r?.status); continue }
              const u = (await r.json())?.user
              const hd = u?.hd_profile_pic_url_info?.url || u?.profile_pic_url_hd
              if (hd && String(u?.username || '').toLowerCase() === username.toLowerCase()) { console.log('[IDOSR] insta @' + username + ' ok via info hd'); return hd }
              errors.push('info no hd')
            } catch (e) { errors.push('info ' + e.message) }
          }
        }
        const pic = hit.profile_pic_url_hd || hit.profile_pic_url
        if (pic) { console.log('[IDOSR] insta @' + username + ' ok via search, erreurs avant :', errors.join(', ') || 'aucune'); return await upgradeInstaPic(pic, fetchImpl) }
      }
      errors.push('search no match')
    } else errors.push('search ' + res?.status)
  } catch (e) { errors.push('search ' + e.message) }
  // Page profil : og:image = photo de profil (visible meme compte prive),
  // mais Instagram redirige souvent les anonymes vers /accounts/login/.
  try {
    const res = await fetchImpl(`https://www.instagram.com/${encodeURIComponent(username)}/`, { headers: { ...base, accept: 'text/html' }, redirect: 'follow' })
    if (res?.ok && !/\/accounts\/login/.test(res.url || '')) {
      const html = await res.text()
      // og:image d'abord : sur une page profil, c'est la photo du compte
      // visite. Le premier "profile_pic_url_hd" du HTML connecte est
      // souvent celui du viewer (le compte des cookies), pas la cible.
      let m = html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i) ||
        html.match(/content=["']([^"']+)["'][^>]*property=["']og:image["']/i)
      if (!m) {
        // Sinon, profile_pic_url(_hd) uniquement pres du username cible,
        // en essayant chaque occurrence (la premiere n'est pas toujours
        // l'objet du compte visite).
        const re = new RegExp('"username"\\s*:\\s*"' + username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"', 'gi')
        let hit
        while (!m && (hit = re.exec(html))) {
          m = html.slice(Math.max(0, hit.index - 3000), hit.index + 3000)
            .match(/"profile_pic_url_hd"\s*:\s*"([^"]+)"/) ||
            html.slice(Math.max(0, hit.index - 3000), hit.index + 3000)
              .match(/"profile_pic_url"\s*:\s*"([^"]+)"/)
        }
      }
      if (m) return await upgradeInstaPic(m[1].replace(/\\u0026/g, '&').replace(/&amp;/g, '&').replace(/\\\//g, '/'), fetchImpl)
      errors.push('html no pic')
    } else errors.push('html ' + (res?.status || '') + ' login')
  } catch (e) { errors.push('html ' + e.message) }
  console.log('[IDOSR] insta @' + username + ' :', errors.join(', '), cookie ? '(cookies)' : '(sans cookies)')
  throw new Error('insta blocked: ' + errors.join(', '))
}
async function downloadInstaPic (url, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url, { headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.instagram.com/' } })
  if (!res?.ok) throw new Error('pic ' + res?.status)
  return Buffer.from(await res.arrayBuffer())
}
function extractStatusText (value) {
  if (!value) return ''
  if (typeof value === 'string') return ''
  if (Array.isArray(value)) { for (const v of value) { const t = extractStatusText(v); if (t) return t } return '' }
  if (typeof value === 'object') {
    for (const k of ['status','text','about']) if (typeof value[k] === 'string' && value[k].trim()) return value[k].trim()
    for (const v of Object.values(value)) { const t = extractStatusText(v); if (t) return t }
  }
  return ''
}

async function handleCommand (m, deps = {}) {
  const chatId = m.key.remoteJid
  const isGroup = chatId?.endsWith('@g.us')
  const sender = isGroup ? (m.key.participant || '') : chatId
  const text = getText(m).trim()
  // Commandes sans point : "menu" suffit, ".menu" marche aussi.
  const clean = text.startsWith(global.prefix) ? text.slice(1).trim() : text
  const [rawCmd, ...args] = clean.split(/\s+/)
  const cmd = (rawCmd || '').toLowerCase()
  if (!COMMANDS.includes(cmd)) return
  const reply = (t) => sock.sendMessage(chatId, { text: t }, { quoted: m })
  // Réactions de commande, pour TOUTES les commandes : 🔄 dès la
  // demande, puis ✅ si elle réussit, ❌ si elle échoue/refusée.
  // Le finally central ci-dessous garantit qu'aucune commande ne reste
  // bloquée sur 🔄 ; replyErr marque l'échec avant de répondre.
  const react = async (text) => {
    try { await sock.sendMessage(chatId, { react: { text, key: m.key } }) } catch {}
  }
  let failed = false
  const replyErr = async (t) => { failed = true; return reply(t) }
  await react('🔄')
  try {
  const quoted = getQuoted(m)
  const owner = await isOwnerInChat(chatId, sender, isGroup, m)


  if (cmd === 'profile' || cmd === 'insta') {
    if (isGroup || !owner) { await replyErr('had lcommande ghir lowner f prive'); return }
    if (cmd === 'profile') {
      const number = args.filter(a => a.toLowerCase() !== 'x').join('').replace(/\D/g, '').replace(/^00/, '')
      if (number.length < 7 || number.length > 15) { await replyErr('kteb profile w numero kamel b code dyal lblad, b7al profile 2126xxxxxxxx'); return }
      const jid = number + '@s.whatsapp.net'
      try {
        if (sock.onWhatsApp) {
          const found = await sock.onWhatsApp(number)
          if (Array.isArray(found) && found.length && !found[0]?.exists) { await replyErr('had numero ma 3ndo WhatsApp'); return }
        }
      } catch {}
      let pic = null, status = ''
      try { pic = await sock.profilePictureUrl(jid, 'image') } catch {}
      try { status = extractStatusText(await sock.fetchStatus(jid)) } catch {}
      if (!pic && !status) { await replyErr('ma l9it la tsawra la statut baynin l had numero, ymken prive wla ma kayninch'); return }
      const caption = '+' + number + (status ? '\n' + status : '')
      if (pic) await sock.sendMessage(chatId, { image: { url: pic }, caption }, { quoted: m })
      else await reply(caption)
      return
    }
    const username = parseInstaUsername(args.find(a => !['x','profile'].includes(a.toLowerCase())) || '')
    if (!username) { await replyErr('kteb insta w lien wla username dyal compte Instagram'); return }
    try {
      const url = await fetchInstaProfilePic(username, deps.fetchImpl || globalThis.fetch)
      let image = { url }
      try { image = await downloadInstaPic(url, deps.fetchImpl || globalThis.fetch) } catch {}
      await sock.sendMessage(chatId, { image, caption: '@' + username }, { quoted: m })
    } catch (e) {
      const notFound = /api 404/.test(e?.message || '') && /search no match/.test(e?.message || '')
      await replyErr(notFound
        ? 'ma l9itch compte Instagram @' + username + ', t2akked mn username wla lien'
        : 'ma qdrtch njib tsawrat profil Instagram dyal @' + username + '. Instagram kay7bas talab bla connexion, dir cookies.txt dyal Instagram f dossier dyal lbot w 3awd jarreb. ma tsift had lfichier l hta wa7d')
    }
    return
  }

  if (cmd === 'menu') {
    await reply(MENU_TEXT)
    return
  }

  if (cmd === 'admin') {
    if (!owner) { await replyErr('had lcommande ghir lowner w ladmine'); return }
    await reply(ADMIN_TEXT)
    return
  }

  if (cmd === 'mfhmtx') {
    await reply(HELP_TEXT)
    return
  }

  if (cmd === 'psps') {
    const question = args.join(' ')
    // Vision : tsawra b caption "psps ..." wla tsawra mjawb 3liha.
    const imageSource = extractPspsImage(m, quoted)
    const historyQuestion = imageSource ? `[tsawra] ${question || PSPS_DEFAULT_IMAGE_QUESTION}` : question
    try {
      const image = imageSource ? await downloadPspsImage(imageSource, deps.downloadImageImpl || null) : null
      const answer = await askGroq(question, sender, deps.fetchImpl || globalThis.fetch, [], image, { owner })
      const sent = await reply(answer)
      savePspsThread(chatId, sent?.key?.id, [
        { role: 'user', content: historyQuestion },
        { role: 'assistant', content: answer }
      ])
    } catch (e) {
      const errText = groqErrorText(e)
      const sent = await replyErr(errText)
      // L'erreur fait partie du fil : citer ce message et demander
      // "3lach?" continue la conversation.
      savePspsThread(chatId, sent?.key?.id, [
        { role: 'user', content: historyQuestion },
        { role: 'assistant', content: errText }
      ])
    }
    return
  }

  // pfp — photo de profil de la personne citée
  if (cmd === 'pfp') {
    if (!quoted?.participant) { await replyErr('jawb 3la message dyal li bghiti tsawrat profil dyalo, w kteb pfp'); return }
    try {
      const url = await sock.profilePictureUrl(quoted.participant, 'image')
      await sock.sendMessage(chatId, { image: { url } }, { quoted: m })
    } catch { await replyErr('had chakhs ma 3ndo tsawrat profil bayna') }
    return
  }

  // img — sticker -> image ; vid — sticker (avec ou sans son) -> vidéo.
  // Le sticker cité, ou le dernier sticker reçu dans ce chat (mis en cache
  // avant sa suppression automatique).
  if (cmd === 'img' || cmd === 'vid') {
    const id = await findSticker(chatId, quoted)
    if (!id) { await replyErr('ma l9it hta sticker: sift sticker w kteb ' + cmd); return }
    try {
      const { buffer, kind } = await convertSticker(id, cmd === 'img' ? 'image' : 'video')
      if (kind === 'video') await sock.sendMessage(chatId, { video: buffer, mimetype: 'video/mp4' }, { quoted: m })
      else await sock.sendMessage(chatId, { image: buffer }, { quoted: m })
    } catch (e) {
      console.log('[IDOSR] conversion sticker :', e?.message || e)
      await replyErr('ma qdrtch n7awlo: khass ffmpeg ykon mthabet, w 3awd jarreb')
    }
    return
  }

  // vts — vidéo (caption vts, ou citée) -> sticker avec son, 20s max.
  if (cmd === 'vts') {
    const own = unwrapMessage(m.message)
    const quotedInner = quoted?.message ? unwrapMessage(quoted.message) : null
    const videoMsg = own.videoMessage || quotedInner?.videoMessage
    if (!videoMsg?.mediaKey) { await replyErr('sift video b caption vts, wla jawb 3la video b vts'); return }
    try {
      const video = await downloadToBuffer(videoMsg, 'video')
      const sound = await convertVideoToSoundSticker(video)
      await sendSoundSticker(chatId, sound, m)
    } catch (e) {
      console.log('[IDOSR] vts :', e?.message || e)
      await replyErr(e?.code === 'NO_AUDIO'
        ? 'had lvideo ma fihch sawt, sticker b sawt khasso video b sawt'
        : 'ma qdrtch n7awlo l sticker b sawt: khass ffmpeg ykon mthabet, w 3awd jarreb')
    }
    return
  }

  // wipe — effacer tout le chat pour tout le monde, sauf les PDF et PPTX.
  // Propriétaire, ou admin du groupe. En groupe, le bot doit être admin
  // pour effacer les messages des autres ; en privé, WhatsApp ne permet
  // d'effacer pour tout le monde que ses propres messages.
  if (cmd === 'wipe') {
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    // Même si ni le propriétaire ni le bot ne sont admins du groupe, wipe
    // efface les messages du bot lui-même pour tout le monde.
    const onlyOwn = isGroup && !await isBotAdmin(chatId)
    const result = await wipeChat(chatId, onlyOwn)
    if (!result.total) {
      await replyErr('ma kayn hta message msajjel hna: wipe kaymsa7 ghir messages li waslo mli lbot kan khdam')
      return
    }
    return
  }

  // del — effacer le message cité pour tout le monde (des deux côtés).
  // Propriétaire, ou admin du groupe. En groupe, le bot doit être admin
  // pour effacer le message de quelqu'un d'autre ; en privé, WhatsApp ne
  // permet d'effacer pour tout le monde que ses propres messages.
  if (cmd === 'del') {
    if (!quoted?.stanzaId) { await replyErr('jawb 3la lmessage li bghiti tmsa7, w kteb del'); return }
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    const fromMe = !!quoted.participant && digitsOf(quoted.participant) === digitsOf(sock.user?.id)
    if (isGroup && !fromMe && !await isBotAdmin(chatId)) {
      await replyErr('khassni nkon admin b3da')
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
      // Retirer aussi du cache wipe pour ne pas retenter plus tard.
      try {
        const file = msgCacheFile(chatId)
        const entries = JSON.parse(fs.readFileSync(file, 'utf8'))
        fs.writeFileSync(file, JSON.stringify(entries.filter(e => e.id !== quoted.stanzaId)))
      } catch {}
    } catch (e) {
      console.log('[IDOSR] del :', e?.message || e)
      await replyErr('ma qdrtch nmsa7 had lmessage 3la kolchi')
    }
    return
  }

  // delmine — effacer uniquement les messages du bot pour tout le monde,
  // sans avoir besoin d'être admin du groupe.
  if (cmd === 'delmine') {
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    await wipeChat(chatId, true)
    return
  }

  // promote — promouvoir la personne taguée (@) admin du groupe, puis envoyer
  // sa photo de profil avec l'audio du propriétaire.
  if (cmd === 'promote') {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    const targetRaw = getMentioned(m)[0] || quoted?.participant
    if (!targetRaw) { await replyErr('tagi chakhs b @, w kteb promote'); return }
    const target = jidNormalizedUser(targetRaw)
    if (!await isBotAdmin(chatId)) {
      await replyErr('khassni nkon admin dyal lgroupe bach ntala3 chi wa7d admin')
      return
    }
    try {
      await sock.groupParticipantsUpdate(chatId, [target], 'promote')
    } catch (e) {
      console.log('[IDOSR] promote :', e?.message || e)
      await replyErr('ma qdrtch ntala3 had chakhs admin')
      return
    }
    try {
      const url = await sock.profilePictureUrl(target, 'image')
      await sock.sendMessage(chatId, { image: { url }, mentions: [target] }, { quoted: m })
    } catch {}
    await sock.sendMessage(chatId, { audio: admAudio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: m })
    return
  }

  // lock — activer l'effacement automatique de tout message/sticker du
  // groupe pour tout le monde. unlock — l'arrêter.
  if (cmd === 'lock' || cmd === 'unlock') {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    if (cmd === 'lock' && !await isBotAdmin(chatId)) {
      await replyErr('khassni nkon admin dyal lgroupe bach nmsa7 messages dyal lakhrin')
      return
    }
    setSam(chatId, cmd === 'lock')
    return
  }

  // tagall — taguer tout le groupe en caché : le message ne montre aucun @,
  // mais tous les membres reçoivent la mention.
  if (cmd === 'tagall') {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    try {
      const meta = await sock.groupMetadata(chatId)
      const mentions = (meta.participants || []).map(p => p.id).filter(Boolean)
      await sock.sendMessage(chatId, { text: 'lol', mentions }, { quoted: m })
    } catch (e) {
      console.log('[IDOSR] tagall :', e?.message || e)
      await replyErr('ma qdrtch ntagi lgroupe')
    }
    return
  }

  // play <lien> — télécharger la vidéo ou l'image du lien et l'envoyer
  // dans le chat. yt-dlp/gallery-dl système si présents, sinon binaires
  // autonomes téléchargés une fois dans ./bin (voir tools.js). Repli en
  // téléchargement direct pour les liens directs image/vidéo.
  if (cmd === 'play') {
    let url = text.trim().split(/\s+/)[1]
    if (!url || !/^https?:\/\//i.test(url)) {
      await replyErr('kteb: play <lien>')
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
      await execFileAsync(await ensureTool('yt-dlp'), [
        '--no-playlist', '--max-filesize', '16M',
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
        await execFileAsync(await ensureTool('gallery-dl'), [
          '-d', dir, '--range', '1', '--filesize-max', '16M',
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
          const buf = Buffer.from(await res.arrayBuffer())
          if (buf.length <= 16 * 1024 * 1024) {
            file = `${outBase}.${ext}`
            fs.writeFileSync(file, buf)
          }
        }
      } catch {}
    }
    if (!file || !fs.existsSync(file)) {
      if (/instagram\.com/i.test(url) && !cookies) {
        await replyErr("Instagram kay7bas telechargement bla connexion. dir fichier cookies.txt f dossier dyal lbot, w 3awd jarreb. ma tsift had lfichier l hta wa7d")
      } else {
        await replyErr("ma qdrtch ntelecharger had lien. t2akad mno w 3awd jarreb")
      }
      return
    }
    try {
      // WhatsApp ne lit que le H.264/AAC : Instagram sert souvent du HEVC,
      // qui arrive illisible (« something is wrong with the video file »).
      // Toute vidéo téléchargée est donc ré-encodée en mp4 H.264/AAC.
      if (!/\.(jpe?g|png|webp)$/i.test(file)) {
        const mp4 = `${outBase}-wa.mp4`
        try {
          await execFileAsync('ffmpeg', [
            '-y', '-i', file,
            '-vf', "scale='min(720,iw)':-2",
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
            '-c:a', 'aac', '-b:a', '128k',
            '-movflags', '+faststart', mp4
          ], { timeout: 300000 })
          if (fs.existsSync(mp4) && fs.statSync(mp4).size > 0) {
            try { fs.unlinkSync(file) } catch {}
            file = mp4
          }
        } catch (e) {
          console.log('[IDOSR] play transcode :', e.message)
        }
      }
      const stream = fs.createReadStream(file)
      if (/\.(jpe?g|png|webp)$/i.test(file)) {
        await sock.sendMessage(chatId, { image: { stream } })
      } else {
        await sock.sendMessage(chatId, { video: { stream }, mimetype: 'video/mp4' })
      }
    } catch (e) {
      console.log('[IDOSR] play envoi :', e.message)
      await replyErr("lfichier ttelecharger walakin ma qdrtch nsifto, ymken kbir bzaf")
    } finally {
      try { fs.unlinkSync(file) } catch {}
      try { fs.rmSync(`${outBase}-dir`, { recursive: true, force: true }) } catch {}
      for (const f of fs.readdirSync(STK_DIR).filter(f => f.startsWith(`${outName}.`))) {
        try { fs.unlinkSync(`${STK_DIR}/${f}`) } catch {}
      }
    }
    return
  }

  // music <lien> — télécharger la musique d'un lien Spotify, YouTube Music
  // ou YouTube et l'envoyer en audio. Spotify est protégé (DRM) : le bot
  // lit le titre du morceau puis le récupère sur YouTube via yt-dlp.
  if (cmd === 'music') {
    const url = text.trim().split(/\s+/)[1]
    if (!url || !/^https?:\/\//i.test(url)) {
      await replyErr('kteb: music <lien>')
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
        await replyErr("sift lien Spotify dyal oghnya wa7da, machi album wla playlist")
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
        await replyErr("ma qdrtch nqra had lien Spotify")
        return
      }
      target = `ytsearch1:${query} audio`
    }
    const cookies = fs.existsSync('./cookies.txt') ? './cookies.txt' : null
    const outBase = `${STK_DIR}/music-${Date.now()}`
    const outName = path.basename(outBase)
    let file = null
    try {
      await execFileAsync(await ensureTool('yt-dlp'), [
        '--no-playlist', '--max-filesize', '16M',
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
      console.log('[IDOSR] music yt-dlp :', e.message)
    }
    if (!file || !fs.existsSync(file)) {
      await replyErr("ma qdrtch ntelecharger had loghnya. t2akad mn lien")
      return
    }
    try {
      await sock.sendMessage(chatId, { audio: { stream: fs.createReadStream(file) }, mimetype: 'audio/mp4', ptt: false })
    } catch (e) {
      console.log('[IDOSR] music envoi :', e.message)
      await replyErr("loghnya ttelecharger walakin ma qdrtch nsiftha")
    } finally {
      try {
        for (const f of fs.readdirSync(STK_DIR).filter(f => f.startsWith(`${outName}.`))) {
          try { fs.unlinkSync(`${STK_DIR}/${f}`) } catch {}
        }
      } catch {}
    }
    return
  }

  // stop — propriétaire uniquement : fermer le groupe et expulser tous
  // les membres d'un coup (sauf le bot et le propriétaire).
  if (cmd === 'stop') {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return }
    if (!owner) { await replyErr('had lcommande ghir lowner'); return }
    if (!await isBotAdmin(chatId)) { await replyErr('khassni nkon admin dyal lgroupe bach nkhrej la3da2'); return }
    try { await sock.groupSettingUpdate(chatId, 'announcement') } catch {}
    try {
      const meta = await sock.groupMetadata(chatId)
      const botDigits = digitsOf(sock.user?.id)
      const targets = meta.participants
        .filter(p => {
          const ids = [p.id, p.jid, p.lid, p.phoneNumber].filter(Boolean)
          if (ids.some(id => id === sender || digitsOf(id) === botDigits || isOwnerJid(id))) return false
          return true
        })
        .map(p => p.id)
      if (targets.length) {
        await sock.groupParticipantsUpdate(chatId, targets, 'remove')
      }
      console.log(`[IDOSR] stop dans ${chatId} : ${targets.length} membres expulsés, groupe fermé`)
    } catch (e) {
      console.log('[IDOSR] stop :', e?.message || e)
      await replyErr("ma qdrtch nkhrej kolchi")
    }
    return
  }

  // add — ajouter jusqu'à 100 membres d'un coup : commande « add » puis
  // un numéro par ligne (indicatif pays, sans +), dans un seul message.
  // Ajout par lots de 20, une minute entre chaque lot.
  if (cmd === 'add') {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return }
    if (!owner && !await isGroupAdmin(chatId, sender)) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    if (!await isBotAdmin(chatId)) { await replyErr('khassni nkon admin dyal lgroupe bach nzid la3da2'); return }
    const numbers = [...new Set(text.split('\n').slice(1)
      .map(l => l.replace(/\D/g, ''))
      .filter(n => n.length >= 7 && n.length <= 15))].slice(0, 100)
    if (!numbers.length) {
      await replyErr('kteb add, w kol numero f ster bo7do b code dyal lblad bla +')
      return
    }
    {
      let added = 0
      let failedCount = 0
      for (let i = 0; i < numbers.length; i += 20) {
        const batch = numbers.slice(i, i + 20).map(n => `${n}@s.whatsapp.net`)
        try {
          const res = await sock.groupParticipantsUpdate(chatId, batch, 'add')
          for (const r of res || []) {
            if (String(r.status) === '200') added++
            else failedCount++
          }
        } catch (e) {
          console.log('[IDOSR] add :', e?.message || e)
          failedCount += batch.length
        }
        if (i + 20 < numbers.length) await new Promise(r => setTimeout(r, 60000))
      }
      if (!added) failed = true
      await reply(`salina: ${added} tzado, ${failedCount} ma tzadoch (privacy wla numero ghalat)`)
    }
    return
  }

  // reboot — propriétaire uniquement : git pull (mise à jour) puis
  // redémarrage du bot, avec message « att 🔄 » devenu « Done ✅ ».
  if (cmd === 'reboot') {
    if (!owner) {
      await replyErr('had lcommande ghir lowner')
      return
    }
    const notice = await sock.sendMessage(chatId, { text: 'tsna 🔄' })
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

  // antidelete — activer l'anti-suppression dans ce chat ; antideleteoff — l'arrêter.
  // Tout message, photo ou sticker effacé est renvoyé par le bot.
  if (cmd === 'antidelete' || cmd === 'antideleteoff') {
    if (!owner && !(isGroup && await isGroupAdmin(chatId, sender))) {
      await replyErr('had lcommande ghir lowner w ladmine dyal lgroupe')
      return
    }
    setNdlt(chatId, cmd === 'antidelete')
    return
  }

  // Les commandes suivantes : groupe uniquement, admins + propriétaire uniquement
  const needAdmin = async () => {
    if (!isGroup) { await replyErr('had lcommande katkhadem ghir f lgroupe'); return false }
    if (owner) return true
    if (await isGroupAdmin(chatId, sender)) return true
    await replyErr('had lcommande ghir ladmine dyal lgroupe')
    return false
  }

  // kick — expulser la personne citée
  if (cmd === 'kick') {
    if (!await needAdmin()) return
    if (!quoted?.participant) { await replyErr('jawb 3la message dyal li bghiti tkhrej, w kteb kick'); return }
    const target = jidNormalizedUser(quoted.participant)
    if (digitsOf(target) === digitsOf(sock.user?.id)) { await replyErr('ma ymkench nkhrej rassi'); return }
    if (isOwnerJid(target)) { await replyErr('lowner ma kaytkhrech'); return }
    if (!await isBotAdmin(chatId)) { await replyErr('khassni nkon admin dyal lgroupe bach nkhrej chi wa7d'); return }
    try {
      await sock.groupParticipantsUpdate(chatId, [target], 'remove')
    } catch (e) { await replyErr('ma qdrtch nkhrejo: ' + (e?.message || 'ghalat ma ma3rofch')) }
    return
  }

  // close — fermer le groupe (seuls les admins peuvent écrire)
  if (cmd === 'close') {
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await replyErr('khassni nkon admin dyal lgroupe bach nsdo'); return }
    await sock.groupSettingUpdate(chatId, 'announcement')
    return
  }

  // open — ouvrir le groupe
  if (cmd === 'open') {
    if (!await needAdmin()) return
    if (!await isBotAdmin(chatId)) { await replyErr('khassni nkon admin dyal lgroupe bach n7lo'); return }
    await sock.groupSettingUpdate(chatId, 'not_announcement')
    return
  }
  } catch (e) {
    failed = true
    console.log('[IDOSR] commande', cmd, ':', e?.message || e)
  } finally {
    await react(failed ? '❌' : '✅')
  }
}

process.on('unhandledRejection', (e) => console.log('[IDOSR] unhandledRejection :', e?.message || e))
console.log('IDOSR — commandes : ' + COMMANDS.join(' '))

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

export { parseInstaUsername, fetchInstaProfilePic, COMMANDS, MENU_TEXT, ADMIN_TEXT, HELP_TEXT, handleCommand, blockPrivateStranger, askGroq, availableProviders, AI_PROVIDERS, botProfileName, cleanPspsAnswer, isIdentityQuestion, identityAnswer, handlePspsFollowUp, groqErrorText, getQuoted, isBotParticipant, savePspsThread, getPspsThread, extractPspsImage, downloadPspsImage, PSPS_IMAGE_MAX_BYTES, PSPS_DEFAULT_IMAGE_QUESTION, convertVideoToSoundSticker, addSoundStickerExif }
export function __setSockForTest (value) { sock = value }
if (process.env.IDOSR_TEST !== '1') {
  await ensureLocalConfig()
  startSocket()
}
