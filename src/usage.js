const fs = require('fs')
const path = require('path')

const USAGE_PATH = path.join(__dirname, '../data/usage.json')

function getTodayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
}

function ensureUsageFile() {
  const dir = path.dirname(USAGE_PATH)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  if (!fs.existsSync(USAGE_PATH)) {
    fs.writeFileSync(USAGE_PATH, JSON.stringify({ days: {} }, null, 2), 'utf-8')
  }
}

function readUsage() {
  try {
    ensureUsageFile()
    return JSON.parse(fs.readFileSync(USAGE_PATH, 'utf-8'))
  } catch (err) {
    console.error('Gagal membaca usage.json:', err)
    return { days: {} }
  }
}

function writeUsage(data) {
  ensureUsageFile()
  fs.writeFileSync(USAGE_PATH, JSON.stringify(data, null, 2), 'utf-8')
}

function getDailyLimit() {
  const raw = Number(process.env.DAILY_AI_LIMIT || 1500)
  return Number.isFinite(raw) && raw > 0 ? raw : 1500
}

function getTodayUsage() {
  const usage = readUsage()
  const today = getTodayKey()
  const day = usage.days?.[today] || {
    date: today,
    requests: 0,
    success: 0,
    failed: 0,
    byProvider: {},
    byModel: {},
    lastError: null,
    updatedAt: null
  }
  const limit = getDailyLimit()

  return {
    ...day,
    limit,
    remaining: Math.max(limit - (day.requests || 0), 0),
    isEstimated: true
  }
}

function recordAIUsage({ provider, model, success = true, error = null }) {
  const usage = readUsage()
  const today = getTodayKey()
  if (!usage.days) usage.days = {}
  if (!usage.days[today]) {
    usage.days[today] = {
      date: today,
      requests: 0,
      success: 0,
      failed: 0,
      byProvider: {},
      byModel: {},
      lastError: null,
      updatedAt: null
    }
  }

  const day = usage.days[today]
  const providerKey = provider || 'unknown'
  const modelKey = model || 'unknown'

  day.requests += 1
  if (success) day.success += 1
  else day.failed += 1
  day.byProvider[providerKey] = (day.byProvider[providerKey] || 0) + 1
  day.byModel[modelKey] = (day.byModel[modelKey] || 0) + 1
  day.lastError = error ? String(error).slice(0, 500) : day.lastError
  day.updatedAt = new Date().toISOString()

  writeUsage(usage)
  return getTodayUsage()
}

function resetTodayUsage() {
  const usage = readUsage()
  const today = getTodayKey()
  if (!usage.days) usage.days = {}
  usage.days[today] = {
    date: today,
    requests: 0,
    success: 0,
    failed: 0,
    byProvider: {},
    byModel: {},
    lastError: null,
    updatedAt: new Date().toISOString()
  }
  writeUsage(usage)
  return getTodayUsage()
}

function formatUsageText() {
  const data = getTodayUsage()
  const provider = (process.env.AI_PROVIDER || 'gemini').toUpperCase()
  const model = provider === 'GEMINI'
    ? (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite')
    : (process.env.GROQ_MODEL || 'llama-3.1-8b-instant')

  return `📊 *Status Kuota AI Hari Ini*\n\n` +
    `Provider: *${provider}*\n` +
    `Model: \`${model}\`\n` +
    `Request hari ini: *${data.requests} / ${data.limit}*\n` +
    `Estimasi sisa: *${data.remaining} request*\n` +
    `Berhasil: ${data.success}\n` +
    `Gagal: ${data.failed}\n\n` +
    `Catatan: angka ini tracking lokal bot, bukan kuota resmi Google/Groq.`
}

module.exports = {
  getTodayUsage,
  recordAIUsage,
  resetTodayUsage,
  formatUsageText
}
