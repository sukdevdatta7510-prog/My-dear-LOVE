const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '123456';
const PARTNER_PIN = process.env.PARTNER_PIN || '1402';

// ফ্রি Telegram ব্যাকআপ (Render Environment Variables থেকে নেবে)
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';

const DATA_FILE = path.join(__dirname, 'data.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let dataVersion = Date.now();
const presence = {
  partnerLastSeen: 0,
  adminLastSeen: 0,
  partnerTypingUntil: 0,
  adminTypingUntil: 0
};

const DEFAULT_PROFILES = {
  partner: { name: 'প্রিয় মানুষ', avatar: null },
  admin: { name: 'আমাদের মনের কথা', avatar: null }
};

const hashToken = (val, salt) =>
  crypto.createHash('sha256').update(`${salt}:${val}`).digest('hex');

const PARTNER_TOKEN = hashToken(PARTNER_PIN, 'partner-lock-v2');
const ADMIN_TOKEN = hashToken(ADMIN_PASSWORD, 'admin-lock-v2');
const IS_PROD = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  rc.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const key = parts.shift().trim();
    if (key) list[key] = decodeURIComponent(parts.join('='));
  });
  return list;
}

function cookieOpts(maxAgeMs) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD,
    path: '/',
    maxAge: maxAgeMs
  };
}

function isPartnerAuthed(req) {
  const cookies = parseCookies(req);
  return cookies.partner_auth === PARTNER_TOKEN || req.headers['x-partner-pin'] === PARTNER_PIN;
}

function isAdminAuthed(req) {
  const cookies = parseCookies(req);
  return cookies.admin_auth === ADMIN_TOKEN || req.headers['x-admin-password'] === ADMIN_PASSWORD;
}

function requirePartner(req, res, next) {
  if (isPartnerAuthed(req)) return next();
  return res.status(401).json({ error: 'লক খুলতে সঠিক পিন দাও।' });
}

function requireAnyAuth(req, res, next) {
  if (isPartnerAuthed(req) || isAdminAuthed(req)) return next();
  return res.status(401).json({ error: 'অনুমতি নেই।' });
}

function requireAdmin(req, res, next) {
  if (!isAdminAuthed(req)) {
    return res.status(401).json({ error: 'পাসওয়ার্ড সঠিক নয়!' });
  }
  if (parseCookies(req).admin_auth !== ADMIN_TOKEN) {
    res.cookie('admin_auth', ADMIN_TOKEN, cookieOpts(24 * 60 * 60 * 1000));
  }
  next();
}

