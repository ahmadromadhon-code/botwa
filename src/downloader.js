const axios = require('axios')
const fs = require('fs')
const path = require('path')
const { fbdl } = require('ruhend-scraper')
const { youtube } = require('btch-downloader')

const TMP_DIR = path.join(__dirname, '../tmp')
const XTERM_KEY = 'AIzaybQl6WinKVcqZTAy' // API key from original project

// Ensure tmp directory exists
if (!fs.existsSync(TMP_DIR)) {
  fs.mkdirSync(TMP_DIR, { recursive: true })
}

/**
 * Detects if a message contains a supported social media link.
 * @param {string} text 
 * @returns {object|null}
 */
function detectMediaLink(text) {
  if (!text) return null

  // TikTok regex
  const tiktokMatch = text.match(/(?:https?:\/\/)?(?:www\.)?(?:tiktok\.com\/@[a-zA-Z0-9_.]+\/video\/\d+|vt\.tiktok\.com\/[a-zA-Z0-9_\-]+|vm\.tiktok\.com\/[a-zA-Z0-9_\-]+)/i)
  if (tiktokMatch) {
    return { platform: 'tiktok', url: tiktokMatch[0] }
  }

  // Instagram regex
  const instagramMatch = text.match(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[a-zA-Z0-9_\-]+/i)
  if (instagramMatch) {
    return { platform: 'instagram', url: instagramMatch[0] }
  }

  // Facebook regex
  const facebookMatch = text.match(/(?:https?:\/\/)?(?:www\.)?(?:facebook\.com|fb\.watch|fb\.gg)\/[a-zA-Z0-9_\.\-\/\?=&]+/i)
  if (facebookMatch) {
    return { platform: 'facebook', url: facebookMatch[0] }
  }

  // YouTube regex
  const youtubeMatch = text.match(/(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_\-]{11})/i)
  if (youtubeMatch) {
    return { platform: 'youtube', url: youtubeMatch[0] }
  }

  return null
}

/**
 * Downloads a file from a URL and saves it to the tmp folder.
 * @param {string} url 
 * @param {string} prefix 
 * @param {string} ext 
 * @returns {Promise<string>} Path to local file
 */
async function saveRemoteFile(url, prefix, ext) {
  const fileName = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`
  const filePath = path.join(TMP_DIR, fileName)

  const response = await axios({
    method: 'get',
    url: url,
    responseType: 'stream',
    timeout: 60000
  })

  return new Promise((resolve, reject) => {
    const writer = fs.createWriteStream(filePath)
    response.data.pipe(writer)
    writer.on('finish', () => resolve(filePath))
    writer.on('error', (err) => {
      fs.unlink(filePath, () => {})
      reject(err)
    })
  })
}

/**
 * Downloads TikTok video.
 */
async function downloadTikTok(url) {
  try {
    console.log(`[Downloader] Trying TikWM for TikTok link: ${url}`)
    const res = await axios.get(`https://www.tikwm.com/api/`, {
      params: { url: url },
      timeout: 20000
    })

    if (res.data && res.data.code === 0 && res.data.data) {
      const data = res.data.data
      let mediaUrl = null
      let ext = 'mp4'

      if (data.images && data.images.length > 0) {
        // Post is a slideshow, pick the first image
        mediaUrl = data.images[0]
        ext = 'jpg'
      } else {
        mediaUrl = data.play || data.wmplay
        ext = 'mp4'
      }

      if (mediaUrl) {
        const localPath = await saveRemoteFile(mediaUrl, 'tiktok', ext)
        return { success: true, filePath: localPath, type: ext === 'mp4' ? 'video' : 'image' }
      }
    }
  } catch (err) {
    console.warn(`[Downloader] TikWM failed: ${err.message}. Trying Xterm fallback...`)
  }

  // Fallback to Xterm Scraper
  try {
    const res = await axios.get(`https://aihub.xtermai.xyz/api/downloader/tiktok`, {
      params: { url: url, key: XTERM_KEY },
      timeout: 20000
    })

    if (res.data && res.data.status && res.data.data) {
      const data = res.data.data
      const type = data.type || 'video'
      let mediaUrl = null

      if (data.media && data.media.length > 0) {
        mediaUrl = data.media[0].url
      }

      if (mediaUrl) {
        const ext = type === 'image' ? 'jpg' : 'mp4'
        const localPath = await saveRemoteFile(mediaUrl, 'tiktok', ext)
        return { success: true, filePath: localPath, type: type }
      }
    }
  } catch (err) {
    console.error(`[Downloader] Xterm TikTok failed: ${err.message}`)
  }

  return { success: false, error: 'Gagal mengunduh video TikTok.' }
}

/**
 * Downloads Instagram media.
 */
async function downloadInstagram(url) {
  try {
    console.log(`[Downloader] Downloading Instagram link: ${url}`)
    const res = await axios.get(`https://aihub.xtermai.xyz/api/downloader/instagram`, {
      params: { url: url, key: XTERM_KEY },
      timeout: 25000
    })

    if (res.data && res.data.status && res.data.data && res.data.data.content) {
      const content = res.data.data.content
      const mediaItem = content[0]

      if (mediaItem && mediaItem.url) {
        const type = mediaItem.type || 'video'
        const ext = type === 'image' ? 'jpg' : 'mp4'
        const localPath = await saveRemoteFile(mediaItem.url, 'instagram', ext)
        return { success: true, filePath: localPath, type: type }
      }
    }
  } catch (err) {
    console.error(`[Downloader] Instagram failed: ${err.message}`)
  }

  return { success: false, error: 'Gagal mengunduh media Instagram.' }
}

/**
 * Downloads Facebook media.
 */
async function downloadFacebook(url) {
  try {
    console.log(`[Downloader] Downloading Facebook link using ruhend-scraper: ${url}`)
    const result = await fbdl(url)

    if (result && result.length > 0 && result[0]) {
      const mediaUrl = result[0]
      const localPath = await saveRemoteFile(mediaUrl, 'facebook', 'mp4')
      return { success: true, filePath: localPath, type: 'video' }
    }
  } catch (err) {
    console.error(`[Downloader] Facebook failed: ${err.message}`)
  }

  return { success: false, error: 'Gagal mengunduh media Facebook.' }
}

/**
 * Downloads YouTube video.
 */
async function downloadYouTube(url) {
  try {
    console.log(`[Downloader] Downloading YouTube link using btch-downloader: ${url}`)
    const res = await youtube(url)

    if (res && res.status && res.mp4) {
      const localPath = await saveRemoteFile(res.mp4, 'youtube', 'mp4')
      return { success: true, filePath: localPath, type: 'video' }
    }
  } catch (err) {
    console.error(`[Downloader] YouTube failed: ${err.message}`)
  }

  return { success: false, error: 'Gagal mengunduh video YouTube.' }
}

/**
 * Main wrapper to handle any media link.
 * @param {string} platform 
 * @param {string} url 
 * @returns {Promise<object>} Result object
 */
async function downloadMedia(platform, url) {
  switch (platform) {
    case 'tiktok':
      return downloadTikTok(url)
    case 'instagram':
      return downloadInstagram(url)
    case 'facebook':
      return downloadFacebook(url)
    case 'youtube':
      return downloadYouTube(url)
    default:
      return { success: false, error: 'Platform tidak didukung.' }
  }
}

module.exports = {
  detectMediaLink,
  downloadMedia
}
