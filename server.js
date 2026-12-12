// Casey's Aces camp registration server.
// No outside packages needed: run with `node server.js` (Node 22 or newer).
//
// Settings (environment variables):
//   PORT                 web port (default 3000)
//   ADMIN_PASSWORD       password for the /admin page (required in real use)
//   DATA_DIR             where the database file lives (default ./data)
//   STRIPE_SECRET_KEY    optional. When set, families pay by card through Stripe Checkout.
//   STRIPE_WEBHOOK_SECRET optional. Lets Stripe tell us a payment went through.
//   GOOGLE_SHEET_URL     optional. The Apps Script web app link from Casey's Google Sheet (google/SETUP.md).
//   GOOGLE_SHEET_SECRET  optional. The shared password typed into that script.
//   GOOGLE_MAPS_BROWSER_KEY optional. Google Maps browser key (Places API New) for the address finder.
//   (Test mode is switched on/off in /admin; it starts ON. Test registrations use simulated payment, or Stripe test checkout with an sk_test_ key.)
//   PUBLIC_URL           the site's address, e.g. https://camp.example.com (needed for Stripe)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { priceRegistration, prepareConfig, eligibleSites, weekOptions } = require('./public/pricing.js');
const { waiverDoc } = require('./public/waiver.js');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STRIPE_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const GOOGLE_SHEET_URL = process.env.GOOGLE_SHEET_URL || '';
const GOOGLE_SHEET_SECRET = process.env.GOOGLE_SHEET_SECRET || '';
const ROLE = process.env.SITE_ROLE === 'main' ? 'main' : 'camp';
const MAIN_SITE_URL = ROLE === 'camp' ? (process.env.MAIN_SITE_URL || '').replace(/\/$/, '') : '';
const SUMMER_CAMP_URL = ROLE === 'main' ? (process.env.SUMMER_CAMP_URL || '').replace(/\/$/, '') : '';
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const config = prepareConfig(JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')));

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'camp.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',
  payment_ref TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id INTEGER NOT NULL REFERENCES registrations(id),
  camper_index INTEGER NOT NULL,
  week_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  amount REAL NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'full',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  created_by TEXT,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  who TEXT NOT NULL,
  action TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
try { db.exec('ALTER TABLE registrations ADD COLUMN test INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }

// ---------- test mode ----------
// On until an admin turns it off (the site is not announced yet). While on, every new
// registration is flagged as a test, a banner says so, and payment is simulated, unless a
// Stripe TEST key (sk_test_) is set, in which case Stripe's own test checkout is used.
// A live Stripe key is never used for a test registration.
const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? r.value : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
const testMode = () => getSetting('testMode', '1') === '1';
function paymentMode() {
  if (testMode()) return STRIPE_KEY.startsWith('sk_test_') ? 'stripe' : 'simulated';
  return STRIPE_KEY ? 'stripe' : 'offline';
}
const statusLabel = r => (r.test ? 'TEST ' : '') + r.status;

function spotsTaken() {
  const rows = db.prepare(`SELECT week_id, COUNT(*) n FROM enrollments e
    JOIN registrations r ON r.id = e.registration_id
    WHERE e.cancelled = 0 AND r.status != 'cancelled' GROUP BY week_id`).all();
  const m = {};
  rows.forEach(r => { m[r.week_id] = r.n; });
  return m;
}

function publicConfig() {
  const taken = spotsTaken();
  return {
    ...config,
    paymentMode: paymentMode(),
    testMode: testMode(),
    mapsKey: process.env.GOOGLE_MAPS_BROWSER_KEY || '',
    version: (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7),
    weeks: config.weeks.map(w => ({ ...w, spotsLeft: Math.max(0, w.capacity - (taken[w.id] || 0)) }))
  };
}

// ---------- validation ----------
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || '');
const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function ageOn(dob, onDate) {
  const b = new Date(dob + 'T00:00:00'), d = new Date(onDate + 'T00:00:00');
  let a = d.getFullYear() - b.getFullYear();
  if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) a--;
  return a;
}

// US phone numbers are saved as (xxx) xxx-xxxx; anything that isn't 10 digits is kept as typed.
function fmtPhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(s || '').trim();
}
const isPhone = s => /^\(\d{3}\) \d{3}-\d{4}$/.test(s);

