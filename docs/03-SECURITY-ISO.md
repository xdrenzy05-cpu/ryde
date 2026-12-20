# RydeHaul — Security, ISO, and Data Privacy Guide

This file explains the sensitive data in RydeHaul, the security controls before and after the upgrade,
how the controls map to **ISO/IEC 27001:2022** (security management), **ISO/IEC 25010** (software quality),
and the **Data Privacy Act of 2012 (RA 10173)**.

> Note on "ISO": RydeHaul is not "ISO certified". The system **follows/aligns with** the
> controls of these two standards:
> - **ISO/IEC 27001** — information security management (how data is protected).
> - **ISO/IEC 25010** — software product quality (how good the system is).
> This file covers both.

---

## 1. Sensitive data in the system

| Data | Where it lives | Why it is sensitive | How it is protected now |
|---|---|---|---|
| Password | `users.pass` (scrypt hash) | Account takeover | Salted scrypt hash; never sent to the browser; timing-safe compare; minimum 10 characters with letters and numbers |
| 2FA secret | `users.twoFA.secret` in `db.json` | Makes login codes; if leaked, 2FA is bypassed | Shown once at setup; never returned by `/api/me` or `/api/admin/users`; protect `data/` like the password hashes |
| Recovery codes | `users.twoFA.recovery` (keyed hashes) | Bypass 2FA if the phone is lost | Stored as HMAC-SHA256 hashes; shown once; each code works once and is removed after use |
| Name, email, phone | `users` | Identity / spam | Only admin sees the full user list; profile returns own data only |
| Driver's license / government ID photo | `uploads/<userId>_id.enc` | Identity theft, fake loans | AES-256-GCM encrypted file; admin-only route; view is written to audit log |
| Selfie holding the ID (face) | `uploads/<userId>_selfie.enc` | Face is biometric-like personal data | Encrypted; admin-only; logged; deleted when data folder is reset |
| OR and CR photos (Official Receipt, Certificate of Registration) | `uploads/<vehicleId>_OR.enc`, `_CR.enc` | Proof of ownership; can be copied or forged | Encrypted; admin-only; logged; vehicle cannot be booked until verified |
| Driver license photo | `uploads/<driverId>_license.enc` | Identity and authority to drive | AES-256-GCM encrypted; viewed only by the owner of that driver or an admin; view is logged; only verified drivers can be assigned to with-driver bookings |
| Rental contract + typed signature | `bookings.contract` | Legal proof; can be edited to cheat | Terms version, signed name, signed time, SHA-256 fingerprint |
| GPS trail / live location | `locations`, `vehicles.last`, `/api/track`, `/api/live` | Shows where a person is; stalking risk | Only the booking's renter, the vehicle owner, and admin can read; only during active rental |
| Payment reference | `bookings.payment` | Financial record | Simulated only; no real card or e-wallet data is collected |
| Reviews | `reviews` | Reputation | Public only in average rating; raw text not shown to other users in this prototype |

---

## 2. Security before and after

| Control | Before | After (now) |
|---|---|---|
| Password storage | scrypt hash (good) | Same, plus minimum 10 characters with letters and numbers |
| Two-factor authentication | None | Every role (renter, owner, admin) logs in with password + 6-digit code from an authenticator app (TOTP, 30 seconds); 8 one-time recovery codes; 2FA also needed after registration. After a correct code the browser is trusted for 30 days (signed device token tied to one account); the user can remove any trusted browser in Profile; session token lasts 30 days |
| Token secret | Hardcoded default string in `server.js` | Random secret created in `data/.secret` (or `SECRET` env var) |
| Token signature check | Plain string compare | `timingSafeEqual` compare (no timing leak) |
| Login / register abuse | No limit | Rate limit: 10 per email / 50 per address per 10 min (login), 10 per address per 10 min (register), 10 per account per 10 min for 2FA code tries → 429 |
| Uploaded ID photo | Checked only by text prefix; saved as plain base64 in `.txt` | Checks magic bytes (real JPG/PNG/WEBP), max 2 MB, saved **encrypted** with AES-256-GCM in `.enc` |
| Selfie with ID | Missing | Added as a second required photo for verification |
| OR / CR of vehicles | Missing | Added; encrypted; admin verified; unverified vehicle cannot be booked |
| Driver profile for with-driver | Missing (label only) | Driver profiles with encrypted license; owner or admin verifies; with-driver booking needs a verified driver |
| Contract | Typed name + time only | Adds terms version + SHA-256 fingerprint (`contract.hash`) |
| Privacy consent | Missing | Required at register; stored as `privacyConsent { version, at }` |
| Audit trail | None | `db.audit` records register, login success/fail, 2FA setup/enabled/success/failed/recovery, trusted browser login/remove (login.trusted_device, device.remove), ID upload/view/verify, OR/CR upload/view/verify, driver create/license view/verify, vehicle add, booking create/approve/reject/start/cancel/return; Admin has an Audit log tab |
| Security headers | Only `nosniff` | Adds `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy` |
| File access | Static server already blocks `../` | Same; document names use `path.basename()`; documents are only returned through admin routes |
| Role access | Role checks on routes | Same, plus ownership checks via `bookingsFor()` and `ownerId` |
| Error messages | Server errors generic | Same: unexpected errors return "Server error. Please try again" without stack trace |
| Input size | 4 MB body limit | 8 MB body limit (two photos), each photo max 2 MB after decode; text fields trimmed and length-limited |

