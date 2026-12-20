# RydeHaul — Complete System Guide (simple version)

This guide explains how the whole system works: the users, the screens, the code, the flows, the API, and the data.
It is written in plain words for all team members.

---

## 1. What RydeHaul does

RydeHaul is a mobile-first web system for renting vehicles for hauling, moving, and travel.
It works like a small Lalamove/Grab for vehicles, but with one unique feature: the renter can choose
**Self-drive** (the renter drives) or **With driver** (the owner or a driver drives).

Vehicle owners list their vehicles. Renters book them by date and route. The system computes the price
from the number of days and the distance. While the rental is active, the renter's phone sends GPS
locations. The owner sees the vehicle on a live map and gets an alert when the vehicle goes far from
its route (geofence). At the end, the owner inspects the vehicle and returns the deposit minus damage.

---

## 2. The three roles

| Role | What they can do | Demo login |
|---|---|---|
| Renter | Register, upload ID + selfie, browse vehicles, get a quote, book, sign contract, track trip, cancel, review owner | renter@rydehaul.ph / RydeRenter2026 |
| Car owner | Register, add vehicles, upload OR/CR, add drivers + driver license, verify own drivers, manage fleet and maintenance, approve/reject bookings, start rental, watch live map, inspect return, add expenses, see reports | owner@rydehaul.ph / RydeOwner2026 |
| Admin | Review renter IDs + selfies, review vehicle OR/CR, review driver licenses, see all users, see system summary, see audit log | admin@rydehaul.ph / RydeAdmin2026 |

All three demo accounts need a 6-digit code from an authenticator app at login (2FA). The first login shows the setup key. See Flow 2.

The admin account is created by the seed data. Registration only allows Renter or Car owner.

---

## 3. Big picture

```
   Phone / PC browser
   (public/index.html + style.css + pickers.js + app.js)
                 |
                 |  HTTP requests to /api/...  (JSON, token in Authorization header)
                 v
   Node.js server (server.js)
     - serves the files in public/
     - checks the token and the role
     - runs the business rules (price, booking, geofence, etc.)
                 |
                 v
   data/ folder
     - db.json          (all records: users, vehicles, bookings, ...)
     - db.json.bak1-3   (the 3 newest previous copies of db.json)
     - uploads/*.enc    (encrypted photos: ID, selfie, OR, CR, driver license)
     - upload-backups/  (the 3 newest previous copies of each .enc document)
     - .secret          (random secret key for tokens and file encryption)
```

There is no framework and no install step. `server.js` uses only built-in Node.js modules (`http`, `fs`, `path`, `crypto`).
The browser app uses plain JavaScript. Maps use Leaflet + OpenStreetMap from the internet.

---

## 4. Project files

| File | Purpose |
|---|---|
| `server.js` | REST API, security checks, backup rotation and restore, static file server, seed demo data |
| `backup.js` | Manual backup of the whole `data/` folder (`npm run backup`) |
| `public/index.html` | The single page. Loads styles, Leaflet, pickers.js, app.js |
| `public/app.js` | All screens and browser logic (state, API calls, buttons, forms, map) |
| `public/pickers.js` | Turns native dropdowns, date inputs, and file inputs into RydeHaul-styled buttons and bottom sheets |
| `public/style.css` | Brand styles (black + orange) and layout |
| `public/logo*.png`, `favicon.png`, `icon-512.png` | Brand images and home-screen icons |
| `public/manifest.webmanifest` | Makes the app installable to a phone home screen |
| `tests/smoke.js` | Starts the server on a temp folder and checks 53 things end to end |
| `database/schema.sql` | MySQL/MariaDB table design for production (ERD source) |
| `docs/` | This guide, the ERD, and the security/ISO guide |
| `data/` | Created on first run (not included in the ZIP) |

---

## 5. Inside `server.js`

Read the file from top to bottom. It is in this order:

1. **Settings and business rules** — `PORT`, `DATA` folder paths, `DEPOSIT_RATE = 0.2`,
   `ROAD_FACTOR = 1.3`, `AVG_KMH = 50`, `GEOFENCE_COOLDOWN_MS = 2 min`, `CONTRACT_VERSION = '1.0'`.
   `loadSecret()` reads `SECRET` from the environment, or creates a random secret once in `data/.secret`.
