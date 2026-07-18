const axios = require('axios')

/**
 * Mengambil informasi cuaca terkini untuk suatu kota menggunakan wttr.in.
 * @param {string} location - Nama kota / lokasi
 * @returns {Promise<object>} Detail cuaca
 */
async function getCurrentWeather(location) {
  try {
    const cleanLocation = location.trim()
    console.log(`[Weather Tool] Memproses cuaca untuk: ${cleanLocation}`)
    const target = `https://wttr.in/${encodeURIComponent(cleanLocation)}?format=j1`
    
    const res = await axios.get(target, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      timeout: 10000
    })

    if (res.data && res.data.current_condition && res.data.current_condition[0]) {
      const current = res.data.current_condition[0]
      const area = res.data.nearest_area?.[0]
      const region = area?.region?.[0]?.value || ''
      const country = area?.country?.[0]?.value || ''
      const fullLoc = region ? `${cleanLocation} (${region}, ${country})` : cleanLocation

      return {
        success: true,
        location: fullLoc,
        temperature: `${current.temp_C}°C`,
        condition: current.weatherDesc?.[0]?.value || 'Tidak diketahui',
        humidity: `${current.humidity}%`,
        windSpeed: `${current.windspeedKmph} km/jam`,
        feelsLike: `${current.FeelsLikeC}°C`
      }
    }
  } catch (err) {
    console.error(`[Weather Tool] Gagal memproses cuaca ${location}:`, err.message)
  }
  return { success: false, error: 'Gagal mengambil data cuaca untuk lokasi tersebut.' }
}

module.exports = { getCurrentWeather }
