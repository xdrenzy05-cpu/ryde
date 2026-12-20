'use strict';
/**
 * RydeHaul server - zero dependencies (only Node.js built-ins).
 *  - REST API under /api/*  (JSON)
 *  - serves the web app in /public
 *  - data is stored in data/db.json (created and seeded on first run)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA, 'db.json');
const UPLOADS = path.join(DATA, 'uploads');
const UPLOAD_BAK = path.join(DATA, 'upload-backups'); // previous copies of the .enc documents
const PUB = path.join(__dirname, 'public');

// The secret signs login tokens and encrypts uploaded documents.
// On the school PC it is created once in data/.secret. In real deployment set it in the hosting panel.
function loadSecret() {
  if (process.env.SECRET) return process.env.SECRET;
  const file = path.join(DATA, '.secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* first run */ }
  fs.mkdirSync(DATA, { recursive: true });
  const s = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}
const SECRET = loadSecret();

// Business rules
const DEPOSIT_RATE = 0.2;   // security deposit = 20% of rental + distance fee
const ROAD_FACTOR = 1.3;    // straight-line km x 1.3 = estimated road km
const AVG_KMH = 50;         // used for the arrival estimate
const GEOFENCE_COOLDOWN_MS = 2 * 60 * 1000;
const CONTRACT_VERSION = '1.0'; // rental contract text version that the renter signs

/* ---------- small helpers ---------- */
const now = () => new Date().toISOString();
const todayStr = () => new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10); // Philippine date (UTC+8)
const uid = p => p + '_' + crypto.randomBytes(5).toString('hex');
const str = x => String(x ?? '').trim();
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const bad = (status, msg) => { const e = new Error(msg); e.status = status; throw e; };

/* ---------- storage (JSON file, atomic save, rotated backups) ----------
 * Every save keeps the 3 previous copies of db.json:
 *   data/db.json.bak1 (newest)  data/db.json.bak2  data/db.json.bak3 (oldest)
 * On startup, if db.json is corrupted or missing, the server uses the newest
 * backup that is still valid JSON and writes it back to db.json.
 */
const BACKUPS = [DB_FILE + '.bak1', DB_FILE + '.bak2', DB_FILE + '.bak3'];
let db;

