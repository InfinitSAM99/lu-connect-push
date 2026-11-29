const fs = require('fs');
const file = 'index.js';
let content = fs.readFileSync(file, 'utf8');

// Replace the send-ntfy logic with a safer version
const oldLogic = `const topicUrl = \`\${NTFY_BASE_URL}/lu-connect-user-\${userId}\`;
        const ntfyResponse = await fetch(topicUrl, {
          method: 'POST',
          headers: { 'Title': title, 'Priority': 'high', 'Tags': 'chat' },
          body: message
        });`;

const newLogic = `const topicUrl = \`\${NTFY_BASE_URL}/lu-connect-user-\${userId}\`;
        
        // Use native https module to avoid fetch compatibility issues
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
        });`;

content = content.replace(oldLogic, newLogic);
fs.writeFileSync(file, content);
console.log('Updated send-ntfy to use native https module');