2. **Storage** — `writeDb()` writes the whole object to a temp file, then renames it. Renaming is atomic,
   so a crash does not leave half a file. `save()` first calls `rotateBackups()`: the old `db.json` is copied to
   `db.json.bak1`, `bak1` moves to `bak2`, and `bak2` moves to `bak3`. A broken `db.json` is never copied into
   the backups. `load()` calls `readDb()` (checks JSON and the main arrays). If `db.json` is corrupted or missing,
   `load()` looks at `bak1`, `bak2`, `bak3` in order, uses the first valid one, writes it back to `db.json`, and
   prints a warning. The bad file is renamed to `db.json.corrupt-<time>`. If no valid backup exists, it starts
   again with the demo data.
3. **Security** — `hash()` and `checkPw()` use scrypt. `makeToken()` makes a token = payload + HMAC signature.
   `userFromToken()` checks the signature with `timingSafeEqual` and checks the 30-day expiry.
4. **Geo and pricing** — `haversine()` (distance between two points), `distToRoute()` (distance from a
   point to the route), `quote()` (price breakdown), `place()` (checks coordinates).
5. **Serializers** — `pubUser()` removes the password hash. `vehicleOut()` adds owner name, owner rating,
   and service reminder info. `bookingOut()` adds vehicle/renter names, ratings, and `myReview`.
   `bookingsFor(user)` returns only the bookings a user is allowed to see.
6. **Helpers** — `audit()` records sensitive actions. `rateLimit()` stops too many login/register tries.
   `encryptText()` / `saveDoc()` / `loadDoc()` store photos encrypted (AES-256-GCM). `saveDoc()` keeps the 3
   previous copies of each document in `data/upload-backups/`, and `loadDoc()` restores from the newest valid
   backup if the live file is corrupted or missing.
   `readImage()` checks that an upload is really a JPG, PNG, or WEBP and is not too big.
   `contractHash()` makes a SHA-256 fingerprint of a signed contract.
7. **Routes** — every API endpoint is added with `add(method, path, roles, handler)`.
   `roles = null` means public. `['owner']` means only an owner can call it.
8. **HTTP server** — matches the URL to a route, checks the token and role, reads the JSON body,
   runs the handler, adds security headers to the response, and turns errors into `{ error: "..." }`.
9. **Seed** — demo users, four vehicles, and one completed booking, created only on first run.

### How the token works
- On login/register the server builds `payload = { id, exp }` and encodes it as base64url.
- It signs the payload with HMAC-SHA256 using `SECRET`: `token = payload + "." + signature`.
- The browser saves the token in `localStorage` as `rh_token` and sends it as `Authorization: Bearer <token>`.
- The server trusts the token only if the signature matches and `exp` is in the future.
- The token does not contain the password or the role. The server looks up the user by `id` each time,
  so role checks always use the current database record.

---

## 6. Full flows (step by step)

### Flow 1 — Register
1. Renter/owner fills the form in `authScreen()` and ticks the privacy notice checkbox.
2. `F.auth` sends `POST /api/register` with name, phone, role, email, password, agree.
3. Server checks: rate limit, name length, email format, password rule (`passwordOk()`: at least 10 characters, with letters and numbers), role is renter/owner, `agree` is true, email is not used yet.
4. Server creates the user: `pass = scrypt(password)`, `privacyConsent = { version, at }`,
   `licenseStatus = 'none'` for renter (or `'n/a'` for owner).
5. Server writes `audit('user.register')`, saves, and returns the 2FA setup step `{ twoFactor: 'setup', setupToken, secret, otpauth }`. **No session token yet.**
6. Browser shows the setup key and asks for the 6-digit code (Flow 2b). After that, the user is logged in.

### Flow 2 — Login (password + 2FA)
1. `POST /api/login` with email and password.
2. Rate limit: max 50 tries per 10 minutes per address, max 10 tries per email.
3. Server finds the user by email and checks the password with `checkPw()`
   (scrypt the typed password with the saved salt, then compare with `timingSafeEqual`).
4. Failure → audit `login.failed` + return 401 "Wrong email or password".
5. If the account has no authenticator yet → return the 2FA setup step (Flow 2b).
5a. **Trusted browser:** if the browser sends a valid `deviceToken` for this account (see step 10), skip 2FA.
   Audit `login.trusted_device` and return `{ token, user, trustedDevice: true }`.
6. If 2FA is on → audit `login.password.ok` and return `{ twoFactor: 'required', challengeToken }`.
   The challenge token is signed and expires in 5 minutes. It is not a session token.