function readDb(file) { // returns the data, or null if the file is missing or broken
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!d || !Array.isArray(d.users) || !Array.isArray(d.vehicles) || !Array.isArray(d.bookings)) return null;
    return d;
  } catch { return null; }
}
function migrate() {
  // small migration so an old data folder still works after this update
  db.audit = db.audit || [];
  db.drivers = db.drivers || [];
  db.vehicles.forEach(v => { if (!v.docsStatus) v.docsStatus = 'verified'; });
}
function rotateBackups() {
  try {
    if (!fs.existsSync(DB_FILE) || !readDb(DB_FILE)) return; // never copy a broken file into the backups
    for (let i = BACKUPS.length - 1; i > 0; i--) {
      if (!fs.existsSync(BACKUPS[i - 1])) continue;
      if (fs.existsSync(BACKUPS[i])) fs.unlinkSync(BACKUPS[i]);
      fs.renameSync(BACKUPS[i - 1], BACKUPS[i]);
    }
    fs.copyFileSync(DB_FILE, BACKUPS[0]);
  } catch (e) { console.error('Backup rotate failed:', e.message); }
}
function writeDb() { // atomic: write a temp file, then rename it over db.json
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function save() {
  rotateBackups();
  writeDb();
}
function load() {
  let note = '';
  if (fs.existsSync(DB_FILE)) {
    const d = readDb(DB_FILE);
    if (d) { db = d; migrate(); return; }
    const bad = DB_FILE + '.corrupt-' + Date.now();
    try { fs.renameSync(DB_FILE, bad); } catch { /* keep going */ }
    console.error('WARNING: data/db.json is corrupted. The bad file is kept as ' + path.basename(bad));
  } else {
    note = 'data/db.json is missing.';
  }
  for (const f of BACKUPS) {
    const b = readDb(f);
    if (b) {
      db = b; migrate(); writeDb();
      console.log((note ? note + ' ' : '') + 'Restored data from backup ' + path.basename(f));
      return;
    }
  }
  if (!note) console.error('WARNING: no valid backup was found. Starting again with the demo data.');
  db = seed(); writeDb();
}

/* ---------- security: password hashing and signed tokens ---------- */
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
function checkPw(pw, stored) {
  const [salt, key] = stored.split(':');
  const a = Buffer.from(key, 'hex'), b = crypto.scryptSync(pw, salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const safeEqual = (a, b) => { // compare two strings without leaking how much they match
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const makeToken = u => {
  const p = Buffer.from(JSON.stringify({ id: u.id, exp: Date.now() + 30 * 864e5 })).toString('base64url');
  return p + '.' + sign(p);
};
// Short-lived signed token for the 2FA steps (minutes, not days).
const makeShort = (data, mins) => {
  const p = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + mins * 6e4 })).toString('base64url');
  return p + '.' + sign(p);
};
function readShort(t, purpose) {
  if (!t) return null;
  const [p, s] = String(t).split('.');
  if (!p || !s || !safeEqual(sign(p), s)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    return d.exp > Date.now() && d.purpose === purpose ? d : null;
  } catch { return null; }
}
function userFromToken(t) {
  if (!t) return null;
  const [p, s] = t.split('.');
  if (!p || !s || !safeEqual(sign(p), s)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url').toString());
    return d.exp > Date.now() ? db.users.find(u => u.id === d.id) || null : null;
  } catch { return null; }
}

/* ---------- security: password rule and two-factor authentication (authenticator app, TOTP) ---------- */
const passwordOk = pw => pw.length >= 10 && pw.length <= 200 && /[A-Za-z]/.test(pw) && /\d/.test(pw);
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    val = (val << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpCode(secret, step = Math.floor(Date.now() / 30000)) {
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(step / 2 ** 32), 0); msg.writeUInt32BE(step >>> 0, 4);
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
function checkTotp(secret, code) { // current code, plus one step before/after for phone clock drift
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const step = Math.floor(Date.now() / 30000);
  return [step - 1, step, step + 1].some(s => safeEqual(totpCode(secret, s), c));
}
const totpUri = (secret, email) =>
  `otpauth://totp/RydeHaul:${encodeURIComponent(email)}?secret=${secret}&issuer=RydeHaul&digits=6&period=30&algorithm=SHA1`;
const recoveryHash = (code, u) => crypto.createHmac('sha256', SECRET)
  .update(u.id + '|' + String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
const newRecoveryCodes = () => Array.from({ length: 8 }, () =>
  crypto.randomBytes(4).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
function setupResponse(u) { // first step for an account that has no authenticator yet
  // Keep the same key if the user logs in again before finishing setup, so the entry in the app stays correct.
  const secret = u.pending2FA?.secret || b32encode(crypto.randomBytes(20));
  u.pending2FA = { secret, at: now() }; save();
  return { twoFactor: 'setup', setupToken: makeShort({ uid: u.id, purpose: '2fa-setup', secret }, 30), secret, otpauth: totpUri(secret, u.email) };
}
// Trusted browser: after a correct 2FA code, this browser can skip the code for 30 days.
const TRUST_DAYS = 30;
function deviceLabel(req) {
  const ua = str(req?.headers?.['user-agent']);
  if (/Android/i.test(ua)) return 'Android browser';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone or iPad browser';
  if (/Windows/i.test(ua)) return 'Windows browser';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac browser';
  return 'Browser';
}
function trustDevice(u, req) {
  const t = Date.now();
  u.trustedDevices = (u.trustedDevices || []).filter(d => Date.parse(d.expiresAt) > t).slice(-9); // keep the 10 newest
  const d = { id: uid('dev'), label: deviceLabel(req), createdAt: now(), expiresAt: new Date(t + TRUST_DAYS * 864e5).toISOString() };
  u.trustedDevices.push(d);
  return makeShort({ uid: u.id, did: d.id, purpose: 'device' }, TRUST_DAYS * 24 * 60);
}
function trustedDeviceOk(u, token) {
  const d = readShort(token, 'device');
  return !!(d && d.uid === u.id && (u.trustedDevices || []).some(x => x.id === d.did && Date.parse(x.expiresAt) > Date.now()));
}

/* ---------- geo and pricing ---------- */
const rad = x => x * Math.PI / 180;
function haversine(a, b) { // km between two coordinates
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}
function distToRoute(p, a, b) { // km from point p to the straight route a->b (geofence corridor)
  const k = Math.cos(rad((a.lat + b.lat) / 2));
  const X = q => q.lng * k * 111.32, Y = q => q.lat * 110.574;
  const [px, py, ax, ay, bx, by] = [X(p), Y(p), X(a), Y(a), X(b), Y(b)];
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function quote(v, pickup, dropoff, start, end) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(start) || !re.test(end)) bad(400, 'Choose pick-up and return dates');
  const days = Math.round((new Date(end) - new Date(start)) / 864e5) + 1;
  if (days < 1) bad(400, 'Return date must be on or after the pick-up date');
  const distanceKm = round(haversine(pickup, dropoff) * ROAD_FACTOR, 1);
  const rental = days * v.ratePerDay;
  const distanceFee = Math.round(distanceKm * v.ratePerKm);
  const deposit = Math.round((rental + distanceFee) * DEPOSIT_RATE);
  return { days, distanceKm, rental, distanceFee, deposit, total: rental + distanceFee + deposit,
           etaHours: round(distanceKm / AVG_KMH, 1) };
}
const place = p => {
  const lat = +p?.lat, lng = +p?.lng;
  if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) bad(400, 'Choose valid pick-up and drop-off places');
  return { label: str(p.label).slice(0, 120) || 'Custom', lat, lng };
};

/* ---------- serializers ---------- */
const pubUser = u => {
  const { pass, twoFA, pending2FA, trustedDevices, ...rest } = u;
  return { ...rest, twoFactorEnabled: !!(twoFA && twoFA.enabled) };
};
const avgRating = id => {
  const r = db.reviews.filter(x => x.toId === id);
  return r.length ? round(r.reduce((s, x) => s + x.rating, 0) / r.length, 1) : null;
};
function vehicleOut(v) {
  const owner = db.users.find(u => u.id === v.ownerId);
  const used = v.mileage - v.lastServiceKm;
  return { ...v, ownerName: owner?.name, ownerRating: avgRating(v.ownerId),
           kmToService: v.serviceEveryKm - used, serviceDue: used >= v.serviceEveryKm };
}
function bookingOut(b, viewer) {
  const v = db.vehicles.find(x => x.id === b.vehicleId);
  const renter = db.users.find(u => u.id === b.renterId);
  return { ...b, vehicleName: v?.name, plate: v?.plate, vehicleType: v?.type, renterName: renter?.name,
           renterRating: avgRating(b.renterId), ownerRating: avgRating(v?.ownerId),
           myReview: db.reviews.some(r => r.bookingId === b.id && r.fromId === viewer.id) };
}
const bookingsFor = u => db.bookings.filter(b => {
  if (u.role === 'admin') return true;
  if (u.role === 'renter') return b.renterId === u.id;
  return db.vehicles.find(v => v.id === b.vehicleId)?.ownerId === u.id;
});
const addAlert = (b, v, type, msg) =>
  db.alerts.unshift({ id: uid('al'), bookingId: b?.id, vehicleId: v.id, ownerId: v.ownerId, type, msg, at: now(), read: false });

/* ---------- audit trail (who did what, when) ---------- */
function audit(user, action, entityType, entityId, details = '') {
  db.audit.unshift({ id: uid('au'), userId: user?.id || null, action, entityType: entityType || null,
    entityId: entityId || null, details: str(details).slice(0, 200), at: now() });
  if (db.audit.length > 1000) db.audit.length = 1000; // keep the newest 1000 only
}

/* ---------- simple rate limiter (stops password guessing) ---------- */
const tries = new Map();
function rateLimit(req, key, max, windowMs) {
  const k = key + '|' + (req?.socket?.remoteAddress || '?');
  const t = Date.now();
  const list = (tries.get(k) || []).filter(x => t - x < windowMs);
  if (list.length >= max) bad(429, 'Too many tries. Please wait a few minutes and try again');
  list.push(t); tries.set(k, list);
  if (tries.size > 2000) tries.clear();
}

/* ---------- encrypted document storage (IDs, selfies, OR/CR) ---------- */
// Files are locked with AES-256-GCM. Only the server can open them,
// and only an admin can ask the server to show them.
const FILE_KEY = crypto.scryptSync(SECRET, 'rydehaul-file-key', 32);
function encryptText(plain) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', FILE_KEY, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}
function decryptText(buf) {
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), enc = buf.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', FILE_KEY, iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
// Every .enc document keeps the 3 previous copies in data/upload-backups/:
//   <name>.enc.bak1 (newest) ... <name>.enc.bak3 (oldest)
function readDocFile(file) { // returns the document, or null if the file is missing or broken
  try { return JSON.parse(decryptText(fs.readFileSync(file))); } catch { return null; }
}
function writeDocFile(file, buf) { // atomic: write a temp file, then rename it
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}
function docBackups(base) {
  return [1, 2, 3].map(i => path.join(UPLOAD_BAK, base + '.enc.bak' + i));
}
function saveDoc(name, doc) {
  const base = path.basename(name);
  const f = path.join(UPLOADS, base + '.enc');
  try {
    // keep the old version only if it can still be read (recovers after corruption and avoids bad backups)
    if (fs.existsSync(f) && readDocFile(f)) {
      fs.mkdirSync(UPLOAD_BAK, { recursive: true });
      const b = docBackups(base);
      for (let i = b.length - 1; i > 0; i--) {
        if (!fs.existsSync(b[i - 1])) continue;
        if (fs.existsSync(b[i])) fs.unlinkSync(b[i]);
        fs.renameSync(b[i - 1], b[i]);
      }
      fs.copyFileSync(f, b[0]);
    }
  } catch (e) { console.error('Document backup failed:', e.message); }
  writeDocFile(f, encryptText(JSON.stringify(doc)));
}
function loadDoc(name) {
  const base = path.basename(name);
  const f = path.join(UPLOADS, base + '.enc');
  const there = fs.existsSync(f);
  if (there) {
    const live = readDocFile(f);
    if (live) return live;
    const broken = f + '.corrupt-' + Date.now();
    try { fs.renameSync(f, broken); } catch { /* keep going */ }
    console.error('WARNING: ' + base + '.enc is corrupted. The bad file is kept as ' + path.basename(broken));
  }
  for (const b of docBackups(base)) { // newest backup first
    const d = readDocFile(b);
    if (d) {
      try { writeDocFile(f, fs.readFileSync(b)); } catch (e) { console.error('Document restore failed:', e.message); }
      console.log('Restored ' + base + '.enc from backup ' + path.basename(b));
      return d;
    }
  }
  if (there) bad(500, 'The document cannot be read');
  bad(404, 'No document uploaded');
}
function readImage(value) { // checks the photo really is a JPG, PNG, or WEBP
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(value || ''));
  if (!m) bad(400, 'Upload a JPG, PNG, or WEBP photo');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2e6) bad(413, 'Photo is too large. Use a smaller image');
  const isJpg = buf[0] === 0xFF && buf[1] === 0xD8;
  const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
  const isWebp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!((m[1] === 'jpeg' && isJpg) || (m[1] === 'png' && isPng) || (m[1] === 'webp' && isWebp))) bad(400, 'The file is not a valid image');
  return { mime: 'image/' + m[1], data: m[2] };
}
function contractHash(b) { // fingerprint of the signed contract, to show it was not edited later
  return crypto.createHash('sha256').update(JSON.stringify({ termsVersion: b.contract.termsVersion, renterId: b.renterId,
    vehicleId: b.vehicleId, driveOption: b.driveOption || 'self-drive', driverId: b.driverId || null, driverName: b.driverName || null,
    start: b.start, end: b.end, pickup: b.pickup, dropoff: b.dropoff, total: b.total,
    signedName: b.contract.signedName, signedAt: b.contract.signedAt })).digest('hex');
}

