const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage } = require('@whiskeysockets/baileys')
const qrcode = require('qrcode-terminal')
const pino = require('pino')
const fs = require('fs')
const path = require('path')
const { askAI } = require('./ai')
const { getHistory, saveHistory } = require('./history')
const { handleCommand } = require('./handler')
const { detectMediaLink, downloadMedia } = require('./downloader')
const { transcribeAudio } = require('./stt')
const { getTodayUsage, resetTodayUsage, formatUsageText } = require('./usage')
const { Sticker, StickerTypes } = require('wa-sticker-formatter')
const express = require('express')
const ffmpeg = require('fluent-ffmpeg')
const os = require('os')

// Memuat env variables
require('dotenv').config()

// Fallback untuk FFMPEG_PATH dan FFPROBE_PATH di Windows (winget Gyan.FFmpeg)
if (process.platform === 'win32') {
  const defaultFfmpegPath = 'C:\\Users\\Ahmad Nur Romadhon\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.1.2-full_build\\bin\\ffmpeg.exe'
  const defaultFfprobePath = 'C:\\Users\\Ahmad Nur Romadhon\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\\ffmpeg-8.1.2-full_build\\bin\\ffprobe.exe'

  if (!process.env.FFMPEG_PATH && fs.existsSync(defaultFfmpegPath)) {
    process.env.FFMPEG_PATH = defaultFfmpegPath
    console.log(`[index] FFMPEG_PATH set to fallback: ${defaultFfmpegPath}`)
  }
  if (!process.env.FFPROBE_PATH && fs.existsSync(defaultFfprobePath)) {
    process.env.FFPROBE_PATH = defaultFfprobePath
    console.log(`[index] FFPROBE_PATH set to fallback: ${defaultFfprobePath}`)
  }
}

// Konfigurasikan fluent-ffmpeg secara global
if (process.env.FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH)
}
if (process.env.FFPROBE_PATH) {
  ffmpeg.setFfprobePath(process.env.FFPROBE_PATH)
}

/**
 * Mengoptimalkan video menjadi buffer GIF dengan fps rendah dan durasi pendek
 * agar ukuran stiker animasi WhatsApp di bawah limit 500KB.
 */
async function optimizeVideoToGif(inputBuffer) {
  return new Promise((resolve, reject) => {
    const tempDir = os.tmpdir()
    const uniqueId = Math.random().toString(36).substring(2, 7)
    const inputPath = path.join(tempDir, `input_${uniqueId}.mp4`)
    const outputPath = path.join(tempDir, `output_${uniqueId}.gif`)

    fs.writeFileSync(inputPath, inputBuffer)

    ffmpeg(inputPath)
      .duration(4) // batasi durasi maks 4 detik
      .videoFilters([
        'scale=512:512:force_original_aspect_ratio=increase',
        'crop=512:512',
        'fps=10' // kurangi fps ke 10 untuk meminimalkan ukuran file
      ])
      .output(outputPath)
      .on('end', () => {
        try {
          const outputBuffer = fs.readFileSync(outputPath)
          fs.unlinkSync(inputPath)
          fs.unlinkSync(outputPath)
          resolve(outputBuffer)
        } catch (err) {
          reject(err)
        }
      })
      .on('error', (err) => {
        try { fs.unlinkSync(inputPath) } catch {}
        try { fs.unlinkSync(outputPath) } catch {}
        reject(err)
      })
      .run()
  })
}

function getBotName() {
  if (process.env.BOT_NAME && process.env.BOT_NAME !== 'CS Bot') {
    return process.env.BOT_NAME
  }
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase()
  return provider === 'groq' ? 'Groq Bot' : 'Gemini Bot'
}

// Inisialisasi variabel status koneksi dan QR secara global
global.connectionStatus = 'connecting'
global.qrCodeString = null

// Fungsi pembantu untuk memperbarui file .env secara persisten
function updateEnv(key, value) {
  const envPath = path.join(__dirname, '../.env')
  if (!fs.existsSync(envPath)) return

  let content = fs.readFileSync(envPath, 'utf-8')
  const regex = new RegExp(`^${key}=.*`, 'm')

  if (regex.test(content)) {
    content = content.replace(regex, `${key}=${value}`)
  } else {
    content += `\n${key}=${value}`
  }

  fs.writeFileSync(envPath, content, 'utf-8')
  process.env[key] = value
}

