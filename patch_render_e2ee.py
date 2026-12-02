file_path = 'index.js'

with open(file_path, 'r') as f:
    content = f.read()

# 1. Add crypto import at the top
content = content.replace(
    "const http = require('http');",
    "const http = require('http');\nconst crypto = require('crypto');"
)

# 2. Add sharedKey generation to the LiveKit endpoint
content = content.replace(
    "        const token = await at.toJwt();\n\n        res.writeHead(200, { 'Content-Type': 'application/json' });\n        res.end(JSON.stringify({ token, url: LIVEKIT_URL }));",
    "        const token = await at.toJwt();\n\n        // Generate the E2EE Shared Key\n        const sharedKey = crypto.randomBytes(32).toString('hex');\n\n        res.writeHead(200, { 'Content-Type': 'application/json' });\n        res.end(JSON.stringify({ token, url: LIVEKIT_URL, sharedKey }));"
)

with open(file_path, 'w') as f:
    f.write(content)

print("✅ index.js patched with E2EE key generation!")