---

## 3. Common attacks and how RydeHaul stops them

| Attack | Simple example | Control in RydeHaul |
|---|---|---|
| Password guessing (brute force) | Trying many passwords on one email | `rateLimit()` returns 429 after 10 tries per email / 50 per address in 10 minutes |
| Password theft from database | Reading `db.json` | Passwords are scrypt hashes with random salt; cannot be reversed easily |
| Token forgery | Editing the token to become admin | Token has HMAC-SHA256 signature made with the server secret; edited token fails `userFromToken()` |
| Session misuse after 30 days | Old token reused | Token has `exp` timestamp (30 days); expired tokens are rejected |
| Stolen trusted browser | Someone uses a trusted laptop without the code | Browser trust needs a valid signed `deviceToken` (30 days) tied to one account and kept in the server user record; the user can remove any browser in Profile (audit `device.remove`) |
| Malicious upload | Uploading a `.exe` or script renamed as `.jpg` | `readImage()` checks the file signature (magic bytes), not just the name |
| Leaked ID photo | Stealing the `data/` folder | Photos are AES-256-GCM encrypted; without `.secret` they are unreadable |
| Path traversal | URL like `/../server.js` | Static server normalizes and checks the path stays inside `public/`; upload names use `basename` |
| Script injection (XSS) | Typing `<script>` in a name or review | `esc()` escapes all user text before HTML; CSP blocks inline and foreign scripts |
| Clickjacking | Putting the site inside a hidden frame | `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'` |
| Snooping by an admin | Admin opens someone's ID quietly | Every view is written to the audit log with admin name and time |
| Contract edit | Changing the price or name after signing | `contract.hash` (SHA-256) changes if any signed field changes |
| Unverified renter or vehicle | Fake account booking a car | Only `licenseStatus = verified` renters and `docsStatus = verified` vehicles can be booked |
| Oversized upload | Sending a huge file to fill the disk | Body limit 8 MB; each image max 2 MB; photos resized in browser before upload |
| Log spam / disk fill from audit | Flooding login failures | Audit list capped at newest 1000 rows; login attempts rate-limited |
| CSRF (another site posting as the user) | Fake form posting to `/api/bookings` | API needs the `Authorization` header token, which a cross-site form cannot set; JSON content type required by design |

---

## 4. How the main controls work in `server.js` (short code explanation)

### a) Password hash (scrypt)
```js
const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
```
- A random **salt** is made for each user.
- scrypt turns the password + salt into a 32-byte key. It is slow on purpose, so guessing is expensive.
- Stored as `salt:hash`. To check a login, run scrypt again with the same salt and compare with `timingSafeEqual`.

### b) Signed token (HMAC-SHA256)
```js
const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const makeToken = u => {
  const p = Buffer.from(JSON.stringify({ id: u.id, exp: Date.now() + 30 * 864e5 })).toString('base64url');
  return p + '.' + sign(p);
};
```
- Payload has user id and expiry (30 days).
- Signature uses the server secret. The server can verify it without storing sessions.
- `safeEqual()` uses `timingSafeEqual`, so an attacker cannot guess the signature byte by byte from timing.

