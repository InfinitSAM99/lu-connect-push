const http = require('http');
const fs = require('fs');
const { Expo } = require('expo-server-sdk');

const port = process.env.PORT || 3000;
const expo = new Expo();

// Simple file-based storage for tokens (We will move this to Supabase later)
const TOKEN_FILE = 'tokens.json';
let pushTokens = [];

// Load tokens on startup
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
  // CORS Headers so your React Native app can talk to it
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // 1. Health Check (Cron job hits this)
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('LU Connect push service alive\n');
    return;
  }

  // 2. Register Token (App hits this)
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
        res.end(JSON.stringify({ success: true, message: 'Token registered' }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
    return;
  }

  // 3. Send Push Notification (Supabase or Admin hits this)
  if (req.method === 'POST' && req.url === '/send') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const { title, message } = data;

        if (!title || !message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing title or message' }));
          return;
        }

        if (pushTokens.length === 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, message: 'No tokens registered yet' }));
          return;
        }

        // Prepare the messages
        const messages = pushTokens.map(token => ({
          to: token,
          sound: 'default',
          title: title,
          body: message,
        }));

        // Send them via Expo
        const chunks = expo.chunkPushNotifications(messages);
        const tickets = [];
        for (let chunk of chunks) {
          try {
            const ticketChunk = await expo.sendPushNotificationsAsync(chunk);
            tickets.push(...ticketChunk);
          } catch (error) {
            console.error('Error sending chunk', error);
          }
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, sent: tickets.length }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Server error' }));
      }
    });
    return;
  }

  // 404 for anything else
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found\n');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`LU Connect Push Server listening on port ${port}`);
});
