const http = require('http');
const crypto = require('crypto');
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

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method === 'GET' && req.url === '/') { res.writeHead(200); res.end('Alive\n'); return; }

  if (req.method === 'POST' && req.url === '/livekit-token') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { roomName, participantName, participantId } = JSON.parse(body);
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
      } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: 'Error' })); }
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

        if (data.table === 'active_calls' && record.receiver_id) {
          const { receiver_id, caller_id, id: callId } = record;
          const topicUrl = `${NTFY_BASE_URL}/lu-connect-user-${receiver_id}`;
          
          const payload = JSON.stringify({
            type: 'incoming_call',
            callId: callId,
            callerId: caller_id,
            callerName: record.caller_name || 'Someone'
          });

          const https = require('https');
          const url = new URL(topicUrl);
          const options = {
            hostname: url.hostname, path: url.pathname, method: 'POST',
            headers: {
              'Title': 'Incoming Call',
              'Priority': 'urgent',
              'Tags': 'phone,ring',
              'Content-Length': Buffer.byteLength(payload)
            }
          };

          await new Promise((resolve, reject) => {
            const req = https.request(options, (res) => { res.on('data', () => {}); res.on('end', resolve); });
            req.on('error', reject);
            req.write(payload); req.end();
          });

          res.writeHead(200); res.end(JSON.stringify({ success: true }));
          return;
        }
      } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: 'Error' })); }
    });
    return;
  }

  res.writeHead(404); res.end('Not found\n');
});

server.listen(port, '0.0.0.0', () => console.log(`Listening on ${port}`));
