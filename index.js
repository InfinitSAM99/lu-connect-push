const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { Expo } = require('expo-server-sdk');
const { AccessToken } = require('livekit-server-sdk');

const port = process.env.PORT || 3000;
const expo = new Expo();
const NTFY_BASE_URL = 'https://ntfy.sh';

// TODO: Replace these with your actual LiveKit credentials
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'YOUR_API_KEY';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'YOUR_API_SECRET';
const LIVEKIT_URL = process.env.LIVEKIT_URL || 'wss://your-livekit-server-url';

const TOKEN_FILE = 'tokens.json';
let pushTokens = [];

if (fs.existsSync(TOKEN_FILE)) {
  try {
    pushTokens = JSON.parse(fs.readFileSync(TOKEN_FILE));
  } catch (e) {
    console.error('Error loading tokens', e);
  }
}

function saveTokens() {
  fs.writeFileSync(TOKEN_FILE, JSON.stringify(pushTokens));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('LU Connect Backend Alive\n');
    return;
  }

  // --- LIVEKIT TOKEN ENDPOINT ---
  if (req.method === 'POST' && req.url === '/livekit-token') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const { roomName, participantName, participantId } = data;

        if (!roomName || !participantName) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing roomName or participantName' }));
          return;
        }

        const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
          identity: participantId || participantName,
          name: participantName,
          ttl: '2h',
        });

        at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true });

        const token = await at.toJwt();
        const sharedKey = crypto.randomBytes(32).toString('hex');

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ token, url: LIVEKIT_URL, sharedKey }));
      } catch (e) {
        console.error('LiveKit error:', e);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Failed to generate token' }));
      }
    });
    return;
  }

  // --- EXISTING NOTIFICATION ENDPOINTS ---
  if (req.method === 'POST' && req.url === '/register') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const token = data.token;
        if (!token || !Expo.isExpoPushToken(token)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid Expo push token' }));
          return;
        }
        if (!pushTokens.includes(token)) {
          pushTokens.push(token);
          saveTokens();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/send-ntfy') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const record = data.record || data;

        
        // --- 1. HANDLE INCOMING CALLS ---
        if (data.table === 'active_calls' && record.receiver_id) {
          const receiverId = record.receiver_id;
          const callerId = record.caller_id;
          const callId = record.id;

          // Send a direct data payload to wake up the app and ring
          const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${receiverId}`;
          const https = require('https');
          const url = new URL(topicUrl);
          
          const payload = JSON.stringify({
            type: 'incoming_call',
            callId: callId,
            callerId: callerId,
            isIncoming: true
          });

          const options = {
            hostname: url.hostname,
            path: url.pathname,
            method: 'POST',
            headers: {
              'Title': 'Incoming Call',
              'Priority': 'urgent',
              'Tags': 'phone,ring',
              'Click': `luconnectnative://auth-callback?callId=${callId}&isIncoming=true&callerId=${callerId}`,
              'Content-Length': Buffer.byteLength(payload)
            }
          };

          await new Promise((resolve, reject) => {
            const req = https.request(options, (res) => {
              res.on('data', () => {});
              res.on('end', () => resolve({ ok: res.statusCode === 200 }));
            });
            req.on('error', reject);
            req.write(payload);
            req.end();
          });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true }));
          return;
        }


        // --- 2. HANDLE STANDARD NOTIFICATIONS ---
        const userId = record.user_id || data.userId;
        const title = record.title || data.title || 'LU Connect';
        const message = record.body || record.message || data.message;

        if (!userId || !message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing userId or message' }));
          return;
        }

        const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${userId}`;

        const https = require('https');
        const url = new URL(topicUrl);

        const postData = message;
        const options = {
          hostname: url.hostname,
          path: url.pathname,
          method: 'POST',
          headers: {
            'Title': title,
            'Priority': 'high',
            'Tags': 'chat',
            'Content-Length': Buffer.byteLength(postData)
          }
        };

        const ntfyResponse = await new Promise((resolve, reject) => {
          const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => resolve({ ok: res.statusCode === 200, status: res.statusCode, data }));
          });
          req.on('error', reject);
          req.write(postData);
          req.end();
        });

        if (ntfyResponse.ok) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true }));
        } else {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Ntfy delivery failed' }));
        }
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    });
    return;
  }

  // --- PIXABAY VIDEO PROXY ---
  if (req.method === 'GET' && req.url.startsWith('/pixabay')) {
    try {
      const PIXABAY_API_KEY = '58893004-aca5e93b4a9fec879629cee95';
      const query = 'university,student,technology,africa,education';

      const pixabayUrl = `https://pixabay.com/api/videos/?key=${PIXABAY_API_KEY}&q=${encodeURIComponent(query)}&per_page=10&safesearch=true`;
      const response = await fetch(pixabayUrl);
      const data = await response.json();

      if (!data.hits) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Pixabay fetch failed' }));
        return;
      }

      const formatted = data.hits.map((video) => ({
        id: `pixabay-${video.id}`,
        video_url: video.videos.small?.url || video.videos.tiny?.url,
        thumbnail_url: video.videos.medium?.thumbnail,
        caption: video.tags || 'Campus Life',
        profiles: {
          full_name: 'LU Discover',
          avatar_url: 'https://cdn-icons-png.flaticon.com/512/3135/3135715.png',
        },
        user_id: 'pixabay-bot',
        likes_count: Math.floor(Math.random() * 5000),
        comments_count: Math.floor(Math.random() * 200),
        is_liked: false,
        is_external: true,
      }));

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(formatted));
    } catch (e) {
      console.error('Pixabay Proxy error:', e);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Server error' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found\n');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`LU Connect Backend listening on port ${port}`);
});
