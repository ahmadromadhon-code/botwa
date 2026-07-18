const fs = require('fs')
const path = require('path')
const DATA_DIR = path.join(__dirname, '../data')
const MAX_HISTORY = 5

// Buat direktori data jika belum ada
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
}

function getHistoryFile(from) {
  const cleanId = String(from || '')
    .replace('@s.whatsapp.net', '')
    .replace('@c.us', '')
    .replace('@lid', '')
    .replace('@broadcast', '')
    .replace('@g.us', '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
  return path.join(DATA_DIR, `${cleanId}.json`)
}

function getHistory(from) {
  const file = getHistoryFile(from)
  if (!fs.existsSync(file)) return []
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch (error) {
    console.error(`Gagal membaca riwayat untuk ${from}:`, error.message)
    return []
  }
}

function saveHistory(from, messages) {
  const file = getHistoryFile(from)
  const limited = messages.slice(-MAX_HISTORY)
  try {
    fs.writeFileSync(file, JSON.stringify(limited, null, 2))
  } catch (error) {
    console.error(`Gagal menyimpan riwayat untuk ${from}:`, error.message)
  }
}

function resetHistory(from) {
  const file = getHistoryFile(from)
  if (fs.existsSync(file)) {
    try {
      fs.unlinkSync(file)
      return true
    } catch (error) {
      console.error(`Gagal menghapus riwayat untuk ${from}:`, error.message)
      return false
    }
  }
  return false
}

module.exports = { getHistory, saveHistory, resetHistory }
