/* RydeHaul web app: plain JavaScript, no framework.
   Screens are functions that return HTML; clicks use data-act="name" and forms use data-form="name". */
(() => {
'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
const S = { token: localStorage.getItem('rh_token'), user: null, tab: null, view: null, auth: 'login', twoFA: null,
            q: '', type: 'All', timers: [], map: null, layer: null, fitted: false, watch: null, sim: null,
            vehicles: [], bookings: [], trackT: null, bookStep: 1, placeTimers: {}, placeResults: {} };

// Preset places (Luzon, reachable by road). Real GPS coordinates.
const PLACES = { 'Manila': [14.5995, 120.9842], 'Quezon City': [14.676, 121.0437], 'Tagaytay': [14.1153, 120.9621],
  'Batangas City': [13.7565, 121.0583], 'Angeles': [15.1450, 120.5887], 'Baguio': [16.4023, 120.596], 'Vigan': [17.5747, 120.3869], 'Naga': [13.6218, 123.1948] };
const preset = n => ({ label: n, lat: PLACES[n][0], lng: PLACES[n][1] });
const chosenPlace = (d, k) => ({ label: d[k], lat: +d[k + 'Lat'], lng: +d[k + 'Lng'] });
const hasPlace = (d, k) => !!d[k] && d[k + 'Lat'] !== '' && d[k + 'Lng'] !== '' && isFinite(+d[k + 'Lat']) && isFinite(+d[k + 'Lng']);

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const peso = n => '₱' + Number(n || 0).toLocaleString('en-PH');
const label = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const fmtDate = d => new Date(d + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtTime = iso => new Date(iso).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const eta = m => m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
let tt;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), 3400); }
// Copy text to the clipboard. Tries the Clipboard API first, then the older textarea way
// for browsers and in-app browsers that block the Clipboard API.
async function copyText(t) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(t); return true; } catch { /* try the older way below */ }
  }
  try {
    const a = document.createElement('textarea');
    a.value = t; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0';
    document.body.appendChild(a); a.focus(); a.select(); a.setSelectionRange(0, t.length);
    const ok = document.execCommand('copy'); a.remove(); return ok;
  } catch { return false; }
}

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
                                         body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && S.token) logout(); throw new Error(d.error || 'Something went wrong'); }
  return d;
}
// Trusted browsers: one saved token per account so a browser can skip the 2FA code for 30 days.
const deviceMap = () => { try { return JSON.parse(localStorage.getItem('rh_devices') || '{}'); } catch { return {}; } };
const deviceTokenFor = email => deviceMap()[String(email || '').toLowerCase()] || '';
const deviceIdFor = email => { try { const t = deviceTokenFor(email); return JSON.parse(atob(t.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).did || ''; } catch { return ''; } };
function rememberDevice(email, token) { if (!email || !token) return; const m = deviceMap(); m[String(email).toLowerCase()] = token; localStorage.setItem('rh_devices', JSON.stringify(m)); }
function forgetDevice(email) { const m = deviceMap(); delete m[String(email || '').toLowerCase()]; localStorage.setItem('rh_devices', JSON.stringify(m)); }

function dialog(title, html, fn, submit = 'Save') {
  const d = $('#dlg');
  d.innerHTML = `<form class="stack"><h2>${title}</h2>${html}<div class="row"><button type="button" class="btn btn2" data-act="closeDlg">Cancel</button><button class="btn">${submit}</button></div></form>`;
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try { await fn(Object.fromEntries(new FormData(e.target))); d.close(); show(); } catch (err) { toast(err.message); }
  };
  d.showModal();
}
const field = (id, text, attrs = '', val = '') => `<div><label for="${id}">${text}</label><input id="${id}" name="${id}" value="${esc(val)}" ${attrs}></div>`;
const kv = (a, b, cls = '') => `<div class="kv ${cls}"><span>${a}</span><span>${b}</span></div>`;

/* ---------- display settings: dark mode (saved in this browser) ---------- */
S.a11y = (() => { try { return Object.assign({ dark: false }, JSON.parse(localStorage.getItem('rh_a11y') || '{}')); } catch { return { dark: false }; } })();
function applyA11y() {
  document.documentElement.classList.toggle('a11y-dark', !!S.a11y.dark);
}
function saveA11y() { localStorage.setItem('rh_a11y', JSON.stringify(S.a11y)); applyA11y(); }
function redraw() { if (S.user) show(); else authScreen(); }
const a11yBar = () => `<div class="a11y" role="group" aria-label="Display settings">
  <button type="button" class="a11y-btn" data-act="a11yDark" aria-pressed="${!!S.a11y.dark}">Dark mode: ${S.a11y.dark ? 'On' : 'Off'}</button></div>`;

/* Confirm dialog: used before actions that are hard to undo, like cancelling a booking or signing the contract. */
function confirmDlg(title, html, onYes, yesText = 'Confirm') {
  const d = $('#dlg');
  d.innerHTML = `<div class="stack"><h2>${title}</h2>${html}<div class="row"><button type="button" class="btn btn2" data-act="closeDlg">Go back</button><button type="button" class="btn" id="dlgYes">${yesText}</button></div></div>`;
  d.querySelector('#dlgYes').onclick = async () => { try { await onYes(); d.close(); } catch (err) { toast(err.message); } };
  d.showModal();
}

/* ---------- menu: dark mode, about the app, customer service, log out ---------- */
function openDlg(html) {
  const d = $('#dlg');
  d.innerHTML = html;
  if (!d.open) d.showModal();
}
function openMenu() {
  openDlg(`<div class="stack"><h2>Menu</h2>
    <button type="button" class="menu-item" data-act="a11yDark">Dark mode <span class="chip">${S.a11y.dark ? 'On' : 'Off'}</span></button>
    <button type="button" class="menu-item" data-act="aboutApp">About the app</button>
    <button type="button" class="menu-item" data-act="customerService">Customer service</button>
    <button type="button" class="menu-item logout" data-act="logoutAsk">Log out</button>
    <button type="button" class="btn btn2" data-act="closeDlg">Close</button></div>`);
}
function aboutApp() {
  openDlg(`<div class="stack"><h2>About RydeHaul</h2>
    <p>RydeHaul is a vehicle rental and hauling system for renters, car owners, and admins. Renters book vans, trucks, cars, and utility vehicles for moving, hauling, and long trips.</p>
    <p class="muted">Features: guided booking, price estimate by distance, driver options, live GPS trip tracking with a safe-zone alert, two-factor login, encrypted documents, and automatic backups.</p>
    ${kv('Version', '1.0.0')}${kv('Project', 'BSIS student project')}
    <button type="button" class="btn btn2" data-act="menu">‹ Back to menu</button></div>`);
}
function customerService() {
  openDlg(`<div class="stack"><h2>Customer service</h2>
    <p class="muted">Need help with a booking, a payment, or your account? Contact the RydeHaul team.</p>
    <div class="card stack">${kv('Email', '<a href="mailto:support@rydehaul.ph">support@rydehaul.ph</a>')}${kv('Mobile', '<a href="tel:+639170000000">0917 000 0000</a>')}${kv('Hours', 'Monday to Saturday, 8 AM to 6 PM')}</div>
    <p class="muted">For this demo, the contact details above are samples.</p>
    <button type="button" class="btn btn2" data-act="menu">‹ Back to menu</button></div>`);
}

