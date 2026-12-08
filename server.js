require('dotenv').config();

const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme123';
const SESSION_SECRET = process.env.SESSION_SECRET || 'default-dev-secret-change-me';
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB) || 50;

const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const PLAYLIST_FILE = path.join(DATA_DIR, 'playlist.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const ALLOWED_VIDEO_EXT = new Set(['.mp4', '.webm']);

/** Load playlist state from disk, creating an empty one if missing. */
function loadPlaylist() {
  try {
    if (fs.existsSync(PLAYLIST_FILE)) {
      const raw = fs.readFileSync(PLAYLIST_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        pinnedId: parsed.pinnedId || null,
        updatedAt: parsed.updatedAt || Date.now()
      };
    }
  } catch (err) {
    console.error('Failed to read playlist.json:', err.message);
  }
  return { items: [], pinnedId: null, updatedAt: Date.now() };
}

/** Persist playlist state atomically to disk. */
function savePlaylist(state) {
  state.updatedAt = Date.now();
  const tmpFile = `${PLAYLIST_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, PLAYLIST_FILE);
}

let playlist = loadPlaylist();

// Track live display screens connected via Server-Sent Events (SSE)
const sseClients = new Set();

function broadcastUpdate() {
  const payload = JSON.stringify({ updatedAt: playlist.updatedAt });
  for (const client of sseClients) {
    try {
      client.write(`event: update\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

// Keep SSE connections alive through proxies (Nginx)
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000);

// --- Cookie-based Authentication Helpers ---
const COOKIE_NAME = 'signage_auth';

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function isAuthenticated(req) {
  const cookies = parseCookies(req.headers.cookie);
  return Boolean(verifyToken(cookies[COOKIE_NAME]));
}

function requireAuth(req, res, next) {
  if (!isAuthenticated(req)) {
    return res.status(401).json({ error: 'Unauthorized. Please log in.' });
  }
  next();
}

// --- File Upload Configuration ---
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    cb(null, unique);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_IMAGE_EXT.has(ext) || ALLOWED_VIDEO_EXT.has(ext)) {
      return cb(null, true);
    }
    cb(new Error('Unsupported file type. Allowed: JPG, PNG, WEBP, GIF, MP4, WEBM.'));
  }
});

app.use(express.json());
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));

// --- Page Routes ---
app.get('/', (_req, res) => {
  res.redirect('/display');
});

app.get('/display', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'display.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

// --- Auth API ---
app.get('/api/auth/check', (req, res) => {
  res.json({ authenticated: isAuthenticated(req) });
});

app.post('/api/login', (req, res) => {
  const password = String(req.body?.password || '');
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Incorrect password.' });
  }
  const token = signToken({ role: 'admin', exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`
  );
  res.json({ ok: true });
});

app.post('/api/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

// --- Public Display API ---
app.get('/api/display', (_req, res) => {
  const toClientItem = (item) => ({
    id: item.id,
    url: `/uploads/${item.filename}`,
    type: item.type,
    durationSec: item.durationSec
  });

  if (playlist.pinnedId) {
    const pinned = playlist.items.find((i) => i.id === playlist.pinnedId);
    if (pinned) {
      return res.json({
        mode: 'pinned',
        items: [toClientItem(pinned)],
        updatedAt: playlist.updatedAt
      });
    }
  }

  const visible = playlist.items.filter((i) => i.visible).map(toClientItem);
  res.json({
    mode: 'playlist',
    items: visible,
    updatedAt: playlist.updatedAt
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ updatedAt: playlist.updatedAt })}\n\n`);
  sseClients.add(res);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// --- Admin API ---
app.get('/api/items', requireAuth, (_req, res) => {
  res.json({
    items: playlist.items.map((item) => ({
      ...item,
      url: `/uploads/${item.filename}`
    })),
    pinnedId: playlist.pinnedId,
    connectedScreens: sseClients.size,
    maxFileSizeMb: MAX_FILE_SIZE_MB
  });
});

app.post('/api/upload', requireAuth, (req, res) => {
  upload.array('files', 20)(req, res, (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: `File exceeds the ${MAX_FILE_SIZE_MB} MB limit.` });
      }
      return res.status(400).json({ error: err.message || 'Upload failed.' });
    }

    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ error: 'Please select at least one image or video.' });
    }

    const durationSec = Math.max(2, Math.min(3600, Number(req.body?.durationSec) || 10));
    const added = [];

    for (const file of files) {
      const ext = path.extname(file.originalname).toLowerCase();
      const type = ALLOWED_VIDEO_EXT.has(ext) ? 'video' : 'image';
      const item = {
        id: crypto.randomUUID(),
        filename: file.filename,
        originalName: file.originalname,
        type,
        durationSec,
        visible: true,
        createdAt: Date.now()
      };
      playlist.items.push(item);
      added.push({ ...item, url: `/uploads/${item.filename}` });
    }

    savePlaylist(playlist);
    broadcastUpdate();
    res.status(201).json({ items: added });
  });
});

