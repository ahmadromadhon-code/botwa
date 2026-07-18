const axios = require('axios')
require('dotenv').config()

const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').replace(/['"]/g, '').trim()

/**
 * Transcribes audio buffer using Groq Whisper API.
 * @param {Buffer} audioBuffer 
 * @param {string} mimetype 
 * @returns {Promise<string>} Transcribed text
 */
async function transcribeAudio(audioBuffer, mimetype) {
  try {
    if (!GROQ_API_KEY) {
      throw new Error('Groq API Key belum dikonfigurasi di file .env Anda.')
    }

    // Tentukan ekstensi berdasarkan mimetype
    let ext = 'ogg'
    if (mimetype.includes('mp4')) ext = 'mp4'
    else if (mimetype.includes('mpeg') || mimetype.includes('mp3')) ext = 'mp3'
    else if (mimetype.includes('wav')) ext = 'wav'
    else if (mimetype.includes('webm')) ext = 'webm'

    console.log(`[STT] Mengirim audio ke Groq Whisper (${audioBuffer.length} bytes, ext: ${ext})...`)

    const formData = new FormData()
    const blob = new Blob([audioBuffer], { type: mimetype })
    
    formData.append('file', blob, `voice_note.${ext}`)
    formData.append('model', 'whisper-large-v3')
    // Jangan set language agar Whisper auto-detect bahasa VN apa pun.

    const response = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', formData, {
      headers: {
        'Authorization': `Bearer ${GROQ_API_KEY}`
      },
      timeout: 30000
    })

    const text = response.data?.text || ''
    console.log(`[STT] Berhasil transkripsi: "${text}"`)
    return text
  } catch (error) {
    console.error('[STT] Gagal transkripsi audio:', error.response?.data || error.message)
    throw error
  }
}

module.exports = { transcribeAudio }