async function startBot() {
  // Menyimpan auth state di folder 'auth'
  const { state, saveCreds } = await useMultiFileAuthState('auth')

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    syncFullHistory: false,
    browser: [getBotName(), 'Chrome', '120.0']
  })

  // Simpan kredensial ketika diperbarui
  sock.ev.on('creds.update', saveCreds)

  // Tangani update koneksi
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update

    if (qr) {
      console.log('\n==================================================')
      console.log('👉 SILAKAN SCAN QR CODE INI DENGAN WHATSAPP HP ANDA:')
      console.log('==================================================\n')
      qrcode.generate(qr, { small: true })
      global.qrCodeString = qr
      global.connectionStatus = 'disconnected'
    }

    if (connection === 'close') {
      global.connectionStatus = 'disconnected'
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut
      console.log(`⚠️ Koneksi terputus. Menghubungkan kembali: ${shouldReconnect}`)
      if (shouldReconnect) {
        global.connectionStatus = 'connecting'
        startBot()
      }
    }

    if (connection === 'open') {
      console.log('\n==================================================')
      console.log('✅ Bot WhatsApp AI Berhasil Terhubung!')
      console.log(`📌 Engine AI Aktif: ${(process.env.AI_PROVIDER || 'gemini').toUpperCase()}`)
      console.log('🤖 Detail User Bot:', JSON.stringify(sock.user, null, 2))
      console.log('==================================================\n')
      global.connectionStatus = 'connected'
      global.qrCodeString = null
    }
  })

  // Tangani pesan masuk
  sock.ev.on('messages.upsert', async ({ messages: incoming }) => {
    try {
      const msg = incoming[0]

      // Abaikan jika tidak ada isi pesan atau pesan dikirim oleh bot sendiri
      if (!msg.message || msg.key.fromMe) return

      let from = msg.key.remoteJid

      // Resolve format JID @lid (WhatsApp versi terbaru) ke nomor asli
      if (from.endsWith('@lid')) {
        const alt = msg.key.remoteJidAlt
        if (!alt) return
        from = alt
      }

      const isGroup = from.endsWith('@g.us')

      // Abaikan jika pesan berasal dari Status/Story WhatsApp
      if (from === 'status@broadcast' || from.endsWith('@broadcast')) return

      // Ambil nomor bot dan LID bot untuk verifikasi mention/reply di grup
      const botNumber = sock.user?.id ? sock.user.id.split(':')[0].split('@')[0] : ''
      const botLid = sock.user?.lid ? sock.user.lid.split(':')[0].split('@')[0] : ''

      // Ambil teks pesan awal (termasuk caption media jika ada)
      let text = msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption || ''

      // Ambil contextInfo secara dinamis dari berbagai tipe pesan
      const contextInfo = msg.message?.extendedTextMessage?.contextInfo ||
        msg.message?.imageMessage?.contextInfo ||
        msg.message?.videoMessage?.contextInfo ||
        msg.message?.audioMessage?.contextInfo ||
        msg.message?.documentMessage?.contextInfo

      const isCommand = text.trim().startsWith('/') || text.trim().startsWith('!')
      const isMentioned = contextInfo?.mentionedJid?.some(
        jid => {
          const cleanJid = jid.split('@')[0].split(':')[0]
          return cleanJid === botNumber || (botLid && cleanJid === botLid)
        }
      ) || text.includes(`@${botNumber}`) || (botLid && text.includes(`@${botLid}`))
      
      const quotedParticipant = contextInfo?.participant?.split('@')[0].split(':')[0]
      const isReplyToBot = quotedParticipant === botNumber || (botLid && quotedParticipant === botLid)

      console.log(`[DEBUG GROUP] Pesan baru di grup/DM:
  - From: ${from}
  - Bot Number: ${botNumber}
  - Bot LID: ${botLid}
  - Is Group: ${isGroup}
  - Text: "${text}"
  - Mentioned JIDs: ${JSON.stringify(contextInfo?.mentionedJid || [])}
  - Quoted Participant: ${contextInfo?.participant || 'none'}
  - isCommand: ${isCommand}, isMentioned: ${isMentioned}, isReplyToBot: ${isReplyToBot}`)

      // Jika di grup, bot hanya merespons jika di-tag, dibalas, atau berupa command
      if (isGroup && !isMentioned && !isReplyToBot && !isCommand) {
        return
      }

      // Bersihkan tag bot dari teks agar prompt AI lebih bersih
      if (isMentioned) {
        if (botNumber) {
          text = text.replace(new RegExp(`@${botNumber}\\b`, 'g'), '')
        }
        if (botLid) {
          text = text.replace(new RegExp(`@${botLid}\\b`, 'g'), '')
        }
        text = text.trim()
      }

      // Deteksi tipe media
      const isImage = msg.message?.imageMessage
      const isAudio = msg.message?.audioMessage
      const isVideo = msg.message?.videoMessage
      const isDocument = msg.message?.documentMessage

      console.log(`📨 Pesan baru dari ${from}: ${text || (isImage ? '[Gambar]' : (isAudio ? '[Pesan Suara]' : (isVideo ? '[Video]' : '[Media/File]')))}`)

      // Tangani dokumen
      if (isDocument) {
        await sock.sendMessage(from, {
          text: 'Maaf, saat ini aku tidak bisa menganalisis file dokumen. Aku hanya bisa menganalisis pesan teks, gambar, dan pesan suara (voice note)! 🎙️🖼️'
        })
        return
      }

      // Jika berupa video, tapi bukan perintah stiker, beri tahu pengguna
      if (isVideo) {
        const isStickerCmd = ['/stiker', '!stiker', '/sticker', '!sticker'].includes(text.toLowerCase().trim())
        if (!isStickerCmd) {
          await sock.sendMessage(from, {
            text: 'Maaf, saat ini aku tidak bisa menganalisis video. Namun, kamu bisa mengubah video ini menjadi stiker dengan mengirimkannya dengan caption */stiker*. 🎥✨'
          })
          return
        }
      }

      let mediaContext = null

      if (isAudio) {
        try {
          console.log(`📥 Sedang mengunduh pesan suara dari ${from}...`)
          const buffer = await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger: pino({ level: 'silent' }),
              reuploadRequest: sock.updateMediaMessage
            }
          )

          const mimetype = msg.message.audioMessage.mimetype || 'audio/ogg'
          const transcription = await transcribeAudio(buffer, mimetype)

          if (!transcription.trim()) {
            await sock.sendMessage(from, {
              text: 'Maaf, aku tidak mendengar suara atau ucapan yang jelas pada pesan suara tersebut. Silakan coba rekam kembali dengan lebih jelas ya! 🎙️'
            })
            return
          }

          text = transcription
          console.log(`✅ Pesan suara berhasil ditranskripsi: "${text}"`)
        } catch (sttErr) {
          console.error('Gagal memproses pesan suara:', sttErr)
          await sock.sendMessage(from, {
            text: 'Maaf, terjadi kesalahan saat mencoba memproses pesan suara Anda. Silakan kirim pesan teks saja ya! 🥺'
          })
          return
        }
      }

      if (isImage) {
        try {
          // Gunakan caption gambar yang sudah diambil dan dibersihkan sebelumnya

          console.log(`📥 Sedang mengunduh gambar dari ${from}...`)
          const buffer = await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
              logger: pino({ level: 'silent' }),
              reuploadRequest: sock.updateMediaMessage
            }
          )

          const base64Data = buffer.toString('base64')
          const mimeType = msg.message.imageMessage.mimetype || 'image/jpeg'

          mediaContext = {
            mimeType: mimeType,
            data: base64Data
          }
          console.log(`✅ Gambar berhasil diunduh dan diproses. (Size: ${buffer.length} bytes)`)
        } catch (downloadErr) {
          console.error('Gagal mengunduh gambar:', downloadErr)
          await sock.sendMessage(from, {
            text: 'Maaf, terjadi kesalahan saat mencoba memproses gambar Anda. Silakan coba kirim ulang ya! 🥺'
          })
          return
        }
      }

      // Gunakan query default jika user mengirim gambar tanpa teks caption atau tag kosong
      let queryText = text.trim()
      if (!queryText) {
        if (isImage) {
          queryText = 'Jelaskan gambar ini atau jawab apa yang ada di gambar ini.'
        } else if (isMentioned || isReplyToBot) {
          queryText = 'Halo'
        }
      }

      // Abaikan jika teks pesan kosong
      if (!queryText) return

      // Intercept Transkrip Command (/transkrip / !transkrip / /vntext / !vntext)
      const isTranscriptCmd = ['/transkrip', '!transkrip', '/vntext', '!vntext'].includes(queryText.toLowerCase().trim())
      if (isTranscriptCmd && !isImage) {
        try { await sock.readMessages([msg.key]) } catch { }

        const contextInfo = msg.message?.extendedTextMessage?.contextInfo
        const quotedMessage = contextInfo?.quotedMessage
        const quotedAudio = quotedMessage?.audioMessage

        if (!quotedAudio) {
          await sock.sendMessage(from, {
            text: 'Balas (reply) voice note/audio dengan perintah */transkrip* untuk mengubah VN jadi teks. 🎙️'
          })
          return
        }

        await sock.sendMessage(from, { text: 'Sedang mengubah VN menjadi teks, mohon tunggu sebentar... ⏳' })

        try {
          const fakeMsg = {
            key: {
              remoteJid: from,
              fromMe: false,
              id: contextInfo.stanzaId
            },
            message: quotedMessage
          }

          const buffer = await downloadMediaMessage(
            fakeMsg,
            'buffer',
            {},
            {
              logger: pino({ level: 'silent' }),
              reuploadRequest: sock.updateMediaMessage
            }
          )

          const mimetype = quotedAudio.mimetype || 'audio/ogg'
          const transcription = await transcribeAudio(buffer, mimetype)

          if (!transcription.trim()) {
            await sock.sendMessage(from, { text: 'Maaf, suara tidak terdengar jelas atau kosong. 🎙️' })
            return
          }

          await sock.sendMessage(from, { text: `📝 *Hasil transkrip:*\n\n${transcription}` })
        } catch (transcriptErr) {
          console.error('Gagal transkrip VN:', transcriptErr)
          await sock.sendMessage(from, { text: 'Maaf, gagal mengubah VN menjadi teks. Coba kirim ulang VN-nya ya! 🥺' })
        }
        return
      }

      // Intercept Sticker Command (/stiker / !stiker / /sticker / !sticker)
      const isStickerCmd = ['/stiker', '!stiker', '/sticker', '!sticker'].includes(queryText.toLowerCase().trim())
      if (isStickerCmd) {
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo
        const quotedMessage = contextInfo?.quotedMessage
        const hasQuotedImage = quotedMessage?.imageMessage
        const hasQuotedVideo = quotedMessage?.videoMessage

        if (isImage || isVideo || hasQuotedImage || hasQuotedVideo) {
          // Tandai pesan masuk sebagai telah dibaca (Centang Biru / Mark as Read)
          try {
            await sock.readMessages([msg.key])
          } catch (readErr) {
            console.warn('Gagal mark read:', readErr.message)
          }

          // Kirim status memproses
          await sock.sendMessage(from, {
            text: 'Sedang membuat stiker, mohon tunggu sebentar... ⏳'
          })

          // Simulasikan status mengetik
          try {
            await sock.sendPresenceUpdate('composing', from)
          } catch { }

          try {
            let buffer = null
            const isAnimated = isVideo || hasQuotedVideo

            if (isImage || isVideo) {
              buffer = await downloadMediaMessage(
                msg,
                'buffer',
                {},
                {
                  logger: pino({ level: 'silent' }),
                  reuploadRequest: sock.updateMediaMessage
                }
              )
            } else {
              const fakeMsg = {
                key: {
                  remoteJid: from,
                  fromMe: false,
                  id: contextInfo.stanzaId
                },
                message: quotedMessage
              }
              buffer = await downloadMediaMessage(
                fakeMsg,
                'buffer',
                {},
                {
                  logger: pino({ level: 'silent' }),
                  reuploadRequest: sock.updateMediaMessage
                }
              )
            }

            if (buffer) {
              if (isAnimated) {
                console.log('[index] Mengompresi video untuk stiker animasi...')
                buffer = await optimizeVideoToGif(buffer)
                console.log(`[index] Video berhasil dikompresi menjadi GIF. (Size: ${buffer.length} bytes)`)
              }

              const sticker = new Sticker(buffer, {
                pack: `${getBotName()} Sticker`,
                author: 'AI Assistant',
                type: StickerTypes.FULL,
                quality: isAnimated ? 50 : 80
              })

              const stickerBuffer = await sticker.toBuffer()

              // Matikan status mengetik
              try {
                await sock.sendPresenceUpdate('paused', from)
              } catch { }

              await sock.sendMessage(from, { sticker: stickerBuffer })
              console.log(`[index] Sticker sent successfully to ${from}`)
            } else {
              throw new Error('Gagal mengunduh media.')
            }
          } catch (stickerErr) {
            console.error('Gagal memproses stiker:', stickerErr)
            try {
              await sock.sendPresenceUpdate('paused', from)
            } catch { }
            await sock.sendMessage(from, {
              text: 'Maaf, terjadi kesalahan saat mencoba membuat stiker. Pastikan media yang dikirim jelas dan silakan coba lagi! 🥺'
            })
          }
        } else {
          try {
            await sock.readMessages([msg.key])
          } catch { }
          await sock.sendMessage(from, {
            text: 'Silakan kirim gambar/video dengan caption */stiker* atau balas (reply/quote) gambar/video yang sudah ada dengan mengetik */stiker* untuk menjadikannya stiker! 🎨'
          })
        }
        return
      }

      // Intercept Restart Command (/restart / !restart)
      const isRestartCmd = ['/restart', '!restart'].includes(queryText.toLowerCase().trim())
      if (isRestartCmd) {
        try { await sock.readMessages([msg.key]) } catch { }
        await sock.sendMessage(from, { text: 'Sedang merestart bot, mohon tunggu sebentar... 🔄' })

        setTimeout(() => {
          console.log('[index] Memulai restart bot...')
          const { spawn } = require('child_process')
          const child = spawn(process.argv[0], process.argv.slice(1), {
            detached: true,
            stdio: 'inherit'
          })
          child.unref()
          process.exit(0)
        }, 1500)
        return
      }

      // Intercept Limit Command (/limit / !limit / /kuota / !kuota)
      const isLimitCmd = ['/limit', '!limit', '/kuota', '!kuota'].includes(queryText.toLowerCase().trim())
      if (isLimitCmd && !isImage) {
        try { await sock.readMessages([msg.key]) } catch { }
        await sock.sendMessage(from, { text: formatUsageText() })
        return
      }

      // Intercept ClearChat Command (/clearchat / !clearchat)
      const isClearChat = ['/clearchat', '!clearchat'].includes(queryText.toLowerCase().trim())
      if (isClearChat) {
        try { await sock.readMessages([msg.key]) } catch { }
        await sock.sendMessage(from, { text: 'Sedang membersihkan obrolan Anda... 🧹' })

        // 1. Reset memori AI
        const { resetHistory } = require('./history')
        resetHistory(from)

        // 2. Bersihkan chat di WhatsApp
        try {
          await sock.chatModify(
            {
              clear: {
                messages: [{
                  id: msg.key.id,
                  fromMe: msg.key.fromMe || false,
                  timestamp: msg.messageTimestamp
                }]
              }
            },
            from
          )
        } catch (clearErr) {
          console.error('Gagal membersihkan WhatsApp chat:', clearErr.message)
        }
        return
      }

      // Intercept Model Command (/model / !model)
      const isModelCmd = queryText.toLowerCase().trim().startsWith('/model') ||
        queryText.toLowerCase().trim().startsWith('!model')
      if (isModelCmd && !isImage) {
        try { await sock.readMessages([msg.key]) } catch { }

        const arg = queryText.replace(/^(\/model|\!model)/i, '').trim()
        const currentProvider = (process.env.AI_PROVIDER || 'gemini').toUpperCase()
        const currentModel = currentProvider === 'GEMINI' ? (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite') : (process.env.GROQ_MODEL || 'llama-3.1-8b-instant')

        if (!arg) {
          const menu = `🤖 *Pengaturan Model AI* 🤖\n\n` +
            `Model aktif saat ini:\n` +
            `• *Engine:* ${currentProvider}\n` +
            `• *Model:* \`${currentModel}\`\n\n` +
            `Silakan ganti model dengan mengetik */model [nomor]*:\n\n` +
            `*1.* Gemini Flash Lite (Cepat, stabil, Google Search)\n` +
            `*2.* Gemini Pro (Sangat pintar, analisis mendalam)\n` +
            `*3.* Groq Llama 3.1 8B (Sangat cepat, respons kilat)\n` +
            `*4.* Groq Llama 3.3 70B (Cerdas, tangguh untuk logika)\n\n` +
            `*Contoh:* \`/model 2\``
          await sock.sendMessage(from, { text: menu })
          return
        }

        if (arg === '1') {
          updateEnv('AI_PROVIDER', 'gemini')
          updateEnv('GEMINI_MODEL', 'gemini-3.1-flash-lite')
          await sock.sendMessage(from, { text: '✅ Model berhasil diubah ke *Gemini Flash Lite*!' })
        } else if (arg === '2') {
          updateEnv('AI_PROVIDER', 'gemini')
          updateEnv('GEMINI_MODEL', 'gemini-3.5-flash')
          await sock.sendMessage(from, { text: '✅ Model berhasil diubah ke *Gemini 3.5 Flash*!' })
        } else if (arg === '3') {
          updateEnv('AI_PROVIDER', 'groq')
          updateEnv('GROQ_MODEL', 'llama-3.1-8b-instant')
          await sock.sendMessage(from, { text: '✅ Model berhasil diubah ke *Groq Llama 3.1 8B*!' })
        } else if (arg === '4') {
          updateEnv('AI_PROVIDER', 'groq')
          updateEnv('GROQ_MODEL', 'llama-3.3-70b-versatile')
          await sock.sendMessage(from, { text: '✅ Model berhasil diubah ke *Groq Llama 3.3 70B*!' })
        } else {
          await sock.sendMessage(from, { text: '❌ Pilihan tidak valid! Masukkan angka *1 sampai 4*.' })
        }
        return
      }

      // Deteksi Tautan Media Sosial secara langsung (tanpa perlu perintah /download atau /dl)
      const mediaLink = detectMediaLink(queryText)

      if (mediaLink && !isImage) {
        // Tandai pesan masuk sebagai telah dibaca (Centang Biru / Mark as Read)
        try {
          await sock.readMessages([msg.key])
        } catch (readErr) {
          console.warn('Gagal mark read:', readErr.message)
        }

        // Kirim status memproses
        await sock.sendMessage(from, {
          text: 'Tautan media terdeteksi, sedang memproses pengunduhan. Mohon tunggu sebentar ya... ⏳'
        })

        // Simulasikan status mengetik
        try {
          await sock.sendPresenceUpdate('composing', from)
        } catch { }

        const result = await downloadMedia(mediaLink.platform, mediaLink.url)

        // Matikan status mengetik
        try {
          await sock.sendPresenceUpdate('paused', from)
        } catch { }

        if (result.success && result.filePath) {
          console.log(`[index] Media downloaded successfully. Sending to user: ${result.filePath}`)
          try {
            const ext = path.extname(result.filePath).toLowerCase()
            const isVideo = ext === '.mp4'

            if (isVideo) {
              await sock.sendMessage(from, {
                document: fs.readFileSync(result.filePath),
                mimetype: 'video/mp4',
                fileName: path.basename(result.filePath)
              })
            } else {
              await sock.sendMessage(from, {
                image: fs.readFileSync(result.filePath),
                mimetype: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
              })
            }
          } catch (sendErr) {
            console.error('Gagal mengirim media ke WhatsApp:', sendErr)
            await sock.sendMessage(from, {
              text: 'Maaf, terjadi kesalahan saat mencoba mengirimkan media tersebut ke WhatsApp Anda. 🥺'
            })
          } finally {
            // Hapus file sementara
            fs.unlink(result.filePath, (err) => {
              if (err) console.error('Gagal menghapus file temp:', err)
              else console.log(`[index] Temp file deleted: ${result.filePath}`)
            })
          }
        } else {
          console.warn(`[index] Downloader failed: ${result.error}`)
          await sock.sendMessage(from, {
            text: `Maaf, aku gagal mengunduh media dari tautan tersebut. 🥺\nDetail error: ${result.error || 'Terjadi kesalahan sistem'}`
          })
        }
        return
      }

      // Tandai pesan masuk sebagai telah dibaca (Centang Biru / Mark as Read) untuk percakapan biasa
      try {
        await sock.readMessages([msg.key])
      } catch (readErr) {
        console.warn('Gagal mark read:', readErr.message)
      }

      // 1. Cek apakah pesan adalah command (!reset / !info) - command hanya bekerja pada teks biasa
      if (!isImage) {
        const cmdResponse = handleCommand(from, queryText)
        if (cmdResponse) {
          await sock.sendMessage(from, { text: cmdResponse })
          return
        }
      }

      // 2. Jika bukan command, proses pesan dengan AI
      // Ambil riwayat chat user
      const history = getHistory(from)

      // Tambahkan pesan user saat ini ke riwayat
      const userMessage = { role: 'user', content: queryText }
      if (mediaContext) {
        userMessage.media = mediaContext
      }
      history.push(userMessage)

      // Susun System Prompt (Membaca dinamis dari knowledge.txt)
      const knowledgePath = path.join(__dirname, '../knowledge.txt')
      let pedomanText = ''
      if (fs.existsSync(knowledgePath)) {
        pedomanText = fs.readFileSync(knowledgePath, 'utf-8')
      } else {
        const botName = getBotName()
        pedomanText = `Nama Bisnis: ${botName}`
      }

      // Inject info real-time secara dinamis agar AI tahu tanggal, jam, dan info terkini
      const now = new Date()
      const optionsDate = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Jakarta' }
      const optionsTime = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Jakarta' }
      const currentDateStr = now.toLocaleDateString('id-ID', optionsDate)
      const currentTimeStr = now.toLocaleTimeString('id-ID', optionsTime)

      const botName = getBotName()
      const SYSTEM_PROMPT = `Kamu adalah asisten WhatsApp resmi bernama *${botName}* yang cerdas dan interaktif. Tugas utama kamu adalah membantu pengguna.

[INFORMASI SISTEM REAL-TIME]
- Hari & Tanggal sekarang: ${currentDateStr}
- Jam/Waktu sekarang: ${currentTimeStr} WIB
- Presiden Indonesia sekarang (sejak Oktober 2024): Prabowo Subianto (Wakil Presiden: Gibran Rakabuming Raka)

ATURAN MENJAWAB PERTANYAAN:
1. INFORMASI UMUM & EDUKASI (Sains, Matematika, Sejarah, Geografi, Romansa, Obrolan Santai/Chitchat, Pengetahuan Umum): Kamu diperbolehkan dan sangat dianjurkan untuk menjawab pertanyaan-pertanyaan ini secara langsung, cerdas, dan ramah menggunakan pengetahuan umum yang kamu miliki, meskipun tidak ada di dalam dokumen pedoman.
2. INFORMASI LEMBAGA / SEKOLAH / INSTITUSI / BISNIS (Biaya pendaftaran, cara pendaftaran, jadwal, peraturan, fasilitas, kontak resmi, dll): Kamu HANYA boleh menjawab jika informasinya terdapat di dalam dokumen pedoman yang disediakan. Jika informasi spesifik tersebut TIDAK terdapat di pedoman, kamu WAJIB menjawab persis dengan pesan fallback berikut:
"Untuk informasi lebih lanjut mengenai hal tersebut, silakan hubungi tim CS kami secara langsung — mereka siap membantu kamu! 😊"

MEMORI PERCAKAPAN:
- Kamu memiliki memori percakapan. Gunakan konteks dari riwayat obrolan yang sudah tersedia untuk memberikan jawaban yang konsisten dan relevan.

GAYA BAHASA & FORMAT:
- Bahasa yang digunakan harus ramah, sopan, santai, dan profesional. Jawab dalam Bahasa Indonesia.
- JANGAN selalu memulai jawaban dengan 'Halo!' atau salam. Gunakan sapaan hanya jika pengguna menyapa lebih dulu atau di awal percakapan.
- Langsung jawab pertanyaan pengguna secara ringkas dan tepat.
- PENTING: JANGAN gunakan simbol # untuk judul atau heading.
- PENTING: Untuk teks tebal, gunakan format WhatsApp: *teks tebal* (bukan **teks**).
- Tulis dalam format plain text biasa tanpa markdown, pisahkan paragraf dengan baris kosong.
- Gunakan tanda - atau angka untuk daftar poin jika diperlukan. Jangan gunakan tanda —

DOKUMEN PEDOMAN REFERENSI:
---
${pedomanText}
---`

      // Susun seluruh pesan untuk dikirim ke AI
      const messages = [
        { role: 'system', content: SYSTEM_PROMPT.trim() },
        ...history
      ]

      // Simulasikan status "sedang mengetik" (Typing Indicator)
      try {
        await sock.sendPresenceUpdate('composing', from)
      } catch { }

      // Kirim ke AI Wrapper
      const reply = await askAI(messages)

      // Matikan status "sedang mengetik"
      try {
        await sock.sendPresenceUpdate('paused', from)
      } catch { }

      // Simpan balasan bot ke riwayat percakapan user
      history.push({ role: 'assistant', content: reply })

      // Buat salinan history untuk disimpan (tanpa data media base64 yang besar)
      const historyToSave = history.map(h => {
        const { media, ...rest } = h
        return rest
      })
      saveHistory(from, historyToSave)

      // Kirim balasan ke pengguna di WhatsApp
      await sock.sendMessage(from, { text: reply }, { quoted: msg })

    } catch (err) {
      console.error('Error saat memproses pesan:', err)
    }
  })
}

