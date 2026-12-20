'use strict';
/**
 * Manual backup of the RydeHaul data folder.
 *
 *   node backup.js      (or: npm run backup)
 *
 * Copies the whole data folder (db.json, .secret, uploads/) to
 * backups/data-YYYYMMDD-HHMMSS/ (Philippine time). The newest 5 backups are kept.
 * Restore: stop the server, copy the files from the backup folder back to data/,
 * then start the server again.
 */
const fs = require('fs');
const path = require('path');

const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const OUT = process.env.BACKUP_DIR || path.join(__dirname, 'backups');
const KEEP = 5; // how many manual backups to keep

function stamp() {
  const d = new Date(Date.now() + 8 * 36e5); // Philippine time (UTC+8)
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '-' +
    p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds());
}

function sizeOf(dir) {
  let bytes = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    bytes += e.isDirectory() ? sizeOf(p) : fs.statSync(p).size;
  }
  return bytes;
}

if (!fs.existsSync(DATA) || !fs.existsSync(path.join(DATA, 'db.json'))) {
  console.error('No data folder or db.json to back up:', DATA);
  process.exit(1);
}

fs.mkdirSync(OUT, { recursive: true });
const dest = path.join(OUT, 'data-' + stamp());
fs.cpSync(DATA, dest, {
  recursive: true,
  filter: src => !src.endsWith('.tmp'), // skip a half-written temp file
});
console.log('Backup OK:', dest);
console.log('Size:', (sizeOf(dest) / 1024).toFixed(1), 'KB');
console.log('Keep this folder private: it holds the database, the photos, and the server secret.');

// keep only the newest backups
const old = fs.readdirSync(OUT, { withFileTypes: true })
  .filter(e => e.isDirectory() && e.name.startsWith('data-'))
  .map(e => e.name)
  .sort();
while (old.length > KEEP) {
  const name = old.shift();
  fs.rmSync(path.join(OUT, name), { recursive: true, force: true });
  console.log('Removed old backup:', name);
}
