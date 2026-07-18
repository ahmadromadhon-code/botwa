require('dotenv').config()
const { GoogleGenAI } = require('@google/genai')

// Inisialisasi GoogleGenAI. Jika API key kosong, akan di-handle saat request
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').replace(/['"]/g, '').trim()
let ai = null
if (GEMINI_API_KEY && GEMINI_API_KEY !== 'isi_api_key_gemini_kamu') {
  ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY })
}



const weatherTool = {
  name: 'getCurrentWeather',
  description: 'Dapatkan informasi cuaca terkini untuk kota/lokasi tertentu.',
  parameters: {
    type: 'OBJECT',
    properties: {
      location: {
        type: 'STRING',
        description: 'Nama kota atau lokasi, contoh: Jakarta, Bandung, Tokyo'
      }
    },
    required: ['location']
  }
}

async function askAI(messages) {
  const MODEL = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  try {
    if (!ai) {
      // Coba inisialisasi ulang jika API Key baru diisi
      const currentKey = (process.env.GEMINI_API_KEY || '').replace(/['"]/g, '').trim()
      if (currentKey && currentKey !== 'isi_api_key_gemini_kamu') {
        ai = new GoogleGenAI({ apiKey: currentKey })
      } else {
        return 'Maaf, API Key Gemini belum dikonfigurasi di file .env Anda.'
      }
    }

    const systemMessage = messages.find(m => m.role === 'system')
    const chatMessages = messages.filter(m => m.role !== 'system')
    
    // Format pesan agar sesuai dengan SDK Gemini (mendukung multimodal/image)
    const contents = chatMessages.map(m => {
      const parts = [{ text: m.content || '' }]
      if (m.role === 'user' && m.media) {
        parts.push({
          inlineData: {
            mimeType: m.media.mimeType,
            data: m.media.data
          }
        })
      }
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: parts
      }
    })

    const tools = [
      { googleSearch: {} },
      { functionDeclarations: [weatherTool] }
    ]

    let response
    let toolCallsCount = 0
    const maxToolCalls = 5 // Mencegah infinite loop

    while (true) {
      try {
        response = await ai.models.generateContent({
          model: MODEL,
          contents: contents,
          config: {
            systemInstruction: systemMessage?.content,
            tools: tools
          }
        })
      } catch (searchError) {
        console.warn('Google Search Grounding / Tool Calling failed, retrying with standard generation...', searchError.message)
        // Fallback ke pemanggilan standar tanpa tools
        response = await ai.models.generateContent({
          model: MODEL,
          contents: contents,
          config: {
            systemInstruction: systemMessage?.content
          }
        })
        break
      }

      const functionCall = response.functionCalls?.[0]
      if (!functionCall || toolCallsCount >= maxToolCalls) {
        break
      }

      toolCallsCount++
      console.log(`[Gemini Tool] Model meminta panggilan fungsi: ${functionCall.name} dengan argumen:`, functionCall.args)

      let result = null
      if (functionCall.name === 'getCurrentWeather') {
        const { getCurrentWeather } = require('./weather')
        result = await getCurrentWeather(functionCall.args.location)
      } else {
        result = { error: 'Fungsi tidak dikenal.' }
      }

      console.log(`[Gemini Tool] Hasil eksekusi fungsi:`, result)

      // Tambahkan panggilan fungsi model ke riwayat contents
      contents.push({
        role: 'model',
        parts: [{
          functionCall: {
            name: functionCall.name,
            args: functionCall.args,
            id: functionCall.id
          }
        }]
      })

      // Tambahkan respons fungsi ke riwayat contents
      contents.push({
        role: 'tool',
        parts: [{
          functionResponse: {
            name: functionCall.name,
            response: result,
            id: functionCall.id
          }
        }]
      })
    }

    return response.text
  } catch (error) {
    console.error('Gemini error:', error?.message || error)
    return 'Maaf, saya sedang mengalami gangguan (Gemini). Silakan coba lagi ya! 😊'
  }
}

module.exports = { askAI }