7. **Flow 2a — Verify code:** `POST /api/login/2fa` with `{ challengeToken, code }`.
   The server checks the 6-digit code with `checkTotp()` (HMAC-SHA1, 30-second step, one step before/after).
   A recovery code also works once; it is removed after use. Success → audit `2fa.success` (or `2fa.recovery`) + `login.success` + return `{ token, user, deviceToken }`. Wrong code → audit `2fa.failed` + 401.
8. **Flow 2b — Set up authenticator:** `POST /api/login/2fa/setup` with `{ setupToken, code }`.
   The server checks the code from the setup secret. Success → saves `twoFA = { enabled, secret, recovery: [8 hashes], enabledAt }`,
   audits `2fa.enabled` + `login.success`, and returns `{ token, user, recoveryCodes, deviceToken }`. The recovery codes are shown once.
   Wrong setup code → audit `2fa.setup.failed` + 401. Rate limit on both 2FA routes: 10 tries per account per 10 minutes.
9. Browser saves the token (`finishLogin()`), shows the recovery codes once, then opens the first tab of the role (`go()`).
   The server never sends the 2FA secret or recovery hashes through `/api/me`; it only sends `twoFactorEnabled`.
10. **Trusted browser (30 days):** after a correct code, the server calls `trustDevice(u, req)`. It saves
   `{ id, label, createdAt, expiresAt }` in `u.trustedDevices` and returns a signed `deviceToken` (payload `{ uid, did }`, 30 days).
   The browser saves it in `localStorage['rh_devices']` as a map by email, so one browser can trust all demo accounts.
   `POST /api/login` with a valid `deviceToken` skips the code. `GET /api/devices` lists the trusted browsers.
   `POST /api/devices/:id/remove` removes one (audit `device.remove`), so that browser needs the code again.
   The session token also lasts 30 days. Logout removes the session token but keeps the device trust.

### Flow 3 — Renter ID + selfie verification
1. Renter opens Profile. Two file inputs: ID photo and selfie holding the ID.
2. Browser `resize()` shrinks each photo to max 1100 px and makes a JPEG data URL.
3. `F.license` sends `POST /api/license` with `{ image, selfie }`.
4. Server `readImage()` validates both: data URL, JPG/PNG/WEBP, correct magic bytes, max 2 MB each.
5. `saveDoc()` encrypts each photo with AES-256-GCM and writes
   `data/uploads/<userId>_id.enc` and `data/uploads/<userId>_selfie.enc`.
6. User `licenseStatus` becomes `pending`. Audit `license.upload`.
7. Admin opens **Verify**, sees pending renters, presses **Review ID**.
   `GET /api/admin/license/:id` decrypts both photos, returns them, and audits `license.view`.
8. Admin presses **Verify** or **Reject** → `POST /api/admin/license/:id` sets the status,
   saves `reviewedBy` and `reviewedAt`, and audits `license.verified` / `license.rejected`.
9. Only renters with `licenseStatus === 'verified'` can book.

### Flow 4 — Vehicle + OR/CR verification
1. Owner opens **Fleet** → **Add vehicle** → `POST /api/vehicles`.
   A new vehicle starts with `status: 'available'` and `docsStatus: 'none'`.
2. Owner presses **Upload OR/CR** → dialog asks for the Official Receipt photo and Certificate of Registration photo.
3. `A.uploadDocs` resizes both and sends `POST /api/vehicles/:id/docs` with `{ orImage, crImage }`.
4. Server validates both images, encrypts them to `<vehicleId>_OR.enc` and `<vehicleId>_CR.enc`,
   sets `docsStatus: 'pending'`, audits `vehicle.docs.upload`.
5. Admin opens **Verify** → "Vehicle OR and CR" section → **Review OR/CR**.
   `GET /api/admin/vehicle-docs/:id` decrypts both and audits `vehicle.docs.view`.
6. Admin Verify/Reject → `POST /api/admin/vehicle-docs/:id` sets `docsStatus` and saves reviewer + time.
7. A vehicle can be booked only when `docsStatus === 'verified'`. Demo seed vehicles are already verified.

### Flow 4b — Driver profile and license check (for with-driver bookings)
This is the extra requirement for **With driver** bookings. **Self-drive** bookings do not need a driver.
1. Owner opens **Fleet** → Drivers → **Add driver**. The dialog asks for full name, mobile number,
   license number, and a photo of the driver's license.
2. `A.addDriver` resizes the photo and sends `POST /api/drivers`.
3. Server checks the name, license number, and image. It encrypts the license photo to
   `data/uploads/<driverId>_license.enc`, saves the driver with `status: 'pending'`, and audits `driver.create`.