function validate(body) {
  const errors = [];
  const p = body.parent || {};
  const parent = {
    firstName: str(p.firstName, 80), lastName: str(p.lastName, 80),
    email: str(p.email, 120), phone: fmtPhone(str(p.phone, 40)),
    address: str(p.address, 200), relation: str(p.relation, 40), textOk: p.textOk === true,
    secondName: str(p.secondName, 120), secondPhone: str(p.secondPhone, 40)
  };
  if (!parent.firstName || !parent.lastName) errors.push('Parent name is required.');
  if (!isEmail(parent.email)) errors.push('A valid parent email is required.');
  if (!parent.phone) errors.push('Parent cell phone is required.');
  else if (!isPhone(parent.phone)) errors.push('Parent cell phone needs 10 digits, like (770) 555-1234.');
  if (parent.secondPhone) parent.secondPhone = fmtPhone(parent.secondPhone);
  if (!parent.address) errors.push('Home address is required.');

  const e = body.emergency || {};
  const emergency = { name: str(e.name, 120), phone: fmtPhone(str(e.phone, 40)), relation: str(e.relation, 60), email: str(e.email, 120) };
  if (!emergency.name || !emergency.phone) errors.push('An emergency contact name and phone are required.');
  else if (!isPhone(emergency.phone)) errors.push('Emergency contact phone needs 10 digits, like (770) 555-1234.');

  const isMember = body.isMember === true;
  const campers = (Array.isArray(body.campers) ? body.campers : []).slice(0, 8).map(c => ({
    firstName: str(c.firstName, 80), lastName: str(c.lastName, 80), dob: str(c.dob, 10),
    gender: str(c.gender, 20), shirtSize: str(c.shirtSize, 10), experience: str(c.experience, 40),
    limitedPhysical: str(c.limitedPhysical, 500), limitedSocial: str(c.limitedSocial, 500),
    allergies: str(c.allergies), medications: str(c.medications), medical: str(c.medical),
    pickup: str(c.pickup, 300),
    weeks: (Array.isArray(c.weeks) ? c.weeks : []).map(w => ({ weekId: str(w.weekId, 20), optionId: str(w.optionId, 20) }))
  }));
  if (!campers.length) errors.push('Add at least one camper.');
  const taken = spotsTaken();
  const wanted = {};
  campers.forEach((c, i) => {
    const n = c.firstName || `Camper ${i + 1}`;
    if (!c.firstName || !c.lastName) errors.push(`Camper ${i + 1}: first and last name are required.`);
    if (!c.gender) errors.push(`${n}: please choose a gender.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.dob)) errors.push(`${n}: date of birth is required.`);
    else if (!eligibleSites(config, c.dob).length) {
      errors.push(`${n}: camp is for ages ${config.ageMin} to ${config.ageMax} on ${new Date(config.ageAsOf + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} (the first day of camp).`);
    }
    const okSites = new Set(eligibleSites(config, c.dob).map(x => x.id));
    if (!c.weeks.length) errors.push(`${n}: pick at least one week.`);
    const seen = new Set();
    c.weeks.forEach(w => {
      const wk = config.weeks.find(x => x.id === w.weekId);
      if (!wk || !weekOptions(config, wk).some(o => o.id === w.optionId)) { errors.push(`${n}: unknown week or option.`); return; }
      if (okSites.size && !okSites.has(wk.site)) errors.push(`${n}: ${wk.fullLabel} is not for campers of this age.`);
      if (seen.has(wk.start)) errors.push(`${n}: two sites picked for the same week (${wk.label}).`);
      seen.add(wk.start);
      wanted[w.weekId] = (wanted[w.weekId] || 0) + 1;
    });
  });
  config.weeks.forEach(w => {
    if (wanted[w.id] && (taken[w.id] || 0) + wanted[w.id] > w.capacity) errors.push(`${w.fullLabel} is full or doesn't have enough spots left.`);
  });
  if (body.waiverAccepted !== true) errors.push('Please accept the participation waiver.');
  if (body.refundAccepted !== true) errors.push('Please agree to the refund policy.');
  if (!['yes', 'no'].includes(body.photoRelease)) errors.push('Please choose yes or no on the photo waiver.');
  const signature = str(body.signature, 120);
  const signatureImage = typeof body.signatureImage === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(body.signatureImage) && body.signatureImage.length < 600000 ? body.signatureImage : '';
  if (!signatureImage) errors.push('Please sign in the signature box.');
  const discountCode = str(body.discountCode, 40);
  if (discountCode && !priceRegistration(config, false, [], discountCode).codeValid) errors.push(`The discount code "${discountCode}" isn't valid.`);
  if (!signature) errors.push('Please type your full name as a signature.');

  return {
    errors,
    data: { parent, emergency, isMember, campers, photoRelease: body.photoRelease === 'yes',
      waiverAccepted: true, signature, signatureImage, signedAt: new Date().toISOString(), waiverText: config.waiverText, photoWaiverText: config.photoWaiverText, refundAccepted: true, refundPolicyText: config.refundPolicy, howHeard: str(body.howHeard, 200), discountCode }
  };
}

// ---------- Stripe (optional) ----------
async function stripe(pathname, params, method = 'POST') {
  const res = await fetch((process.env.STRIPE_API_BASE || 'https://api.stripe.com/v1/') + pathname, {
    method,
    headers: { Authorization: 'Bearer ' + STRIPE_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : new URLSearchParams(params || {}).toString()
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ? json.error.message : 'Stripe error');
  return json;
}

function verifyStripeSignature(raw, header) {
  if (!STRIPE_WEBHOOK_SECRET || !header) return false;
  const parts = Object.fromEntries(header.split(',').map(kv => kv.split('=')));
  const expected = crypto.createHmac('sha256', STRIPE_WEBHOOK_SECRET).update(`${parts.t}.${raw}`).digest('hex');
  const ok = parts.v1 && parts.v1.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(parts.v1), Buffer.from(expected));
  return ok && Math.abs(Date.now() / 1000 - Number(parts.t)) < 600;
}

// ---------- helpers ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 4000000) { reject(new Error('too big')); req.destroy(); } });
    req.on('end', () => resolve(raw));
  });
}
// ----- admin logins -----
// The ADMIN_PASSWORD from Render is the owner's master key (any username).
// Everyone else gets a named login, created on the admin page's Users tab.
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const a = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 32), b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const authCache = new Map();          // sha256(header) -> {user, until}
const failures = new Map();           // ip -> {n, until}
function clearAuthCache() { authCache.clear(); }
function clientIp(req) { return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); }
// Every login, including check-in only ones. Those are kept out of the admin pages by adminUser.
function staffUser(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return null;
  const ip = clientIp(req), f = failures.get(ip);
  if (f && f.n >= 10 && f.until > Date.now()) return null; // too many wrong passwords: wait 15 minutes
  const key = crypto.createHash('sha256').update(h).digest('hex');
  const hit = authCache.get(key);
  if (hit && hit.until > Date.now()) return hit.user;
  const decoded = Buffer.from(h.slice(6), 'base64').toString();
  const username = decoded.split(':')[0].trim().toLowerCase();
  const pass = decoded.split(':').slice(1).join(':');
  let user = null;
  const row = username ? db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username) : null;
  if (row) {
    if (row.active && checkPassword(pass, row.pass_hash)) {
      user = { id: row.id, username: row.username, name: row.name, role: row.role, owner: false };
      db.prepare('UPDATE admin_users SET last_login = ? WHERE id = ?').run(new Date().toISOString(), row.id);
    }
  } else {
    const a = Buffer.from(pass), b = Buffer.from(ADMIN_PASSWORD);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) user = { id: 0, username: 'owner', name: 'Owner (master password)', role: 'full', owner: true };
  }
  if (!user) {
    const cur = failures.get(ip);
    failures.set(ip, { n: (cur && cur.until > Date.now() ? cur.n : 0) + 1, until: Date.now() + 15 * 60 * 1000 });
    return null;
  }
  failures.delete(ip);
  authCache.set(key, { user, until: Date.now() + 10 * 60 * 1000 });
  return user;
}
function adminUser(req) { const u = staffUser(req); return u && u.role !== 'checkin' ? u : null; }
function isAdmin(req) { return !!adminUser(req); }
function needAdmin(res) {
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Camp admin"' });
  res.end('Password required');
}
function needStaff(res) {
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Camp admin"', 'Content-Type': 'text/plain' });
  res.end('Please sign in with your camp login.');
}
function logAction(user, action) {
  db.prepare('INSERT INTO admin_log (at, who, action) VALUES (?, ?, ?)').run(new Date().toISOString(), user.name, action.slice(0, 500));
}
function listUsers() {
  return db.prepare('SELECT id, username, name, role, active, created_at, created_by, last_login FROM admin_users ORDER BY name').all();
}
function userErrors(b, creating) {
  const e = [];
  if (creating && !/^[a-z0-9._-]{2,40}$/.test(b.username || '')) e.push('Username: 2 to 40 letters, numbers, dots or dashes, no spaces.');
  if (creating && b.username === 'owner') e.push('That username is reserved.');
  if (creating && !b.name) e.push('Please give their name.');
  if ((creating || b.password != null) && String(b.password || '').length < 8) e.push('Password must be at least 8 characters.');
  if (b.role != null && !['full', 'view', 'checkin'].includes(b.role)) e.push('Pick full access, view only or check-in only.');
  return e;
}

