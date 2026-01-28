/**
 * Cloudflare Worker API for SonicFlowMusic
 * Security: Defense-in-Depth (Strict CORS, JWT, Headlines, Limits, Logging)
 */

// --- CONFIGURATION ---
const ALLOWED_ORIGINS = [
    'https://sonicflowmusic.com',
    'https://sonicflow-music.pages.dev',
    'http://127.0.0.1:5500',
    'http://localhost:5500',
    'http://localhost:3000'
];

// Security Headers to apply to ALL responses
const SECURITY_HEADERS = {
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload', // HSTS (2 years)
    'X-Content-Type-Options': 'nosniff', // Prevent MIME sniffing
    'X-Frame-Options': 'DENY', // Prevent Clickjacking
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // API CSP: mostly 'none' because it acts as data-only. 
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none';"
};

// Request Limits
const MAX_BODY_SIZE_SONG = 100 * 1024 * 1024; // 100MB for audio uploads (Per File)
const MAX_BODY_SIZE_DEFAULT = 100 * 1024; // 100KB for metadata/auth

// --- LOGGER ---
const logger = {
    info: (event, data) => console.log(JSON.stringify({ level: 'info', event, timestamp: new Date().toISOString(), ...data })),
    warn: (event, data) => console.warn(JSON.stringify({ level: 'warn', event, timestamp: new Date().toISOString(), ...data })),
    error: (event, data) => console.error(JSON.stringify({ level: 'error', event, timestamp: new Date().toISOString(), ...data })),
};

// --- RATE LIMITER (In-Memory per Isolate) ---
const RATE_LIMITS = {
    LOGIN: { windowMs: 60 * 1000, max: 5 }, // 5 attempts per minute
    UPLOAD: { windowMs: 60 * 1000, max: 50 }, // 50 uploads per minute
    DEFAULT: { windowMs: 60 * 1000, max: 100 } // 100 requests per minute
};

const rateLimiter = new Map();