/* ---------- routing ---------- */
const routes = [];
const ANY = ['renter', 'owner', 'admin'];
const add = (m, p, roles, fn) =>
  routes.push({ m, roles, fn, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$') });

/* ----- auth ----- */
add('POST', '/api/register', null, ({ req, body }) => {
  rateLimit(req, 'register', 10, 10 * 60 * 1000);
  const name = str(body.name), email = str(body.email).toLowerCase(), pw = String(body.password || ''), role = body.role;
  if (name.length < 2 || name.length > 80) bad(400, 'Enter your full name');
  if (!/^\S+@\S+\.\S+$/.test(email)) bad(400, 'Enter a valid email');
  if (!passwordOk(pw)) bad(400, 'Password needs at least 10 characters, with letters and numbers');
  if (!['renter', 'owner'].includes(role)) bad(400, 'Choose Renter or Car Owner');
  if (!body.agree) bad(400, 'Please accept the privacy notice to create an account');
  if (db.users.some(u => u.email === email)) bad(409, 'That email is already registered');
  const u = { id: uid('u'), name, email, phone: str(body.phone).slice(0, 20), role, pass: hash(pw),
              licenseStatus: role === 'renter' ? 'none' : 'n/a',
              privacyConsent: { version: '1.0', at: now() }, createdAt: now() };
  db.users.push(u);
  audit(u, 'user.register', 'user', u.id, role);
  save();
  return setupResponse(u); // password is set; now set up the authenticator app
});
add('POST', '/api/login', null, ({ req, body }) => {
  const email = str(body.email).toLowerCase();
  rateLimit(req, 'login', 50, 10 * 60 * 1000);        // all logins from one address
  rateLimit(req, 'login:' + email, 10, 10 * 60 * 1000); // tries for one email
  const u = db.users.find(x => x.email === email);
  if (!u || !checkPw(String(body.password || ''), u.pass)) {
    audit(null, 'login.failed', 'user', null, email); save();
    bad(401, 'Wrong email or password');
  }
  if (!u.twoFA?.enabled) return setupResponse(u); // first login: set up the authenticator app
  if (trustedDeviceOk(u, body.deviceToken)) { // this browser was trusted in the last 30 days: skip the code
    audit(u, 'login.trusted_device', 'user', u.id, u.email);
    audit(u, 'login.success', 'user', u.id, u.email); save();
    return { token: makeToken(u), user: pubUser(u), trustedDevice: true };
  }
  audit(u, 'login.password.ok', 'user', u.id); save(); // second step is still needed
  return { twoFactor: 'required', challengeToken: makeShort({ uid: u.id, purpose: '2fa' }, 5) };
});
add('POST', '/api/login/2fa/setup', null, ({ req, body }) => {
  const t = readShort(body.setupToken, '2fa-setup');
  if (!t) bad(400, 'Setup expired. Log in again');
  rateLimit(req, '2fa-setup:' + t.uid, 10, 10 * 60 * 1000);
  const u = db.users.find(x => x.id === t.uid);
  if (!u) bad(404, 'Account not found');
  if (u.twoFA?.enabled) bad(409, 'Two-factor authentication is already on');
  if (!checkTotp(t.secret, body.code)) {
    audit(u, '2fa.setup.failed', 'user', u.id); save();
    bad(401, 'Wrong code. Check the code in your authenticator app');
  }
  const codes = newRecoveryCodes();
  delete u.pending2FA;
  u.twoFA = { enabled: true, secret: t.secret, recovery: codes.map(c => recoveryHash(c, u)), enabledAt: now() };
  const deviceToken = trustDevice(u, req);
  audit(u, '2fa.enabled', 'user', u.id); audit(u, 'login.success', 'user', u.id); save();
  return { token: makeToken(u), user: pubUser(u), recoveryCodes: codes, deviceToken };
});
add('POST', '/api/login/2fa', null, ({ req, body }) => {
  const t = readShort(body.challengeToken, '2fa');
  if (!t) bad(400, 'Code expired. Log in again');
  rateLimit(req, '2fa:' + t.uid, 10, 10 * 60 * 1000);
  const u = db.users.find(x => x.id === t.uid);
  if (!u || !u.twoFA?.enabled) bad(400, 'Two-factor authentication is not set up. Log in again');
  const raw = str(body.code);
  let ok = checkTotp(u.twoFA.secret, raw), usedRecovery = false;
  if (!ok && raw) { // a recovery code can be used instead of the 6-digit code, one time only
    const h = recoveryHash(raw, u), i = u.twoFA.recovery.findIndex(x => safeEqual(x, h));
    if (i >= 0) { u.twoFA.recovery.splice(i, 1); ok = true; usedRecovery = true; }
  }
  if (!ok) {
    audit(u, '2fa.failed', 'user', u.id); save();
    bad(401, 'Wrong code. Check your authenticator app or use a recovery code');
  }
  audit(u, usedRecovery ? '2fa.recovery' : '2fa.success', 'user', u.id, usedRecovery ? u.twoFA.recovery.length + ' recovery codes left' : '');
  audit(u, 'login.success', 'user', u.id);
  const deviceToken = trustDevice(u, req); save();
  return { token: makeToken(u), user: pubUser(u), deviceToken };
});
add('GET', '/api/me', ANY, ({ user }) => pubUser(user));
/* ----- trusted browsers (skip 2FA code for 30 days) ----- */
add('GET', '/api/devices', ANY, ({ user }) => (user.trustedDevices || [])
  .filter(d => Date.parse(d.expiresAt) > Date.now())
  .map(d => ({ id: d.id, label: d.label, createdAt: d.createdAt, expiresAt: d.expiresAt })));
add('POST', '/api/devices/:id/remove', ANY, ({ user, params }) => {
  const list = user.trustedDevices || [], d = list.find(x => x.id === params.id);
  if (!d) bad(404, 'Browser not found');
  user.trustedDevices = list.filter(x => x.id !== d.id);
  audit(user, 'device.remove', 'user', user.id, d.label); save();
  return { ok: true };
});

/* ----- driver's license and selfie verification ----- */
add('POST', '/api/license', ['renter'], ({ user, body }) => {
  const idDoc = readImage(body.image), selfie = readImage(body.selfie);
  saveDoc(user.id + '_id', idDoc);
  saveDoc(user.id + '_selfie', selfie);
  user.licenseStatus = 'pending'; user.licenseAt = now();
  audit(user, 'license.upload', 'user', user.id);
  save();
  return pubUser(user);
});

/* ----- driver profiles (used only for with-driver bookings) ----- */
const driverOut = d => ({ ...d, ownerName: db.users.find(u => u.id === d.ownerId)?.name });
add('GET', '/api/drivers', ['owner'], ({ user }) => db.drivers.filter(d => d.ownerId === user.id).map(driverOut));
add('POST', '/api/drivers', ['owner'], ({ user, body }) => {
  const name = str(body.name), licenseNo = str(body.licenseNo).toUpperCase();
  if (name.length < 2 || name.length > 80) bad(400, 'Enter the driver full name');
  if (licenseNo.length < 4) bad(400, 'Enter the driver license number');
  const doc = readImage(body.image);
  const d = { id: uid('d'), ownerId: user.id, name, phone: str(body.phone).slice(0, 20), licenseNo,
    status: 'pending', createdAt: now() };
  saveDoc(d.id + '_license', doc);
  db.drivers.push(d);
  audit(user, 'driver.create', 'driver', d.id, name);
  save(); return driverOut(d);
});
add('GET', '/api/drivers/:id/license', ['owner', 'admin'], ({ user, params }) => {
  const d = db.drivers.find(x => x.id === params.id && (user.role === 'admin' || x.ownerId === user.id));
  if (!d) bad(404, 'Driver not found');
  audit(user, 'driver.license.view', 'driver', d.id, d.name); save();
  return loadDoc(d.id + '_license');
});
function decideDriver(user, d, decision) {
  if (!['verified', 'rejected'].includes(decision)) bad(400, 'Choose verify or reject');
  d.status = decision; d.reviewedBy = user.id; d.reviewedByRole = user.role; d.reviewedAt = now();
  audit(user, 'driver.' + decision, 'driver', d.id, d.name);
  save(); return driverOut(d);
}
add('POST', '/api/drivers/:id/verify', ['owner'], ({ user, params, body }) => {
  const d = db.drivers.find(x => x.id === params.id && x.ownerId === user.id);
  if (!d) bad(404, 'Driver not found');
  return decideDriver(user, d, body.decision);
});
add('GET', '/api/vehicles/:id/drivers', ['renter', 'owner', 'admin'], ({ params }) => {
  const v = db.vehicles.find(x => x.id === params.id);
  if (!v) bad(404, 'Vehicle not found');
  return db.drivers.filter(d => d.ownerId === v.ownerId && d.status === 'verified').map(d => ({ id: d.id, name: d.name }));
});

/* ----- vehicles (fleet management) ----- */
add('GET', '/api/vehicles', ANY, ({ user }) =>
  db.vehicles.filter(v => user.role !== 'owner' || v.ownerId === user.id).map(vehicleOut));
function vehicleFields(b, v = {}) {
  const num = (x, d) => (isFinite(+x) && +x >= 0 && x !== '' ? +x : d);
  const out = {
    name: str(b.name ?? v.name), type: str(b.type ?? v.type) || 'Van', plate: str(b.plate ?? v.plate).toUpperCase(),
    seats: num(b.seats, v.seats ?? 4), ratePerDay: num(b.ratePerDay, v.ratePerDay), ratePerKm: num(b.ratePerKm, v.ratePerKm),
    serviceEveryKm: num(b.serviceEveryKm, v.serviceEveryKm ?? 5000), geofenceKm: num(b.geofenceKm, v.geofenceKm ?? 15)
  };
  if (out.name.length < 2 || out.plate.length < 3) bad(400, 'Enter the vehicle name and plate number');
  if (!out.ratePerDay || !out.ratePerKm) bad(400, 'Enter the daily rate and the per-km rate');
  return out;
}
add('POST', '/api/vehicles', ['owner'], ({ user, body }) => {
  const f = vehicleFields(body), mileage = isFinite(+body.mileage) ? +body.mileage : 0;
  const v = { id: uid('v'), ownerId: user.id, ...f, status: 'available', docsStatus: 'none', mileage, lastServiceKm: mileage, last: null, createdAt: now() };
  db.vehicles.push(v);
  audit(user, 'vehicle.create', 'vehicle', v.id, f.plate);
  save(); return vehicleOut(v);
});
add('PUT', '/api/vehicles/:id', ['owner'], ({ user, params, body }) => {
  const v = db.vehicles.find(x => x.id === params.id && x.ownerId === user.id);
  if (!v) bad(404, 'Vehicle not found');
  Object.assign(v, vehicleFields(body, v));
  if (body.status) {
    if (!['available', 'maintenance'].includes(body.status)) bad(400, 'Status can be Available or Maintenance');
    if (v.status === 'rented') bad(409, 'This vehicle is on a trip. Complete the return first');
    v.status = body.status;
  }
  save(); return vehicleOut(v);
});
add('POST', '/api/vehicles/:id/docs', ['owner'], ({ user, params, body }) => {
  const v = db.vehicles.find(x => x.id === params.id && x.ownerId === user.id);
  if (!v) bad(404, 'Vehicle not found');
  const orDoc = readImage(body.orImage), crDoc = readImage(body.crImage);
  saveDoc(v.id + '_OR', orDoc);
  saveDoc(v.id + '_CR', crDoc);
  v.docsStatus = 'pending'; v.docsAt = now();
  audit(user, 'vehicle.docs.upload', 'vehicle', v.id, v.plate);
  save(); return vehicleOut(v);
});

/* ----- maintenance log and expenses ----- */
add('GET', '/api/maintenance', ['owner'], ({ user }) => {
  const mine = new Set(db.vehicles.filter(v => v.ownerId === user.id).map(v => v.id));
  return db.maintenance.filter(m => mine.has(m.vehicleId)).map(m => ({ ...m, vehicleName: db.vehicles.find(v => v.id === m.vehicleId)?.name }));
});
add('POST', '/api/maintenance', ['owner'], ({ user, body }) => {
  const v = db.vehicles.find(x => x.id === body.vehicleId && x.ownerId === user.id);
  if (!v) bad(404, 'Vehicle not found');
  const km = isFinite(+body.km) && body.km !== '' ? +body.km : v.mileage, cost = +body.cost || 0;
  if (!str(body.note)) bad(400, 'Describe the service done');
  db.maintenance.unshift({ id: uid('m'), vehicleId: v.id, note: str(body.note), cost, km, at: now() });
  v.lastServiceKm = km; v.mileage = Math.max(v.mileage, km);
  if (cost > 0) db.expenses.unshift({ id: uid('e'), ownerId: user.id, label: 'Maintenance: ' + v.name, amount: cost, at: now() });
  save(); return vehicleOut(v);
});
add('GET', '/api/expenses', ['owner'], ({ user }) => db.expenses.filter(e => e.ownerId === user.id));
add('POST', '/api/expenses', ['owner'], ({ user, body }) => {
  const amount = +body.amount;
  if (!str(body.label) || !(amount > 0)) bad(400, 'Enter what the expense was for and the amount');
  db.expenses.unshift({ id: uid('e'), ownerId: user.id, label: str(body.label), amount, at: now() });
  save(); return { ok: true };
});

/* ----- address search for pick-up and drop-off (OpenStreetMap Nominatim, free, no API key) ----- */
const PLACE_CACHE = new Map();    // search text -> results
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
let placeAskedAt = 0;             // Nominatim asks for about 1 request per second
function placeLabel(r) {          // "Name — street, city, province"
  const a = r.address || {};
  const name = str(r.name || a.attraction || a.building || a.road);
  const parts = str(r.display_name).split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length && name && parts[0].toLowerCase() === name.toLowerCase()) parts.shift();
  if (parts.length && /^philippines$/i.test(parts[parts.length - 1])) parts.pop();
  const rest = parts.join(', ');
  let label = name && rest ? name + ' — ' + rest : name || rest;
  while (label.length > 120 && parts.length > 1) { // drop the last part (region, province) until the label fits
    parts.pop();
    const r = parts.join(', ');
    label = name && r ? name + ' — ' + r : name || r;
  }
  return label.slice(0, 120);
}
async function searchPlaces(q) {
  const key = q.toLowerCase();
  if (PLACE_CACHE.has(key)) return PLACE_CACHE.get(key);
  const wait = 1000 - (Date.now() - placeAskedAt);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  placeAskedAt = Date.now();
  const url = `${NOMINATIM}?format=jsonv2&addressdetails=1&limit=5&countrycodes=ph&accept-language=en&q=${encodeURIComponent(q)}`;
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'RydeHaul/1.0 (student project; place search)' }, signal: AbortSignal.timeout(8000) });
  } catch { bad(502, 'Address search is not available now. Check your internet, or choose a quick place'); }
  if (!res.ok) bad(502, 'Address search is not available now. Try again in a moment, or choose a quick place');
  const list = await res.json().catch(() => []);
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    const lat = +r.lat, lng = +r.lon;
    if (!isFinite(lat) || !isFinite(lng)) continue;
    const label = placeLabel(r);
    if (label && !out.some(p => p.label === label)) out.push({ label, lat, lng });
  }
  if (PLACE_CACHE.size >= 200) PLACE_CACHE.clear();
  PLACE_CACHE.set(key, out);
  return out;
}
add('GET', '/api/places', ANY, async ({ req, user, query }) => {
  const q = str(query.q);
  if (q.length < 3) bad(400, 'Type at least 3 letters to search a place');
  rateLimit(req, 'places:' + user.id, 30, 60 * 1000);
  return searchPlaces(q.slice(0, 100));
});