// ---------- Telegram অটো-ব্যাকআপ ----------
async function backupToTelegram(msg, partnerName) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  if (msg.sender !== 'partner') return;

  const baseUrl = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;
  const timeStr = new Date(msg.createdAt).toLocaleString('bn-BD', {
    dateStyle: 'medium',
    timeStyle: 'short'
  });

  const captionLines = [
    `💌 ${partnerName || 'প্রিয় মানুষ'} (${timeStr})`,
    msg.mood ? `মুড: ${msg.mood}` : '',
    msg.need ? `চাহিদা: ${msg.need}` : '',
    msg.replyTo ? `↩️ রিপ্লাই: "${msg.replyTo.snippet}"` : '',
    msg.text ? `\n${msg.text}` : ''
  ].filter(Boolean);
  const fullCaption = captionLines.join('\n').slice(0, 1000);

  try {
    if (msg.text || msg.mood || (!msg.audioFile && msg.mediaFiles.length === 0)) {
      await fetch(`${baseUrl}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: fullCaption })
      });
    }

    if (msg.audioFile) {
      const filePath = path.join(UPLOAD_DIR, path.basename(msg.audioFile));
      if (fs.existsSync(filePath)) {
        const buffer = fs.readFileSync(filePath);
        const form = new FormData();
        form.append('chat_id', TELEGRAM_CHAT_ID);
        form.append('caption', `🎙️ ভয়েস মেসেজ (${timeStr})${msg.audioDuration ? ' [' + msg.audioDuration + ']' : ''}`);
        form.append('document', new Blob([buffer]), msg.audioFile);
        await fetch(`${baseUrl}/sendDocument`, { method: 'POST', body: form });
      }
    }

    for (const media of (msg.mediaFiles || [])) {
      const filePath = path.join(UPLOAD_DIR, path.basename(media.filename));
      if (!fs.existsSync(filePath)) continue;
      const buffer = fs.readFileSync(filePath);
      const form = new FormData();
      form.append('chat_id', TELEGRAM_CHAT_ID);
      form.append('caption', `${media.type === 'video' ? '🎥 ভিডিও' : '📸 ছবি'} (${timeStr})`);
      form.append('document', new Blob([buffer], { type: media.mimeType || 'application/octet-stream' }), media.filename);
      await fetch(`${baseUrl}/sendDocument`, { method: 'POST', body: form });
    }
  } catch (err) {
    console.error('Telegram backup error:', err.message);
  }
}

// ---------- ফাইল আপলোড কনফিগারেশন ----------
function getSafeExt(file) {
  const origExt = path.extname(file.originalname || '').toLowerCase();
  if (origExt && origExt.length <= 6 && /^\.[a-z0-9]+$/.test(origExt)) return origExt;
  if (file.mimetype.includes('jpeg')) return '.jpg';
  if (file.mimetype.includes('png')) return '.png';
  if (file.mimetype.includes('webp')) return '.webp';
  if (file.mimetype.includes('gif')) return '.gif';
  if (file.mimetype.includes('mp4')) return file.mimetype.startsWith('audio/') ? '.m4a' : '.mp4';
  if (file.mimetype.includes('quicktime')) return '.mov';
  if (file.mimetype.includes('webm')) return '.webm';
  if (file.mimetype.includes('ogg')) return '.ogg';
  return '.bin';
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const prefix = file.fieldname === 'avatar'
      ? 'avatar'
      : file.mimetype.startsWith('image/')
      ? 'photo'
      : file.mimetype.startsWith('video/')
      ? 'video'
      : 'voice';
    cb(null, `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}${getSafeExt(file)}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype.startsWith('audio/') ||
      file.mimetype.startsWith('image/') ||
      file.mimetype.startsWith('video/')
    ) {
      cb(null, true);
    } else {
      cb(new Error('শুধু ছবি, ভিডিও এবং অডিও ফাইল সাপোর্ট করে।'));
    }
  }
});

// প্রোফাইল পিকের জন্য আলাদা আপলোডার (সর্বোচ্চ ৫ MB, শুধু ছবি)
const avatarUpload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('প্রোফাইল পিকের জন্য শুধু ছবি (JPG/PNG/WebP) দেওয়া যাবে।'));
  }
}).single('avatar');

const chatUpload = upload.fields([
  { name: 'voice', maxCount: 1 },
  { name: 'media', maxCount: 5 }
]);

function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    const initial = {
      messages: [],
      visits: [],
      profiles: {
        partner: { ...DEFAULT_PROFILES.partner },
        admin: { ...DEFAULT_PROFILES.admin }
      }
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }

  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const normalized = (parsed.messages || []).map(m => ({
    id: String(m.id),
    sender: m.sender || 'partner',
    mood: m.mood || null,
    need: m.need || null,
    text: m.text || '',
    audioFile: m.audioFile || null,
    audioDuration: m.audioDuration || null,
    mediaFiles: Array.isArray(m.mediaFiles) ? m.mediaFiles : [],
    replyTo: m.replyTo || null,
    reactions: m.reactions && typeof m.reactions === 'object' ? m.reactions : { partner: null, admin: null },
    seen: Boolean(m.seen || m.read),
    createdAt: m.createdAt || new Date().toISOString()
  }));

  normalized.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  const rawP = parsed.profiles || {};
  const profiles = {
    partner: {
      name: (rawP.partner && rawP.partner.name) || DEFAULT_PROFILES.partner.name,
      avatar: (rawP.partner && rawP.partner.avatar) || null
    },
    admin: {
      name: (rawP.admin && rawP.admin.name) || DEFAULT_PROFILES.admin.name,
      avatar: (rawP.admin && rawP.admin.avatar) || null
    }
  };

  return {
    messages: normalized,
    visits: Array.isArray(parsed.visits) ? parsed.visits : [],
    profiles
  };
}