4. Owner presses **View license** → `GET /api/drivers/:id/license` (owner of the driver or admin only)
   → server decrypts the photo and audits `driver.license.view`.
5. The **owner** can press **Verify driver** or **Reject** on the photo dialog → `POST /api/drivers/:id/verify`.
   The **admin** can also review pending drivers in **Verify** → Drivers → `POST /api/admin/drivers/:id`.
   Both save `reviewedBy`, `reviewedByRole`, `reviewedAt` and write an audit entry.
6. Only verified drivers of the vehicle's owner appear in the booking form:
   `GET /api/vehicles/:id/drivers` returns only drivers with `status === 'verified'`.
7. A with-driver booking must use a verified driver. If the driver is missing the server returns 400;
   if the driver is not verified it returns 409.

### Flow 5 — Browse and price quote
1. Renter opens **Browse** → `GET /api/vehicles` → `vehicleOut()` adds owner name, owner rating,
   `kmToService`, and `serviceDue`. Vehicles show a Book button only if not in maintenance and OR/CR is verified.
2. Renter picks a vehicle → Book screen. It is a guided flow with four steps and a progress bar
   (`.stepper`): **1 Trip** → **2 Dates** → **3 Contract** → **4 Confirm**.
   - Step 1 Trip: Service (Moving / Hauling / Travel; a Truck only has Moving or Hauling),
     Rental option (**Self-drive** or **With driver**), pick-up and drop-off places.
     Each place has a search box: the renter types a place or address (3 or more letters) and picks a
     result from the list, which shows the name and the full address.      The 8 preset Luzon places
     (`PLACES` in app.js) are still there under "Quick pick". A picked place can be saved with
     **Add to favorites**; favorites show as chips above Quick pick.
     `GET /api/places?q=...` asks OpenStreetMap Nominatim (free, no API key, Philippines only, 5 results,
     1 request per second with a small cache) and returns `{ label, lat, lng }`. The label can be up to
     120 characters, so the driver sees the full address of the pick-up and drop-off.
   - Step 2 Dates: start date and return date.
   - Step 3 Contract: typed name, agree checkbox, payment method.
   - Step 4 Confirm: summary of the booking and the total.
   `A.bookNext` and `A.bookPrev` move between steps. `bookCheck(n)` runs `bookProblem(n)` for the current step
   and shows a simple message in `#bookErr` (red box) if an input is missing or wrong.
3. Every change in the form calls `quote()` → `POST /api/quote`. The result is kept in `S.view.quote`.
4. Server `quote(v, pickup, dropoff, start, end)` computes:
   - `days = (end - start in days) + 1`
   - `distanceKm = round(haversine(pickup, dropoff) * 1.3, 1)`  (1.3 estimates road km)
   - `rental = days * ratePerDay`
   - `distanceFee = round(distanceKm * ratePerKm)`
   - `deposit = round((rental + distanceFee) * 0.20)`  (refundable)
   - `total = rental + distanceFee + deposit`
   - `etaHours = distanceKm / 50`
5. The screen shows the breakdown in Step 2.

### Flow 6 — Booking, contract, and payment
1. In Step 3, renter types full name to sign, ticks "I agree to the rental contract", and picks a payment method
   (GCash, Maya, Card, Cash on pick-up). In Step 4, he presses **Confirm booking**.
2. `F.book` checks the steps again, then shows a **"Confirm booking?"** dialog (`confirmDlg()`) with the summary.
   Only after **Confirm and sign** does it send `POST /api/bookings`.
3. Server checks in this order:
   - renter ID is verified (else 403)
   - vehicle exists (404), not in maintenance (409), OR/CR verified (409)
   - places and dates valid; start date is not in the past
   - no overlapping booking on the same vehicle with status `pending`, `approved`, or `active`
     (overlap test: `start <= other.end && other.start <= end`) → 409
   - `agree` is true and `signedName` has at least 3 characters
   - payment method is gcash, maya, card, or cash
   - for **With driver**: `driverId` must be a verified driver of that vehicle's owner
     (400 “Choose a verified driver...” / 409 “This driver is not yet verified”)
   - for **Self-drive**: no driver is needed; only the renter's verified ID is required