/* ----- quote and booking ----- */
add('POST', '/api/quote', ['renter'], ({ body }) => {
  const v = db.vehicles.find(x => x.id === body.vehicleId);
  if (!v) bad(404, 'Vehicle not found');
  return quote(v, place(body.pickup), place(body.dropoff), str(body.start), str(body.end));
});
add('POST', '/api/bookings', ['renter'], ({ user, body }) => {
  if (user.licenseStatus !== 'verified') bad(403, "Your ID must be verified before you can book");
  const v = db.vehicles.find(x => x.id === body.vehicleId);
  if (!v) bad(404, 'Vehicle not found');
  if (v.status === 'maintenance') bad(409, 'This vehicle is under maintenance');
  if (v.docsStatus !== 'verified') bad(409, 'This vehicle is not yet verified. The owner must upload the OR and CR first');
  const pickup = place(body.pickup), dropoff = place(body.dropoff), start = str(body.start), end = str(body.end);
  const q = quote(v, pickup, dropoff, start, end);
  if (start < todayStr()) bad(400, 'Pick-up date cannot be in the past');
  const clash = db.bookings.some(b => b.vehicleId === v.id && ['pending', 'approved', 'active'].includes(b.status) && start <= b.end && b.start <= end);
  if (clash) bad(409, 'This vehicle is already booked for those dates. Try other dates');
  const signedName = str(body.signedName);
  if (!body.agree || signedName.length < 3) bad(400, 'Accept the rental contract and type your full name to sign');
  const method = body.method;
  if (!['gcash', 'maya', 'card', 'cash'].includes(method)) bad(400, 'Choose a payment method');
  const signedAt = now();
  const driveOption = body.driveOption === 'with-driver' ? 'with-driver' : 'self-drive';
  let driver = null;
  if (driveOption === 'with-driver') {
    driver = db.drivers.find(d => d.id === body.driverId && d.ownerId === v.ownerId);
    if (!driver) bad(400, 'Choose a verified driver for this with-driver booking');
    if (driver.status !== 'verified') bad(409, 'This driver is not yet verified');
  }
  const service = str(body.service) || 'Travel';
  if (v.type === 'Truck' && !['Moving', 'Hauling'].includes(service)) bad(400, 'A truck can only be booked for Moving or Hauling');
  const b = { id: uid('b'), renterId: user.id, vehicleId: v.id, service, driveOption, driverId: driver?.id || null, driverName: driver?.name || null, start, end, pickup, dropoff,
    ...q, status: 'pending', contract: { termsVersion: CONTRACT_VERSION, signedName, signedAt },
    // Payments are SIMULATED in this prototype (no real gateway connected)
    payment: { method, status: method === 'cash' ? 'pay on pickup' : 'paid', ref: 'SIM-' + crypto.randomBytes(3).toString('hex').toUpperCase() },
    createdAt: now() };
  b.contract.hash = contractHash(b);
  audit(user, 'booking.create', 'booking', b.id, v.plate);
  db.bookings.unshift(b); save(); return bookingOut(b, user);
});
add('GET', '/api/bookings', ANY, ({ user }) => bookingsFor(user).map(b => bookingOut(b, user)));