/* ---------- auth (password + two-factor code) ---------- */
function authScreen() {
  const t = S.twoFA;
  $('#toast').classList.remove('show'); $('#toast').textContent = '';
  let body;
  if (t?.mode === 'setup') {
    body = `<form data-form="setup2fa" class="stack" novalidate>
      <h2>Set up two-factor authentication</h2>
      <p class="muted">RydeHaul needs two steps at login. Step one is your password. Step two is a 6-digit code from an authenticator app (for example Google Authenticator or Microsoft Authenticator). After you enter the code, this browser is trusted for 30 days and only needs your password.</p>
      <ol class="muted steps"><li>Open your authenticator app and choose <b>Add account</b>.</li><li>Choose <b>Enter a setup key</b>.</li><li>Type or paste the key below <b>without spaces</b>, choose <b>Time based</b>, then press Add. On a phone, you can tap <b>Open in authenticator app</b> instead.</li><li>Type the 6-digit code from the app here.</li></ol>
      <div><span class="lbl">Setup key (no spaces)</span><code class="key long">${esc(t.secret)}</code></div>
      <div class="row"><button type="button" class="btn btn2 sm" data-act="copyKey">Copy key</button><a class="btn sm" href="${esc(t.otpauth)}">Open in authenticator app</a></div>
      ${field('code', '6-digit code from the app', 'inputmode="numeric" autocomplete="one-time-code" maxlength="7" autofocus')}
      <button class="btn block">Verify and turn on 2FA</button>
      <button type="button" class="link" data-act="cancel2fa">Cancel and go back</button>
    </form>`;
  } else if (t?.mode === 'verify') {
    body = `<form data-form="verify2fa" class="stack" novalidate>
      <h2>Two-factor code</h2>
      <p class="muted">Open your authenticator app and type the 6-digit code for <b>${esc(t.email)}</b>. You can also type one of your recovery codes. After a correct code, this browser will skip the code for 30 days.</p>
      ${field('code', '6-digit code or recovery code', 'inputmode="text" autocomplete="one-time-code" maxlength="14" autofocus')}
      <button class="btn block">Log in</button>
      <button type="button" class="link" data-act="cancel2fa">Back to log in</button>
    </form>`;
  } else if (t?.mode === 'codes') {
    body = `<div class="stack">
      <h2>Save your recovery codes</h2>
      <p class="muted">Two-factor authentication is on. Each code below works one time if you lose your phone. Keep them private and do not show them to anyone.</p>
      <div class="card codes">${t.codes.map(c => `<code>${esc(c)}</code>`).join('')}</div>
      <button class="btn block" data-act="finish2fa">I saved my codes. Continue</button>
    </div>`;
  } else {
    const reg = S.auth === 'register';
    body = `<div class="chips"><button class="chip ${reg ? '' : 'on'}" data-act="auth" data-mode="login">Log in</button><button class="chip ${reg ? 'on' : ''}" data-act="auth" data-mode="register">Create account</button></div>
    <form data-form="auth" class="stack" novalidate>
      ${reg ? field('name', 'Full name', 'autocomplete="name"') + field('phone', 'Mobile number', 'type="tel" autocomplete="tel"') +
        `<div class="opts" role="radiogroup" aria-label="I am a"><label class="opt"><input type="radio" name="role" value="renter" checked> Renter</label><label class="opt"><input type="radio" name="role" value="owner"> Car owner</label></div>` : ''}
      ${field('email', 'Email', 'type="email" autocomplete="email"')}
      <div><label for="password">${reg ? 'Password (at least 10 characters, with letters and numbers)' : 'Password'}</label>
        <div class="pw"><input id="password" name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}"><button type="button" data-act="togglePw" aria-label="Show password">Show</button></div></div>
      ${reg ? `<label class="opt"><input type="checkbox" name="agree"> I agree to the privacy notice: my ID, selfie, and trip data are stored securely and used only for rental verification and safety.</label>` : ''}
      <button class="btn block">${reg ? 'Create account' : 'Log in'}</button>
    </form>
    <p class="muted">Demo accounts: renter@rydehaul.ph / RydeRenter2026, owner@rydehaul.ph / RydeOwner2026, admin@rydehaul.ph / RydeAdmin2026. All use 2FA: the first login shows a setup key, and after a correct code the browser is trusted for 30 days.</p>`;
  }
  app.innerHTML = `<div class="auth"><img class="auth-logo" src="logo.png" alt="RydeHaul: car rental, tracking, long term services">
  <p class="muted tagline">Rent a ride for hauling, moving, and long trips.</p>${a11yBar()}${body}</div>`;
}
function finishLogin(r) {
  S.token = r.token; S.user = r.user; localStorage.setItem('rh_token', r.token);
  if (r.deviceToken && r.user) rememberDevice(r.user.email, r.deviceToken);
  S.twoFA = null; S.auth = 'login'; go();
}
function logout() {
  const d = $('#dlg'); if (d.open) d.close();
  localStorage.removeItem('rh_token'); S.token = null; S.user = null; S.view = null; S.twoFA = null; clearTimers(); authScreen();
}
function go() { S.tab = TABS[S.user.role][0][0]; S.view = null; show(); }

/* ---------- shell and navigation ---------- */
const TABS = {
  renter: [['browse', 'Browse'], ['bookings', 'Bookings'], ['profile', 'Profile']],
  owner: [['fleet', 'Fleet'], ['requests', 'Requests'], ['live', 'Live map'], ['reports', 'Reports']],
  admin: [['verify', 'Verify'], ['users', 'Users'], ['summary', 'Summary'], ['audit', 'Audit log']]
};
function shell(content) {
  return `<header class="top"><img class="brand-mark" src="logo-mark.png" alt="RydeHaul">
  <div class="who"><span>${esc(S.user.name)}</span><button type="button" class="menu-btn" data-act="menu" aria-haspopup="dialog">☰ Menu</button></div></header>
  <nav class="tabs" aria-label="Main">${TABS[S.user.role].map(t => `<button class="${S.tab === t[0] && !S.view ? 'on' : ''}" data-act="tab" data-tab="${t[0]}">${t[1]}</button>`).join('')}</nav>
  <main id="main">${content}</main>`;
}
function clearTimers() {
  S.timers.forEach(clearInterval); S.timers = []; stopTracking();
  if (S.map) { S.map.remove(); S.map = null; }
  S.layer = null; S.fitted = false;
}
async function show() {
  clearTimers();
  app.innerHTML = shell('<p class="muted pad">Loading…</p>');
  try {
    const s = await SCREENS[S.view ? S.view.name : S.tab]();
    $('#main').innerHTML = s.html; if (s.after) s.after();
  } catch (e) {
    $('#main').innerHTML = `<div class="card stack"><h2>This page could not load</h2><p class="muted">${esc(e.message)}</p><button class="btn" data-act="reload">Try again</button></div>`;
  }
  window.scrollTo(0, 0);
}

/* ---------- maps (Leaflet + OpenStreetMap) ---------- */
function mkMap(el) {
  if (!window.L) { el.innerHTML = '<p class="muted pad">The map needs an internet connection. Trip details are shown below.</p>'; return null; }
  const m = L.map(el).setView([14.6, 121], 8);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(m);
  S.map = m; return m;
}
const dot = c => L.divIcon({ className: '', html: `<span class="dot ${c}"></span>`, iconSize: [22, 22], iconAnchor: [11, 11] });
function drawTrack(t) {
  if (!S.map) return;
  if (S.layer) S.layer.remove();
  const g = S.layer = L.layerGroup().addTo(S.map), b = t.booking, P = [b.pickup.lat, b.pickup.lng], D = [b.dropoff.lat, b.dropoff.lng];
  L.polyline([P, D], { color: '#121413', weight: 4, dashArray: '6 10', opacity: .75 }).addTo(g);
  L.marker(P, { icon: dot('pick') }).bindTooltip('Pick-up: ' + b.pickup.label).addTo(g);
  L.marker(D, { icon: dot('drop') }).bindTooltip('Drop-off: ' + b.dropoff.label).addTo(g);
  if (t.trail.length > 1) L.polyline(t.trail.map(p => [p.lat, p.lng]), { color: '#FB9A0B', weight: 6 }).addTo(g);
  if (t.last) L.marker([t.last.lat, t.last.lng], { icon: dot('car') }).bindTooltip(t.vehicle.name).addTo(g);
  if (!S.fitted) { S.map.fitBounds(L.latLngBounds([P, D]).pad(.3)); S.fitted = true; }
}
function drawLive(items) {
  if (!S.map) return;
  if (S.layer) S.layer.remove();
  const g = S.layer = L.layerGroup().addTo(S.map), pts = [];
  items.forEach(t => {
    const b = t.booking, P = [b.pickup.lat, b.pickup.lng], D = [b.dropoff.lat, b.dropoff.lng]; pts.push(P, D);
    L.polyline([P, D], { color: '#121413', weight: 3, dashArray: '6 10', opacity: .7 }).addTo(g);
    if (t.last) { pts.push([t.last.lat, t.last.lng]); L.marker([t.last.lat, t.last.lng], { icon: dot('car') }).bindTooltip(`${t.name} (${t.vehicle.plate})`).addTo(g); }
  });
  if (!S.fitted && pts.length) { S.map.fitBounds(L.latLngBounds(pts).pad(.3)); S.fitted = true; }
}

/* ---------- GPS sharing and the demo simulator ---------- */
function stopTracking() {
  if (S.sim) { clearInterval(S.sim); S.sim = null; }
  if (S.watch != null && navigator.geolocation) { navigator.geolocation.clearWatch(S.watch); S.watch = null; }
}
async function sendLocation(id, lat, lng) {
  const r = await api('/location', 'POST', { bookingId: id, lat, lng });
  if (r.outside) toast(`Off route by ${r.offRouteKm} km. The owner was alerted.`);
  tick();
}
async function tick() {
  if (!S.view || S.view.name !== 'track') return;
  const t = await api('/track/' + S.view.id).catch(() => null);
  if (!t || !$('#tinfo')) return;
  S.trackT = t; $('#tinfo').innerHTML = trackInfo(t); drawTrack(t);
}
function trackInfo(t) {
  const alerts = t.alerts.map(a => `<p class="chip s-pending">${fmtTime(a.at)} · Off route</p>`).join('');
  return `<div class="row"><h3>${esc(t.vehicle.name)}</h3>${t.booking.status === 'active' ? '' : `<span class="chip s-${t.booking.status}">${label(t.booking.status)}</span>`}</div>
  ${kv('Distance left', t.remainingKm + ' km')}${kv('Estimated arrival', eta(t.etaMin))}${kv('Last GPS update', t.last ? fmtTime(t.last.at) : 'Waiting for GPS')}${alerts}`;
}

