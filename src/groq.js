require('dotenv').config()
const axios = require('axios')

const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').replace(/['"]/g, '').trim()

async function askAI(messages) {
  try {
    const hasImage = messages.some(m => m.media)
    const activeModel = hasImage ? 'llama-3.2-11b-vision-preview' : (process.env.GROQ_MODEL || 'llama-3.1-8b-instant')

    // Format pesan untuk mendukung Vision API jika ada media/gambar
    const formattedMessages = messages.map(m => {
      if (m.role === 'user' && m.media) {
        return {
          role: m.role,
          content: [
            { type: 'text', text: m.content || '' },
            {
              type: 'image_url',
              image_url: {
                url: `data:${m.media.mimeType};base64,${m.media.data}`
              }
            }
          ]
        }
      }
      return {
        role: m.role,
        content: m.content
      }
    })

    const response = await axios.post(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        model: activeModel,
        messages: formattedMessages,
        max_tokens: 1000
      },
      {
        headers: {
          'Authorization': `Bearer ${GROQ_API_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    )
    return response.data.choices[0].message.content
  } catch (error) {
    console.error('Groq error:', error.response?.data || error.message)
    return 'Maaf, saya sedang mengalami gangguan (Groq). Silakan coba lagi ya! 😊'
  }
}

module.exports = { askAI }