function saveData(data) {
  dataVersion = Date.now();
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function deleteFileIfExists(filename) {
  if (!filename) return;
  const filePath = path.join(UPLOAD_DIR, path.basename(filename));
  if (fs.existsSync(filePath)) {
    try { fs.unlinkSync(filePath); } catch {}
  }
}

function buildReplyPreview(messages, replyToId) {
  if (!replyToId) return null;
  const target = messages.find(m => m.id === String(replyToId));
  if (!target) return null;
  let snippet = target.text ? target.text.slice(0, 70) : '';
  if (!snippet && target.mood) snippet = target.mood;
  if (!snippet && target.mediaFiles.length) snippet = '📸 ছবি/ভিডিও';
  if (!snippet && target.audioFile) snippet = '🎙️ ভয়েস মেসেজ';
  return { id: target.id, sender: target.sender, snippet };
}

function createChatMessage(req, res, sender) {
  const text = (req.body.text || '').trim();
  const mood = (req.body.mood || '').trim() || null;
  const need = (req.body.need || '').trim() || null;
  const replyToId = req.body.replyToId || null;

  const voiceFile = req.files && req.files.voice ? req.files.voice[0] : null;
  const uploadedMedia = req.files && req.files.media ? req.files.media : [];

  const audioFile = voiceFile ? voiceFile.filename : null;
  const audioDuration = req.body.duration || null;
  const mediaFiles = uploadedMedia.map(f => ({
    filename: f.filename,
    type: f.mimetype.startsWith('video/') ? 'video' : 'image',
    mimeType: f.mimetype
  }));

  if (!text && !mood && !audioFile && mediaFiles.length === 0) {
    return res.status(400).json({ error: 'মেসেজ খালি রাখা যাবে না।' });
  }

  const data = loadData();
  const newMessage = {
    id: `${Date.now()}-${Math.round(Math.random() * 1e4)}`,
    sender,
    mood,
    need,
    text,
    audioFile,
    audioDuration,
    mediaFiles,
    replyTo: buildReplyPreview(data.messages, replyToId),
    reactions: { partner: null, admin: null },
    seen: false,
    createdAt: new Date().toISOString()
  };

  data.messages.push(newMessage);
  saveData(data);

  if (sender === 'partner') presence.partnerTypingUntil = 0;
  else presence.adminTypingUntil = 0;

  backupToTelegram(newMessage, data.profiles.partner.name).catch(() => {});

  res.json({ ok: true, message: newMessage, version: dataVersion });
}

function toggleReaction(req, res, who) {
  const emoji = String(req.body.emoji || '').trim();
  const data = loadData();
  const msg = data.messages.find(m => m.id === req.params.id);
  if (!msg) return res.status(404).json({ error: 'মেসেজ পাওয়া যায়নি।' });

  msg.reactions[who] = msg.reactions[who] === emoji ? null : emoji;
  saveData(data);
  res.json({ ok: true, reactions: msg.reactions, version: dataVersion });
}

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

function serveMedia(req, res) {
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'ফাইল পাওয়া যায়নি।' });
  if (req.query.download === '1') return res.download(filePath, safeName);
  res.sendFile(filePath);
}

app.get('/api/media/:filename', requireAnyAuth, serveMedia);
app.get('/api/audio/:filename', requireAnyAuth, serveMedia);

// ---------- প্রোফাইল ও নাম পরিবর্তনের API (দুজনের জন্যই) ----------
app.get('/api/profiles', requireAnyAuth, (req, res) => {
  const data = loadData();
  res.json({ profiles: data.profiles, version: dataVersion });
});

// target = 'partner' অথবা 'admin' — যে কেউ নিজের বা অন্যজনের নাম ও ছবি বদলাতে পারবে
app.post('/api/profiles/:target', requireAnyAuth, avatarUpload, (req, res) => {
  const target = req.params.target;
  if (target !== 'partner' && target !== 'admin') {
    if (req.file) deleteFileIfExists(req.file.filename);
    return res.status(400).json({ error: 'অবৈধ প্রোফাইল।' });
  }

  const data = loadData();
  const profile = data.profiles[target];

  if (typeof req.body.name === 'string') {
    const cleanName = req.body.name.trim().slice(0, 30);
    if (cleanName) profile.name = cleanName;
  }

  if (req.file) {
    deleteFileIfExists(profile.avatar);
    profile.avatar = req.file.filename;
  } else if (req.body.removeAvatar === '1') {
    deleteFileIfExists(profile.avatar);
    profile.avatar = null;
  }

  saveData(data);
  res.json({ ok: true, profiles: data.profiles, version: dataVersion });
});

// ---------- পার্টনার (প্রিয় মানুষ) API ----------
app.get('/api/partner/status', (req, res) => {
  res.json({ unlocked: isPartnerAuthed(req) });
});

app.post('/api/partner/login', (req, res) => {
  const pin = String(req.body.pin || '').trim();
  if (pin === PARTNER_PIN) {
    res.cookie('partner_auth', PARTNER_TOKEN, cookieOpts(7 * 24 * 60 * 60 * 1000));
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'পিনটি মিলছে না! আরেকবার চেষ্টা করো।' });
});