add('POST', '/api/bookings/:id/action', ['renter', 'owner'], ({ user, params, body }) => {
  const b = bookingsFor(user).find(x => x.id === params.id);
  if (!b) bad(404, 'Booking not found');
  const v = db.vehicles.find(x => x.id === b.vehicleId), a = body.action;
  const need = (...s) => { if (!s.includes(b.status)) bad(409, `This booking is already ${b.status}`); };
  if (user.role === 'renter' && a === 'cancel') { need('pending', 'approved'); b.status = 'cancelled'; }
  else if (user.role === 'owner' && a === 'approve') { need('pending'); b.status = 'approved'; }
  else if (user.role === 'owner' && a === 'reject') { need('pending'); b.status = 'rejected'; }
  else if (user.role === 'owner' && a === 'start') {
    need('approved');
    if (b.driveOption === 'with-driver') {
      const d = db.drivers.find(x => x.id === b.driverId);
      if (!d || d.status !== 'verified') bad(409, 'The assigned driver is not verified');
    }
    b.status = 'active'; b.startedAt = now(); v.status = 'rented';
  }
  else bad(403, 'That action is not allowed');
  audit(user, 'booking.' + a, 'booking', b.id, b.status);
  save(); return bookingOut(b, user);
});
add('POST', '/api/bookings/:id/return', ['owner'], ({ user, params, body }) => {
  const b = bookingsFor(user).find(x => x.id === params.id);
  if (!b) bad(404, 'Booking not found');
  if (b.status !== 'active') bad(409, 'Only an active rental can be returned');
  const v = db.vehicles.find(x => x.id === b.vehicleId), mileage = +body.mileage;
  if (!isFinite(mileage) || mileage < v.mileage) bad(400, `Return mileage must be at least ${v.mileage} km`);
  if (!['none', 'minor', 'major'].includes(body.damage)) bad(400, 'Choose the damage level');
  const charge = Math.min(Math.max(+body.damageCharge || 0, 0), b.deposit);
  b.inspection = { mileage, fuel: str(body.fuel) || 'Full', damage: body.damage, damageCharge: charge, notes: str(body.notes), at: now() };
  b.refund = b.deposit - charge; b.status = 'completed'; b.completedAt = now();
  v.status = 'available'; v.mileage = mileage;
  if (mileage - v.lastServiceKm >= v.serviceEveryKm) addAlert(b, v, 'service', `${v.name} (${v.plate}) is due for maintenance.`);
  audit(user, 'booking.return', 'booking', b.id, 'refund ' + b.refund);
  save(); return bookingOut(b, user);
});

