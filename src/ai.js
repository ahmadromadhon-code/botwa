require('dotenv').config()
const groq = require('./groq')
const gemini = require('./gemini')
const { recordAIUsage } = require('./usage')

function getActiveModel(provider) {
  return provider === 'gemini'
    ? (process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite')
    : (process.env.GROQ_MODEL || 'llama-3.1-8b-instant')
}

async function askAI(messages) {
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase()
  const activeProvider = provider === 'groq' ? 'groq' : 'gemini'
  const model = getActiveModel(activeProvider)

  try {
    const reply = activeProvider === 'groq'
      ? await groq.askAI(messages)
      : await gemini.askAI(messages)

    const failedReply = String(reply || '').startsWith('Maaf, saya sedang mengalami gangguan') ||
      String(reply || '').includes('API Key')
    recordAIUsage({ provider: activeProvider, model, success: !failedReply, error: failedReply ? reply : null })
    return reply
  } catch (err) {
    recordAIUsage({ provider: activeProvider, model, success: false, error: err.message })
    throw err
  }
}

module.exports = { askAI }
