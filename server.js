const express = require('express');
const cors = require('cors');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;

const { Readable } = require('stream');

app.use(cors());
// app.use(express.static(path.join(__dirname))); // Move static down to avoid masking /api

// Proxy Middleware
app.all('/api*', async (req, res) => {
    const workerBase = 'https://sonicflow-music.sonicflow2025.workers.dev';
    const url = workerBase + req.originalUrl;
    console.log(`[Proxy] ${req.method} -> ${url}`);

    try {
        // Filter headers to avoid Undici/Fetch errors
        const headers = new Headers();
        const forbidden = ['host', 'connection', 'content-length', 'transfer-encoding'];

        for (const [key, value] of Object.entries(req.headers)) {
            if (!forbidden.includes(key.toLowerCase())) {
                headers.set(key, value);
            }
        }
        // Force Host for Cloudflare
        // headers.set('Host', new URL(workerBase).host); // Fetch sets this automatically usually, but let's leave it to fetch.

        const options = {
            method: req.method,
            headers: headers,
            duplex: 'half' // Required for Node fetch with body stream
        };

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            options.body = req; // Stream from client
        }

        // Add User-Agent to satisfy some WAFs
        headers.set('user-agent', 'SonicFlow-Proxy/1.0');

        const response = await fetch(url, options);

        // Buffer the response to avoid premature stream closure
        const buffer = await response.arrayBuffer();
        const bufferLen = buffer.byteLength;

        res.status(response.status);

        response.headers.forEach((val, key) => {
            // Skip content-encoding if we decode it (fetch does auto-decode)
            if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'content-length') {
                res.setHeader(key, val);
            }
        });

        res.setHeader('Content-Length', bufferLen);
        res.send(Buffer.from(buffer));

    } catch (err) {
        console.error("Proxy Error Details:", err);
        if (err.cause) console.error("Cause:", err.cause);

        const causeMsg = err.cause ? err.cause.message : err.message;
        res.status(502).send(`Proxy Error: ${causeMsg} (Check Server Console)`);
    }
});

app.use(express.static(path.join(__dirname)));

// Serve index.html for the root route
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Basic error handling
app.use((req, res, next) => {
    res.status(404).send('Resource not found');
});

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
    console.log(`> Proxy enabled: http://localhost:${PORT}/api -> Worker`);
});
