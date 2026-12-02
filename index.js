const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const { AccessToken } = require('livekit-server-sdk');

const port = process.env.PORT || 3000;
const NTFY_BASE_URL = 'https://ntfy.sh';

const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'YOUR_API_KEY';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'YOUR_API_SECRET';
const LIVEKIT_URL = process.env.LIVEKIT_URL || 'wss://your-livekit-server-url';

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

  // --- CALL TRIGGER / NOTIFICATION ENDPOINT ---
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

          const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${receiverId}`;
          const https = require('https');
          const url = new URL(topicUrl);

          // We send data that forces the OS to treat this as a CALL, not a text message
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
              'Priority': 'urgent', // Forces heads-up notification
              'Tags': 'phone,ring',
              'X-Call': 'true', // Custom header if you want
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

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found\n');
});

server.listen(port, '0.0.0.0', () => {
  console.log(`LU Connect Backend listening on port ${port}`);
});
