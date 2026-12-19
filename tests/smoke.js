'use strict';
// Starts the server on a temporary database and walks through the whole rental flow.
const { spawn } = require('child_process');
const assert = require('assert');
const os = require('os'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = 3099, BASE = `http://localhost:${PORT}/api`;
const PW = { renter: 'RydeRenter2026', owner: 'RydeOwner2026', admin: 'RydeAdmin2026' };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secret) { // same TOTP check an authenticator app does
  let bits = 0, val = 0; const out = [];
  for (const c of secret.toUpperCase().replace(/[^A-Z2-7]/g, '')) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  const msg = Buffer.alloc(8), step = Math.floor(Date.now() / 30000);
  msg.writeUInt32BE(Math.floor(step / 2 ** 32), 0); msg.writeUInt32BE(step >>> 0, 4);
  const h = crypto.createHmac('sha1', Buffer.from(out)).update(msg).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rydehaul-'));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir }, stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(method, p, body, token) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}
const ok = (name) => console.log('  ok  ' + name);
(async () => {
  try {
    await sleep(800);
    const secrets = {};
    const wrongCode = s => totp(s) === '111111' ? '222222' : '111111';
    // First login: password, then set up the authenticator app, then get the session token.
    const openAccount = async (email, password) => {
      const r = await call('POST', '/login', { email, password });
      assert.strictEqual(r.status, 200); assert(r.data.twoFactor === 'setup' && !r.data.token, 'password alone must not log in');
      secrets[email] = r.data.secret;
      assert.strictEqual((await call('POST', '/login/2fa/setup', { setupToken: r.data.setupToken, code: wrongCode(r.data.secret) })).status, 401);
      const done = await call('POST', '/login/2fa/setup', { setupToken: r.data.setupToken, code: totp(r.data.secret) });
      assert.strictEqual(done.status, 200); assert(done.data.token && done.data.recoveryCodes.length === 8);
      return done.data;
    };
    const login2fa = async (email, password, code = totp(secrets[email])) => {
      const r = await call('POST', '/login', { email, password });
      assert.strictEqual(r.status, 200); assert(r.data.twoFactor === 'required' && !r.data.token && r.data.challengeToken);
      return (await call('POST', '/login/2fa', { challengeToken: r.data.challengeToken, code })).data;
    };
    const R = await openAccount('renter@rydehaul.ph', PW.renter);
    ok('first login: only 2FA setup is returned, wrong setup code rejected, 8 recovery codes given');
    const O = await openAccount('owner@rydehaul.ph', PW.owner);
    const A = await openAccount('admin@rydehaul.ph', PW.admin);
    assert(R.token && O.token && A.token); ok('logins for renter, owner, admin with 2FA enabled');
    assert.strictEqual((await call('POST', '/login', { email: 'renter@rydehaul.ph', password: 'bad' })).status, 401); ok('wrong password rejected');
    const challenge = (await call('POST', '/login', { email: 'renter@rydehaul.ph', password: PW.renter })).data;
    assert.strictEqual((await call('POST', '/login/2fa', { challengeToken: challenge.challengeToken, code: wrongCode(secrets['renter@rydehaul.ph']) })).status, 401); ok('wrong 2FA code rejected');
    const second = await login2fa('renter@rydehaul.ph', PW.renter); assert(second.token); ok('second login needs the 6-digit code');
    const rec = await login2fa('renter@rydehaul.ph', PW.renter, R.recoveryCodes[0]); assert(rec.token); ok('recovery code logs in');
    const reuse = await login2fa('renter@rydehaul.ph', PW.renter, R.recoveryCodes[0]); assert(!reuse.token && reuse.error); ok('recovery code works only once');
    const meR = (await call('GET', '/me', null, R.token)).data;
    assert(meR.twoFactorEnabled === true && !JSON.stringify(meR).includes(secrets['renter@rydehaul.ph'])); ok('profile shows 2FA on and never exposes the secret');
    const fast = await call('POST', '/login', { email: 'renter@rydehaul.ph', password: PW.renter, deviceToken: R.deviceToken });
    assert.strictEqual(fast.status, 200); assert(fast.data.token && fast.data.trustedDevice && !fast.data.twoFactor); ok('trusted browser skips the 2FA code for 30 days');
    const devs = (await call('GET', '/devices', null, fast.data.token)).data;
    assert(devs.length >= 1 && devs.every(d => Date.parse(d.expiresAt) - Date.now() > 29 * 864e5)); ok('trusted browsers listed with a 30-day expiry');
    const notMe = await call('POST', '/login', { email: 'owner@rydehaul.ph', password: PW.owner, deviceToken: R.deviceToken });
    assert(notMe.data.twoFactor === 'required' && !notMe.data.token); ok('device token is bound to one account');
    await call('POST', `/devices/${devs[0].id}/remove`, {}, fast.data.token);
    const afterRemove = await call('POST', '/login', { email: 'renter@rydehaul.ph', password: PW.renter, deviceToken: R.deviceToken });
    assert(afterRemove.data.twoFactor === 'required' && !afterRemove.data.token); ok('removed browser needs the 2FA code again');
    assert.strictEqual((await call('GET', '/admin/users', null, R.token)).status, 403); ok('renter blocked from admin API');
    const vs = (await call('GET', '/vehicles', null, R.token)).data; assert.strictEqual(vs.length, 4); ok('vehicle list');
    const v = vs[0], manila = { label: 'Manila', lat: 14.5995, lng: 120.9842 }, baguio = { label: 'Baguio', lat: 16.4023, lng: 120.596 };
    const today = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10);
    const q = (await call('POST', '/quote', { vehicleId: v.id, pickup: manila, dropoff: baguio, start: today, end: today }, R.token)).data;
    assert(q.distanceKm > 200 && q.total > q.rental); ok('distance-based quote: ' + q.distanceKm + ' km, total ' + q.total);
    const body = { vehicleId: v.id, service: 'Travel', pickup: manila, dropoff: baguio, start: today, end: today, signedName: 'Maria Santos', agree: true, method: 'gcash' };
    const b = (await call('POST', '/bookings', body, R.token)).data; assert.strictEqual(b.status, 'pending'); ok('booking created (pending)');
    assert.strictEqual(b.contract.hash.length, 64); ok('contract signed with SHA-256 fingerprint');
    assert.strictEqual((await call('POST', '/bookings', body, R.token)).status, 409); ok('double booking blocked');
    assert.strictEqual((await call('POST', `/bookings/${b.id}/action`, { action: 'approve' }, R.token)).status, 403); ok('renter cannot approve');
    await call('POST', `/bookings/${b.id}/action`, { action: 'approve' }, O.token);
    assert.strictEqual((await call('POST', '/location', { bookingId: b.id, lat: 15, lng: 120.8 }, R.token)).status, 409); ok('GPS rejected before rental starts');
    await call('POST', `/bookings/${b.id}/action`, { action: 'start' }, O.token);
    const onRoute = (await call('POST', '/location', { bookingId: b.id, lat: 15.5, lng: 120.7 }, R.token)).data; assert.strictEqual(onRoute.outside, false); ok('on-route GPS point accepted');
    const off = (await call('POST', '/location', { bookingId: b.id, lat: 15.5, lng: 121.9 }, R.token)).data; assert.strictEqual(off.outside, true); ok('geofence detects detour (' + off.offRouteKm + ' km)');
    const al = (await call('GET', '/alerts', null, O.token)).data; assert(al.some(a => a.type === 'geofence')); ok('owner received geofence alert');
    const live = (await call('GET', '/live', null, O.token)).data; assert.strictEqual(live.length, 1); ok('live map data');
    const ret = (await call('POST', `/bookings/${b.id}/return`, { mileage: v.mileage + 600, fuel: 'Full', damage: 'minor', damageCharge: 500 }, O.token)).data;
    assert.strictEqual(ret.status, 'completed'); assert.strictEqual(ret.refund, ret.deposit - 500); ok('return inspection, deposit refund ' + ret.refund);
    assert.strictEqual((await call('POST', '/reviews', { bookingId: b.id, rating: 5, text: 'Great' }, R.token)).status, 200);
    assert.strictEqual((await call('POST', '/reviews', { bookingId: b.id, rating: 5 }, O.token)).status, 200); ok('mutual reviews');
    const rep = (await call('GET', '/report', null, O.token)).data; assert(rep.trips === 2 && rep.revenue > 0); ok('owner report: revenue ' + rep.revenue);

    // New renter: privacy consent, ID + selfie, admin check
    const img = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBD';
    assert.strictEqual((await call('POST', '/register', { name: 'Weak One', email: 'weak@x.ph', password: 'secret12', role: 'renter', agree: true })).status, 400); ok('short password rejected');
    assert.strictEqual((await call('POST', '/register', { name: 'Weak Two', email: 'weak@x.ph', password: 'abcdefghij', role: 'renter', agree: true })).status, 400);
    assert.strictEqual((await call('POST', '/register', { name: 'Weak Three', email: 'weak@x.ph', password: '1234567890', role: 'renter', agree: true })).status, 400); ok('password needs letters and numbers');
    assert.strictEqual((await call('POST', '/register', { name: 'No Consent', email: 'noconsent@x.ph', password: 'StrongPass123', role: 'renter' })).status, 400); ok('registration needs privacy consent');
    const reg = await call('POST', '/register', { name: 'New Renter', email: 'new@x.ph', password: 'StrongPass123', role: 'renter', agree: true });
    assert.strictEqual(reg.status, 200); assert(reg.data.twoFactor === 'setup' && !reg.data.token); ok('registration asks for 2FA setup before login');
    const n = (await call('POST', '/login/2fa/setup', { setupToken: reg.data.setupToken, code: totp(reg.data.secret) })).data;
    assert(n.token && n.user.privacyConsent && n.user.twoFactorEnabled); ok('new renter registered with consent and 2FA');
    assert.strictEqual((await call('POST', '/bookings', body, n.token)).status, 403); ok('unverified renter cannot book');
    assert.strictEqual((await call('POST', '/license', { image: img }, n.token)).status, 400); ok('ID upload needs the selfie too');
    await call('POST', '/license', { image: img, selfie: img }, n.token);
    const encFile = path.join(dir, 'uploads', n.user.id + '_id.enc');
    assert(fs.existsSync(encFile) && !fs.readFileSync(encFile).toString().includes('/9j/4AAQ')); ok('ID photo stored encrypted on disk');
    const docs = (await call('GET', '/admin/license/' + n.user.id, null, A.token)).data;
    assert(docs.id.mime === 'image/jpeg' && docs.selfie.data.length > 0); ok('admin can view ID and selfie');
    await call('POST', `/admin/license/${n.user.id}`, { decision: 'verified' }, A.token);
    assert.strictEqual((await call('GET', '/me', null, n.token)).data.licenseStatus, 'verified'); ok('license upload and admin verification');

    // Vehicle OR/CR check
    const nv = (await call('POST', '/vehicles', { name: 'Test Van', type: 'Van', plate: 'TST 9999', seats: 4, ratePerDay: 2000, ratePerKm: 15, mileage: 1000 }, O.token)).data;
    assert.strictEqual(nv.docsStatus, 'none'); ok('new vehicle starts with no OR/CR');
    assert.strictEqual((await call('POST', '/bookings', { ...body, vehicleId: nv.id }, R.token)).status, 409); ok('booking blocked until OR/CR is verified');
    await call('POST', `/vehicles/${nv.id}/docs`, { orImage: img, crImage: img }, O.token);
    const vd = (await call('GET', '/admin/vehicle-docs/' + nv.id, null, A.token)).data;
    assert(vd.or.data.length > 0 && vd.cr.data.length > 0); ok('admin can view OR and CR');
    await call('POST', `/admin/vehicle-docs/${nv.id}`, { decision: 'verified' }, A.token);
    const ownerVs = (await call('GET', '/vehicles', null, O.token)).data;
    assert.strictEqual(ownerVs.find(x => x.id === nv.id).docsStatus, 'verified'); ok('admin verifies vehicle OR/CR');

    // Driver profile for with-driver bookings
    assert.strictEqual((await call('POST', '/bookings', { ...body, vehicleId: nv.id, driveOption: 'with-driver' }, R.token)).status, 400); ok('with-driver booking needs a driver');
    const drv = (await call('POST', '/drivers', { name: 'Pedro Reyes', phone: '09171234567', licenseNo: 'N01-23-456789', image: img }, O.token)).data;
    assert.strictEqual(drv.status, 'pending'); ok('owner adds driver profile with license');
    assert.strictEqual((await call('GET', `/vehicles/${nv.id}/drivers`, null, R.token)).data.length, 0); ok('pending driver is not shown to renters');
    assert.strictEqual((await call('POST', '/bookings', { ...body, vehicleId: nv.id, driveOption: 'with-driver', driverId: drv.id }, R.token)).status, 409); ok('unverified driver cannot be booked');
    const lic = (await call('GET', `/drivers/${drv.id}/license`, null, O.token)).data;
    assert(lic.mime === 'image/jpeg' && lic.data.length > 0); ok('owner views encrypted driver license');
    await call('POST', `/drivers/${drv.id}/verify`, { decision: 'verified' }, O.token);
    assert.strictEqual((await call('GET', `/vehicles/${nv.id}/drivers`, null, R.token)).data.length, 1); ok('owner verifies driver; driver becomes available');
    const wd = (await call('POST', '/bookings', { ...body, vehicleId: nv.id, driveOption: 'with-driver', driverId: drv.id }, R.token)).data;
    assert.strictEqual(wd.driveOption, 'with-driver'); assert.strictEqual(wd.driverName, 'Pedro Reyes'); ok('with-driver booking saved with verified driver');
    const drv2 = (await call('POST', '/drivers', { name: 'Jose Cruz', licenseNo: 'N02-11-223344', image: img }, O.token)).data;
    assert((await call('GET', '/admin/drivers', null, A.token)).data.some(d => d.id === drv2.id && d.status === 'pending')); ok('admin sees pending driver license');
    const lic2 = (await call('GET', `/drivers/${drv2.id}/license`, null, A.token)).data;
    assert(lic2.mime === 'image/jpeg' && lic2.data.length > 0); ok('admin views encrypted driver license');
    await call('POST', `/admin/drivers/${drv2.id}`, { decision: 'verified' }, A.token);
    assert.strictEqual((await call('GET', '/drivers', null, O.token)).data.find(d => d.id === drv2.id).status, 'verified'); ok('admin verifies driver license');

    // Audit trail
    const log = (await call('GET', '/admin/audit', null, A.token)).data;
    assert(log.some(a => a.action === 'license.view') && log.some(a => a.action === 'booking.create')); ok('audit log records sensitive actions');
    assert(log.some(a => a.action === '2fa.enabled') && log.some(a => a.action === '2fa.success') && log.some(a => a.action === '2fa.failed') && log.some(a => a.action === '2fa.recovery')); ok('audit log records 2FA setup, success, failure, and recovery');
    console.log('\nAll checks passed.');
  } catch (e) { console.error('\nFAILED:', e.message); process.exitCode = 1; }
  finally { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
})();