const csvCell = v => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return '"' + s.replace(/"/g, '""') + '"';
};

function allRegistrations() {
  return db.prepare('SELECT * FROM registrations ORDER BY id DESC').all().map(r => ({
    ...r, data: JSON.parse(r.data),
    enrollments: db.prepare('SELECT * FROM enrollments WHERE registration_id = ?').all(r.id)
  }));
}

// One row per camper per week. Used by the spreadsheet download and the Google Sheet.
const ROSTER_HEAD = ['Registration #', 'Status', 'Week', 'Week dates', 'Days', 'Camper last', 'Camper first', 'DOB', 'Age at camp',
  'Gender', 'Shirt', 'Physical limits', 'Social/emotional notes', 'Allergies', 'Medications', 'Medical notes', 'Authorized pickup',
  'Parent', 'Parent email', 'Parent cell', 'HOA member', 'Emergency contact', 'Emergency phone', 'Photo OK',
  'Week price', 'Family total (after discounts)', 'Discount code', 'Registered'];
function rosterRows(week) {
  const rows = [ROSTER_HEAD];
  allRegistrations().forEach(r => r.enrollments.forEach(e => {
    if (week && e.week_id !== week) return;
    const c = r.data.campers[e.camper_index] || {};
    const w = config.weeks.find(x => x.id === e.week_id) || {};
    const o = config.options.find(x => x.id === e.option_id) || {};
    rows.push([r.id, statusLabel(r), w.fullLabel, `${w.start} to ${w.end}`, o.id === '4day' ? 4 : 5, c.lastName, c.firstName, c.dob,
      c.dob ? ageOn(c.dob, config.ageAsOf) : '',
      c.gender, c.shirtSize, c.limitedPhysical, c.limitedSocial, c.allergies, c.medications, c.medical, c.pickup,
      `${r.data.parent.firstName} ${r.data.parent.lastName}`, r.data.parent.email, r.data.parent.phone,
      r.data.isMember ? 'Yes' : 'No', r.data.emergency.name, r.data.emergency.phone, r.data.photoRelease ? 'Yes' : 'No',
      e.amount, r.total, r.data.discountCode || '', r.created_at]);
  }));
  return rows;
}