### c) Encrypted document storage (AES-256-GCM)
```js
const FILE_KEY = crypto.scryptSync(SECRET, 'rydehaul-file-key', 32);
```
- Each file gets a random 12-byte IV.
- `encryptText()` writes `IV (12 bytes) + auth tag (16 bytes) + ciphertext`.
- GCM also detects tampering: if someone changes one byte in the file, decryption fails.
- Files are named `<userId>_id.enc`, `<userId>_selfie.enc`, `<vehicleId>_OR.enc`, `<vehicleId>_CR.enc`.
- Only the admin endpoints decrypt and return a photo, and each call writes an audit entry.

### d) Rate limit
- `tries` is a Map: key = action + email + IP address → list of attempt times.
- Old timestamps outside the window are removed. If the list reaches the max, the server returns 429.
- Memory is capped (map cleared above 2000 keys).

### e) Audit log
- `audit(user, action, entityType, entityId, details)` adds a row with time.
- It is called on every sensitive action (listed in section 2).
- Admin sees the newest 100 rows with the user's name.

### f) Security headers
- `Content-Security-Policy` tells the browser which sources are allowed: own files, Leaflet (unpkg),
  Google Fonts, OpenStreetMap tiles, and data: images for previews.
- `X-Frame-Options: DENY` stops the app being framed.
- `Permissions-Policy` allows geolocation only for this site; camera and microphone are off.
- `X-Content-Type-Options: nosniff` stops the browser guessing a different file type.

### g) Contract fingerprint
- `contractHash(b)` builds a JSON of the contract version, renter, vehicle, drive option, dates, places,
  total, signed name, and signed time, then hashes it with SHA-256 (64 hex characters).
- If anyone edits a signed detail, recomputing the hash gives a different value.

### h) Input checks
- `readImage()` checks data URL pattern, base64 characters, size, and real file magic bytes.
- `place()` checks latitude/longitude are real numbers in range.
- `vehicleFields()` checks name, plate, and positive rates.
- Passwords min 10 characters with letters and numbers (`passwordOk()`); register requires privacy consent.
- 2FA codes are checked with `checkTotp()` (HMAC-SHA1, 30-second step, one step before/after for clock drift); recovery codes are compared as keyed hashes and deleted after use.
- Body text fields are trimmed; long text is cut before saving.

---

## 5. ISO/IEC 27001:2022 — how RydeHaul maps to the controls

ISO/IEC 27001 is a standard for an Information Security Management System (ISMS).
Full certification is not claimed; this mapping table shows how the system aligns with the controls.

| ISO 27001:2022 control | Topic | What RydeHaul does |
|---|---|---|
| A.5.15 | Access control | Role checks (renter/owner/admin) on every API route; ownership checks on bookings and vehicles |
| A.5.34 | Privacy and protection of PII | Privacy consent at register; only needed data collected; encrypted ID/selfie/OR/CR; admin-only access |
| A.8.2 | Privileged access rights | Only the admin role can verify IDs/OR/CR, list users, and read the audit log |
| A.8.5 | Secure authentication | scrypt hashing, signed expiring tokens, 2FA (TOTP authenticator app + one-time recovery codes) for all three roles, trusted browser for 30 days with remove option in Profile, 10-character password with letters and numbers, login and 2FA rate limits, timing-safe checks |
| A.8.7 | Protection against malware | Uploads are validated as real images with size limits; no executable content accepted |
| A.8.12 | Data leakage prevention | Documents encrypted at rest; no document is served by the static file server; error messages hide internals |
| A.8.13 | Information backup | Every save keeps 3 rotated copies of `db.json` (`bak1` to `bak3`); on startup a corrupted or missing `db.json` is restored from the newest valid copy (bad file kept as `.corrupt-<time>`). Each encrypted document (`.enc`) also keeps 3 rotated copies in `data/upload-backups/`; when a document is opened and the live file is corrupted or missing, the newest backup that decrypts is restored automatically (bad file kept as `.corrupt-<time>`). Manual full backup of the `data/` folder including `.secret` and uploads: `npm run backup` (keeps the newest 5 in `backups/`). Recommendation for production: scheduled off-site encrypted MySQL backup |
| A.8.15 | Logging | Audit log for login, 2FA setup/success/failure/recovery, ID/OR-CR/driver-license views and decisions, booking changes, returns |
| A.8.24 | Use of cryptography | scrypt passwords, HMAC-SHA256 tokens, AES-256-GCM files, SHA-256 contract fingerprint |
| A.8.25 | Secure development life cycle | Simple plan-do-check: requirements → code → `npm test` 53 checks → review |
| A.8.26 | Application security requirements | Verification before booking, payment method whitelist, deposit cap, double-booking block |
| A.8.28 | Secure coding | Input validation, output escaping (`esc()`), path traversal guard, no secrets in code, generic server errors |