/* ---------- renter screens ---------- */
const vcard = v => {
  const docsOk = v.docsStatus === 'verified';
  return `<article class="card vcard"><div class="tile">${esc(v.type)}</div>
  <div class="grow"><h3>${esc(v.name)}</h3><p class="muted">${v.seats} seats · ${esc(v.plate)} · ${v.ownerRating ? '★ ' + v.ownerRating : 'New owner'}</p>
  <div class="chips"><span class="chip s-${v.status}">${label(v.status)}</span>${docsOk ? '<span class="chip">GPS tracked</span>' : `<span class="chip s-pending">OR/CR ${v.docsStatus === 'pending' ? 'pending' : 'not uploaded'}</span>`}</div></div>
  <div class="price"><b>${peso(v.ratePerDay)}</b><small>per day</small><small>+ ${peso(v.ratePerKm)}/km</small>
  ${v.status === 'maintenance' || !docsOk ? '' : `<button class="btn sm" data-act="book" data-id="${v.id}">Book</button>`}</div></article>`;
};
function vlist() {
  const q = S.q.toLowerCase();
  const l = S.vehicles.filter(v => (S.type === 'All' || v.type === S.type) && (v.name + v.plate + v.type).toLowerCase().includes(q));
  return l.length ? l.map(vcard).join('') : '<div class="card"><p class="muted">No vehicles match your search. Clear the search or choose All.</p></div>';
}
const typeChips = () => ['All', ...new Set(S.vehicles.map(v => v.type))].map(t => `<button class="chip ${S.type === t ? 'on' : ''}" data-act="type" data-type="${esc(t)}">${esc(t)}</button>`).join('');

