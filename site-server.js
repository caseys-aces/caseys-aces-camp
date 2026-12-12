// The main caseysaces.com pages: home, monthly lessons and one-day camps.
// Plugged into server.js, which handles the summer camp, logins and the Google Sheet.
//
// Lessons: the family pays the first month by card at sign-up (Stripe Checkout,
// subscription mode). Once that goes through, the subscription is moved so that
// every later month is charged on the chargeDay (the 5th) of the month.
// One-day camps: a single card payment at registration (Stripe Checkout).
// Without a Stripe key, sign-ups are saved as "unpaid" and Casey follows up.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

module.exports = function createSite(ctx) {
  const { db, send, readBody, adminUser, needAdmin, logAction, stripe, paymentMode, testMode, publicUrl, summerCampUrl, syncSheetSoon, contactEmail } = ctx;
  // Stripe is used only when the camp's payment mode says so: in test mode that means a sk_test_ key only.
  const stripeOn = () => paymentMode() === 'stripe';
  const site = JSON.parse(fs.readFileSync(path.join(__dirname, 'site.json'), 'utf8'));

  db.exec(`
CREATE TABLE IF NOT EXISTS lesson_signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  group_id TEXT NOT NULL,
  days TEXT NOT NULL,
  monthly REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',
  first_month TEXT NOT NULL,
  checkout_id TEXT,
  customer_id TEXT,
  subscription_id TEXT,
  stop_at TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS lesson_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signup_id INTEGER NOT NULL,
  invoice_id TEXT UNIQUE,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  at TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS day_camps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  flyer TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS day_camp_regs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  camp_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL,
  kids INTEGER NOT NULL,
  total REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',
  payment_ref TEXT,
  notes TEXT
);`);

  // ---------- small helpers ----------
  const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  // US phone numbers are saved as (xxx) xxx-xxxx, same as the summer camp.
  const fmtPhone = v => { let d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(v || '').trim(); };
  const isPhone = v => /^\(\d{3}\) \d{3}-\d{4}$/.test(v);
  const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || '');
  const json = async req => { try { return JSON.parse(await readBody(req) || '{}'); } catch { return {}; } };
  const token = () => crypto.randomBytes(16).toString('hex');
  const sameToken = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const monthLabel = ym => new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  function todayYM() {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: site.timeZone, year: 'numeric', month: '2-digit' }).formatToParts(new Date());
    return p.find(x => x.type === 'year').value + '-' + p.find(x => x.type === 'month').value;
  }
  function addMonths(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }
  function startMonths() { const now = todayYM(); return Array.from({ length: 12 }, (_, i) => addMonths(now, i)); }
  // noon Eastern on the charge day of a month, as a Unix timestamp
  function chargeTime(ym) {
    const day = String(site.chargeDay || 5).padStart(2, '0');
    return Math.floor(new Date(`${ym}-${day}T17:00:00Z`).getTime() / 1000);
  }

  function groupPrice(group, days, hoa) {
    const p = group && group.price[String(days)];
    return p ? (hoa ? p.hoa : p.nonHoa) : null;
  }

  function publicSite() {
    const sc = summerCampUrl ? { ...site.summerCamp, link: summerCampUrl } : site.summerCamp;
    return { ...site, summerCamp: sc, startMonths: startMonths().map(ym => ({ value: ym, label: monthLabel(ym) })), paymentMode: stripeOn() ? 'stripe' : 'offline', testMode: testMode(), mapsKey: process.env.GOOGLE_MAPS_BROWSER_KEY || '', camps: listCamps(false) };
  }

  // ---------- one-day camps ----------
  function campRow(r, withCounts) {
    const d = JSON.parse(r.data);
    const out = { id: r.id, slug: r.slug, status: r.status, hasFlyer: !!r.flyer, ...d };
    const taken = db.prepare("SELECT COALESCE(SUM(kids),0) n FROM day_camp_regs WHERE camp_id = ? AND status != 'cancelled'").get(r.id).n;
    out.spotsLeft = d.capacity ? Math.max(0, d.capacity - taken) : null;
    if (withCounts) out.kidsRegistered = taken;
    return out;
  }
  function listCamps(all) {
    const rows = db.prepare("SELECT * FROM day_camps ORDER BY json_extract(data, '$.date') DESC").all();
    const today = new Date().toISOString().slice(0, 10);
    return rows.map(r => campRow(r, all)).filter(c => all || (c.status !== 'draft' && c.date >= today));
  }
  function campPrice(camp, kids, hoa) {
    const list = hoa ? camp.prices.hoa : camp.prices.nonHoa;
    return list[Math.min(kids, list.length) - 1];
  }
  function cleanCamp(b) {
    const errors = [];
    const nums = a => (Array.isArray(a) ? a : String(a || '').split(',')).map(x => Number(String(x).replace(/[$\s]/g, ''))).filter(x => x > 0).slice(0, 6);
    const lines = a => (Array.isArray(a) ? a : String(a || '').split('\n')).map(x => str(String(x), 80)).filter(Boolean).slice(0, 12);
    const c = {
      name: str(b.name, 80), date: str(b.date, 10), time: str(b.time, 40), ages: str(b.ages, 40),
      minAge: Number(b.minAge) || null, maxAge: Number(b.maxAge) || null, level: str(b.level, 60),
      location: str(b.location, 120) || site.location, description: str(b.description, 1000),
      bring: lines(b.bring), activities: lines(b.activities),
      prices: { hoa: nums(b.prices && b.prices.hoa), nonHoa: nums(b.prices && b.prices.nonHoa) },
      capacity: Number(b.capacity) > 0 ? Math.floor(Number(b.capacity)) : null
    };
    if (!c.name) errors.push('Give the camp a name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date)) errors.push('Pick the camp date.');
    if (!c.prices.hoa.length || !c.prices.nonHoa.length) errors.push('Enter prices for 1 child, 2 children, and so on, for HOA and non-HOA.');
    if (c.prices.hoa.length !== c.prices.nonHoa.length) errors.push('Give the same number of HOA and non-HOA prices.');
    const status = ['draft', 'open', 'closed'].includes(b.status) ? b.status : 'draft';
    return { errors, camp: c, status };
  }
  function slugFor(name, date) {
    let base = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'camp') + '-' + date.slice(0, 4);
    base = base.replace(/-(\d{4})-\1$/, '-$1');
    let s = base, n = 2;
    while (db.prepare('SELECT 1 FROM day_camps WHERE slug = ?').get(s)) s = base + '-' + n++;
    return s;
  }

  // ---------- validation shared by both forms ----------
  function familyErrors(b, errors) {
    const p = b.parent || {}, e = b.emergency || {};
    const parent = { name: str(p.name, 120), email: str(p.email, 120), phone: fmtPhone(str(p.phone, 40)), address: str(p.address, 200) };
    const emergency = { name: str(e.name, 120), phone: fmtPhone(str(e.phone, 40)) };
    if (!parent.name) errors.push('Parent/guardian full name is required.');
    if (!isEmail(parent.email)) errors.push('A valid email is required.');
    if (!parent.phone) errors.push('Mobile phone is required.');
    else if (!isPhone(parent.phone)) errors.push('Mobile phone needs 10 digits, like (770) 555-1234.');
    if (!parent.address) errors.push('Home address is required.');
    if (!emergency.name || !emergency.phone) errors.push('Emergency contact name and phone are required.');
    else if (!isPhone(emergency.phone)) errors.push('Emergency contact phone needs 10 digits, like (770) 555-1234.');
    if (!['hoa', 'non-hoa'].includes(b.hoa)) errors.push('Please choose your HOA status.');
    if (!['yes', 'no'].includes(b.photoRelease)) errors.push('Please answer the photo / video release.');
    const signature = str(b.signature, 120);
    if (!signature) errors.push('Type your full legal name to sign the waiver.');
    const signatureImage = typeof b.signatureImage === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.signatureImage) && b.signatureImage.length < 600000 ? b.signatureImage : '';
    if (!signatureImage) errors.push('Please sign in the signature box.');
    if (b.waiverAccepted !== true) errors.push('Please agree to the participation waiver.');
    return {
      parent, emergency, hoa: b.hoa === 'hoa', photoRelease: b.photoRelease === 'yes', notes: str(b.notes, 1000),
      signature, signatureImage, waiverAccepted: true, signedAt: new Date().toISOString(), test: testMode(),
      waiverText: site.waiverText, photoReleaseText: site.photoReleaseText, waiverToken: token()
    };
  }

  function validateLesson(b) {
    const errors = [];
    const fam = familyErrors(b, errors);
    const pl = b.player || {};
    const player = { name: str(pl.name, 120), dob: str(pl.dob, 10), medical: str(pl.medical, 1000) };
    if (!player.name) errors.push("Player's full name is required.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(player.dob)) errors.push("Player's date of birth is required.");
    const group = site.groups.find(g => g.id === b.groupId);
    if (!group) errors.push('Please pick a group.');
    const days = (Array.isArray(b.days) ? b.days : []).filter(d => group && group.days.includes(d));
    const uniq = [...new Set(days)];
    if (group && (uniq.length < 1 || uniq.length > group.maxDaysPerWeek)) errors.push(group.maxDaysPerWeek > 1 ? `Pick 1 or ${group.maxDaysPerWeek} days for ${group.name}.` : `Pick the day for ${group.name}.`);
    const firstMonth = str(b.firstMonth, 7);
    if (!startMonths().includes(firstMonth)) errors.push('Pick the month to start.');
    const monthly = group ? groupPrice(group, uniq.length, fam.hoa) : null;
    if (group && monthly == null && uniq.length) errors.push(`${group.name} doesn't offer ${uniq.length} days a week.`);
    return { errors, data: { ...fam, player, groupId: group && group.id, groupName: group && group.name, days: uniq, firstMonth, policyText: site.lessonPolicy }, monthly };
  }

  function validateDayCamp(b, camp) {
    const errors = [];
    const fam = familyErrors(b, errors);
    const kids = (Array.isArray(b.kids) ? b.kids : []).slice(0, 6).map(k => ({ name: str(k.name, 120), age: str(String(k.age == null ? '' : k.age), 3), medical: str(k.medical, 500) }));
    const max = camp.prices.hoa.length;
    if (!kids.length) errors.push('Add at least one child.');
    if (kids.length > max) errors.push(`Up to ${max} children per registration.`);
    kids.forEach((k, i) => {
      if (!k.name) errors.push(`Child ${i + 1}: full name is required.`);
      const a = Number(k.age);
      if (!k.age || !Number.isFinite(a)) errors.push(`${k.name || 'Child ' + (i + 1)}: age is required.`);
      else if ((camp.minAge && a < camp.minAge) || (camp.maxAge && a > camp.maxAge)) errors.push(`${k.name || 'Child ' + (i + 1)}: this camp is for ${camp.ages || 'other ages'}.`);
    });
    if (camp.capacity != null && kids.length > camp.spotsLeft) errors.push(camp.spotsLeft ? `Only ${camp.spotsLeft} spot${camp.spotsLeft === 1 ? '' : 's'} left.` : 'This camp is full.');
    return { errors, data: { ...fam, kids, campName: camp.name, campDate: camp.date, policyText: site.dayCampPolicy } };
  }

  // ---------- signed waiver page ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const para = t => String(t || '').split(/\n\s*\n/).map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  function waiverPage(kind, id, d) {
    const when = new Date(d.signedAt).toLocaleString('en-US', { timeZone: site.timeZone, dateStyle: 'long', timeStyle: 'short' });
    const who = kind === 'lesson'
      ? `<div>Player: <strong>${esc(d.player.name)}</strong> (born ${esc(d.player.dob)}) · ${esc(d.groupName)}, ${esc(d.days.map(x => DAY_NAMES[x]).join(' & '))}</div>`
      : `<div>${esc(d.campName)} (${esc(d.campDate)})</div><ul>${d.kids.map(k => `<li>${esc(k.name)}, age ${esc(k.age)}</li>`).join('')}</ul>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Signed waiver - ${esc(d.parent.name)}</title><style>
body{margin:0;background:#f6f4ec;color:#1d2a22;font:15px/1.55 Georgia,serif}.page{max-width:760px;margin:24px auto;background:#fff;padding:40px 44px;border:1px solid #dcd8c9;border-radius:8px}
h1{font-size:24px;margin:0 0 2px}h2{font-size:18px;margin:28px 0 6px;border-bottom:1px solid #dcd8c9;padding-bottom:4px}.m{color:#5d6b62;font-size:13px}.box{font-family:system-ui,sans-serif;font-size:14px}
.choice{font-family:system-ui,sans-serif;font-weight:600;margin:8px 0}.sig{margin-top:14px;font-family:system-ui,sans-serif}.sig img{display:block;max-width:320px;max-height:120px;border-bottom:1px solid #1d2a22;margin-bottom:4px}
.bar{position:sticky;top:0;background:#17583a;color:#fff;padding:10px 16px;text-align:center;font:500 14px system-ui,sans-serif}.bar button{font:600 15px system-ui,sans-serif;background:#d4e34a;color:#1d2a22;border:0;border-radius:99px;padding:8px 18px;margin-left:10px;cursor:pointer}
@media (max-width:600px){.page{margin:0;border:0;border-radius:0;padding:24px 18px}}@media print{.bar{display:none}body{background:#fff}.page{border:0;margin:0;padding:0;max-width:none}}
</style></head><body><div class="bar">To keep a copy, choose <b>Save as PDF</b> in the print window.<button type="button" onclick="window.print()">Save or print</button></div><div class="page">
<h1>${esc(site.businessName)}</h1><div class="m">${esc(site.legalName)} · Signed waiver, ${kind === 'lesson' ? 'lesson sign-up' : 'camp registration'} #${id}</div>
<h2>Family</h2><div class="box"><div><strong>${esc(d.parent.name)}</strong> · ${esc(d.parent.email)} · ${esc(d.parent.phone)}</div>${d.parent.address ? `<div>${esc(d.parent.address)}</div>` : ''}${who}</div>
<h2>Participation waiver</h2>${para(d.waiverText)}<div class="choice">&#9745; Agreed</div>
<h2>Photo / video release</h2>${para(d.photoReleaseText)}<div class="choice">${d.photoRelease ? '&#9745; Yes, I grant permission' : '&#9746; No, I do not grant permission'}</div>
<h2>Signature</h2><div class="sig">${d.signatureImage ? `<img src="${d.signatureImage}" alt="Signature">` : ''}<div><strong>${esc(d.signature)}</strong>, parent or legal guardian</div><div class="m">Signed electronically ${esc(when)}</div></div>
</div></body></html>`;
  }

  // ---------- Google Sheet tabs ----------
  function sheetTabs() {
    const tabs = [];
    const lessonHead = ['Sign-up #', 'Status', 'Group', 'Days', 'Monthly', 'First month', 'Player', 'DOB', 'Medical', 'Parent', 'Email', 'Phone', 'Address', 'HOA', 'Emergency contact', 'Emergency phone', 'Photo OK', 'Notes', 'Stops after', 'Signed up'];
    const rows = db.prepare('SELECT * FROM lesson_signups ORDER BY group_id, id').all().map(r => {
      const d = JSON.parse(r.data);
      return [r.id, r.status, d.groupName, d.days.map(x => DAY_NAMES[x]).join(', '), r.monthly, monthLabel(r.first_month), d.player.name, d.player.dob, d.player.medical,
        d.parent.name, d.parent.email, d.parent.phone, d.parent.address || '', d.hoa ? 'Yes' : 'No', d.emergency.name, d.emergency.phone, d.photoRelease ? 'Yes' : 'No', [d.notes, r.notes].filter(Boolean).join(' / '), r.stop_at || '', r.created_at];
    });
    tabs.push({ name: 'Lessons', rows: [lessonHead].concat(rows) });
    listCamps(true).filter(c => c.status !== 'draft').forEach(c => {
      const head = ['Registration #', 'Status', 'Child', 'Age', 'Medical', 'Parent', 'Email', 'Phone', 'Address', 'HOA', 'Emergency contact', 'Emergency phone', 'Photo OK', 'Family total', 'Notes', 'Registered'];
      const out = [head];
      db.prepare('SELECT * FROM day_camp_regs WHERE camp_id = ? ORDER BY id').all(c.id).forEach(r => {
        const d = JSON.parse(r.data);
        d.kids.forEach(k => out.push([r.id, r.status, k.name, k.age, k.medical, d.parent.name, d.parent.email, d.parent.phone, d.parent.address || '', d.hoa ? 'Yes' : 'No', d.emergency.name, d.emergency.phone, d.photoRelease ? 'Yes' : 'No', r.total, [d.notes, r.notes].filter(Boolean).join(' / '), r.created_at]));
      });
      tabs.push({ name: `Camp: ${c.name} (${c.date.slice(5).replace('-', '/')})`.slice(0, 95), rows: out });
    });
    return tabs;
  }

  // ---------- Stripe: lessons ----------
  async function startLessonCheckout(id, d, monthly, tok) {
    const s = await stripe('checkout/sessions', {
      mode: 'subscription',
      customer_email: d.parent.email,
      client_reference_id: 'lesson-' + id,
      'metadata[kind]': 'lesson', 'metadata[signup_id]': String(id),
      'subscription_data[metadata][kind]': 'lesson', 'subscription_data[metadata][signup_id]': String(id),
      'subscription_data[description]': `${d.groupName} · ${d.player.name}`,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(Math.round(monthly * 100)),
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': `Tennis lessons: ${d.groupName} (${d.days.length} day${d.days.length > 1 ? 's' : ''}/week) - ${d.player.name}`,
      success_url: `${publicUrl}/lessons/thanks?id=${id}&t=${tok}&paid=1`,
      cancel_url: `${publicUrl}/lessons/thanks?id=${id}&t=${tok}&paid=0`
    });
    db.prepare('UPDATE lesson_signups SET checkout_id = ? WHERE id = ?').run(s.id, id);
    return s.url;
  }
  // After the first month is paid, move later charges to the charge day of each month.
  async function alignBilling(signup) {
    const next = addMonths(signup.first_month, 1);
    await stripe('subscriptions/' + signup.subscription_id, { trial_end: String(chargeTime(next)), proration_behavior: 'none' });
  }

  async function stripeEvent(evt) {
    const o = evt.data.object;
    if (evt.type === 'checkout.session.completed' && o.metadata && o.metadata.kind === 'lesson') {
      const id = Number(o.metadata.signup_id);
      const row = db.prepare('SELECT * FROM lesson_signups WHERE id = ? AND checkout_id = ?').get(id, o.id);
      if (!row) return true;
      db.prepare("UPDATE lesson_signups SET status = 'active', customer_id = ?, subscription_id = ? WHERE id = ?").run(o.customer, o.subscription, id);
      if (o.amount_total) db.prepare('INSERT OR IGNORE INTO lesson_payments (signup_id, invoice_id, amount, status, at, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, o.invoice || ('cs:' + o.id), o.amount_total / 100, 'paid', new Date().toISOString(), monthLabel(row.first_month));
      try { await alignBilling({ ...row, subscription_id: o.subscription }); }
      catch (e) { console.error('Could not move billing to the charge day for lesson sign-up', id, e.message); }
      syncSheetSoon();
      return true;
    }
    if (evt.type === 'checkout.session.completed' && o.metadata && o.metadata.kind === 'daycamp') {
      db.prepare("UPDATE day_camp_regs SET status = 'paid' WHERE id = ? AND payment_ref = ?").run(Number(o.metadata.reg_id), o.id);
      syncSheetSoon();
      return true;
    }
    if (evt.type === 'invoice.paid' || evt.type === 'invoice.payment_failed') {
      const subId = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
      const row = subId && db.prepare('SELECT * FROM lesson_signups WHERE subscription_id = ?').get(subId);
      if (!row || !o.amount_due) return !!row;
      const paid = evt.type === 'invoice.paid';
      const period = o.lines && o.lines.data && o.lines.data[0] && o.lines.data[0].period ? new Date(o.lines.data[0].period.start * 1000).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: site.timeZone }) : '';
      const existing = db.prepare('SELECT id FROM lesson_payments WHERE invoice_id = ?').get(o.id);
      if (existing) db.prepare('UPDATE lesson_payments SET status = ?, at = ? WHERE id = ?').run(paid ? 'paid' : 'failed', new Date().toISOString(), existing.id);
      else db.prepare('INSERT INTO lesson_payments (signup_id, invoice_id, amount, status, at, note) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, o.id, o.amount_due / 100, paid ? 'paid' : 'failed', new Date().toISOString(), period);
      if (row.status === 'active' || row.status === 'past_due') db.prepare('UPDATE lesson_signups SET status = ? WHERE id = ?').run(paid ? 'active' : 'past_due', row.id);
      syncSheetSoon();
      return true;
    }
    if (evt.type === 'customer.subscription.deleted') {
      db.prepare("UPDATE lesson_signups SET status = 'stopped' WHERE subscription_id = ?").run(o.id);
      syncSheetSoon();
      return true;
    }
    return false;
  }

  // ---------- admin data ----------
  function adminData() {
    const lessons = db.prepare('SELECT * FROM lesson_signups ORDER BY id DESC').all().map(r => ({ ...r, data: JSON.parse(r.data),
      payments: db.prepare('SELECT amount, status, at, note FROM lesson_payments WHERE signup_id = ? ORDER BY id DESC').all(r.id) }));
    const camps = listCamps(true).map(c => ({ ...c, regs: db.prepare('SELECT * FROM day_camp_regs WHERE camp_id = ? ORDER BY id DESC').all(c.id).map(r => ({ ...r, data: JSON.parse(r.data) })) }));
    return { site, lessons, camps, stripe: stripeOn(), testMode: testMode(), campAdmin: summerCampUrl ? summerCampUrl + '/admin' : '/admin' };
  }

  const PAGES = { '/home': 'home.html', '/lessons': 'lessons.html', '/lessons/signup': 'lessons.html', '/lessons/thanks': 'lessons.html', '/camps/thanks': 'daycamp.html', '/site.css': 'site.css', '/site.js': 'site.js', '/admin/site': 'site-admin.html' };

  // Returns true when it handled the request.
  async function handle(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET' && (PAGES[p] || /^\/camps\/[a-z0-9-]+$/.test(p))) {
      const file = PAGES[p] || 'daycamp.html';
      if (file === 'site-admin.html' && !adminUser(req)) { needAdmin(res); return true; }
      const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8';
      send(res, 200, fs.readFileSync(path.join(__dirname, 'public', file)), type);
      return true;
    }
    if (req.method === 'GET' && p === '/api/site') { send(res, 200, publicSite()); return true; }

    const fl = req.method === 'GET' && p.match(/^\/camps\/([a-z0-9-]+)\/flyer$/);
    if (fl) {
      const r = db.prepare('SELECT flyer FROM day_camps WHERE slug = ?').get(fl[1]);
      const m = r && r.flyer && r.flyer.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
      if (!m) { send(res, 404, 'No flyer', 'text/plain'); return true; }
      res.writeHead(200, { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=300' });
      res.end(Buffer.from(m[2], 'base64'));
      return true;
    }
    const cg = req.method === 'GET' && p.match(/^\/api\/camps\/([a-z0-9-]+)$/);
    if (cg) {
      const r = db.prepare("SELECT * FROM day_camps WHERE slug = ? AND status != 'draft'").get(cg[1]);
      if (!r) { send(res, 404, { errors: ['That camp was not found.'] }); return true; }
      send(res, 200, { site: publicSite(), camp: campRow(r) });
      return true;
    }

    // signed waivers: the family's private link, or any of them for admins
    const wv = req.method === 'GET' && p.match(/^\/(admin\/)?(lesson|daycamp)-waiver\/(\d+)(?:\/([0-9a-f]{32}))?$/);
    if (wv) {
      if (wv[1] && !adminUser(req)) { needAdmin(res); return true; }
      const table = wv[2] === 'lesson' ? 'lesson_signups' : 'day_camp_regs';
      const row = db.prepare(`SELECT id, data FROM ${table} WHERE id = ?`).get(Number(wv[3]));
      const d = row && JSON.parse(row.data);
      if (!d || !(wv[1] || sameToken(wv[4], d.waiverToken))) { send(res, 404, 'Not found. Check the link, or email ' + contactEmail, 'text/plain; charset=utf-8'); return true; }
      send(res, 200, waiverPage(wv[2], row.id, d), 'text/html; charset=utf-8');
      return true;
    }

    if (req.method === 'POST' && p === '/api/lessons/signup') {
      const { errors, data, monthly } = validateLesson(await json(req));
      if (errors.length) { send(res, 400, { errors }); return true; }
      const id = Number(db.prepare('INSERT INTO lesson_signups (created_at, data, group_id, days, monthly, first_month) VALUES (?, ?, ?, ?, ?, ?)')
        .run(new Date().toISOString(), JSON.stringify(data), data.groupId, data.days.join(','), monthly, data.firstMonth).lastInsertRowid);
      syncSheetSoon();
      const waiverUrl = `/lesson-waiver/${id}/${data.waiverToken}`;
      if (stripeOn()) {
        try { send(res, 200, { id, checkoutUrl: await startLessonCheckout(id, data, monthly, data.waiverToken) }); }
        catch (e) { console.error(e); send(res, 502, { errors: ['We saved your sign-up but could not open the payment page. Please email ' + contactEmail + '.'] }); }
        return true;
      }
      send(res, 200, { id, monthly, waiverUrl });
      return true;
    }

    const cr = req.method === 'POST' && p.match(/^\/api\/camps\/([a-z0-9-]+)\/register$/);
    if (cr) {
      const r = db.prepare("SELECT * FROM day_camps WHERE slug = ? AND status = 'open'").get(cr[1]);
      if (!r) { send(res, 400, { errors: ['Registration for this camp is closed.'] }); return true; }
      const camp = campRow(r);
      const { errors, data } = validateDayCamp(await json(req), camp);
      if (errors.length) { send(res, 400, { errors }); return true; }
      const total = campPrice(camp, data.kids.length, data.hoa);
      const id = Number(db.prepare('INSERT INTO day_camp_regs (camp_id, created_at, data, kids, total) VALUES (?, ?, ?, ?, ?)')
        .run(camp.id, new Date().toISOString(), JSON.stringify(data), data.kids.length, total).lastInsertRowid);
      syncSheetSoon();
      const tok = data.waiverToken;
      if (stripeOn()) {
        try {
          const s = await stripe('checkout/sessions', {
            mode: 'payment', customer_email: data.parent.email, client_reference_id: 'daycamp-' + id,
            'metadata[kind]': 'daycamp', 'metadata[reg_id]': String(id),
            'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd',
            'line_items[0][price_data][unit_amount]': String(Math.round(total * 100)),
            'line_items[0][price_data][product_data][name]': `${camp.name} - ${data.kids.length} child${data.kids.length > 1 ? 'ren' : ''}`,
            success_url: `${publicUrl}/camps/thanks?id=${id}&t=${tok}&paid=1&camp=${camp.slug}`,
            cancel_url: `${publicUrl}/camps/thanks?id=${id}&t=${tok}&paid=0&camp=${camp.slug}`
          });
          db.prepare('UPDATE day_camp_regs SET payment_ref = ? WHERE id = ?').run(s.id, id);
          send(res, 200, { id, checkoutUrl: s.url });
        } catch (e) { console.error(e); send(res, 502, { errors: ['We saved your registration but could not open the payment page. Please email ' + contactEmail + '.'] }); }
        return true;
      }
      send(res, 200, { id, total, waiverUrl: `/daycamp-waiver/${id}/${tok}` });
      return true;
    }

    // family: update the card used for monthly lessons (Stripe's own page)
    const cu = req.method === 'POST' && p.match(/^\/api\/lessons\/(\d+)\/([0-9a-f]{32})\/card$/);
    if (cu) {
      const row = db.prepare('SELECT * FROM lesson_signups WHERE id = ?').get(Number(cu[1]));
      const d = row && JSON.parse(row.data);
      if (!d || !sameToken(cu[2], d.waiverToken) || !row.customer_id || !stripeOn()) { send(res, 404, { errors: ['Not found.'] }); return true; }
      const s = await stripe('billing_portal/sessions', { customer: row.customer_id, return_url: publicUrl + '/home' });
      send(res, 200, { url: s.url });
      return true;
    }

    // ----- admin -----
    if (p.startsWith('/api/admin/site')) {
      const me = adminUser(req);
      if (!me) { needAdmin(res); return true; }
      const full = me.role === 'full';
      if (req.method === 'GET' && p === '/api/admin/site') { send(res, 200, { me, ...adminData() }); return true; }
      if (req.method !== 'POST') return false;
      if (!full) { send(res, 403, { errors: ['View-only logins cannot make changes.'] }); return true; }

      if (p === '/api/admin/site/camps') {
        const b = await json(req);
        const { errors, camp, status } = cleanCamp(b);
        const existing = b.id ? db.prepare('SELECT * FROM day_camps WHERE id = ?').get(Number(b.id)) : null;
        if (b.id && !existing) errors.push('No such camp.');
        let flyer;
        if (b.flyer === '') flyer = null;
        else if (typeof b.flyer === 'string') {
          if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.flyer) || b.flyer.length > 3000000) errors.push('The flyer must be a JPG, PNG or WebP picture under 2 MB.');
          else flyer = b.flyer;
        }
        if (errors.length) { send(res, 400, { errors }); return true; }
        if (existing) {
          db.prepare('UPDATE day_camps SET data = ?, status = ? WHERE id = ?').run(JSON.stringify(camp), status, existing.id);
          if (flyer !== undefined) db.prepare('UPDATE day_camps SET flyer = ? WHERE id = ?').run(flyer, existing.id);
          logAction(me, `Camp "${camp.name}": saved (${status})`);
        } else {
          db.prepare('INSERT INTO day_camps (slug, data, status, flyer, created_at) VALUES (?, ?, ?, ?, ?)').run(slugFor(camp.name, camp.date), JSON.stringify(camp), status, flyer || null, new Date().toISOString());
          logAction(me, `Camp "${camp.name}": created (${status})`);
        }
        syncSheetSoon();
        send(res, 200, { ok: true });
        return true;
      }

      const dr = p.match(/^\/api\/admin\/site\/camp-regs\/(\d+)$/);
      if (dr) {
        const b = await json(req);
        const r = db.prepare('SELECT * FROM day_camp_regs WHERE id = ?').get(Number(dr[1]));
        if (!r) { send(res, 404, { errors: ['No such registration.'] }); return true; }
        if (['unpaid', 'paid', 'cancelled'].includes(b.status) && b.status !== r.status) {
          db.prepare('UPDATE day_camp_regs SET status = ? WHERE id = ?').run(b.status, r.id);
          logAction(me, `Camp registration #${r.id} (${JSON.parse(r.data).parent.name}): ${r.status} to ${b.status}`);
        }
        if (typeof b.notes === 'string') db.prepare('UPDATE day_camp_regs SET notes = ? WHERE id = ?').run(b.notes.slice(0, 2000), r.id);
        syncSheetSoon();
        send(res, 200, { ok: true });
        return true;
      }

      const lr = p.match(/^\/api\/admin\/site\/lessons\/(\d+)$/);
      if (lr) {
        const b = await json(req);
        const r = db.prepare('SELECT * FROM lesson_signups WHERE id = ?').get(Number(lr[1]));
        if (!r) { send(res, 404, { errors: ['No such sign-up.'] }); return true; }
        const d = JSON.parse(r.data), who = `Lessons #${r.id} (${d.player.name})`;
        try {
          if (b.action === 'stop-end' || b.action === 'stop-now') {
            if (r.subscription_id && stripeOn()) {
              if (b.action === 'stop-now') await stripe('subscriptions/' + r.subscription_id, {}, 'DELETE');
              else {
                const sub = await stripe('subscriptions/' + r.subscription_id, { cancel_at_period_end: 'true' });
                const end = sub.cancel_at || sub.current_period_end || (sub.items && sub.items.data[0] && sub.items.data[0].current_period_end);
                db.prepare('UPDATE lesson_signups SET stop_at = ? WHERE id = ?').run(end ? new Date(end * 1000).toISOString().slice(0, 10) : 'end of month', r.id);
              }
            }
            if (b.action === 'stop-now' || !r.subscription_id) db.prepare("UPDATE lesson_signups SET status = 'stopped' WHERE id = ?").run(r.id);
            logAction(me, `${who}: ${b.action === 'stop-now' ? 'stopped billing now' : 'set to stop after the paid month'}`);
          } else if (b.action === 'resume' && r.subscription_id && stripeOn()) {
            await stripe('subscriptions/' + r.subscription_id, { cancel_at_period_end: 'false' });
            db.prepare('UPDATE lesson_signups SET stop_at = NULL WHERE id = ?').run(r.id);
            logAction(me, `${who}: kept billing (undid stop)`);
          } else if (b.action === 'change') {
            const group = site.groups.find(g => g.id === b.groupId);
            const days = [...new Set((b.days || []).filter(x => group && group.days.includes(x)))];
            const monthly = group && days.length <= group.maxDaysPerWeek ? groupPrice(group, days.length, d.hoa) : null;
            const amount = Number(b.monthly) > 0 ? Number(b.monthly) : monthly;
            if (!group || !days.length || !amount) { send(res, 400, { errors: ['Pick a group and its days.'] }); return true; }
            if (r.subscription_id && stripeOn() && amount !== r.monthly) {
              const sub = await stripe('subscriptions/' + r.subscription_id, null, 'GET');
              const item = sub.items.data[0];
              await stripe('subscriptions/' + r.subscription_id, {
                proration_behavior: 'none', 'items[0][id]': item.id,
                'items[0][price_data][currency]': 'usd', 'items[0][price_data][product]': item.price.product,
                'items[0][price_data][unit_amount]': String(Math.round(amount * 100)), 'items[0][price_data][recurring][interval]': 'month'
              });
            }
            Object.assign(d, { groupId: group.id, groupName: group.name, days });
            db.prepare('UPDATE lesson_signups SET data = ?, group_id = ?, days = ?, monthly = ? WHERE id = ?').run(JSON.stringify(d), group.id, days.join(','), amount, r.id);
            logAction(me, `${who}: now ${group.name}, ${days.join('/')} at $${amount}/month`);
          } else if (['unpaid', 'active', 'stopped'].includes(b.status) && !r.subscription_id) {
            db.prepare('UPDATE lesson_signups SET status = ? WHERE id = ?').run(b.status, r.id);
            logAction(me, `${who}: ${r.status} to ${b.status}`);
          }
          if (typeof b.notes === 'string') db.prepare('UPDATE lesson_signups SET notes = ? WHERE id = ?').run(b.notes.slice(0, 2000), r.id);
        } catch (e) { send(res, 502, { errors: ['Stripe said: ' + e.message] }); return true; }
        syncSheetSoon();
        send(res, 200, { ok: true });
        return true;
      }
    }
    return false;
  }

  return { handle, stripeEvent, sheetTabs };
};