Controls we do **not** fully implement:
- Full ISMS documents (policies, risk register, internal audit) — outside the prototype scope.
- Automatic off-site encrypted backups (the prototype only keeps local rotated copies and a manual `npm run backup`), intrusion detection, external security audit, hardware security keys or passkeys.
- HTTPS in local demo (needed in real deployment; use the hosting provider's certificate).

---

## 6. Data Privacy Act of 2012 (RA 10173) checklist

| DPA principle | RydeHaul answer |
|---|---|
| Lawful basis / consent | Register screen shows a privacy notice and requires a checkbox; saved as `privacyConsent { version, at }` |
| Purpose limitation | ID/selfie used only to verify the renter; OR/CR only to verify the vehicle; driver license only to verify the driver for with-driver trips; GPS only while a rental is active |
| Data minimization | Only name, email, phone, ID photo, selfie, OR/CR, trip details are collected. No real payment card data |
| Security measures (technical) | Encryption, hashing, access control, audit log, rate limit, security headers |
| Security measures (organizational) | Only the admin verifies documents; team must keep `data/` and `.secret` private |
| Access right of the data subject | A user can see own profile, license status, bookings; admin can correct status by rejecting/re-uploading |
| Retention and disposal | Prototype: delete `data/` to erase everything. Recommendation: auto-delete rejected IDs after 30 days and completed trip GPS after 90 days (add a cleanup script in production) |
| Breach response | If a leak happens: secure the data, record what happened in the audit log/incident report, notify the Data Protection Officer, and follow NPC rules (notification within 72 hours when required) |
| Data Protection Officer | For a real deployment, the operator must appoint a Data Protection Officer (DPO) |

---

## 7. ISO/IEC 25010 — software quality evaluation (if "ISO" means this)

ISO/IEC 25010 lists 8 quality characteristics. This table maps each characteristic to the system
and gives a sample item to rate the system on a 1–5 scale.

| Characteristic | How RydeHaul meets it | Sample evaluation item |
|---|---|---|
| Functional suitability | Booking, quote, contract, GPS, geofence, verification, drivers, return, reports all work and are tested (53 checks) | "The system performs the rental functions it promises." |
| Performance efficiency | Node.js built-ins; small JSON data; 5-second map polling; photos resized before upload | "The screens respond quickly during the demo." |
| Compatibility | Runs in any modern browser on phone or PC; installable PWA; uses standard Web APIs | "The system works on different phones and browsers." |
| Usability | Bottom tabs, big buttons, custom pickers, clear status chips, plain error messages | "A first-time user can book a vehicle easily." |
| Reliability | Atomic saves (temp file + rename); server-side validation; geofence cooldown; generic error handling | "The system keeps working without errors during normal use." |
| Security | See sections 2–5 (hashing, tokens, encryption, roles, audit, rate limit, headers) | "The system protects personal IDs, OR/CR, and trip data." |
| Maintainability | Small files, clear comments, one server file, plain JS, smoke test | "The code is easy to understand and change." |
| Portability | Only Node 18+ needed; no database install for the demo; MySQL schema ready | "The system is easy to run on another computer." |

---

## 8. Remaining risks and future work

1. **HTTPS is required** for real GPS and to protect tokens in transit. In production, put the server
   behind HTTPS (hosting panel or reverse proxy). Add HSTS after HTTPS is enabled.
2. **File encryption key** is derived from `SECRET`. Keep `data/.secret` safe and backed up. In production,
   store the key in a secret manager or environment variable, not in the project folder.
3. **Rate limit is in memory.** It resets when the server restarts. Production should use a shared store
   (for example Redis) or the web server's limit.
4. **2FA is TOTP in an authenticator app.** There is no SMS or email code, no hardware security key or passkey, and no self-service password reset yet. The 2FA secret is stored in `db.json`, so protect the whole `data/` folder (in production, encrypt it with a key in a secret manager).
5. **JSON file database** is single-process and not for many users. Use MySQL (`database/schema.sql`) for production.
6. **Admin can see all IDs by design.** To reduce risk, add "view only while pending" and auto-delete
   documents after verification, plus retention policy in section 6.
7. **Payments are simulated.** If real payments are added, use a licensed payment gateway and never store
   card numbers (use the gateway's tokenization).
8. **Backup and restore**: run a scheduled copy of `data/` (or MySQL dump). Test restoring it.
