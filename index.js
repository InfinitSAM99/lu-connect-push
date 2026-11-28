const http = require('http');
const fs = require('fs');
const { Expo } = require('expo-server-sdk');

const port = process.env.PORT || 3000;
const expo = new Expo();
const NTFY_BASE_URL = 'https://ntfy.sh';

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
    res.end('LU Connect push service alive\n');
    return;
  }

  if (req.method === 'POST' && req.url === '/register') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const token = data.token;
        console.log('Registering token:', token);

        if (!token || !Expo.isExpoPushToken(token)) {
          console.log('Invalid token rejected:', token);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid Expo push token' }));
          return;
        }

        if (!pushTokens.includes(token)) {
          pushTokens.push(token);
          saveTokens();
          console.log('Token saved successfully! Total tokens:', pushTokens.length);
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
          console.log('Missing userId or message in payload:', data);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing userId or message' }));
          return;
        }

        const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${userId}`;
        console.log(`Sending ntfy to: ${topicUrl}`);

        const ntfyResponse = await fetch(topicUrl, {
          method: 'POST',
          headers: {
            'Title': title,
            'Priority': 'high',
            'Tags': 'chat'
          },
          body: message
        });

        if (ntfyResponse.ok) {
          console.log('Ntfy sent successfully!');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, message: 'Sent via ntfy' }));
        } else {
          const errText = await ntfyResponse.text();
          console.error('Ntfy error:', errText);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Ntfy delivery failed', details: errText }));
        }
      } catch (e) {
        console.error('Error parsing payload:', e);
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
  console.log(`LU Connect Push Server listening on port ${port}`);
});