// ---------- Google Sheet sync (optional) ----------
// Sends a full snapshot to a small Apps Script attached to Casey's Google Sheet
// (see google/SETUP.md). Runs in the background after every change.
let sheetTimer = null, sheetStatus = { ok: null, at: null, error: null };
function syncSheetSoon() {
  if (!GOOGLE_SHEET_URL) return;
  clearTimeout(sheetTimer);
  sheetTimer = setTimeout(syncSheet, 1500);
}
async function syncSheet() {
  if (!GOOGLE_SHEET_URL) return { ok: false, error: 'Google Sheet not set up' };
  const all = rosterRows();
  const families = [['Registration #', 'Status', 'Parent', 'Email', 'Cell', 'HOA member', 'Campers', 'Camper-weeks', 'Total', 'Discount code', 'Registered']];
  allRegistrations().forEach(r => families.push([r.id, statusLabel(r), `${r.data.parent.firstName} ${r.data.parent.lastName}`,
    r.data.parent.email, r.data.parent.phone, r.data.isMember ? 'Yes' : 'No',
    r.data.campers.map(c => c.firstName).join(', '), r.enrollments.length, r.total, r.data.discountCode || '', r.created_at]));
  const weeks = config.weeks.map(w => ({
    name: `${w.fullLabel} (${w.start.slice(5).replace('-', '/')})`,
    rows: [ROSTER_HEAD].concat(all.slice(1).filter(row => row[2] === w.fullLabel && !String(row[1]).endsWith('cancelled')))
  }));
  // Each service writes only its own tabs, so two services can share one Sheet.
  let payload = { secret: GOOGLE_SHEET_SECRET, campName: `${config.campName} ${config.year}`, families, allCampers: all, weeks };
  if (ROLE === 'main') payload = { secret: GOOGLE_SHEET_SECRET, campName: 'Casey\'s Aces', weeks: site.sheetTabs() };
  else if (!MAIN_SITE_URL) { try { weeks.push(...site.sheetTabs()); } catch (e) { console.error('Lesson/day camp tabs:', e.message); } }
  try {
    const res = await fetch(GOOGLE_SHEET_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain' }, redirect: 'follow',
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let out; try { out = JSON.parse(text); } catch { out = { ok: false, error: 'Unexpected reply from Google (is the script deployed for "Anyone"?)' }; }
    sheetStatus = { ok: !!out.ok, at: new Date().toISOString(), error: out.ok ? null : (out.error || 'Unknown error') };
  } catch (e) {
    sheetStatus = { ok: false, at: new Date().toISOString(), error: e.message };
  }
  if (!sheetStatus.ok) console.error('Google Sheet sync failed:', sheetStatus.error);
  return sheetStatus;
}

// Two Render services run this same code:
//  - the camp service (default): the summer camp at /. If MAIN_SITE_URL is set, the lesson and
//    one-day camp pages send people there instead.
//  - the caseysaces.com service (SITE_ROLE=main): home page at /, lessons, one-day camps and
//    /admin/site. The summer camp link goes to SUMMER_CAMP_URL.
const STATIC = { '/': ROLE === 'main' ? 'home.html' : 'index.html', '/summercamp': 'index.html', '/admin': 'admin.html', '/pricing.js': 'pricing.js', '/waiver.js': 'waiver.js', '/address.js': 'address.js', '/thanks': 'index.html' };

const site = require('./site-server.js')({
  db, send, readBody, adminUser, needAdmin, logAction, stripe, paymentMode, testMode,
  publicUrl: PUBLIC_URL, summerCampUrl: SUMMER_CAMP_URL, syncSheetSoon: () => syncSheetSoon(), contactEmail: config.contactEmail
});

const checkin = require('./checkin.js')({ db, send, readBody, staffUser, needStaff, config });

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    const go = to => { res.writeHead(302, { Location: to }); res.end(); };
    if (req.method === 'GET' && ROLE === 'main') {
      if (url.pathname === '/admin') return go('/admin/site');
      if (SUMMER_CAMP_URL && ['/summercamp', '/thanks'].includes(url.pathname)) return go(SUMMER_CAMP_URL + (url.pathname === '/thanks' ? url.pathname + url.search : '/'));
    }
    if (req.method === 'GET' && MAIN_SITE_URL && (url.pathname === '/home' || /^\/(lessons|camps)(\/|$)/.test(url.pathname)))
      return go(MAIN_SITE_URL + (url.pathname === '/home' ? '/' : url.pathname + url.search));
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const file = STATIC[url.pathname];
      if (file === 'admin.html' && !isAdmin(req)) return needAdmin(res);
      const type = file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8';
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', file)), type);
    }

    if (req.method === 'GET' && url.pathname === '/api/config') return send(res, 200, publicConfig());
    if (await checkin.handle(req, res, url)) return;
    if (await site.handle(req, res, url)) return;

    // signed waivers: families open theirs with the private link; admins open anyone's
    const wv = req.method === 'GET' && url.pathname.match(/^\/(admin\/)?waiver\/(\d+)(?:\/([0-9a-f]{32}))?$/);
    if (wv) {
      if (wv[1] && !isAdmin(req)) return needAdmin(res);
      const row = db.prepare('SELECT id, created_at, data FROM registrations WHERE id = ?').get(Number(wv[2]));
      const data = row ? JSON.parse(row.data) : null;
      const ok = data && (wv[1] ? true : (wv[3] && data.waiverToken && crypto.timingSafeEqual(Buffer.from(wv[3]), Buffer.from(data.waiverToken))));
      if (!ok) return send(res, 404, 'Not found. Check the link, or email ' + config.contactEmail, 'text/plain; charset=utf-8');
      return send(res, 200, waiverDoc(config, { id: row.id, created_at: row.created_at, data }), 'text/html; charset=utf-8');
    }

    if (req.method === 'POST' && url.pathname === '/api/register') {
      const body = JSON.parse(await readBody(req) || '{}');
      const { errors, data } = validate(body);
      if (errors.length) return send(res, 400, { errors });
      const price = priceRegistration(config, data.isMember, data.campers, data.discountCode);
      const now = new Date().toISOString();
      const waiverToken = crypto.randomBytes(16).toString('hex'); // private link for the family's copy of the signed waivers
      data.waiverToken = waiverToken;
      db.exec('BEGIN IMMEDIATE');
      let id;
      try {
        id = Number(db.prepare('INSERT INTO registrations (created_at, data, total, test) VALUES (?, ?, ?, ?)')
          .run(now, JSON.stringify(data), price.total, testMode() ? 1 : 0).lastInsertRowid);
        const ins = db.prepare('INSERT INTO enrollments (registration_id, camper_index, week_id, option_id, amount) VALUES (?, ?, ?, ?, ?)');
        price.lines.forEach(l => ins.run(id, l.camperIndex, l.weekId, l.optionId, l.base));
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      syncSheetSoon();

      const mode = paymentMode();
      if (mode === 'simulated') return send(res, 200, { id, total: price.total, checkoutUrl: `/test-pay?id=${id}&t=${waiverToken}` });
      if (mode === 'stripe') {
        const session = await stripe('checkout/sessions', {
          mode: 'payment',
          customer_email: data.parent.email,
          client_reference_id: String(id),
          success_url: `${PUBLIC_URL}/thanks?id=${id}&paid=1&t=${waiverToken}`,
          cancel_url: `${PUBLIC_URL}/thanks?id=${id}&paid=0&t=${waiverToken}`,
          'line_items[0][quantity]': '1',
          'line_items[0][price_data][currency]': 'usd',
          'line_items[0][price_data][unit_amount]': String(Math.round(price.total * 100)),
          'line_items[0][price_data][product_data][name]': `${config.campName} ${config.year} - registration #${id}`
        });
        db.prepare('UPDATE registrations SET payment_ref = ? WHERE id = ?').run(session.id, id);
        return send(res, 200, { id, total: price.total, checkoutUrl: session.url });
      }
      return send(res, 200, { id, total: price.total, waiverUrl: `/waiver/${id}/${waiverToken}` });
    }

    // simulated checkout for test registrations (no card, no Stripe)
    if (url.pathname === '/test-pay') {
      let q = url.searchParams;
      if (req.method === 'POST') q = new URLSearchParams(await readBody(req));
      const row = db.prepare('SELECT id, total, status, data, test FROM registrations WHERE id = ?').get(Number(q.get('id')));
      const data = row ? JSON.parse(row.data) : null;
      const t = String(q.get('t') || '');
      const ok = row && row.test && /^[0-9a-f]{32}$/.test(t) && data.waiverToken && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(data.waiverToken));
      if (!ok) return send(res, 404, 'Not found.', 'text/plain; charset=utf-8');
      if (req.method === 'POST') {
        const paid = q.get('result') === 'paid';
        if (paid) {
          db.prepare("UPDATE registrations SET status = 'paid', payment_ref = 'TEST-SIMULATED' WHERE id = ? AND test = 1").run(row.id);
          syncSheetSoon();
        }
        res.writeHead(303, { Location: `/thanks?id=${row.id}&paid=${paid ? 1 : 0}&t=${t}` });
        return res.end();
      }
      const amt = '$' + Number(row.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return send(res, 200, `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Test payment</title>
<style>body{font-family:system-ui,sans-serif;background:#f6f3ea;margin:0;padding:24px;color:#1b2a22}.card{max-width:440px;margin:40px auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 6px 24px rgba(0,0,0,.08)}
.tag{display:inline-block;background:#b45309;color:#fff;font-weight:800;font-size:12px;letter-spacing:.06em;padding:4px 10px;border-radius:99px}h1{font-size:22px;margin:14px 0 4px}.amt{font-size:40px;font-weight:800;margin:10px 0 18px}
button{display:block;width:100%;padding:14px;border-radius:12px;border:0;font-size:16px;font-weight:700;cursor:pointer;margin-top:10px}.ok{background:#17583a;color:#fff}.no{background:#eee;color:#333}p{color:#555;font-size:14px}</style></head>
<body><div class="card"><span class="tag">TEST MODE</span><h1>Practice payment</h1><p>Registration #${row.id}. No card is charged. Pick what should happen:</p>
<div class="amt">${amt}</div><form method="post" action="/test-pay"><input type="hidden" name="id" value="${row.id}"><input type="hidden" name="t" value="${t}">
<button class="ok" name="result" value="paid">Simulate a successful payment</button><button class="no" name="result" value="cancel">Simulate a cancelled payment</button></form></div></body></html>`, 'text/html; charset=utf-8');
    }

    if (req.method === 'POST' && url.pathname === '/api/stripe-webhook') {
      const raw = await readBody(req);
      if (!verifyStripeSignature(raw, req.headers['stripe-signature'])) return send(res, 400, { error: 'bad signature' });
      const evt = JSON.parse(raw);
      if (await site.stripeEvent(evt)) return send(res, 200, { received: true });
      if (evt.type === 'checkout.session.completed') {
        const s = evt.data.object;
        db.prepare("UPDATE registrations SET status = 'paid' WHERE id = ? AND payment_ref = ?").run(Number(s.client_reference_id), s.id);
        syncSheetSoon();
      }
      return send(res, 200, { received: true });
    }

    // ----- admin -----
    if (url.pathname.startsWith('/api/admin/')) {
      const me = adminUser(req);
      if (!me) return needAdmin(res);
      const full = me.role === 'full';
      if (req.method === 'GET' && url.pathname === '/api/admin/registrations')
        return send(res, 200, { me, config: publicConfig(), registrations: allRegistrations(), stripeKey: STRIPE_KEY ? (STRIPE_KEY.startsWith('sk_test_') ? 'test' : 'live') : 'none',
          sheet: { connected: !!GOOGLE_SHEET_URL, ...sheetStatus } });
      if (req.method === 'POST' && url.pathname === '/api/admin/sync-sheet') return send(res, 200, await syncSheet());

      // test mode switch and clean-up
      if (req.method === 'POST' && url.pathname === '/api/admin/test-mode') {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot change test mode.'] });
        const b = JSON.parse(await readBody(req) || '{}');
        setSetting('testMode', b.on ? '1' : '0');
        logAction(me, b.on ? 'Turned test mode ON' : 'Turned test mode OFF (site is live for real registrations)');
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/delete-test') {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot delete registrations.'] });
        const ids = db.prepare('SELECT id FROM registrations WHERE test = 1').all().map(r => r.id);
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('DELETE FROM enrollments WHERE registration_id IN (SELECT id FROM registrations WHERE test = 1)').run();
          db.prepare('DELETE FROM registrations WHERE test = 1').run();
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        logAction(me, `Deleted ${ids.length} test registration${ids.length === 1 ? '' : 's'}`);
        syncSheetSoon();
        return send(res, 200, { ok: true, deleted: ids.length });
      }

      // users and activity log
      if (req.method === 'GET' && url.pathname === '/api/admin/users') {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot manage users.'] });
        return send(res, 200, { users: listUsers(), log: db.prepare('SELECT at, who, action FROM admin_log ORDER BY id DESC LIMIT 100').all() });
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/users') {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot manage users.'] });
        const b = JSON.parse(await readBody(req) || '{}');
        b.username = String(b.username || '').trim().toLowerCase(); b.name = String(b.name || '').trim().slice(0, 80);
        b.role = b.role || 'full';
        const e = userErrors(b, true);
        if (!e.length && db.prepare('SELECT 1 FROM admin_users WHERE username = ?').get(b.username)) e.push('That username is already taken.');
        if (e.length) return send(res, 400, { errors: e });
        db.prepare('INSERT INTO admin_users (username, name, pass_hash, role, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)')
          .run(b.username, b.name, hashPassword(b.password), b.role, new Date().toISOString(), me.name);
        logAction(me, `Added login "${b.username}" for ${b.name} (${{ full: 'full access', view: 'view only', checkin: 'check-in only' }[b.role]})`);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/admin/my-password') {
        if (me.owner) return send(res, 400, { errors: ['The master password is changed in Render (Environment, ADMIN_PASSWORD).'] });
        const b = JSON.parse(await readBody(req) || '{}');
        const row = db.prepare('SELECT pass_hash FROM admin_users WHERE id = ?').get(me.id);
        if (!checkPassword(String(b.current || ''), row.pass_hash)) return send(res, 400, { errors: ['Your current password is not right.'] });
        const e = userErrors({ password: b.password }, false);
        if (e.length) return send(res, 400, { errors: e });
        db.prepare('UPDATE admin_users SET pass_hash = ? WHERE id = ?').run(hashPassword(b.password), me.id);
        clearAuthCache(); logAction(me, 'Changed their own password');
        return send(res, 200, { ok: true });
      }
      const um = url.pathname.match(/^\/api\/admin\/users\/(\d+)(\/delete)?$/);
      if (req.method === 'POST' && um) {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot manage users.'] });
        const row = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(Number(um[1]));
        if (!row) return send(res, 404, { errors: ['No such login.'] });
        if (row.id === me.id) return send(res, 400, { errors: ['You cannot change or remove your own login here. Ask another full-access person, or use the master password.'] });
        if (um[2]) {
          db.prepare('DELETE FROM admin_users WHERE id = ?').run(row.id);
          clearAuthCache(); logAction(me, `Removed login "${row.username}" (${row.name})`);
          return send(res, 200, { ok: true });
        }
        const b = JSON.parse(await readBody(req) || '{}');
        const e = userErrors(b, false);
        if (e.length) return send(res, 400, { errors: e });
        const did = [];
        if (b.role != null && b.role !== row.role) { db.prepare('UPDATE admin_users SET role = ? WHERE id = ?').run(b.role, row.id); did.push({ full: 'gave full access', view: 'set to view only', checkin: 'set to check-in only' }[b.role]); }
        if (b.active != null && !!b.active !== !!row.active) { db.prepare('UPDATE admin_users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, row.id); did.push(b.active ? 'turned on' : 'turned off'); }
        if (b.password != null) { db.prepare('UPDATE admin_users SET pass_hash = ? WHERE id = ?').run(hashPassword(b.password), row.id); did.push('reset password'); }
        clearAuthCache();
        if (did.length) logAction(me, `Login "${row.username}" (${row.name}): ${did.join(', ')}`);
        return send(res, 200, { ok: true });
      }

      const m = url.pathname.match(/^\/api\/admin\/registrations\/(\d+)$/);
      if (req.method === 'POST' && m) {
        if (!full) return send(res, 403, { errors: ['View-only logins cannot change registrations.'] });
        const body = JSON.parse(await readBody(req) || '{}');
        const reg = db.prepare('SELECT id, status, data FROM registrations WHERE id = ?').get(Number(m[1]));
        if (!reg) return send(res, 404, { errors: ['No such registration.'] });
        const fam = (() => { try { const p = JSON.parse(reg.data).parent; return p.firstName + ' ' + p.lastName; } catch { return ''; } })();
        if (['unpaid', 'paid', 'cancelled'].includes(body.status) && body.status !== reg.status) {
          db.prepare('UPDATE registrations SET status = ? WHERE id = ?').run(body.status, reg.id);
          logAction(me, `Registration #${reg.id} (${fam}): ${reg.status} to ${body.status}`);
        }
        if (typeof body.notes === 'string') {
          db.prepare('UPDATE registrations SET notes = ? WHERE id = ?').run(body.notes.slice(0, 2000), reg.id);
          logAction(me, `Registration #${reg.id} (${fam}): edited notes`);
        }
        syncSheetSoon();
        return send(res, 200, { ok: true });
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/export.csv') {
        const week = url.searchParams.get('week');
        const rows = rosterRows(week);
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="camp-${week || 'all'}.csv"` });
        return res.end(rows.map(r => r.map(csvCell).join(',')).join('\r\n'));
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error(err);
    send(res, 500, { errors: ['Something went wrong on our end. Please try again, or email ' + config.contactEmail] });
  }
});

server.listen(PORT, () => {
  console.log(`Camp site running at http://localhost:${PORT}  (admin: /admin)`);
  if (ADMIN_PASSWORD === 'change-me') console.log('WARNING: set ADMIN_PASSWORD before going live.');
  console.log(GOOGLE_SHEET_URL ? 'Google Sheet: connected' : 'Google Sheet: not set up');
  console.log(STRIPE_KEY ? 'Payments: Stripe Checkout' : 'Payments: offline (families are told Casey will send payment instructions)');
});
