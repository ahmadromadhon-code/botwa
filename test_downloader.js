const axios = require('axios');

async function run() {
  const target = 'https://api.cobalt.blackcat.sweeux.org/';
  const urls = [
    { type: 'Instagram Reel (Original)', url: 'https://www.instagram.com/reel/C8C8XvSPGzR/' },
    { type: 'Instagram Post (Alternative)', url: 'https://www.instagram.com/p/CGkS84Znd1A/' },
    { type: 'YouTube Video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }
  ];

  console.log(`--- Testing Cobalt server: ${target} ---`);
  for (const item of urls) {
    console.log(`\nTesting ${item.type}: ${item.url}`);
    try {
      const res = await axios.post(target, {
        url: item.url,
      }, {
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        },
        timeout: 10000
      });
      console.log(`[SUCCESS] Status: ${res.status}`);
      console.log('Response Data:', JSON.stringify(res.data, null, 2));
    } catch (err) {
      let errMsg = err.message;
      if (err.response) {
        errMsg = `${err.response.status} - ${typeof err.response.data === 'object' ? JSON.stringify(err.response.data) : String(err.response.data).substring(0, 200)}`;
      }
      console.log(`[FAILED] -> ${errMsg}`);
    }
  }
}

run();