/* ----- GPS tracking and geofencing ----- */
add('POST', '/api/location', ['renter', 'owner'], ({ user, body }) => {
  const b = bookingsFor(user).find(x => x.id === body.bookingId);
  const lat = +body.lat, lng = +body.lng;
  if (!b || b.status !== 'active') bad(409, 'Tracking works only during an active rental');
  if (!isFinite(lat) || !isFinite(lng)) bad(400, 'Invalid location');
  const v = db.vehicles.find(x => x.id === b.vehicleId);
  v.last = { lat, lng, at: now() };
  db.locations.push({ bookingId: b.id, lat, lng, at: now() });
  const mine = db.locations.filter(l => l.bookingId === b.id);
  if (mine.length > 300) db.locations.splice(db.locations.indexOf(mine[0]), mine.length - 300);
  const off = distToRoute({ lat, lng }, b.pickup, b.dropoff);
  const outside = off > v.geofenceKm;
  if (outside) {
    const recent = db.alerts.find(a => a.bookingId === b.id && a.type === 'geofence' && Date.now() - Date.parse(a.at) < GEOFENCE_COOLDOWN_MS);
    if (!recent) addAlert(b, v, 'geofence', `${v.name} (${v.plate}) is ${round(off, 1)} km away from its route. The safe zone is ${v.geofenceKm} km.`);
  }
  save(); return { outside, offRouteKm: round(off, 1) };
});
function trackData(b) {
  const v = db.vehicles.find(x => x.id === b.vehicleId);
  const remainingKm = v.last ? round(haversine(v.last, b.dropoff) * ROAD_FACTOR, 1) : b.distanceKm;
  return { booking: { id: b.id, status: b.status, pickup: b.pickup, dropoff: b.dropoff, distanceKm: b.distanceKm },
    vehicle: { name: v.name, plate: v.plate, geofenceKm: v.geofenceKm }, last: v.last,
    trail: db.locations.filter(l => l.bookingId === b.id).slice(-200),
    remainingKm, etaMin: Math.round(remainingKm / AVG_KMH * 60),
    alerts: db.alerts.filter(a => a.bookingId === b.id && a.type === 'geofence').slice(0, 5) };
}
add('GET', '/api/track/:id', ANY, ({ user, params }) => {
  const b = bookingsFor(user).find(x => x.id === params.id);
  if (!b) bad(404, 'Booking not found');
  return trackData(b);
});
add('GET', '/api/live', ['owner', 'admin'], ({ user }) =>
  bookingsFor(user).filter(b => b.status === 'active').map(b => ({ ...trackData(b), name: db.vehicles.find(v => v.id === b.vehicleId).name })));