app.post('/api/partner/logout', (req, res) => {
  res.clearCookie('partner_auth', { path: '/' });
  res.json({ ok: true });
});

app.post('/api/visit', requirePartner, (req, res) => {
  const data = loadData();
  const ua = req.headers['user-agent'] || '';
  const device = /mobile|android|iphone|ipad/i.test(ua) ? 'Mobile 📱' : 'Desktop 💻';

  data.visits.unshift({ id: Date.now(), time: new Date().toISOString(), device });
  if (data.visits.length > 200) data.visits = data.visits.slice(0, 200);
  saveData(data);
  res.json({ ok: true });
});

app.get('/api/chat', requirePartner, (req, res) => {
  const now = Date.now();
  presence.partnerLastSeen = now;
  const data = loadData();

  res.json({
    version: dataVersion,
    messages: data.messages,
    profiles: data.profiles,
    otherOnline: now - presence.adminLastSeen < 10000,
    otherTyping: now < presence.adminTypingUntil,
    otherLastSeen: presence.adminLastSeen || null
  });
});

app.post('/api/chat/messages', requirePartner, chatUpload, (req, res) => {
  presence.partnerLastSeen = Date.now();
  createChatMessage(req, res, 'partner');
});

app.post('/api/chat/react/:id', requirePartner, (req, res) => {
  toggleReaction(req, res, 'partner');
});

app.post('/api/chat/seen', requirePartner, (req, res) => {
  const data = loadData();
  let changed = false;
  data.messages.forEach(m => {
    if (m.sender === 'admin' && !m.seen) { m.seen = true; changed = true; }
  });
  if (changed) saveData(data);
  res.json({ ok: true });
});

app.post('/api/chat/typing', requirePartner, (req, res) => {
  presence.partnerLastSeen = Date.now();
  presence.partnerTypingUntil = Date.now() + 3500;
  res.json({ ok: true });
});

// ---------- অ্যাডমিন (তোমার) API ----------
app.post('/api/admin/login', (req, res) => {
  if (req.body.password === ADMIN_PASSWORD) {
    res.cookie('admin_auth', ADMIN_TOKEN, cookieOpts(24 * 60 * 60 * 1000));
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'ভুল পাসওয়ার্ড' });
});

app.get('/api/admin/data', requireAdmin, (req, res) => {
  const now = Date.now();
  if (req.query.live === '1') presence.adminLastSeen = now;
  const data = loadData();
  res.json({
    version: dataVersion,
    messages: data.messages,
    visits: data.visits,
    profiles: data.profiles,
    otherOnline: now - presence.partnerLastSeen < 10000,
    otherTyping: now < presence.partnerTypingUntil,
    otherLastSeen: presence.partnerLastSeen || null
  });
});

app.post('/api/admin/messages', requireAdmin, chatUpload, (req, res) => {
  presence.adminLastSeen = Date.now();
  createChatMessage(req, res, 'admin');
});

app.post('/api/admin/react/:id', requireAdmin, (req, res) => {
  toggleReaction(req, res, 'admin');
});

app.post('/api/admin/seen', requireAdmin, (req, res) => {
  const data = loadData();
  let changed = false;
  data.messages.forEach(m => {
    if (m.sender === 'partner' && !m.seen) { m.seen = true; changed = true; }
  });
  if (changed) saveData(data);
  res.json({ ok: true });
});

app.post('/api/admin/typing', requireAdmin, (req, res) => {
  presence.adminLastSeen = Date.now();
  presence.adminTypingUntil = Date.now() + 3500;
  res.json({ ok: true });
});

app.delete('/api/admin/messages/:id', requireAdmin, (req, res) => {
  const data = loadData();
  const msg = data.messages.find(m => m.id === req.params.id);
  if (msg) {
    deleteFileIfExists(msg.audioFile);
    (msg.mediaFiles || []).forEach(f => deleteFileIfExists(f.filename));
  }
  data.messages = data.messages.filter(m => m.id !== req.params.id);
  saveData(data);
  res.json({ ok: true, version: dataVersion });
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'ফাইল সাইজ নির্ধারিত সীমার চেয়ে বড়!' });
  }
  if (err) {
    return res.status(400).json({ error: err.message || 'ফাইল আপলোডে সমস্যা হয়েছে।' });
  }
  next();
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