app.patch('/api/items/:id', requireAuth, (req, res) => {
  const item = playlist.items.find((i) => i.id === req.params.id);
  if (!item) {
    return res.status(404).json({ error: 'Item not found.' });
  }

  if (typeof req.body?.visible === 'boolean') {
    item.visible = req.body.visible;
    if (!item.visible && playlist.pinnedId === item.id) {
      playlist.pinnedId = null;
    }
  }

  if (req.body?.durationSec !== undefined) {
    const dur = Number(req.body.durationSec);
    if (!Number.isNaN(dur)) {
      item.durationSec = Math.max(2, Math.min(3600, Math.round(dur)));
    }
  }

  savePlaylist(playlist);
  broadcastUpdate();
  res.json({ item: { ...item, url: `/uploads/${item.filename}` } });
});

app.post('/api/items/reorder', requireAuth, (req, res) => {
  const order = req.body?.order;
  if (!Array.isArray(order)) {
    return res.status(400).json({ error: 'Invalid order array.' });
  }

  const byId = new Map(playlist.items.map((i) => [i.id, i]));
  const reordered = [];
  for (const id of order) {
    if (byId.has(id)) {
      reordered.push(byId.get(id));
      byId.delete(id);
    }
  }
  for (const remaining of byId.values()) {
    reordered.push(remaining);
  }

  playlist.items = reordered;
  savePlaylist(playlist);
  broadcastUpdate();
  res.json({ ok: true });
});

app.post('/api/pin/:id', requireAuth, (req, res) => {
  const item = playlist.items.find((i) => i.id === req.params.id);
  if (!item) {
    return res.status(404).json({ error: 'Item not found.' });
  }
  item.visible = true;
  playlist.pinnedId = item.id;
  savePlaylist(playlist);
  broadcastUpdate();
  res.json({ pinnedId: playlist.pinnedId });
});

app.post('/api/unpin', requireAuth, (_req, res) => {
  playlist.pinnedId = null;
  savePlaylist(playlist);
  broadcastUpdate();
  res.json({ ok: true });
});

app.delete('/api/items/:id', requireAuth, (req, res) => {
  const idx = playlist.items.findIndex((i) => i.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Item not found.' });
  }

  const [removed] = playlist.items.splice(idx, 1);
  if (playlist.pinnedId === removed.id) {
    playlist.pinnedId = null;
  }

  const filePath = path.join(UPLOADS_DIR, removed.filename);
  fs.unlink(filePath, (err) => {
    if (err && err.code !== 'ENOENT') {
      console.error('Failed to delete file:', err.message);
    }
  });

  savePlaylist(playlist);
  broadcastUpdate();
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Campus Screen Controller running on http://0.0.0.0:${PORT}`);
  console.log(`  Admin Panel:    http://localhost:${PORT}/admin`);
  console.log(`  Display Screen: http://localhost:${PORT}/display`);
});