add('GET', '/api/alerts', ['owner'], ({ user }) => db.alerts.filter(a => a.ownerId === user.id).slice(0, 30));
add('POST', '/api/alerts/:id/read', ['owner'], ({ user, params }) => {
  const a = db.alerts.find(x => x.id === params.id && x.ownerId === user.id);
  if (a) { a.read = true; save(); }
  return { ok: true };
});

/* ----- mutual reviews ----- */
add('POST', '/api/reviews', ['renter', 'owner'], ({ user, body }) => {
  const b = bookingsFor(user).find(x => x.id === body.bookingId);
  if (!b || b.status !== 'completed') bad(409, 'You can review a rental after it is completed');
  if (db.reviews.some(r => r.bookingId === b.id && r.fromId === user.id)) bad(409, 'You already reviewed this rental');
  const rating = Math.round(+body.rating);
  if (!(rating >= 1 && rating <= 5)) bad(400, 'Rating must be from 1 to 5');
  const ownerId = db.vehicles.find(v => v.id === b.vehicleId).ownerId;
  db.reviews.push({ id: uid('r'), bookingId: b.id, fromId: user.id, toId: user.role === 'renter' ? ownerId : b.renterId,
                    rating, text: str(body.text).slice(0, 300), at: now() });
  save(); return { ok: true };
});

/* ----- reports ----- */
const earned = b => b.rental + b.distanceFee + (b.inspection?.damageCharge || 0);
add('GET', '/api/report', ['owner'], ({ user }) => {
  const done = bookingsFor(user).filter(b => b.status === 'completed');
  const revenue = done.reduce((s, b) => s + earned(b), 0);
  const expenses = db.expenses.filter(e => e.ownerId === user.id);
  const spent = expenses.reduce((s, e) => s + e.amount, 0);
  return { revenue, spent, net: revenue - spent, trips: done.length, expenses,
           history: done.map(b => ({ ...bookingOut(b, user), earned: earned(b) })) };
});

/* ----- admin ----- */
add('GET', '/api/admin/users', ['admin'], () => db.users.map(pubUser));
add('GET', '/api/admin/license/:id', ['admin'], ({ user, params }) => {
  const u = db.users.find(x => x.id === params.id && x.role === 'renter');
  if (!u) bad(404, 'User not found');
  audit(user, 'license.view', 'user', u.id, u.name); save();
  return { id: loadDoc(u.id + '_id'), selfie: loadDoc(u.id + '_selfie') };
});
add('POST', '/api/admin/license/:id', ['admin'], ({ user, params, body }) => {
  const u = db.users.find(x => x.id === params.id && x.role === 'renter');
  if (!u) bad(404, 'User not found');
  if (!['verified', 'rejected'].includes(body.decision)) bad(400, 'Choose verify or reject');
  u.licenseStatus = body.decision; u.reviewedBy = user.id; u.reviewedAt = now();
  audit(user, 'license.' + body.decision, 'user', u.id, u.name);
  save(); return pubUser(u);
});
add('GET', '/api/admin/vehicle-docs/:id', ['admin'], ({ user, params }) => {
  const v = db.vehicles.find(x => x.id === params.id);
  if (!v) bad(404, 'Vehicle not found');
  audit(user, 'vehicle.docs.view', 'vehicle', v.id, v.plate); save();
  return { or: loadDoc(v.id + '_OR'), cr: loadDoc(v.id + '_CR') };
});
add('POST', '/api/admin/vehicle-docs/:id', ['admin'], ({ user, params, body }) => {
  const v = db.vehicles.find(x => x.id === params.id);
  if (!v) bad(404, 'Vehicle not found');
  if (!['verified', 'rejected'].includes(body.decision)) bad(400, 'Choose verify or reject');
  v.docsStatus = body.decision; v.docsReviewedBy = user.id; v.docsReviewedAt = now();
  audit(user, 'vehicle.docs.' + body.decision, 'vehicle', v.id, v.plate);
  save(); return vehicleOut(v);
});
add('GET', '/api/admin/drivers', ['admin'], () => db.drivers.map(driverOut));
add('POST', '/api/admin/drivers/:id', ['admin'], ({ user, params, body }) => {
  const d = db.drivers.find(x => x.id === params.id);
  if (!d) bad(404, 'Driver not found');
  return decideDriver(user, d, body.decision);
});
add('GET', '/api/admin/audit', ['admin'], () =>
  db.audit.slice(0, 100).map(a => {
    const id = a.details || a.entityId || '';
    const target = a.entityType === 'user' ? (db.users.find(u => u.id === id)?.email || a.details || '') : id;
    return { ...a, userName: db.users.find(u => u.id === a.userId)?.name || 'Guest', details: target };
  }));