function checkRateLimit(ip, type = 'DEFAULT') {
    const limit = RATE_LIMITS[type];
    const key = `${ip}:${type}`;
    const now = Date.now();

    let record = rateLimiter.get(key);
    if (!record) {
        record = { count: 0, startTime: now };
        rateLimiter.set(key, record);
    }

    // Reset window if passed
    if (now - record.startTime > limit.windowMs) {
        record.count = 0;
        record.startTime = now;
    }

    record.count++;

    // Cleanup old keys periodically (basic Map maintenance)
    if (rateLimiter.size > 10000) rateLimiter.clear();

    if (record.count > limit.max) {
        return false; // Rate limit exceeded
    }
    return true;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const path = url.pathname;
        const method = request.method;
        const origin = request.headers.get('Origin');
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

        // 1. ORIGIN CHECK & CORS
        // Allow strictly specific origins or *.pages.dev for previews
        const isAllowed = ALLOWED_ORIGINS.includes(origin) || (origin && origin.endsWith('.pages.dev'));

        const corsHeaders = {
            'Access-Control-Allow-Origin': isAllowed ? origin : 'null',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization, Admin-Key',
            ...SECURITY_HEADERS // Merge security headers here
        };

        if (method === 'OPTIONS') {
            return new Response(null, { headers: corsHeaders });
        }

        try {
            // 2. SIZE PROTECTION
            const contentLength = parseInt(request.headers.get('Content-Length') || '0');
            const limit = path.includes('/upload') ? MAX_BODY_SIZE_SONG : MAX_BODY_SIZE_DEFAULT;
            if (contentLength > limit) {
                logger.warn('payload_too_large', { ip, path, size: contentLength, limit });
                return new Response(JSON.stringify({ error: 'Payload too large' }), { status: 413, headers: corsHeaders });
            }

            // Health Check
            if (path === '/' || path === '/health' || path === '/api/health') {
                return new Response(JSON.stringify({
                    status: 'OK',
                    version: '3.0-hardened',
                    admin_secret_set: !!env.ADMIN_SECRET
                }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }

            // --- PUBLIC ENDPOINTS (Songs, Albums, Download) ---

            // Songs LIST
            if ((path === '/api/songs' || path === '/api/songs/') && method === 'GET') {
                const category = url.searchParams.get('category');
                const album = url.searchParams.get('album');
                const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 100); // Cap limit
                const orderBy = url.searchParams.get('order') || 'created_at';
                const search = url.searchParams.get('search');

                let query = 'SELECT * FROM songs';
                const params = [];
                const conditions = [];

                // Sanitize input simply by using parameterized queries (Already doing this, good!)
                // Extra check: prevent wildcards in search if desired, but SQL LIKE needs them.
                if (search) {
                    conditions.push("(title LIKE ? OR artist LIKE ?)");
                    params.push(`%${search}%`);
                    params.push(`%${search}%`);
                }

                if (category) {
                    if (category === 'for-you') {
                        conditions.push("(category LIKE ? OR is_favorite = 1)");
                        params.push(`%${category}%`);
                    } else {
                        conditions.push("category LIKE ?");
                        params.push(`%${category}%`);
                    }
                }

                if (album) {
                    conditions.push("album_name = ?");
                    params.push(album);
                }

                if (conditions.length > 0) {
                    query += ' WHERE ' + conditions.join(' AND ');
                }

                const allowedOrders = ['downloads', 'plays', 'created_at'];
                const safeOrder = allowedOrders.includes(orderBy) ? orderBy : 'created_at';

                query += ` ORDER BY ${safeOrder} DESC LIMIT ?`;
                params.push(limit);

                const { results } = await env.DB.prepare(query).bind(...params).all();
                return new Response(JSON.stringify(results), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }

            // Albums LIST (GET for search, POST for batch fetch by names)
            if (path === '/api/albums') {
                if (method === 'GET') {
                    const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 100);
                    const search = url.searchParams.get('search');

                    let query = 'SELECT * FROM Albums';
                    const params = [];

                    if (search) {
                        query += ' WHERE album_name LIKE ? OR artist_name LIKE ?';
                        params.push(`%${search}%`);
                        params.push(`%${search}%`);
                    }

                    query += ' ORDER BY created_at DESC LIMIT ?';
                    params.push(limit);

                    const { results } = await env.DB.prepare(query).bind(...params).all();
                    return new Response(JSON.stringify(results), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                if (method === 'POST') {
                    const { albumNames } = await request.json();
                    if (!albumNames || !Array.isArray(albumNames) || albumNames.length === 0) {
                        return new Response(JSON.stringify([]), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                    }

                    // Dynamically build IN clause
                    const placeholders = albumNames.map(() => '?').join(',');
                    const query = `SELECT * FROM Albums WHERE album_name IN (${placeholders})`;
                    const { results } = await env.DB.prepare(query).bind(...albumNames).all();

                    return new Response(JSON.stringify(results), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }
            }

            // Carousel LIST
            if (path === '/api/carousel' && method === 'GET') {
                const query = 'SELECT * FROM carousel_slides ORDER BY created_at DESC';
                const { results } = await env.DB.prepare(query).all();
                return new Response(JSON.stringify(results), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }

            // Single Song
            if ((path === '/api/songs/single') && method === 'GET') {
                const id = url.searchParams.get('id');
                if (!id) return new Response('Missing ID', { status: 400, headers: corsHeaders });
                const song = await env.DB.prepare('SELECT * FROM songs WHERE id = ?').bind(id).first();
                if (!song) return new Response('Song not found', { status: 404, headers: corsHeaders });
                return new Response(JSON.stringify(song), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }

            // Single Album
            if ((path === '/api/albums/single') && method === 'GET') {
                const id = url.searchParams.get('id');
                if (!id) return new Response('Missing ID', { status: 400, headers: corsHeaders });
                const album = await env.DB.prepare('SELECT * FROM Albums WHERE id = ?').bind(id).first();
                if (!album) return new Response('Album not found', { status: 404, headers: corsHeaders });
                return new Response(JSON.stringify(album), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }

            // Proxy Cover Art (Fix for CORS on downloads)
            if (path === '/api/proxy-cover' && method === 'GET') {
                const imageUrl = url.searchParams.get('url');
                if (!imageUrl) return new Response('Missing URL', { status: 400, headers: corsHeaders });

                let objectKey;
                try {
                    // Extract key from standard R2 URL or Custom Domain
                    // Format: https://pub-xxx.r2.dev/covers/timestamp-name.jpg
                    const u = new URL(imageUrl);
                    objectKey = u.pathname.slice(1); // Remove leading slash
                } catch (e) {
                    objectKey = imageUrl; // Fallback if just a path
                }

                // Safety: Ensure we aren't proxying random internet things, only our bucket
                // (Though .get(key) only works on our bucket anyway, so it is safe by definition of the binding)

                const object = await env.BUCKET.get(objectKey);
                if (!object) {
                    return new Response('Cover not found', { status: 404, headers: corsHeaders });
                }

                const headers = new Headers(corsHeaders);
                object.writeHttpMetadata(headers);
                headers.set('etag', object.httpEtag);
                headers.set('Cache-Control', 'public, max-age=31536000'); // Cache aggressively for speed

                return new Response(object.body, { headers });
            }

            // Download (Streaming) - PROTECTED FROM ABUSE VIA HASH/SIGNED URLS in future, but verifying ID exists is step 1.
            if (path === '/api/download' && method === 'GET') {
                const id = url.searchParams.get('id');
                if (!id) return new Response('Missing ID', { status: 400, headers: corsHeaders });

                const song = await env.DB.prepare('SELECT title, artist, audio_url FROM songs WHERE id = ?').bind(id).first();
                if (!song || !song.audio_url) return new Response('Song not found', { status: 404, headers: corsHeaders });

                let audioKey;
                try {
                    const audioUrlObj = new URL(song.audio_url);
                    audioKey = audioUrlObj.pathname.slice(1);
                } catch (e) {
                    audioKey = song.audio_url;
                }

                const object = await env.BUCKET.get(audioKey);
                if (!object) {
                    logger.error('download_file_missing', { id, audioKey });
                    return new Response('File not found', { status: 404, headers: corsHeaders });
                }

                const headers = new Headers(corsHeaders);
                headers.set('etag', object.httpEtag);
                headers.set('Cache-Control', 'no-store'); // Don't cache downloads on edge to count stats accurately? Or allow cache? 'public' is better for speed.
                // Let's us 'no-store' to ensure we can count stats if we had a middleware, but for cost savings, caching is better.
                // Let's stick to safe defaults.

                const cleanTitle = song.title ? song.title.replace(/[^\w\s-]/gi, '') : 'audio';
                const cleanArtist = song.artist ? song.artist.replace(/[^\w\s-]/gi, '') : 'artist';
                headers.set('Content-Disposition', `attachment; filename="${cleanTitle} - ${cleanArtist}.mp3"`);
                headers.set('Content-Type', 'audio/mpeg');

                return new Response(object.body, { headers });
            }

            // RPC Actions
            if (path === '/api/rpc/increment_plays' && method === 'POST') {
                const { row_id } = await request.json();
                if (row_id) await env.DB.prepare('UPDATE songs SET plays = COALESCE(plays, 0) + 1 WHERE id = ?').bind(row_id).run();
                return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }
            if (path === '/api/rpc/increment_downloads' && method === 'POST') {
                const { row_id } = await request.json();
                if (row_id) await env.DB.prepare('UPDATE songs SET downloads = COALESCE(downloads, 0) + 1 WHERE id = ?').bind(row_id).run();
                return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }
            if (path === '/api/rpc/like' && method === 'POST') {
                const { row_id, action } = await request.json();
                if (row_id) {
                    const q = action === 'increment' ? 'UPDATE songs SET likes = COALESCE(likes, 0) + 1 WHERE id = ?' : 'UPDATE songs SET likes = MAX(0, COALESCE(likes, 0) - 1) WHERE id = ?';
                    await env.DB.prepare(q).bind(row_id).run();
                }
                return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
            }


            // --- ADMIN ENDPOINTS (SECURED) ---
            if (path.startsWith('/api/admin')) {

                // JWT Verification Middleware
                const verifyToken = async (req) => {
                    const authHeader = req.headers.get('Authorization');
                    if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
                    const token = authHeader.split(' ')[1];
                    try {
                        const isValid = await verifyJWT(token, env.ADMIN_SECRET);
                        return isValid;
                    } catch (e) {
                        return false;
                    }
                };

                // LOGIN
                if (path === '/api/admin/login' && method === 'POST') {
                    if (!checkRateLimit(ip, 'LOGIN')) {
                        logger.warn('rate_limit_exceeded', { ip, type: 'LOGIN' });
                        return new Response(JSON.stringify({ error: 'Too Many Requests' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                    }
                    const body = await request.json();
                    const password = body.password;

                    if (password !== env.ADMIN_SECRET) {
                        logger.warn('login_failed', {
                            ip,
                            secret_defined: !!env.ADMIN_SECRET,
                            password_provided: !!password
                        }); // Log bad login attempt
                        return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                    }

                    logger.info('login_success', { ip });
                    const token = await signJWT({ role: 'admin', ip, exp: Date.now() + (24 * 60 * 60 * 1000) }, env.ADMIN_SECRET);
                    return new Response(JSON.stringify({ success: true, token }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Verify Auth for all other routes
                const isAuthenticated = await verifyToken(request);
                if (!isAuthenticated) {
                    logger.warn('unauthorized_access_attempt', { ip, path });
                    return new Response(JSON.stringify({ error: 'Unauthorized: Invalid or Expired Token' }), { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // --- Protected Actions ---

                // Toggle Favorite
                if (path === '/api/admin/toggle-favorite' && method === 'POST') {
                    const { id, is_favorite } = await request.json();
                    await env.DB.prepare('UPDATE songs SET is_favorite = ? WHERE id = ?').bind(is_favorite ? 1 : 0, id).run();
                    logger.info('admin_action', { action: 'toggle_favorite', id, is_favorite });
                    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Upload
                if (path === '/api/admin/upload' && method === 'PUT') {
                    if (!checkRateLimit(ip, 'UPLOAD')) {
                        logger.warn('rate_limit_exceeded', { ip, type: 'UPLOAD' });
                        return new Response(JSON.stringify({ error: 'Too Many Requests' }), { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                    }
                    // Note: In a larger app, we'd use Signed URLs for client-side upload to avoid Worker CPU limits.
                    // For now, this proxy is fine but strict limits are key (checked above).
                    const filename = url.searchParams.get('filename');
                    if (!filename) return new Response('Missing filename', { status: 400, headers: corsHeaders });

                    // Sanitize filename? R2 handles keys generally well, but avoid weird chars
                    if (filename.includes('..') || filename.includes('//')) {
                        return new Response('Invalid filename', { status: 400, headers: corsHeaders });
                    }

                    await env.BUCKET.put(filename, request.body);
                    logger.info('file_uploaded', { filename });
                    return new Response(JSON.stringify({ key: filename }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Insert Song
                if (path === '/api/admin/songs' && method === 'POST') {
                    const song = await request.json();
                    const now = new Date().toISOString();
                    // Validate
                    if (!song.title || !song.artist) return new Response("Invalid Meta", { status: 400, headers: corsHeaders });

                    await env.DB.prepare('INSERT INTO songs (title, artist, album_name, category, cover_url, audio_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
                        .bind(song.title, song.artist, song.album_name, song.category, song.cover_url, song.audio_url, now).run();
                    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Delete Song
                if (path === '/api/admin/songs' && method === 'DELETE') {
                    const id = parseInt(url.searchParams.get('id'));
                    if (isNaN(id)) return new Response('Invalid ID', { status: 400, headers: corsHeaders });

                    // Get file URLs for R2 cleanup
                    const song = await env.DB.prepare('SELECT audio_url, cover_url FROM songs WHERE id = ?')
                        .bind(id)
                        .first();

                    if (song) {
                        // Delete files from R2 (Silent failure to allow DB record removal)
                        const deleteFile = async (fileUrl) => {
                            try {
                                if (fileUrl && fileUrl.includes('.r2.dev/')) {
                                    const key = fileUrl.split('.r2.dev/')[1];
                                    if (key) await env.BUCKET.delete(key);
                                }
                            } catch (e) {
                                console.error(`[Worker] Failed to delete R2 file ${fileUrl}:`, e);
                            }
                        };
                        await deleteFile(song.audio_url);
                        await deleteFile(song.cover_url);
                    }

                    const result = await env.DB.prepare('DELETE FROM songs WHERE id = ?')
                        .bind(id)
                        .run();

                    logger.info('song_deleted', { id, changes: result.meta.changes });
                    return new Response(JSON.stringify({ success: true, changes: result.meta.changes }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Insert Album
                if (path === '/api/admin/albums' && method === 'POST') {
                    const album = await request.json();
                    const now = new Date().toISOString();
                    await env.DB.prepare('INSERT INTO Albums (album_name, artist_name, cover_image_url, created_at) VALUES (?, ?, ?, ?)')
                        .bind(album.album_name, album.artist_name, album.cover_image_url, now).run();
                    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }

                // Delete Album
                if (path === '/api/admin/albums' && method === 'DELETE') {
                    const id = parseInt(url.searchParams.get('id'));
                    if (isNaN(id)) return new Response('Invalid ID', { status: 400, headers: corsHeaders });

                    try {
                        // 1. Fetch album name to find associated songs (songs table uses album_name, NOT album_id)
                        const album = await env.DB.prepare('SELECT album_name FROM Albums WHERE id = ?').bind(id).first();

                        if (album) {
                            const albumName = album.album_name;

                            // Get associated songs from DB & R2
                            const songs = await env.DB.prepare('SELECT id, audio_url, cover_url FROM songs WHERE album_name = ?')
                                .bind(albumName)
                                .all();

                            const deleteFile = async (fileUrl) => {
                                try {
                                    if (fileUrl && fileUrl.includes('.r2.dev/')) {
                                        const key = fileUrl.split('.r2.dev/')[1];
                                        if (key) await env.BUCKET.delete(key);
                                    }
                                } catch (e) {
                                    console.error(`[Worker] Failed to delete R2 file ${fileUrl}:`, e);
                                }
                            };

                            for (const song of (songs.results || [])) {
                                await deleteFile(song.audio_url);
                                await deleteFile(song.cover_url);
                            }

                            // Delete tracks
                            await env.DB.prepare('DELETE FROM songs WHERE album_name = ?').bind(albumName).run();
                        }

                        // 2. Delete album record (Table name is Albums)
                        const result = await env.DB.prepare('DELETE FROM Albums WHERE id = ?').bind(id).run();

                        logger.info('album_deleted', { id, changes: result.meta?.changes });
                        return new Response(JSON.stringify({ success: true, changes: result.meta?.changes }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                    } catch (err) {
                        logger.error('album_delete_error', { id, message: err.message });
                        throw err; // Let the main catch-block handle it
                    }
                }

                // Carousel
                if (path === '/api/admin/carousel' && method === 'POST') {
                    const slide = await request.json();
                    const now = new Date().toISOString();
                    if (slide.id) {
                        await env.DB.prepare('UPDATE carousel_slides SET image_url = ?, title = ?, subtitle = ? WHERE id = ?')
                            .bind(slide.image_url, slide.title, slide.subtitle, slide.id).run();
                    } else {
                        await env.DB.prepare('INSERT INTO carousel_slides (image_url, title, subtitle, created_at) VALUES (?, ?, ?, ?)')
                            .bind(slide.image_url, slide.title, slide.subtitle, now).run();
                    }
                    return new Response(JSON.stringify({ success: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
                }
            }

            return new Response('Not Found', { status: 404, headers: corsHeaders });

        } catch (err) {
            // 3. ERROR MASKING
            const errorId = crypto.randomUUID();
            logger.error('internal_server_error', { errorId, message: err.message, stack: err.stack });

            // Return safe error to client
            return new Response(JSON.stringify({
                error: 'Internal Server Error',
                reference_id: errorId
            }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
    }
};

// --- JWT Utils (Web Crypto API) ---
async function signJWT(payload, secret) {
    const header = { alg: 'HS256', typ: 'JWT' };
    const encodedHeader = btoaUrl(JSON.stringify(header));
    const encodedPayload = btoaUrl(JSON.stringify(payload));
    const data = `${encodedHeader}.${encodedPayload}`;
    const signature = await sign(data, secret);
    return `${data}.${signature}`;
}

async function verifyJWT(token, secret) {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [header, payload, signature] = parts;
    const data = `${header}.${payload}`;
    const expectedSignature = await sign(data, secret);
    if (signature !== expectedSignature) return false;
    const decodedPayload = JSON.parse(atobUrl(payload));
    if (decodedPayload.exp < Date.now()) return false;
    return true;
}

async function sign(data, secret) {
    const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign']
    );
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
    return btoaUrl(String.fromCharCode(...new Uint8Array(signature)));
}

function btoaUrl(str) {
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function atobUrl(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    return atob(str);
}