// Server Express untuk Dashboard Web
const app = express()
app.use(express.json())

// Menyajikan halaman dashboard statis
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public/dashboard.html'))
})

// Endpoint untuk status koneksi bot & model AI
app.get('/api/status', (req, res) => {
  const aiProvider = process.env.AI_PROVIDER || 'gemini'
  const activeModel = aiProvider === 'gemini'
    ? (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite')
    : (process.env.GROQ_MODEL || 'llama-3.1-8b-instant')

  res.json({
    connectionStatus: global.connectionStatus || 'connecting',
    qr: global.qrCodeString || null,
    botName: getBotName(),
    aiProvider: aiProvider,
    activeModel: activeModel
  })
})

// Endpoint untuk mengganti model AI dari dashboard
app.post('/api/model', (req, res) => {
  try {
    const { provider, model } = req.body
    const validModels = {
      gemini: ['gemini-3.1-flash-lite', 'gemini-3.5-flash'],
      groq: ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile']
    }

    if (!validModels[provider] || !validModels[provider].includes(model)) {
      return res.status(400).json({ success: false, error: 'Model tidak valid' })
    }

    updateEnv('AI_PROVIDER', provider)
    if (provider === 'gemini') {
      updateEnv('GEMINI_MODEL', model)
    } else {
      updateEnv('GROQ_MODEL', model)
    }

    res.json({ success: true, aiProvider: provider, activeModel: model })
  } catch (err) {
    console.error('Gagal mengganti model AI:', err)
    res.status(500).json({ success: false, error: err.message })
  }
})

// Endpoint untuk membaca knowledge.txt
app.get('/api/knowledge', (req, res) => {
  const knowledgePath = path.join(__dirname, '../knowledge.txt')
  let content = ''
  if (fs.existsSync(knowledgePath)) {
    content = fs.readFileSync(knowledgePath, 'utf-8')
  }
  res.json({ content })
})

// Endpoint untuk memperbarui knowledge.txt
app.post('/api/knowledge', (req, res) => {
  try {
    const { content } = req.body
    const knowledgePath = path.join(__dirname, '../knowledge.txt')
    fs.writeFileSync(knowledgePath, content || '', 'utf-8')
    res.json({ success: true })
  } catch (err) {
    console.error('Gagal menulis knowledge.txt:', err)
    res.status(500).json({ success: false, error: err.message })
  }
})

// Endpoint untuk membaca estimasi usage/kuota AI harian
app.get('/api/usage', (req, res) => {
  res.json(getTodayUsage())
})

// Endpoint untuk reset estimasi usage/kuota AI hari ini
app.post('/api/usage/reset', (req, res) => {
  res.json({ success: true, usage: resetTodayUsage() })
})

// Endpoint untuk daftar obrolan aktif dari data/
app.get('/api/chats', (req, res) => {
  try {
    const dataDir = path.join(__dirname, '../data')
    if (!fs.existsSync(dataDir)) {
      return res.json({ chats: [] })
    }

    const files = fs.readdirSync(dataDir).filter(file => file.endsWith('.json'))
    const chats = files.map(file => {
      const filePath = path.join(dataDir, file)
      const id = file.replace('.json', '')
      let messageCount = 0
      try {
        const fileContent = fs.readFileSync(filePath, 'utf-8')
        const history = JSON.parse(fileContent)
        messageCount = Array.isArray(history) ? history.filter(m => m.role !== 'system').length : 0
      } catch (e) {
        console.error(`Gagal membaca riwayat chat file ${file}:`, e)
      }
      return { id, messageCount }
    })

    res.json({ chats })
  } catch (err) {
    console.error('Gagal membaca data chat:', err)
    res.status(500).json({ error: err.message })
  }
})

// Endpoint untuk detail riwayat chat berdasarkan ID
app.get('/api/chats/:id', (req, res) => {
  try {
    const { id } = req.params
    const filePath = path.join(__dirname, '../data', `${id}.json`)
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Chat tidak ditemukan' })
    }
    const fileContent = fs.readFileSync(filePath, 'utf-8')
    const history = JSON.parse(fileContent)
    res.json({ history })
  } catch (err) {
    console.error(`Gagal membaca chat detail untuk ${req.params.id}:`, err)
    res.status(500).json({ error: err.message })
  }
})

// Mulai Server Web Dashboard
function startWebServer() {
  const PORT = process.env.PORT || 3000
  app.listen(PORT, () => {
    console.log('\n==================================================')
    console.log(`🌐 Dashboard web berjalan di http://localhost:${PORT}`)
    console.log('==================================================\n')
  }).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`⚠️ Port ${PORT} sudah digunakan, dashboard web mungkin sudah berjalan.`)
    } else {
      console.error('Gagal menjalankan server web:', err)
    }
  })
}

// Jalankan Bot
startBot().catch(err => console.error('Gagal menjalankan bot:', err))

// Jalankan Web Server
startWebServer()