add('GET', '/api/admin/report', ['admin'], () => {
  const by = (arr, k) => arr.reduce((m, x) => (m[x[k]] = (m[x[k]] || 0) + 1, m), {});
  const done = db.bookings.filter(b => b.status === 'completed');
  return { users: by(db.users, 'role'), vehicles: db.vehicles.length, bookings: by(db.bookings, 'status'),
           revenue: done.reduce((s, b) => s + earned(b), 0), pendingLicenses: db.users.filter(u => u.licenseStatus === 'pending').length,
           pendingVehicleDocs: db.vehicles.filter(v => v.docsStatus === 'pending').length,
           pendingDrivers: db.drivers.filter(d => d.status === 'pending').length,
           alerts: db.alerts.length };
});

/* ---------- HTTP server ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
               '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
// Security headers sent with every answer. They make the browser block common attacks.
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://unpkg.com; " +
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com; " +
    "img-src 'self' data: blob: https://unpkg.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org; " +
    "connect-src 'self' https://tile.openstreetmap.org https://*.tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
};
function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type, ...SEC_HEADERS, 'Cache-Control': 'no-store' });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), 'application/json; charset=utf-8');
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 8e6) { reject(Object.assign(new Error('Upload is too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(Object.assign(new Error('Invalid request'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const f = path.normalize(path.join(PUB, p));
  if (f !== PUB && !f.startsWith(PUB + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(f, (e, d) => e ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, d, MIME[path.extname(f)] || 'application/octet-stream'));
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);
    let params;
    const r = routes.find(x => x.m === req.method && (params = x.re.exec(url.pathname)?.groups || (x.re.test(url.pathname) ? {} : null)));
    if (!r) bad(404, 'Unknown endpoint');
    const user = userFromToken((req.headers.authorization || '').replace('Bearer ', ''));
    if (r.roles && (!user || !r.roles.includes(user.role))) bad(user ? 403 : 401, user ? 'Your role cannot do this' : 'Please log in');
    const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
    json(res, 200, await r.fn({ req, user, body, params, query: Object.fromEntries(url.searchParams) }) ?? { ok: true });
  } catch (e) {
    if (!e.status) console.error(e);
    json(res, e.status || 500, { error: e.status ? e.message : 'Server error. Please try again' });
  }
});

/* ---------- demo data (first run only) ---------- */
function seed() {
  const d = { users: [], vehicles: [], bookings: [], locations: [], alerts: [], maintenance: [], expenses: [], reviews: [], drivers: [], audit: [] };
  const mk = (name, email, pw, role, extra = {}) => { const u = { id: uid('u'), name, email, phone: '09170000000', role, pass: hash(pw), licenseStatus: role === 'renter' ? 'verified' : 'n/a',
    privacyConsent: { version: '1.0', at: now() }, createdAt: now(), ...extra }; d.users.push(u); return u; };
  mk('Admin RydeHaul', 'admin@rydehaul.ph', 'RydeAdmin2026', 'admin');
  const owner = mk('Juan Dela Cruz (Owner)', 'owner@rydehaul.ph', 'RydeOwner2026', 'owner');
  const renter = mk('Maria Santos (Renter)', 'renter@rydehaul.ph', 'RydeRenter2026', 'renter');
  const veh = (name, type, plate, seats, ratePerDay, ratePerKm, mileage, lastServiceKm) =>
    ({ id: uid('v'), ownerId: owner.id, name, type, plate, seats, ratePerDay, ratePerKm, status: 'available', docsStatus: 'verified', mileage, lastServiceKm, serviceEveryKm: 5000, geofenceKm: 15, last: null, createdAt: now() });
  d.vehicles.push(veh('Toyota Hiace Van', 'Van', 'NBC 1234', 12, 3500, 18, 41200, 38000), veh('Isuzu Elf Truck', 'Truck', 'ABX 5521', 3, 4800, 25, 66800, 62500),
                  veh('Toyota Vios', 'Car', 'DAN 9087', 5, 1800, 10, 24500, 20000), veh('Mitsubishi L300 FB', 'Utility', 'CAV 3310', 3, 3200, 20, 30200, 25000));
  const v = d.vehicles[0], pickup = { label: 'Manila', lat: 14.5995, lng: 120.9842 }, dropoff = { label: 'Baguio', lat: 16.4023, lng: 120.596 };
  db = d; // quote() reads nothing from db, safe
  const q = quote(v, pickup, dropoff, '2026-09-01', '2026-09-03');
  const sb = { id: uid('b'), renterId: renter.id, vehicleId: v.id, service: 'Travel', driveOption: 'self-drive', start: '2026-09-01', end: '2026-09-03', pickup, dropoff, ...q,
    status: 'completed', contract: { termsVersion: CONTRACT_VERSION, signedName: renter.name, signedAt: '2026-08-30T08:00:00.000Z' }, payment: { method: 'gcash', status: 'paid', ref: 'SIM-DEMO01' },
    inspection: { mileage: 41200, fuel: 'Full', damage: 'none', damageCharge: 0, notes: 'Clean return', at: '2026-09-03T10:00:00.000Z' }, refund: q.deposit,
    createdAt: '2026-08-30T08:00:00.000Z', completedAt: '2026-09-03T10:00:00.000Z' };
  sb.contract.hash = contractHash(sb);
  d.bookings.push(sb);
  d.audit.push({ id: uid('au'), userId: null, action: 'seed', entityType: 'system', entityId: null, details: 'Demo data loaded', at: now() });
  return d;
}

load();
server.listen(PORT, () => {
  console.log(`RydeHaul running at http://localhost:${PORT}`);
  console.log('Demo logins (all need a 6-digit code from an authenticator app): admin@rydehaul.ph / RydeAdmin2026 | owner@rydehaul.ph / RydeOwner2026 | renter@rydehaul.ph / RydeRenter2026');
});
