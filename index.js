const http = require('http');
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

        // Generate the token
        const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
          identity: participantId || participantName,
          name: participantName,
          ttl: '2h',
        });

        at.addGrant({ roomJoin: true, room: roomName, canPublish: true, canSubscribe: true });

        const token = await at.toJwt();

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ token, url: LIVEKIT_URL }));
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
        const userId = record.user_id || data.userId;
        const title = record.title || data.title || 'LU Connect';
        const message = record.body || record.message || data.message;
        
        if (!userId || !message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing userId or message' }));
          return;
        }

        const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${userId}`;
        const ntfyResponse = await fetch(topicUrl, {
          method: 'POST',
          headers: { 'Title': title, 'Priority': 'high', 'Tags': 'chat' },
          body: message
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

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found\n');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`LU Connect Backend listening on port ${port}`);
});