const SCREENS = {
  async browse() {
    const [vs, me] = await Promise.all([api('/vehicles'), api('/me')]); S.vehicles = vs; S.user = me;
    const lic = me.licenseStatus;
    const msg = { pending: 'An admin is checking your ID. You can browse while you wait.', rejected: 'Your last photo was rejected. Upload a clearer photo of your ID.', none: 'We verify every renter to protect vehicle owners.' }[lic];
    const banner = lic === 'verified' ? '' : `<div class="card note stack"><b>${lic === 'pending' ? 'Your ID is being checked' : 'Upload a valid ID to book'}</b><p class="muted">${msg}</p>${lic === 'pending' ? '' : '<button class="btn sm" data-act="tab" data-tab="profile">Upload ID</button>'}</div>`;
    return { html: `<h1>Find your ride</h1><input type="search" aria-label="Search vehicles" placeholder="Search vans, trucks, cars" value="${esc(S.q)}" data-oninput="search">
      <div class="chips" id="types">${typeChips()}</div>${banner}<div class="grid" id="vlist">${vlist()}</div>` };
  },

  async book() {
    const v = S.view.vehicle;
    const services = v.type === 'Truck' ? ['Moving', 'Hauling'] : ['Moving', 'Hauling', 'Travel']; // trucks are only for moving and hauling
    const drivers = await api(`/vehicles/${v.id}/drivers`);
    const driverField = `<div id="driverWrap"><label for="driverId">Driver (for with-driver)</label>${drivers.length
      ? `<select id="driverId" name="driverId">${drivers.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select>`
      : '<p class="muted">This owner has no verified driver yet. Choose self-drive, or ask the owner to add and verify a driver.</p><input type="hidden" id="driverId" name="driverId" value="">'}</div>`;
    const n = S.bookStep;
    return { html: `<button class="link back" data-act="back">‹ Back</button><h1>Book ${esc(v.name)}</h1>
      <p class="muted">${esc(v.plate)} · ${v.seats} seats · ${peso(v.ratePerDay)}/day + ${peso(v.ratePerKm)}/km</p>
      <ol class="stepper" aria-label="Booking steps">${BOOK_STEPS.map((s, i) => `<li class="${i + 1 === n ? 'on' : i + 1 < n ? 'done' : ''}"><b>${i + 1 < n ? '✓' : i + 1}</b><span>${s}</span></li>`).join('')}</ol>
      <p class="muted stepnow" id="stepNow" aria-live="polite"></p>
      <form data-form="book" data-oninput="quote" class="stack" novalidate>
        <div class="formerr" id="bookErr" role="alert" hidden></div>
        <section class="bstep" data-bstep="1" aria-label="Step 1: Trip">
          <div><label for="service">Service</label><select id="service" name="service">${services.map(s => `<option>${s}</option>`).join('')}</select></div>
          <div><label for="driveOption">Rental option</label><select id="driveOption" name="driveOption"><option value="self-drive">Self-drive</option><option value="with-driver">With driver</option></select></div>
          ${driverField}
          <div class="stack place-two">${placeField('pickup', 'Pick-up')}${placeField('dropoff', 'Drop-off')}</div>
        </section>
        <section class="bstep" data-bstep="2" aria-label="Step 2: Dates and price" hidden>
          <div class="two"><div><label for="start">Start date</label><input id="start" name="start" type="date" min="${today()}" value="${today()}"></div><div><label for="end">Return date</label><input id="end" name="end" type="date" min="${today()}" value="${today()}"></div></div>
          <div class="card" id="quote"></div>
        </section>
        <section class="bstep" data-bstep="3" aria-label="Step 3: Contract and payment" hidden>
          <div class="contract"><b>Rental contract</b><br>I will use the vehicle only for the stated trip, return it on time and in the same condition, allow live GPS tracking while the rental is active, and pay for any damage up to the security deposit.</div>
          ${field('signedName', 'Type your full name to sign', 'autocomplete="name"')}
          <label class="opt"><input type="checkbox" name="agree"> I agree to the rental contract</label>
          <div><span class="lbl">Payment method (demo only, nothing is charged)</span><div class="opts" role="radiogroup">
            ${[['gcash', 'GCash'], ['maya', 'Maya'], ['card', 'Card'], ['cash', 'Cash on pick-up']].map((m, i) => `<label class="opt"><input type="radio" name="method" value="${m[0]}" ${i ? '' : 'checked'}> ${m[1]}</label>`).join('')}</div></div>
        </section>
        <section class="bstep" data-bstep="4" aria-label="Step 4: Check and confirm" hidden>
          <div class="card stack" id="bookSummary"></div>
        </section>
        <div class="row stepnav">
          <button type="button" class="btn btn2" id="bookPrev" data-act="bookPrev" hidden>‹ Back</button>
          <button type="button" class="btn" id="bookNext" data-act="bookNext">Next: Dates ›</button>
          <button class="btn" id="bookSend" hidden>Confirm booking</button>
        </div>
      </form>`,
      after: () => {
        setPlace('pickup', preset('Manila'), true);
        setPlace('dropoff', preset('Baguio'), true);
        showFavs('pickup'); showFavs('dropoff');
        const sync = () => { const w = $('#driverWrap'); if (w) w.style.display = $('#driveOption').value === 'with-driver' ? '' : 'none'; };
        $('form[data-form=book]').addEventListener('input', sync);
        sync(); quote(); bookStepView();
      } };
  },

  async bookings() {
    S.bookings = await api('/bookings');
    return { html: `<h1>My bookings</h1>${S.bookings.length ? S.bookings.map(b => bcard(b, 'renter')).join('') : '<div class="card"><p class="muted">No bookings yet. Browse vehicles to make your first booking.</p></div>'}` };
  },

  async profile() {
    const [me, devices] = await Promise.all([api('/me'), api('/devices')]);
    S.user = me; const st = me.licenseStatus;
    const txt = { none: 'Not uploaded', pending: 'Waiting for admin check', verified: 'Verified', rejected: 'Rejected, upload a clearer photo' }[st];
    const dev = d => `<div class="row"><div><b>${esc(d.label)}</b><p class="muted">Trusted ${new Date(d.createdAt).toLocaleDateString('en-PH')} · ends ${new Date(d.expiresAt).toLocaleDateString('en-PH')}</p></div><button class="btn btn2 sm" data-act="removeDevice" data-id="${d.id}">Remove</button></div>`;
    return { html: `<h1>Profile</h1><div class="card stack"><h3>${esc(me.name)}</h3><p class="muted">${esc(me.email)} · ${esc(me.phone || 'No phone added')}</p>
      ${kv('Two-factor authentication', me.twoFactorEnabled ? 'On (authenticator app)' : 'Not set up yet')}</div>
      <div class="card stack"><h3>Trusted browsers (2FA)</h3>
      <p class="muted">After a correct 6-digit code, a browser can log in with only the password for 30 days. Remove a browser you do not use. This browser: ${deviceTokenFor(me.email) ? 'trusted' : 'not trusted yet'}.</p>
      ${devices.length ? devices.map(dev).join('') : '<p class="muted">No trusted browsers yet.</p>'}</div>
      <div class="card stack"><div class="row"><h3>Valid ID</h3><span class="chip s-${st === 'none' ? 'none' : st}">${txt}</span></div>
      <p class="muted">Upload a clear photo of the front of your driver’s license or any valid government-issued ID, and a selfie holding the same ID. Photos are stored encrypted and seen only by the admin. Owners can only rent to verified renters.</p>
      <form data-form="license" class="stack">
        <div><label for="idFile">ID photo</label><input id="idFile" type="file" name="file" accept="image/*" required></div>
        <div><label for="selfieFile">Selfie holding your ID</label><input id="selfieFile" type="file" name="selfie" accept="image/*" required></div>
        <button class="btn">Upload for verification</button></form></div>` };
  },

  async track() {
    const t = S.trackT = await api('/track/' + S.view.id);
    return { html: `<button class="link back" data-act="back">‹ Back</button><h1>Live trip</h1>
      <div class="map" id="map" role="region" aria-label="Trip map"></div><div class="card stack" id="tinfo">${trackInfo(t)}</div>
      <div class="card stack"><h3>Share your location</h3><p class="muted">Your phone sends its GPS position while the rental is active. To demo without driving, use the simulator.</p>
      <div class="chips"><button class="btn sm" data-act="share">Share my live location</button><button class="btn btn2 sm" data-act="sim" data-detour="0">Simulate trip</button>
      <button class="btn danger sm" data-act="sim" data-detour="1">Simulate detour</button><button class="btn btn2 sm" data-act="stop">Stop</button></div></div>`,
      after: () => { mkMap($('#map')); drawTrack(t); S.timers.push(setInterval(tick, 5000)); } };
  },

  /* ---------- owner screens ---------- */
  async fleet() {
    const [vs, ms, ds] = await Promise.all([api('/vehicles'), api('/maintenance'), api('/drivers')]); S.vehicles = vs;
    const dcard = d => `<article class="card stack"><div class="row"><div><h3>${esc(d.name)}</h3><p class="muted">${esc(d.phone || 'No phone')} · License: ${esc(d.licenseNo)}</p></div><span class="chip s-${d.status}">${label(d.status)}</span></div>
      ${d.reviewedByRole ? `<p class="muted">Checked by ${d.reviewedByRole === 'admin' ? 'admin' : 'owner'}</p>` : ''}
      <div class="chips"><button class="btn btn2 sm" data-act="viewDriver" data-id="${d.id}" data-name="${esc(d.name)}">View license</button></div></article>`;
    const card = v => `<article class="card stack"><div class="row"><div><h3>${esc(v.name)}</h3><p class="muted">${esc(v.type)} · ${esc(v.plate)} · ${v.seats} seats</p></div><span class="chip s-${v.status}">${label(v.status)}</span></div>
      ${kv('Mileage', v.mileage.toLocaleString() + ' km')}${kv('Rate', peso(v.ratePerDay) + '/day + ' + peso(v.ratePerKm) + '/km')}${kv('Safe zone', v.geofenceKm + ' km from route')}${kv('OR/CR check', label(v.docsStatus || 'none'))}
      <p><span class="chip ${v.serviceDue ? 's-pending' : ''}">${v.serviceDue ? 'Service due now' : v.kmToService + ' km until service'}</span></p>
      <div class="chips"><button class="btn btn2 sm" data-act="editVehicle" data-id="${v.id}">Edit</button><button class="btn btn2 sm" data-act="service" data-id="${v.id}">Log service</button><button class="btn btn2 sm" data-act="uploadDocs" data-id="${v.id}">Upload OR/CR</button>
      ${v.status === 'rented' ? '' : `<button class="btn ${v.status === 'maintenance' ? '' : 'danger'} sm" data-act="vstatus" data-id="${v.id}" data-to="${v.status === 'maintenance' ? 'available' : 'maintenance'}">${v.status === 'maintenance' ? 'Mark available' : 'Mark under maintenance'}</button>`}</div></article>`;
    const stats = ['available', 'rented', 'maintenance'].map(s => `<div class="card stat"><span class="muted">${label(s === 'maintenance' ? 'under maintenance' : s)}</span><b>${vs.filter(v => v.status === s).length}</b></div>`).join('');
    return { html: `<div class="row"><h1>Fleet</h1><button class="btn" data-act="addVehicle">Add vehicle</button></div><div class="stats">${stats}</div>
      <div class="grid">${vs.map(card).join('') || '<div class="card"><p class="muted">No vehicles yet. Add your first vehicle.</p></div>'}</div>
      <div class="card stack"><div class="row"><h3>Drivers</h3><button class="btn sm" data-act="addDriver">Add driver</button></div>
      <p class="muted">A with-driver booking needs a verified driver for your vehicle. You or the admin can verify the driver license.</p>
      <div class="grid">${ds.map(dcard).join('') || '<p class="muted">No drivers yet. Add a driver to offer with-driver bookings.</p>'}</div></div>
      <div class="card stack"><h3>Maintenance log</h3>${ms.length ? `<div class="scroll"><table><tr><th>Date</th><th>Vehicle</th><th>Service</th><th>Cost</th></tr>${ms.map(m => `<tr><td>${new Date(m.at).toLocaleDateString('en-PH')}</td><td>${esc(m.vehicleName)}</td><td>${esc(m.note)} (${m.km.toLocaleString()} km)</td><td>${peso(m.cost)}</td></tr>`).join('')}</table></div>` : '<p class="muted">No service recorded yet.</p>'}</div>` };
  },

  async requests() {
    [S.bookings, S.vehicles] = await Promise.all([api('/bookings'), api('/vehicles')]);
    return { html: `<h1>Rental requests</h1>${S.bookings.length ? S.bookings.map(b => bcard(b, 'owner')).join('') : '<div class="card"><p class="muted">No requests yet. They appear here when renters book your vehicles.</p></div>'}` };
  },

  async live() {
    const [items, alerts] = await Promise.all([api('/live'), api('/alerts')]);
    return { html: `<h1>Live fleet map</h1><div class="map" id="map" role="region" aria-label="Fleet map"></div><div class="stack" id="liveinfo">${liveInfo(items, alerts)}</div>`,
      after: () => { mkMap($('#map')); drawLive(items); S.timers.push(setInterval(liveTick, 5000)); } };
  },

  async reports() {
    const r = await api('/report');
    return { html: `<h1>Reports</h1><div class="stats">${[['Revenue', peso(r.revenue)], ['Expenses', peso(r.spent)], ['Net income', peso(r.net)], ['Completed trips', r.trips]].map(s => `<div class="card stat"><span class="muted">${s[0]}</span><b>${s[1]}</b></div>`).join('')}</div>
      <div class="card stack"><h3>Rental history</h3>${r.history.length ? `<div class="scroll"><table><tr><th>Dates</th><th>Vehicle</th><th>Route</th><th>Earned</th></tr>${r.history.map(b => `<tr><td>${fmtDate(b.start)}</td><td>${esc(b.vehicleName)}</td><td>${esc(b.pickup.label)} → ${esc(b.dropoff.label)}</td><td>${peso(b.earned)}</td></tr>`).join('')}</table></div>` : '<p class="muted">Completed rentals appear here.</p>'}</div>
      <div class="card stack"><h3>Expense log</h3><form data-form="expense" class="two">${field('label', 'What was it for')}${field('amount', 'Amount (₱)', 'type="number" min="1" step="any"')}<button class="btn">Add expense</button></form>
      ${r.expenses.length ? `<div class="scroll"><table><tr><th>Date</th><th>Expense</th><th>Amount</th></tr>${r.expenses.map(e => `<tr><td>${new Date(e.at).toLocaleDateString('en-PH')}</td><td>${esc(e.label)}</td><td>${peso(e.amount)}</td></tr>`).join('')}</table></div>` : '<p class="muted">No expenses logged yet.</p>'}</div>` };
  },

  /* ---------- admin screens ---------- */
  async verify() {
    const [us, vs, ds] = await Promise.all([api('/admin/users'), api('/vehicles'), api('/admin/drivers')]);
    const pendingUsers = us.filter(u => u.licenseStatus === 'pending');
    const pendingDocs = vs.filter(v => v.docsStatus === 'pending');
    const pendingDrivers = ds.filter(d => d.status === 'pending');
    return { html: `<h1>ID verification</h1><h2>Renter ID and selfie</h2>${pendingUsers.length ? pendingUsers.map(u => `<article class="card row"><div><h3>${esc(u.name)}</h3><p class="muted">${esc(u.email)}</p></div><button class="btn sm" data-act="viewLicense" data-id="${u.id}" data-name="${esc(u.name)}">Review ID</button></article>`).join('') : '<div class="card"><p class="muted">No IDs are waiting for review.</p></div>'}
      <h2>Vehicle OR and CR</h2>${pendingDocs.length ? pendingDocs.map(v => `<article class="card row"><div><h3>${esc(v.name)}</h3><p class="muted">${esc(v.plate)} · Owner: ${esc(v.ownerName || '')}</p></div><button class="btn sm" data-act="viewVehicleDocs" data-id="${v.id}" data-name="${esc(v.name)}" data-plate="${esc(v.plate)}">Review OR/CR</button></article>`).join('') : '<div class="card"><p class="muted">No OR/CR is waiting for review.</p></div>'}
      <h2>Driver licenses</h2>${pendingDrivers.length ? pendingDrivers.map(d => `<article class="card row"><div><h3>${esc(d.name)}</h3><p class="muted">${esc(d.licenseNo)} · Owner: ${esc(d.ownerName || '')}</p></div><button class="btn sm" data-act="viewAdminDriver" data-id="${d.id}" data-name="${esc(d.name)}">Review license</button></article>`).join('') : '<div class="card"><p class="muted">No driver licenses are waiting for review.</p></div>'}` };
  },
  async users() {
    const us = await api('/admin/users');
    return { html: `<h1>Users</h1><div class="card scroll"><table><tr><th>Name</th><th>Email</th><th>Role</th><th>ID</th></tr>${us.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${label(u.role)}</td><td>${u.licenseStatus === 'n/a' ? '-' : label(u.licenseStatus)}</td></tr>`).join('')}</table></div>` };
  },
  async summary() {
    const r = await api('/admin/report'), n = o => Object.values(o).reduce((a, b) => a + b, 0);
    const stats = [['Users', n(r.users)], ['Vehicles', r.vehicles], ['Bookings', n(r.bookings)], ['Platform revenue', peso(r.revenue)], ['IDs to review', r.pendingLicenses], ['OR/CR to review', r.pendingVehicleDocs], ['Drivers to review', r.pendingDrivers], ['Alerts raised', r.alerts]];
    return { html: `<h1>System summary</h1><div class="stats">${stats.map(s => `<div class="card stat"><span class="muted">${s[0]}</span><b>${s[1]}</b></div>`).join('')}</div>` };
  },
  async audit() {
    const rows = await api('/admin/audit');
    return { html: `<h1>Audit log</h1><p class="muted">A record of who did what and when. Newest first.</p><div class="card scroll"><table><tr><th>Time</th><th>User</th><th>Action</th><th>Details</th></tr>${rows.map(r => `<tr><td>${new Date(r.at).toLocaleString('en-PH')}</td><td>${esc(r.userName)}</td><td>${esc(r.action)}</td><td>${esc(r.details || r.entityId || '')}</td></tr>`).join('')}</table></div>` };
  }
};

/* ---------- shared pieces ---------- */
const btn = (t, a, id, cls = '') => `<button class="btn sm ${cls}" data-act="bact" data-do="${a}" data-id="${id}">${t}</button>`;
function bcard(b, role) {
  const acts = [];
  if (role === 'renter') {
    if (['pending', 'approved'].includes(b.status)) acts.push(btn('Cancel booking', 'cancel', b.id, 'danger'));
    if (b.status === 'active') acts.push(`<button class="btn sm" data-act="track" data-id="${b.id}">Track trip</button>`);
  } else {
    if (b.status === 'pending') acts.push(btn('Approve', 'approve', b.id), btn('Reject', 'reject', b.id, 'danger'));
    if (b.status === 'approved') acts.push(btn('Start rental (hand over)', 'start', b.id));
    if (b.status === 'active') acts.push(`<button class="btn sm" data-act="returnForm" data-id="${b.id}">Return and inspect</button>`);
  }
  if (b.status === 'completed' && !b.myReview) acts.push(`<button class="btn btn2 sm" data-act="reviewForm" data-id="${b.id}">Leave a review</button>`);
  return `<article class="card stack"><div class="row"><div><h3>${esc(b.vehicleName)}</h3><p class="muted">${esc(b.pickup.label)} → ${esc(b.dropoff.label)} · ${b.distanceKm} km</p></div>${b.status === 'active' ? '' : `<span class="chip s-${b.status}">${label(b.status)}</span>`}</div>
  <p class="muted">${fmtDate(b.start)} to ${fmtDate(b.end)} · ${esc(b.service)} · ${b.driveOption === 'with-driver' ? `With driver${b.driverName ? ': ' + esc(b.driverName) : ''}` : 'Self-drive'}${role === 'owner' ? ` · Renter: ${esc(b.renterName)}${b.renterRating ? ' ★' + b.renterRating : ''}` : ''}</p>
  <div class="row"><b>${peso(b.total)}</b><span class="chip s-${b.payment.status === 'paid' ? 'paid' : 'pending'}">${esc(label(b.payment.method))}: ${esc(b.payment.status)}</span></div>
  ${b.inspection ? `<p class="muted">Returned at ${b.inspection.mileage.toLocaleString()} km · Fuel: ${esc(b.inspection.fuel)} · Damage: ${b.inspection.damage} · Deposit refunded: ${peso(b.refund)}</p>` : ''}
  ${acts.length ? `<div class="chips">${acts.join('')}</div>` : ''}</article>`;
}
function liveInfo(items, alerts) {
  const trips = items.length ? items.map(t => `<article class="card"><div class="row"><h3>${esc(t.name)}</h3><span class="chip s-active">${esc(t.vehicle.plate)}</span></div>
    ${kv('Distance left', t.remainingKm + ' km')}${kv('Estimated arrival', eta(t.etaMin))}${kv('Last GPS update', t.last ? fmtTime(t.last.at) : 'Waiting for GPS')}</article>`).join('')
    : '<div class="card"><p class="muted">No vehicles are on a trip right now. Start a rental from the Requests tab.</p></div>';
  const open = alerts.filter(a => !a.read);
  const al = `<div class="card stack"><h3>Alerts</h3>${open.length ? open.map(a => `<div class="row"><p><span class="chip s-pending">${label(a.type)}</span> ${esc(a.msg)}</p><button class="link" data-act="readAlert" data-id="${a.id}">Dismiss</button></div>`).join('') : '<p class="muted">No open alerts.</p>'}</div>`;
  return trips + al;
}
async function liveTick() {
  if (S.tab !== 'live' || S.view) return;
  const [items, alerts] = await Promise.all([api('/live'), api('/alerts')]).catch(() => [null]);
  if (!items || !$('#liveinfo')) return;
  $('#liveinfo').innerHTML = liveInfo(items, alerts); drawLive(items);
}
/* ---------- pick-up and drop-off: search a place, favorites, or a preset ---------- */
const favKey = () => String(S.user?.email || '').toLowerCase();
const favRead = () => { try { return JSON.parse(localStorage.getItem('rh_fav_places') || '{}') || {}; } catch { return {}; } };
const favList = () => favRead()[favKey()] || [];
const isFav = p => favList().some(f => f.label === p.label);
function saveFavs(list) { const m = favRead(); m[favKey()] = list.slice(0, 8); localStorage.setItem('rh_fav_places', JSON.stringify(m)); }
function toggleFav(p) { const l = favList(), i = l.findIndex(f => f.label === p.label); if (i >= 0) l.splice(i, 1); else l.unshift({ label: p.label, lat: p.lat, lng: p.lng }); saveFavs(l); }
const shortPlace = l => (l.split(' — ')[0] || l).slice(0, 26);
function showFavs(f) {
  const box = document.getElementById(f + 'Favs'); if (!box) return;
  const l = favList();
  box.hidden = !l.length;
  box.innerHTML = l.length ? `<span class="place-side-title">Favorites</span><div class="chips">${l.map((p, i) => `<button type="button" class="chip fav" data-act="pickFav" data-field="${f}" data-i="${i}" title="${esc(p.label)}">★ ${esc(shortPlace(p.label))}</button>`).join('')}</div>` : '';
}
const presetChips = f => Object.keys(PLACES).map(p => `<button type="button" class="chip" data-act="pickPreset" data-field="${f}" data-name="${esc(p)}">${esc(p)}</button>`).join('');
const placeField = (f, text) => `<div class="place" data-place="${f}">
  <label for="${f}Search">${text}</label>
  <input type="search" id="${f}Search" placeholder="Search a place or address" autocomplete="off" data-oninput="placeSearch">
  <input type="hidden" id="${f}" name="${f}"><input type="hidden" id="${f}Lat" name="${f}Lat"><input type="hidden" id="${f}Lng" name="${f}Lng">
  <div class="place-picked" id="${f}Picked" hidden><span id="${f}PickedText" aria-live="polite"></span><button type="button" class="link place-fav-btn" id="${f}Fav" data-act="favPick" data-field="${f}"></button></div>
  <div class="place-list" id="${f}List" role="listbox" aria-label="${text} search results" hidden></div>
  <div class="place-favs" id="${f}Favs" hidden></div>
  <div class="place-presets"><span class="place-side-title">Quick pick</span><div class="chips">${presetChips(f)}</div></div>
</div>`;
function clearPlace(field) {
  const g = id => document.getElementById(id);
  if (!g(field)) return;
  g(field).value = ''; g(field + 'Lat').value = ''; g(field + 'Lng').value = '';
  g(field + 'Picked').hidden = true;
  const pt = g(field + 'PickedText'); if (pt) pt.textContent = '';
  const list = g(field + 'List'); list.hidden = true; list.innerHTML = '';
  S.placeResults[field] = [];
}
function setPlace(field, p, quiet) {
  clearPlace(field);
  if (p) {
    document.getElementById(field).value = p.label;
    document.getElementById(field + 'Lat').value = p.lat;
    document.getElementById(field + 'Lng').value = p.lng;
    document.getElementById(field + 'Picked').hidden = false;
    document.getElementById(field + 'PickedText').textContent = 'Picked: ' + p.label;
    const fb = document.getElementById(field + 'Fav');
    fb.textContent = isFav(p) ? '★ In favorites. Tap to remove' : '☆ Add to favorites';
    const s = document.getElementById(field + 'Search'); if (s) s.value = '';
  }
  clearTimeout(S.placeTimers[field]);
  if (!quiet) quote();
}
function placeSearch(el) {
  const field = el.id.replace(/Search$/, ''), q = el.value.trim();
  const list = document.getElementById(field + 'List'); if (!list) return;
  if (document.getElementById(field).value) { clearPlace(field); quote(); }   // a new search replaces the old pick
  clearTimeout(S.placeTimers[field]);
  if (q.length < 3) { list.hidden = true; list.innerHTML = ''; return; }
  list.hidden = false; list.innerHTML = '<p class="muted pad">Searching…</p>';
  S.placeTimers[field] = setTimeout(() => runPlaceSearch(field, q), 400);
}
async function runPlaceSearch(field, q) {
  const list = document.getElementById(field + 'List'); if (!list || !list.isConnected) return;
  try {
    const res = await api('/places?q=' + encodeURIComponent(q));
    const s = document.getElementById(field + 'Search');
    if (!s || s.value.trim() !== q || !list.isConnected) return;  // ignore old answers
    S.placeResults[field] = res;
    list.innerHTML = res.length ? res.map((p, i) => `<button type="button" class="place-opt" role="option" data-act="pickPlace" data-field="${field}" data-i="${i}">${esc(p.label)}</button>`).join('')
      : '<p class="muted pad">No place found. Check the spelling, or type the city name too (for example, Baguio).</p>';
  } catch (e) {
    if (list.isConnected) list.innerHTML = `<p class="muted pad">${esc(e.message)}</p>`;
  }
}

async function quote() {
  const f = $('form[data-form=book]'); if (!f) return;
  const d = Object.fromEntries(new FormData(f)), box = $('#quote');
  S.view.quote = null;
  if (!hasPlace(d, 'pickup') || !hasPlace(d, 'dropoff')) { box.innerHTML = '<p class="muted">Search and choose a pick-up and a drop-off place to see the price.</p>'; return; }
  const pickup = chosenPlace(d, 'pickup'), dropoff = chosenPlace(d, 'dropoff');
  if (pickup.label === dropoff.label || (pickup.lat === dropoff.lat && pickup.lng === dropoff.lng)) { box.innerHTML = '<p class="muted">Choose different pick-up and drop-off places to see the price.</p>'; return; }
  try {
    const q = await api('/quote', 'POST', { vehicleId: S.view.vehicle.id, pickup, dropoff, start: d.start, end: d.end });
    if (!f.isConnected) return;
    S.view.quote = q;
    const v = S.view.vehicle;
    box.innerHTML = `<h3>Price breakdown</h3>${kv(`Rental (${q.days} day${q.days > 1 ? 's' : ''} × ${peso(v.ratePerDay)})`, peso(q.rental))}${kv(`Distance fee (${q.distanceKm} km × ${peso(v.ratePerKm)})`, peso(q.distanceFee))}
      ${kv('Security deposit (refundable)', peso(q.deposit))}${kv('Total', peso(q.total), 'total')}<p class="muted">Estimated drive time: ${q.etaHours} hours</p>`;
  } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}

/* ---------- guided booking flow: 1 Trip, 2 Dates, 3 Contract, 4 Confirm ---------- */
const BOOK_STEPS = ['Trip', 'Dates', 'Contract', 'Confirm'];
function bookStepView() {
  const f = $('form[data-form=book]'); if (!f) return;
  const n = S.bookStep;
  f.querySelectorAll('.bstep').forEach(el => { el.hidden = Number(el.dataset.bstep) !== n; });
  document.querySelectorAll('.stepper li').forEach((el, i) => {
    const done = i + 1 < n;
    el.classList.toggle('on', i + 1 === n); el.classList.toggle('done', done);
    el.querySelector('b').textContent = done ? '✓' : String(i + 1);
  });
  $('#stepNow').textContent = `Step ${n} of 4: ${BOOK_STEPS[n - 1]}`;
  $('#bookPrev').hidden = n === 1;
  $('#bookNext').hidden = n === 4;
  $('#bookSend').hidden = n !== 4;
  if (n < 4) $('#bookNext').textContent = `Next: ${BOOK_STEPS[n]} ›`;
  const err = $('#bookErr'); err.hidden = true; err.textContent = '';
  if (n === 4) bookSummary();
}
function bookProblem(n) {
  const f = $('form[data-form=book]'); if (!f) return 'The booking form is not ready. Reload the page.';
  const d = Object.fromEntries(new FormData(f));
  if (n === 1) {
    if (!hasPlace(d, 'pickup')) return 'Search and choose the pick-up place from the list.';
    if (!hasPlace(d, 'dropoff')) return 'Search and choose the drop-off place from the list.';
    if (d.pickup === d.dropoff || (+d.pickupLat === +d.dropoffLat && +d.pickupLng === +d.dropoffLng)) return 'Pick-up and drop-off must be different places. Choose another place.';
    if (d.driveOption === 'with-driver' && !d.driverId) return 'This owner has no verified driver yet. Choose Self-drive, or ask the owner to add a driver.';
  }
  if (n === 2) {
    if (!d.start) return 'Choose a pick-up date.';
    if (!d.end) return 'Choose a return date.';
    if (d.end < d.start) return 'The return date must be the same as or after the pick-up date.';
    if (!S.view.quote || !S.view.quote.total) return 'The price is not ready. Check the places and dates, then wait for the price to show.';
  }
  if (n === 3) {
    if (!String(d.signedName || '').trim()) return 'Type your full name to sign the contract.';
    if (!d.agree) return 'Tick the box to agree to the rental contract.';
  }
  return '';
}
function bookCheck(n) {
  const msg = bookProblem(n), e = $('#bookErr');
  if (!msg) return true;
  e.textContent = msg; e.hidden = false;
  if (e.scrollIntoView) e.scrollIntoView({ block: 'nearest' });
  return false;
}
function bookSummary() {
  const f = $('form[data-form=book]'); if (!f) return;
  const d = Object.fromEntries(new FormData(f)), v = S.view.vehicle, q = S.view.quote;
  const sel = f.querySelector('#driverId');
  const driver = d.driveOption === 'with-driver' ? 'With driver' + (sel && sel.options[sel.selectedIndex] ? ': ' + esc(sel.options[sel.selectedIndex].textContent) : '') : 'Self-drive';
  $('#bookSummary').innerHTML = `<h3>${esc(v.name)} · ${esc(v.plate)}</h3>
    ${kv('Service', esc(d.service))}${kv('Rental option', driver)}
    ${kv('Pick-up', esc(d.pickup))}${kv('Drop-off', esc(d.dropoff))}${kv('Dates', `${fmtDate(d.start)} to ${fmtDate(d.end)}`)}
    ${kv('Signed by', esc(String(d.signedName || '').trim()))}${kv('Payment', esc(label(d.method)))}
    ${q && q.total ? kv('Total', peso(q.total), 'total') : ''}
    <p class="muted">Check the details. When you press Confirm booking, RydeHaul signs the contract with your name and sends the booking to the owner.</p>`;
}
function resize(file) {
  return new Promise((res, rej) => {
    const img = new Image(), r = new FileReader();
    r.onload = () => { img.onload = () => {
      const k = Math.min(1, 1100 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', .82)); };
      img.onerror = () => rej(new Error('That file is not a readable image')); img.src = r.result; };
    r.onerror = () => rej(new Error('Could not read the file')); r.readAsDataURL(file);
  });
}
const vehicleForm = (v = {}, adding = false) =>
  field('name', 'Vehicle name', '', v.name) + `<div class="two"><div><label for="type">Type</label><select id="type" name="type">${['Van', 'Truck', 'Car', 'Utility'].map(t => `<option ${v.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></div>${field('plate', 'Plate number', '', v.plate)}</div>
  <div class="two">${field('seats', 'Seats', 'type="number" min="1"', v.seats ?? 4)}${field('geofenceKm', 'Safe zone (km)', 'type="number" min="1"', v.geofenceKm ?? 15)}</div>
  <div class="two">${field('ratePerDay', 'Rate per day (₱)', 'type="number" min="1"', v.ratePerDay)}${field('ratePerKm', 'Rate per km (₱)', 'type="number" min="1"', v.ratePerKm)}</div>
  <div class="two">${adding ? field('mileage', 'Current mileage (km)', 'type="number" min="0"', 0) : ''}${field('serviceEveryKm', 'Service every (km)', 'type="number" min="500"', v.serviceEveryKm ?? 5000)}</div>`;

/* ---------- click actions ---------- */
const byId = (list, id) => list.find(x => x.id === id);
const A = {
  auth: el => { S.auth = el.dataset.mode; authScreen(); },
  togglePw: el => {
    const i = el.parentElement.querySelector('input'), show = i.type === 'password';
    i.type = show ? 'text' : 'password';
    el.textContent = show ? 'Hide' : 'Show';
    el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    i.focus();
  },
  cancel2fa: () => { S.twoFA = null; S.auth = 'login'; authScreen(); },
  copyKey: async () => {
    const ok = await copyText(S.twoFA?.secret || '');
    toast(ok ? 'Key copied. Paste it in your authenticator app' : 'Copy did not work. Press and hold the key, then choose Copy');
  },
  finish2fa: () => finishLogin({ token: S.twoFA.token, user: S.twoFA.user, deviceToken: S.twoFA.deviceToken }),
  removeDevice: async el => {
    await api('/devices/' + el.dataset.id + '/remove', 'POST');
    if (el.dataset.id === deviceIdFor(S.user.email)) forgetDevice(S.user.email);
    toast('Browser removed. It needs the 2FA code at the next login'); show();
  },
  logout, reload: show, closeDlg: () => $('#dlg').close(),
  logoutAsk: () => { confirmDlg('Log out?', '<p class="muted">You will need your password and 6-digit code to log in again.</p>', () => logout(), 'Yes, log out'); $('#dlgYes').classList.add('danger'); },
  tab: el => { S.tab = el.dataset.tab; S.view = null; show(); },
  back: () => { S.view = null; show(); },
  type: el => { S.type = el.dataset.type; $('#types').innerHTML = typeChips(); $('#vlist').innerHTML = vlist(); },
  book: el => {
    if (S.user.licenseStatus !== 'verified') { toast('Upload your ID and wait for verification before booking'); S.tab = 'profile'; return show(); }
    S.bookStep = 1; S.view = { name: 'book', vehicle: byId(S.vehicles, el.dataset.id) }; show();
  },
  bookNext: () => { if (bookCheck(S.bookStep)) { S.bookStep++; bookStepView(); } },
  pickPlace: el => { const p = (S.placeResults[el.dataset.field] || [])[Number(el.dataset.i)]; if (p) setPlace(el.dataset.field, p); },
  pickPreset: el => setPlace(el.dataset.field, preset(el.dataset.name)),
  pickFav: el => { const p = favList()[Number(el.dataset.i)]; if (p) setPlace(el.dataset.field, p); },
  favPick: el => {
    const form = $('form[data-form=book]'); if (!form) return;
    const d = Object.fromEntries(new FormData(form)), f = el.dataset.field;
    if (!hasPlace(d, f)) return;
    const p = chosenPlace(d, f);
    toggleFav(p);
    el.textContent = isFav(p) ? '★ In favorites. Tap to remove' : '☆ Add to favorites';
    showFavs('pickup'); showFavs('dropoff');
    toast(isFav(p) ? 'Saved to favorites' : 'Removed from favorites');
  },
  bookPrev: () => { if (S.bookStep > 1) { S.bookStep--; bookStepView(); } },
  a11yDark: () => { S.a11y.dark = !S.a11y.dark; saveA11y(); redraw(); if ($('#dlg').open) openMenu(); },
  menu: () => openMenu(),
  aboutApp, customerService,
  track: el => { S.view = { name: 'track', id: el.dataset.id }; show(); },
  share: () => {
    if (!navigator.geolocation) return toast('This device does not support GPS');
    stopTracking();
    S.watch = navigator.geolocation.watchPosition(p => sendLocation(S.view.id, p.coords.latitude, p.coords.longitude).catch(e => toast(e.message)),
      e => toast('Location is blocked: ' + e.message), { enableHighAccuracy: true, maximumAge: 5000 });
    toast('Sharing your live location');
  },
  sim: el => {
    stopTracking();
    const b = S.trackT.booking, detour = el.dataset.detour === '1', N = 30; let i = 0;
    // A detour is a side trip. Offset at right angles to the route so the vehicle leaves the safe zone.
    const dLat = b.dropoff.lat - b.pickup.lat, dLng = b.dropoff.lng - b.pickup.lng;
    const k = Math.cos((b.pickup.lat + b.dropoff.lat) / 2 * Math.PI / 180) || 1;
    const len = Math.hypot(dLat, dLng * k) || 1;
    S.sim = setInterval(async () => {
      i++; const t = i / N;
      const off = detour && t > .3 && t < .8 ? 0.45 * Math.sin(Math.PI * (t - .3) / .5) : 0;
      const lat = b.pickup.lat + dLat * t + off * (dLng * k) / len;
      const lng = b.pickup.lng + dLng * t - off * dLat / len / k;
      try { await sendLocation(b.id, lat, lng); } catch (e) { toast(e.message); stopTracking(); }
      if (i >= N) stopTracking();
    }, 1200);
    toast(detour ? 'Simulating a trip with a detour' : 'Simulating the trip');
  },
  stop: () => { stopTracking(); toast('Stopped sharing'); },
  bact: async el => {
    const act = el.dataset.do, id = el.dataset.id;
    if (act === 'cancel' || act === 'reject') {
      const b = byId(S.bookings, id);
      const line = b ? `${esc(b.vehicleName)}, ${fmtDate(b.start)} to ${fmtDate(b.end)}.` : '';
      const what = act === 'cancel' ? 'Cancel this booking?' : 'Reject this request?';
      const msg = act === 'cancel' ? 'The booking will be cancelled. You can book the vehicle again later.' : 'The renter will see that this request was rejected.';
      return confirmDlg(what, `<p class="muted">${line} ${msg}</p>`, async () => { await api(`/bookings/${id}/action`, 'POST', { action: act }); toast('Booking updated'); show(); }, act === 'cancel' ? 'Yes, cancel booking' : 'Yes, reject request');
    }
    await api(`/bookings/${id}/action`, 'POST', { action: act }); toast('Booking updated'); show();
  },
  returnForm: el => {
    const b = byId(S.bookings, el.dataset.id), v = byId(S.vehicles, b.vehicleId);
    dialog('Return inspection', `${field('mileage', 'Mileage at return (km)', `type="number" min="${v.mileage}"`, v.mileage)}
      <div><label for="fuel">Fuel level</label><select id="fuel" name="fuel">${['Full', '3/4', '1/2', '1/4', 'Empty'].map(x => `<option>${x}</option>`).join('')}</select></div>
      <div><label for="damage">Damage</label><select id="damage" name="damage"><option value="none">None</option><option value="minor">Minor</option><option value="major">Major</option></select></div>
      ${field('damageCharge', `Damage charge (₱, max ${peso(b.deposit)})`, 'type="number" min="0"', 0)}
      <div><label for="notes">Notes</label><textarea id="notes" name="notes"></textarea></div>`,
      d => api(`/bookings/${b.id}/return`, 'POST', d), 'Complete return');
  },
  reviewForm: el => {
    const id = el.dataset.id;
    dialog('Leave a review', `<div><label for="rating">Rating</label><select id="rating" name="rating">${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${n} star${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
      <div><label for="text">Comment</label><textarea id="text" name="text"></textarea></div>`, d => api('/reviews', 'POST', { ...d, bookingId: id }), 'Send review');
  },
  addDriver: () => dialog('Add driver', `${field('name', 'Driver full name')}${field('phone', 'Mobile number', 'type="tel"')}${field('licenseNo', 'License number')}
    <div><label for="licenseFile">Driver license photo</label><input id="licenseFile" name="licenseFile" type="file" accept="image/*" required></div>
    <p class="muted">The license photo is stored encrypted. You or the admin can verify it.</p>`,
    async d => {
      if (!d.licenseFile || !d.licenseFile.size) throw new Error('Choose a photo of the driver license');
      await api('/drivers', 'POST', { name: d.name, phone: d.phone, licenseNo: d.licenseNo, image: await resize(d.licenseFile) });
      toast('Driver added. Review and verify the license');
    }, 'Add driver'),
  viewDriver: async el => {
    const img = await api('/drivers/' + el.dataset.id + '/license'), d = $('#dlg'), did = el.dataset.id;
    d.innerHTML = `<div class="stack"><h2>${esc(el.dataset.name)}</h2><img alt="Driver license photo" src="data:${img.mime};base64,${img.data}">
      <div class="row"><button class="btn danger" data-act="decideDriver" data-id="${did}" data-d="rejected">Reject</button><button class="btn" data-act="decideDriver" data-id="${did}" data-d="verified">Verify driver</button></div>
      <button class="link" data-act="closeDlg">Close</button></div>`;
    d.showModal();
  },
  decideDriver: async el => { await api(`/drivers/${el.dataset.id}/verify`, 'POST', { decision: el.dataset.d }); $('#dlg').close(); toast('Driver ' + el.dataset.d); show(); },
  viewAdminDriver: async el => {
    const img = await api('/drivers/' + el.dataset.id + '/license'), d = $('#dlg'), did = el.dataset.id;
    d.innerHTML = `<div class="stack"><h2>${esc(el.dataset.name)}</h2><img alt="Driver license photo" src="data:${img.mime};base64,${img.data}">
      <div class="row"><button class="btn danger" data-act="decideAdminDriver" data-id="${did}" data-d="rejected">Reject</button><button class="btn" data-act="decideAdminDriver" data-id="${did}" data-d="verified">Verify driver</button></div>
      <button class="link" data-act="closeDlg">Close</button></div>`;
    d.showModal();
  },
  decideAdminDriver: async el => { await api('/admin/drivers/' + el.dataset.id, 'POST', { decision: el.dataset.d }); $('#dlg').close(); toast('Driver ' + el.dataset.d); show(); },
  addVehicle: () => dialog('Add vehicle', vehicleForm({}, true), d => api('/vehicles', 'POST', d)),
  editVehicle: el => { const v = byId(S.vehicles, el.dataset.id); dialog('Edit vehicle', vehicleForm(v), d => api('/vehicles/' + v.id, 'PUT', d)); },
  service: el => {
    const v = byId(S.vehicles, el.dataset.id);
    dialog('Log maintenance', `<p class="muted">${esc(v.name)} · ${v.mileage.toLocaleString()} km</p>${field('note', 'Service done (for example, oil change)')}${field('km', 'Mileage at service (km)', 'type="number" min="0"', v.mileage)}${field('cost', 'Cost (₱)', 'type="number" min="0"', 0)}`,
      d => api('/maintenance', 'POST', { ...d, vehicleId: v.id }));
  },
  vstatus: async el => { await api('/vehicles/' + el.dataset.id, 'PUT', { status: el.dataset.to }); show(); },
  readAlert: async el => { await api(`/alerts/${el.dataset.id}/read`, 'POST'); liveTick(); },
  uploadDocs: el => {
    const v = byId(S.vehicles, el.dataset.id);
    dialog('Upload OR and CR', `<input type="hidden" name="vehicleId" value="${v.id}">
      <p class="muted">${esc(v.name)} · ${esc(v.plate)}. Photos are stored encrypted and seen only by admins.</p>
      <div><label for="orFile">Official Receipt (OR) photo</label><input id="orFile" name="orFile" type="file" accept="image/*" required></div>
      <div><label for="crFile">Certificate of Registration (CR) photo</label><input id="crFile" name="crFile" type="file" accept="image/*" required></div>`,
      async d => {
        if (!d.orFile || !d.crFile || !d.orFile.size || !d.crFile.size) throw new Error('Choose photos of the OR and CR');
        await api(`/vehicles/${d.vehicleId}/docs`, 'POST', { orImage: await resize(d.orFile), crImage: await resize(d.crFile) });
        toast('OR/CR uploaded. An admin will review it');
      }, 'Upload documents');
  },
  viewLicense: async el => {
    const { id, selfie } = await api('/admin/license/' + el.dataset.id), d = $('#dlg'), uid = el.dataset.id;
    d.innerHTML = `<div class="stack"><h2>${esc(el.dataset.name)}</h2>
      <div class="two"><div><label>ID photo</label><img alt="ID photo" src="data:${id.mime};base64,${id.data}"></div><div><label>Selfie with ID</label><img alt="Selfie with ID" src="data:${selfie.mime};base64,${selfie.data}"></div></div>
      <div class="row"><button class="btn danger" data-act="decide" data-id="${uid}" data-d="rejected">Reject</button><button class="btn" data-act="decide" data-id="${uid}" data-d="verified">Verify</button></div>
      <button class="link" data-act="closeDlg">Close</button></div>`;
    d.showModal();
  },
  decide: async el => { await api('/admin/license/' + el.dataset.id, 'POST', { decision: el.dataset.d }); $('#dlg').close(); toast('ID ' + el.dataset.d); show(); },
  viewVehicleDocs: async el => {
    const { or, cr } = await api('/admin/vehicle-docs/' + el.dataset.id), d = $('#dlg'), vid = el.dataset.id;
    d.innerHTML = `<div class="stack"><h2>${esc(el.dataset.name)}</h2><p class="muted">${esc(el.dataset.plate)}</p>
      <div class="two"><div><label>OR photo</label><img alt="OR photo" src="data:${or.mime};base64,${or.data}"></div><div><label>CR photo</label><img alt="CR photo" src="data:${cr.mime};base64,${cr.data}"></div></div>
      <div class="row"><button class="btn danger" data-act="decideDocs" data-id="${vid}" data-d="rejected">Reject</button><button class="btn" data-act="decideDocs" data-id="${vid}" data-d="verified">Verify</button></div>
      <button class="link" data-act="closeDlg">Close</button></div>`;
    d.showModal();
  },
  decideDocs: async el => { await api('/admin/vehicle-docs/' + el.dataset.id, 'POST', { decision: el.dataset.d }); $('#dlg').close(); toast('OR/CR ' + el.dataset.d); show(); }
};

/* ---------- form submits and live inputs ---------- */
const F = {
  auth: async f => {
    const d = Object.fromEntries(new FormData(f));
    const email = String(d.email || '').trim(), pw = String(d.password || '');
    if (S.auth === 'register') {
      if (String(d.name || '').trim().length < 2) return toast('Type your full name.');
      if (!String(d.phone || '').trim()) return toast('Type your mobile number.');
    }
    if (!email) return toast('Type your email address.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return toast('Type a valid email address, like name@email.com.');
    if (!pw) return toast('Type your password.');
    if (S.auth === 'register') {
      if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return toast('Password needs at least 10 characters, with letters and numbers.');
      if (!d.agree) return toast('Tick the box to agree to the privacy notice.');
    }
    d.email = email;
    if (S.auth !== 'register') d.deviceToken = deviceTokenFor(email);
    const r = await api(S.auth === 'register' ? '/register' : '/login', 'POST', d);
    if (r.twoFactor === 'setup') { S.twoFA = { mode: 'setup', setupToken: r.setupToken, secret: r.secret, otpauth: r.otpauth }; return authScreen(); }
    if (r.twoFactor === 'required') { forgetDevice(d.email); S.twoFA = { mode: 'verify', challengeToken: r.challengeToken, email: String(d.email || '') }; return authScreen(); }
    finishLogin(r);
  },
  setup2fa: async f => {
    const code = String(new FormData(f).get('code') || '').trim();
    if (code.length < 6) return toast('Type the 6-digit code from your authenticator app.');
    const r = await api('/login/2fa/setup', 'POST', { setupToken: S.twoFA.setupToken, code });
    S.twoFA = { mode: 'codes', codes: r.recoveryCodes, token: r.token, user: r.user, deviceToken: r.deviceToken };
    authScreen();
  },
  verify2fa: async f => {
    const code = String(new FormData(f).get('code') || '').trim();
    if (code.length < 6) return toast('Type the 6-digit code from your app or a recovery code.');
    const r = await api('/login/2fa', 'POST', { challengeToken: S.twoFA.challengeToken, code });
    finishLogin(r);
  },
  book: async f => {
    if (S.bookStep < 4) { if (bookCheck(S.bookStep)) { S.bookStep++; bookStepView(); } return; } // Enter key on an early step moves to the next step
    const bad = bookProblem(1) || bookProblem(2) || bookProblem(3);
    if (bad) return toast(bad);
    bookSummary();
    const sum = $('#bookSummary').innerHTML;
    confirmDlg('Confirm booking?', `<div class="stack">${sum}</div>`, async () => {
      const d = Object.fromEntries(new FormData(f));
      await api('/bookings', 'POST', { vehicleId: S.view.vehicle.id, service: d.service, driveOption: d.driveOption, driverId: d.driverId || null, pickup: chosenPlace(d, 'pickup'), dropoff: chosenPlace(d, 'dropoff'), start: d.start, end: d.end,
        signedName: d.signedName, agree: !!d.agree, method: d.method });
      toast('Booking sent to the owner'); S.bookStep = 1; S.view = null; S.tab = 'bookings'; show();
    }, 'Confirm and sign');
  },
  license: async f => {
    const file = f.file.files[0], selfie = f.selfie.files[0];
    if (!file || !selfie) return toast('Choose your ID photo and a selfie holding it');
    await api('/license', 'POST', { image: await resize(file), selfie: await resize(selfie) });
    toast('ID and selfie uploaded. An admin will review them'); show();
  },
  expense: async f => { await api('/expenses', 'POST', Object.fromEntries(new FormData(f))); toast('Expense added'); show(); }
};
const I = { search: el => { S.q = el.value; $('#vlist').innerHTML = vlist(); }, quote, placeSearch };

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el || !A[el.dataset.act]) return;
  Promise.resolve(A[el.dataset.act](el)).catch(err => toast(err.message));
});
document.addEventListener('submit', e => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault(); Promise.resolve(F[f.dataset.form](f)).catch(err => toast(err.message));
});
document.addEventListener('input', e => { const el = e.target.closest('[data-oninput]'); if (el) I[el.dataset.oninput](el); });

/* ---------- start ---------- */
applyA11y();
(async () => {
  if (S.token) { try { S.user = await api('/me'); return go(); } catch { /* token expired */ } }
  authScreen();
})();
})();
