# RydeHaul

Mobile-first car rental and hauling management system with GPS-based vehicle monitoring.
Renters can book a vehicle **with a driver** or **self-drive**, and owners can track the vehicle during the trip.
Zero dependencies: you only need **Node.js 18 or newer** (nodejs.org).

**Brand:** logo, name, and colors come from the RydeHaul logo: road black `#121413` and signal orange `#FB9A0B`. Black is used for text and main buttons, orange for accents and the map. Logo files are in `public/` (`logo.png`, `logo-mark.png`, `favicon.png`).

## Run it (VS Code on Windows)
1. Unzip the folder and open it in VS Code (File > Open Folder).
2. Open the terminal (Ctrl + `) and run:  `npm start`
3. Open http://localhost:3000 in your browser.
4. Test: `npm test` (runs 53 automatic checks of the whole rental flow, including 2FA and the password rule).

Data is saved in `data/db.json`. Uploaded photos (ID, selfie, OR, CR) are saved encrypted in `data/uploads/`.
Delete the `data` folder to reset to the demo data. On the first run the server also creates `data/.secret`
(used to sign login tokens and lock the uploaded photos). Do not share that file.

**Backup and recovery:** every save keeps the 3 previous copies of the database (`data/db.json.bak1`, `.bak2`, `.bak3`).
If `db.json` is corrupted or missing, the server starts with the newest backup that is still valid, writes it back to
`db.json`, and prints a warning in the terminal. The bad file is kept as `data/db.json.corrupt-<time>`.
Each document in `data/uploads/*.enc` (ID, selfie, OR, CR, driver license) also keeps 3 previous copies in
`data/upload-backups/` (`<name>.enc.bak1` to `.bak3`). If a document is corrupted or missing when it is opened, the
server restores the newest valid backup, writes it back to `data/uploads/`, and keeps the bad file as
`<name>.enc.corrupt-<time>`.
For a full manual backup (database + encrypted photos + `.secret`), run `npm run backup`. It copies `data/` to
`backups/data-YYYYMMDD-HHMMSS/` and keeps the newest 5. To restore: stop the server, copy the files from that folder
back to `data/`, then start the server again. Keep the `backups/` folder private.

## Demo accounts
| Role | Email | Password |
|---|---|---|
| Renter | renter@rydehaul.ph | RydeRenter2026 |
| Car owner | owner@rydehaul.ph | RydeOwner2026 |
| Super admin | admin@rydehaul.ph | RydeAdmin2026 |

**Two-factor authentication (2FA):** every role needs a password **and** a 6-digit code from an authenticator app
(Google Authenticator, Microsoft Authenticator, etc.). On the first login, the screen shows a setup key. Type it in the app,
then type the 6-digit code. The app then shows 8 one-time recovery codes. Save them. After a correct code, this browser
is trusted for 30 days, so later logins on the same browser need only the password. If you delete the `data` folder,
the 2FA setup is deleted too, so set it up again.

## Try it on a phone
Phone and PC must be on the same Wi-Fi. Find the PC's IPv4 address (`ipconfig`) and open `http://<that-address>:3000` on the phone.
Note: browsers only allow real GPS on HTTPS or localhost, so on a phone over plain http use the **Simulate trip** buttons.
For real GPS, expose the app over HTTPS (for example with an ngrok tunnel).

## How the main rules work
- **Price** = days x daily rate + distance km x per-km rate + 20% refundable security deposit.
- **Distance** = straight-line (haversine) distance x 1.3 to estimate road kilometers.
- **Geofence** = the vehicle's distance from the pick-up to drop-off route; farther than its safe zone (default 15 km) raises an alert.
- **Double booking** is blocked when dates overlap for the same vehicle.
- **Verification** = only admin-verified renters can book, and only admin-verified vehicles (OR/CR) can be booked.
- **Password rule** = at least 10 characters, with at least one letter and one number.
- **2FA** = every role logs in with a password plus a 6-digit code from an authenticator app (TOTP, 30 seconds, one step before/after allowed). Each account gets 8 one-time recovery codes. After a correct code, the server trusts that browser for 30 days (signed device token). The login session also lasts 30 days. Profile lists the trusted browsers, and any of them can be removed. 2FA events are in the audit log.
- **Self-drive vs With driver** = both need a verified renter. A **With driver** booking also needs a verified driver profile of that vehicle's owner. The owner or an admin can verify the driver license.
- **Contract** = the typed name, date, terms version, driver (if any), and a SHA-256 fingerprint are saved with each booking.
- **Guided booking** = the Book screen has 4 short steps (1 Trip, 2 Dates, 3 Contract, 4 Confirm) with a progress bar, simple error messages, and a "Confirm booking?" dialog before the booking is sent.
- **Dark mode** = button inside the **Menu** on the top bar (the login screen has the same button). In dark mode, text turns white, the background turns dark gray, buttons and tiles turn orange, and the logo is inverted to white. Photos and the map keep their normal colors. The setting is saved in the browser only. The **Menu** also has **About the app**, **Customer service**, and **Log out**.
- **Place search** = search box for pick-up and drop-off (OpenStreetMap, free). **Quick pick** chips show the 8 preset places. A picked place can be saved with **Add to favorites**; favorites are kept in this browser for that account.
- **Favorites** = saved places shown under the pick-up and drop-off search boxes. Tap a favorite chip to use it again.

## Project files
- `server.js`: REST API, security, backup rotation, and static file server (Node built-ins only)
- `backup.js`: manual backup of the whole `data/` folder (`npm run backup`)
- `public/index.html`, `style.css`, `app.js`, `pickers.js`: the mobile-first web app
- `tests/smoke.js`: end-to-end checks
- `database/schema.sql`: MySQL/MariaDB table design (for the production database)
- `docs/01-SYSTEM-GUIDE.md`: all flows, code, and API explained in simple words
- `docs/02-DATABASE-ERD.md`: improved ERD, data dictionary, normalization
- `docs/03-SECURITY-ISO.md`: sensitive data, security controls, ISO 27001 / ISO 25010, Data Privacy Act
- `docs/dfd/04-DFD.md`: current Data Flow Diagram (Context + Level 1, with 2FA and OpenStreetMap place search), kept separate from the research paper; pictures in `docs/dfd/figures/` (rebuild with `python build-dfd.py` from `docs/dfd/`)
- `data/`: created on first run (database, encrypted uploads, server secret)

## Limitations
- Payments are **simulated**: no real GCash, Maya, or card gateway is connected.
- GPS comes from the phone's browser; there is no hardware tracker installed in the vehicles.
- Android-native app is not included: this is a mobile-first web app you can add to the home screen.
- Maps need internet (OpenStreetMap tiles). Routes are straight lines, not turn-by-turn.
- A JSON file is the database, which is fine for a prototype; the MySQL design is in `database/schema.sql`.
- Backups stay on the same computer or hosting disk. A hosted demo with a temporary disk (like the Render free plan) can lose `data/` on redeploy, so keep a copy of `backups/` somewhere else. Production needs scheduled off-site backups.
- There is no password reset or change-password screen yet.
- 2FA uses an authenticator app. There is no SMS or email code yet.
- Places are limited to Luzon presets (no ferry routes yet).
- A driver profile belongs to one owner. If one driver works for two owners, each owner adds a separate profile. Drivers cannot log in yet.