4. Server creates the booking with:
   - price fields from `quote()`
   - `driveOption: 'self-drive' | 'with-driver'`
   - `driverId`, `driverName` for with-driver (null for self-drive)
   - `status: 'pending'`
   - `contract: { termsVersion, signedName, signedAt, hash }` where `hash` is SHA-256 of the booking
     terms, driver, and signature (so any later edit to the contract can be detected)
   - `payment: { method, status, ref }` — SIMULATED: cash = "pay on pickup", others = "paid",
     reference `SIM-XXXXXX`. No real money moves.
5. Audit `booking.create`, save, return the booking.
6. Renter can cancel while `pending` or `approved`.

### Flow 7 — Owner approves and starts the rental
1. Owner opens **Requests** → `GET /api/bookings` (only bookings for the owner's vehicles).
2. `POST /api/bookings/:id/action` with `{ action }`:
   - owner `approve`: pending → approved
   - owner `reject`: pending → rejected
   - owner `start`: approved → active; vehicle status becomes `rented`; `startedAt` saved.
     For a with-driver booking, the assigned driver must still be verified (else 409)
   - renter `cancel`: pending or approved → cancelled
3. `bookingsFor(user)` makes sure a user can only act on a booking they are part of.

Booking status flow:

```
pending --approve--> approved --start--> active --return--> completed
   |                    |
   +--reject--> rejected |
   +--cancel------------+--> cancelled
```

### Flow 8 — GPS tracking and geofence
1. Renter opens Bookings → **Track trip** (only while `active`).
2. The screen offers:
   - **Share my live location**: browser `navigator.geolocation.watchPosition` sends the real GPS of the phone.
   - **Simulate trip**: sends 30 points along a straight line from pick-up to drop-off every 1.2 s.
   - **Simulate detour**: same, but adds a side bulge of up to 0.45 degrees for part of the route.
   - **Stop**: stops sharing.
3. Every point → `POST /api/location` with `{ bookingId, lat, lng }`.
4. Server checks: user can see the booking and status is `active`.
   Then it saves `vehicle.last = { lat, lng, at }` and adds a point to `db.locations`
   (keeps the newest 300 points per booking).
5. Geofence check: `off = distToRoute(point, pickup, dropoff)` in km
   (flat map math: 1 degree latitude ≈ 110.574 km, 1 degree longitude ≈ 111.32 km × cos(latitude);
   measures distance to the straight line segment between pick-up and drop-off).
   If `off > vehicle.geofenceKm` (default 15 km), the server creates a geofence alert for the owner.
   A 2-minute cooldown stops repeated alerts for the same detour.
6. Renter's Track screen polls `GET /api/track/:id` every 5 s: shows remaining km
   (`haversine(last, dropoff) × 1.3`), ETA at 50 km/h, last update time, map trail, alerts.
7. Owner's **Live map** polls `GET /api/live` and `GET /api/alerts` every 5 s: shows all active trips,
   the vehicle marker, and alert cards. **Dismiss** calls `POST /api/alerts/:id/read`.
8. Track/live APIs only return bookings the viewer is allowed to see.

### Flow 9 — Return inspection and deposit refund
1. Owner opens Requests → **Return and inspect** on an active rental.
2. Dialog asks: mileage at return, fuel level, damage (none/minor/major), damage charge, notes.
3. `POST /api/bookings/:id/return`:
   - booking must be active
   - mileage must be a number and at least the vehicle's current mileage
   - damage must be none, minor, or major
   - `charge = min(max(typed charge, 0), deposit)` — damage charge cannot be bigger than the deposit
   - `refund = deposit - charge`
   - saves `inspection`, sets booking `completed` and `completedAt`, sets vehicle back to `available`
     and updates its `mileage`
   - if `mileage - lastServiceKm >= serviceEveryKm`, creates a `service` alert for the owner
   - audit `booking.return`
4. The booking card shows the inspection result and refund.

### Flow 10 — Reviews
- After a booking is `completed`, each side can review once:
  `POST /api/reviews { bookingId, rating 1–5, text }`.
- The renter's review goes to the vehicle owner; the owner's review goes to the renter.
- Average rating appears on vehicles and booking cards (`avgRating()`).

### Flow 11 — Maintenance and expenses
- **Log service** → `POST /api/maintenance { vehicleId, note, km, cost }`.
  Server adds a maintenance log, sets `lastServiceKm = km`, updates `mileage = max(mileage, km)`.
  If cost > 0, it also adds an expense "Maintenance: <vehicle name>".
- **Add expense** in Reports → `POST /api/expenses { label, amount }`.
- Fleet cards show km until next service, based on `serviceEveryKm`.

### Flow 12 — Reports
- Owner **Reports** → `GET /api/report`: revenue = sum over completed bookings of
  `rental + distanceFee + damageCharge`; expenses = sum of owner expenses; net = revenue - expenses;
  trips = number of completed bookings; plus rental history and expense log.
- Admin **Summary** → `GET /api/admin/report`: counts of users by role, vehicles, bookings by status,
  platform revenue, pending IDs, pending OR/CR, alerts.

### Flow 13 — Audit log
- Sensitive actions are saved in `db.audit` (newest first, max 1000 rows):
  register, login success/failed, 2FA setup/enabled/success/failed/recovery, trusted browser login/remove (login.trusted_device, device.remove), ID upload/view/verify/reject, OR/CR upload/view/verify/reject,
  vehicle add, booking create/approve/reject/start/cancel/return.
- Admin **Audit log** → `GET /api/admin/audit` shows the newest 100 with the user's name.
- This answers "who looked at the license?" and "who changed this booking?".

---

## 7. All API endpoints

| Method | Path | Who can call | What it does |
|---|---|---|---|
| POST | `/api/register` | public | Create renter/owner account (needs privacy consent, strong password). Returns the 2FA setup step |
| POST | `/api/login` | public | Check password. Skips 2FA if `deviceToken` is valid for this account. Else returns the 2FA challenge or the setup step |
| POST | `/api/login/2fa/setup` | public (setup token) | Confirm the first code and turn on 2FA. Returns token + 8 recovery codes + deviceToken |
| POST | `/api/login/2fa` | public (challenge token) | Check the 6-digit code or one recovery code. Returns the session token + deviceToken |
| GET | `/api/devices` | any logged-in | List own trusted browsers (2FA skipped for 30 days) |
| POST | `/api/devices/:id/remove` | any logged-in | Remove one trusted browser. It needs the 2FA code again |
| GET | `/api/me` | any logged-in | Own profile |
| POST | `/api/license` | renter | Upload ID photo + selfie |
| GET | `/api/drivers` | owner | Own driver profiles |
| POST | `/api/drivers` | owner | Add driver profile + license photo |
| GET | `/api/drivers/:id/license` | owner/admin | Decrypt and view driver license (logged) |
| POST | `/api/drivers/:id/verify` | owner | Verify or reject own driver |
| GET | `/api/vehicles/:id/drivers` | renter/owner/admin | Verified drivers of the vehicle's owner |
| GET | `/api/vehicles` | any logged-in | List vehicles (owner sees own only) |
| POST | `/api/vehicles` | owner | Add vehicle |
| PUT | `/api/vehicles/:id` | owner | Edit vehicle or status available/maintenance |
| POST | `/api/vehicles/:id/docs` | owner | Upload OR + CR photos |
| GET | `/api/maintenance` | owner | Own maintenance log |
| POST | `/api/maintenance` | owner | Log service |
| GET | `/api/expenses` | owner | Own expenses |
| POST | `/api/expenses` | owner | Add expense |
| POST | `/api/quote` | renter | Price quote |
| POST | `/api/bookings` | renter | Create booking (contract + simulated payment) |
| GET | `/api/bookings` | any logged-in | Bookings visible to the user |
| POST | `/api/bookings/:id/action` | renter/owner | cancel / approve / reject / start |
| POST | `/api/bookings/:id/return` | owner | Return inspection + refund |
| POST | `/api/location` | renter/owner | Send GPS point during active rental |
| GET | `/api/track/:id` | booking members | Trip data, trail, remaining km, ETA |
| GET | `/api/live` | owner/admin | All active trips |
| GET | `/api/alerts` | owner | Own alerts |
| POST | `/api/alerts/:id/read` | owner | Mark alert read |
| POST | `/api/reviews` | renter/owner | Review after completed booking |
| GET | `/api/report` | owner | Revenue, expenses, net, history |
| GET | `/api/admin/users` | admin | All users (no password hashes) |
| GET | `/api/admin/license/:id` | admin | Decrypt and view ID + selfie (logged) |
| POST | `/api/admin/license/:id` | admin | Verify or reject renter ID |
| GET | `/api/admin/vehicle-docs/:id` | admin | Decrypt and view OR + CR (logged) |
| POST | `/api/admin/vehicle-docs/:id` | admin | Verify or reject OR/CR |
| GET | `/api/admin/drivers` | admin | All driver profiles with owner name |
| POST | `/api/admin/drivers/:id` | admin | Verify or reject a driver |
| GET | `/api/admin/audit` | admin | Latest audit log entries |
| GET | `/api/admin/report` | admin | System summary counts |

Role rules: if no token or bad token → 401; if token role is not allowed → 403.
Ownership rules are checked inside handlers using `bookingsFor()`, vehicle `ownerId`, etc.

---

## 8. Inside `public/app.js`

- `S` is the state object: token, user, current tab/view, search text, map handle, timers.
- `api(path, method, body)` wraps `fetch`. It adds the token header, parses JSON, logs out on 401.
- `authScreen()` builds login/register. `shell()` builds the header + bottom tabs.
- `SCREENS` is an object of screen functions. Each returns `{ html, after }`.
  `show()` calls the right screen, puts the HTML in `#main`, and runs `after()` (for maps and timers).
- `A` holds click actions (`data-act="..."`). `F` holds form submits (`data-form="..."`).
  `I` holds live inputs (`data-oninput="..."`). One click listener and one submit listener route everything.
- `clearTimers()` stops polling intervals and removes the Leaflet map when leaving a screen.
- `esc()` escapes text before inserting into HTML, to block script injection (XSS).
- `resize()` shrinks photos in the browser before upload.
- `S.a11y` holds the display setting `dark` (Dark mode). `applyA11y()` adds `a11y-dark` to `<html>`,
  and `saveA11y()` saves it in `localStorage['rh_a11y']`. The toggle is inside the **Menu** on the top bar
  (`openMenu()` in app.js); the login screen has its own Dark mode button (`a11yBar()`).
- Menu items: **Dark mode**, **About the app** (`aboutApp()`), **Customer service** (`customerService()`), and **Log out** (`logout()`).
- Favorite places are saved in `localStorage['rh_fav_places']`, per account email, up to 8 places.
  `toggleFav()`, `isFav()`, `showFavs()` and the actions `pickFav` / `favPick` handle them.
  Dark mode only changes CSS colors: text becomes white, background dark gray, black buttons and tiles become
  orange, and the logo is inverted with `filter`. Photos and the map are not changed.
- `confirmDlg(title, html, onYes, yesText)` opens `#dlg` as a yes/no dialog. It is used before signing a
  booking, cancelling a booking, rejecting a request, and logging out.
- Guided booking helpers: `BOOK_STEPS`, `bookStepView()`, `bookProblem(n)`, `bookCheck(n)`, `bookSummary()`.
- `pickers.js` watches the page with a MutationObserver and upgrades new `<select>`, date, and file inputs.
  The real inputs stay in the form so normal form data still works. A file input becomes a "Choose photo"
  button with the file name beside it. The form script checks that a file is chosen.

---

## 9. Data stored in `data/db.json`

| Collection | Main fields |
|---|---|
| `users` | id, name, email, phone, role, pass (scrypt hash), licenseStatus, privacyConsent, licenseAt, reviewedBy/At, createdAt, twoFA{enabled, secret (TOTP), recovery (hashed codes), enabledAt} |
| `vehicles` | id, ownerId, name, type, plate, seats, ratePerDay, ratePerKm, status, docsStatus, mileage, lastServiceKm, serviceEveryKm, geofenceKm, last, docsAt, docsReviewedBy/At, createdAt |
| `drivers` | id, ownerId, name, phone, licenseNo, status, reviewedBy, reviewedByRole, reviewedAt, createdAt (license photo is an encrypted `.enc` file) |
| `bookings` | id, renterId, vehicleId, service, driveOption, driverId, driverName, start, end, pickup, dropoff, days, distanceKm, rental, distanceFee, deposit, total, etaHours, status, contract{termsVersion, signedName, signedAt, hash}, payment{method, status, ref}, inspection{mileage, fuel, damage, damageCharge, notes, at}, refund, startedAt, completedAt, createdAt |
| `locations` | bookingId, lat, lng, at |
| `alerts` | id, bookingId, vehicleId, ownerId, type (geofence/service), msg, at, read |
| `maintenance` | id, vehicleId, note, cost, km, at |
| `expenses` | id, ownerId, label, amount, at |
| `reviews` | id, bookingId, fromId, toId, rating, text, at |
| `audit` | id, userId, action, entityType, entityId, details, at |

Files in `data/uploads/` are encrypted `.enc` files, never plain photos. Their 3 previous copies are in
`data/upload-backups/` as `<name>.enc.bak1` (newest) to `.bak3` (oldest).

### Backups and restore

| What | Where | How it is made |
|---|---|---|
| Automatic database backup (3 copies) | `data/db.json.bak1` (newest), `.bak2`, `.bak3` (oldest) | `rotateBackups()` on every `save()`. It keeps the 3 previous states, so at most the last change is lost. |
| Automatic document backup (3 copies of each `.enc`) | `data/upload-backups/<name>.enc.bak1` (newest), `.bak2`, `.bak3` (oldest) | `saveDoc()` before writing a new upload. The old file is copied only if it can still be read (decrypts with AES-256-GCM). |
| Manual full backup (database + photos + secret) | `backups/data-YYYYMMDD-HHMMSS/` | `npm run backup` (`backup.js`). It copies the whole `data/` folder and keeps the newest 5. |

**Automatic recovery on startup:** if `db.json` cannot be read as valid JSON (corrupted), the server renames it to
`db.json.corrupt-<time>`, restores the newest valid backup, writes it back to `db.json`, and prints a message
(`Restored data from backup db.json.bak1`). If `db.json` is missing, the server restores from the newest backup
instead of starting from demo data. If all files are bad, it prints a warning and starts with demo data.

**Automatic document recovery:** every time a photo is opened, `loadDoc()` decrypts it. If the file is corrupted
or missing, it tries the backups (`bak1`, then `bak2`, then `bak3`). The first valid one is written back to
`data/uploads/`, so the photo opens again, and the server logs `Restored <name>.enc from backup <file>`. The bad
file is kept as `<name>.enc.corrupt-<time>`. If every copy is bad, the user sees "The document cannot be read"
(500). If no copy was ever saved, the user sees "No document uploaded" (404). Re-uploading the photo also fixes it.

**Restore from a manual backup:**
1. Stop the server (Ctrl+C).
2. Open `backups/data-YYYYMMDD-HHMMSS/` and copy its contents (`db.json`, `.secret`, `uploads/`) into `data/`.
3. Start the server again (`npm start`). Your records, photos, and logins work again.

Keep `data/` and `backups/` private: they hold the database, the secret, and the encrypted photos.
The `.secret` file must go with the backup. Without it, the encrypted photos cannot be opened.

**Limits:** backups are on the same computer or hosting disk only. A disk failure or a hosting reset can remove all
of them. Copy `backups/` to another drive or cloud storage for real deployment.

---

## 10. Run the system

```
cd rydehaul
npm start          # http://localhost:3000
npm test           # 53 automatic checks
npm run backup     # manual backup of data/ -> backups/data-<date-time>/
```

To reset the data: close the server, delete `data/`, and run `npm start` again.

---

## 11. Words to know (glossary)

| Word | Simple meaning |
|---|---|
| API | The set of URLs the browser calls to ask the server for data or to send data |
| JSON | Text format for data, like `{ "name": "Maria" }` |
| Token | A signed string that proves the user is logged in |
| 2FA | Two-factor authentication: password plus a 6-digit code from an authenticator app |
| TOTP | Time-based one-time password: a code that changes every 30 seconds in the authenticator app |
| Hash (scrypt) | One-way scramble of a password; you cannot turn it back into the password |
| HMAC signature | A code made with the server secret that proves a token was not edited |
| Encryption (AES-256-GCM) | Locking a file with a key so other people cannot read it |
| Salt | Random text added to a password before hashing, so two equal passwords look different |
| Rate limit | A cap on how many tries a user can make in a time window |
| Geofence | A virtual safe zone; here, the allowed distance from the route |
| Haversine | Formula for distance between two latitude/longitude points on Earth |
| Audit log | List of who did what and when |
| ERD | Entity Relationship Diagram — the drawing of tables and how they connect |
| SHA-256 | A one-way fingerprint of data; any edit changes the fingerprint |

---

## 12. Limitations

- Payments are simulated. No real GCash/Maya/card gateway. No real money is collected or refunded.
- GPS is from the renter's phone browser. There is no hardware tracker in the vehicle, so the renter can
  stop sharing; the system detects missing/old GPS but cannot force the phone to send.
- JSON file database is for the prototype. Real production should use MySQL (`database/schema.sql`).
- Straight-line route + 1.3 factor is an estimate. Real routing needs a directions API.
- No native Android app yet; it is a mobile-first PWA.
- On plain HTTP over Wi-Fi, phone browsers block GPS; use the simulator or an HTTPS tunnel.
