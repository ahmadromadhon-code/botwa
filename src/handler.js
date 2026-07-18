const { resetHistory } = require('./history')

function getBotName() {
  if (process.env.BOT_NAME && process.env.BOT_NAME !== 'CS Bot') {
    return process.env.BOT_NAME
  }
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase()
  return provider === 'groq' ? 'Groq Bot' : 'Gemini Bot'
}

function handleCommand(from, text) {
  const msgText = text.trim()
  const lowerMsg = msgText.toLowerCase()

  if (lowerMsg === '!reset') {
    resetHistory(from)
    return 'Riwayat percakapan Anda telah berhasil direset. Mari kita mulai obrolan baru! 🧹'
  }

  if (lowerMsg === '!info') {
    const provider = process.env.AI_PROVIDER || 'gemini'
    const botName = getBotName()
    return `🤖 *${botName} Info* 🤖\n\n` +
           `• *Status:* Aktif & Siap Melayani\n` +
           `• *AI Engine:* ${provider.toUpperCase()}\n\n` +
           `*Perintah yang Tersedia:*\n` +
           `• \`!reset\` - Menghapus riwayat percakapan Anda.\n` +
           `• \`!info\` - Menampilkan informasi status bot ini.\n` +
           `• \`/stiker\` - Jadikan gambar sebagai stiker WhatsApp (Kirim gambar dengan caption \`/stiker\` atau balas gambar lama dengan \`/stiker\`).\n` +
           `• \`/download [link]\` - Mengunduh video/media dari TikTok, IG, FB, atau YouTube (Bisa disingkat \`/dl [link]\`).\n` +
           `• \`/restart\` - Merestart proses bot secara otomatis.\n` +
           `• \`/clearchat\` - Membersihkan seluruh obrolan WhatsApp Anda dengan bot dan menghapus memori AI.\n` +
           `• \`/model\` - Menampilkan menu dan mengganti model AI yang aktif.`
  }

  return null
}

module.exports = { handleCommand }
