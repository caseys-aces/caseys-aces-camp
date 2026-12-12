// Mobile check-in / check-out for camp staff, at /checkin.
// Works on both services: the camp service lists summer camp campers for the chosen day
// (by site), the caseysaces.com service lists one-day camp kids for that date. Each service
// only shows what is in its own database.
//
// Anyone with a login can use it, including "check-in only" logins, which see nothing else.
// A camper is marked by day: checked in (time, by whom), then checked out (time, by whom,
// who picked them up). Nothing here changes registrations or payments.

const fs = require('node:fs');
const path = require('node:path');

module.exports = function createCheckin(ctx) {
  const { db, send, readBody, staffUser, needStaff, config } = ctx;

  db.exec(`
CREATE TABLE IF NOT EXISTS checkins (
  day TEXT NOT NULL,
  kid TEXT NOT NULL,
  in_at TEXT,
  in_by TEXT,
  out_at TEXT,
  out_by TEXT,
  picked_up_by TEXT,
  PRIMARY KEY (day, kid)
);`);

  const TZ = config.timeZone || 'America/New_York';
  const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const dow = day => new Date(day + 'T12:00:00Z').getUTCDay(); // 0 Sun .. 6 Sat
  function ageOn(dob, onDate) {
    if (!isDay(dob)) return null;
    const [by, bm, bd] = dob.split('-').map(Number), [y, m, d] = onDate.split('-').map(Number);
    return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
  }

  // Does this summer camp enrollment come on this day? 5-day: Mon to Fri. 4-day: Mon to Thu,
  // except a week that only offers 4 days (a short week), where it means every day of the week.
  function campsOn(week, optionId, day) {
    if (day < week.start || day > week.end) return false;
    const d = dow(day);
    if (d === 0 || d === 6) return false;
    if (optionId === '4day' && !(Array.isArray(week.options) && week.options.length === 1)) return d !== 5;
    return true;
  }

  function marks(day) {
    const m = {};
    db.prepare('SELECT * FROM checkins WHERE day = ?').all(day).forEach(r => { m[r.kid] = r; });
    return m;
  }
  const mark = r => r ? { inAt: r.in_at, inBy: r.in_by, outAt: r.out_at, outBy: r.out_by, pickedUpBy: r.picked_up_by } : {};
  // "Grandma Sue, Uncle Bob" or one per line -> list of names
  const splitNames = s => String(s || '').split(/\n|,|;|\band\b/i).map(x => x.trim()).filter(Boolean).slice(0, 12);

  function summerGroups(day, m) {
    const weeks = (config.weeks || []).filter(w => day >= w.start && day <= w.end);
    if (!weeks.length) return [];
    const ids = weeks.map(w => w.id);
    const rows = db.prepare(`SELECT e.*, r.data, r.status, r.test FROM enrollments e JOIN registrations r ON r.id = e.registration_id
      WHERE e.cancelled = 0 AND r.status != 'cancelled' AND e.week_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    const bySite = {};
    rows.forEach(e => {
      const w = weeks.find(x => x.id === e.week_id);
      if (!campsOn(w, e.option_id, day)) return;
      const data = JSON.parse(e.data), c = data.campers[e.camper_index] || {}, p = data.parent || {}, em = data.emergency || {};
      const kid = `c:${e.registration_id}:${e.camper_index}`;
      const site = (config.sites || []).find(s => s.id === w.site) || { id: w.site || 'camp', name: config.campName };
      (bySite[site.id] = bySite[site.id] || { site, week: w, kids: [] }).kids.push({
        kid, first: c.firstName || '', last: c.lastName || '', age: ageOn(c.dob, day),
        days: e.option_id === '4day' ? 4 : 5,
        allergies: c.allergies || '', medications: c.medications || '', medical: c.medical || '',
        physical: c.limitedPhysical || '', social: c.limitedSocial || '',
        photoOk: !!data.photoRelease, unpaid: data && e.status === 'unpaid', test: !!e.test, ref: '#' + e.registration_id,
        parent: { name: `${p.firstName || ''} ${p.lastName || ''}`.trim(), phone: p.phone || '', relation: p.relation || '' },
        second: p.secondName || p.secondPhone ? { name: p.secondName || '', phone: p.secondPhone || '' } : null,
        emergency: { name: em.name || '', phone: em.phone || '', relation: em.relation || '' },
        pickup: splitNames(c.pickup), ...mark(m[kid])
      });
    });
    return Object.values(bySite).map(g => ({
      id: 'site-' + g.site.id, name: g.site.name, kind: 'summer',
      sub: `${g.week.label}${g.site.location ? ' · ' + g.site.location : ''}`, kids: g.kids
    }));
  }

  function dayCampGroups(day, m) {
    let camps;
    try { camps = db.prepare("SELECT * FROM day_camps WHERE status != 'draft' AND json_extract(data, '$.date') = ?").all(day); }
    catch { return []; }
    return camps.map(cp => {
      const camp = JSON.parse(cp.data), kids = [];
      db.prepare("SELECT * FROM day_camp_regs WHERE camp_id = ? AND status != 'cancelled' ORDER BY id").all(cp.id).forEach(r => {
        const data = JSON.parse(r.data), p = data.parent || {}, em = data.emergency || {};
        (data.kids || []).forEach((k, i) => {
          const parts = String(k.name || '').trim().split(/\s+/);
          const kid = `d:${r.id}:${i}`;
          kids.push({
            kid, first: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '', last: parts.length > 1 ? parts[parts.length - 1] : '',
            age: k.age ? Number(k.age) : null, allergies: '', medications: '', medical: k.medical || '', physical: '', social: '',
            photoOk: !!data.photoRelease, unpaid: r.status === 'unpaid', test: !!data.test, ref: '#' + r.id,
            parent: { name: `${p.firstName || p.name || ''} ${p.lastName || ''}`.trim(), phone: p.phone || '', relation: p.relation || '' },
            second: null, emergency: { name: em.name || '', phone: em.phone || '', relation: em.relation || '' },
            pickup: splitNames(data.pickup), notes: data.notes || '', ...mark(m[kid])
          });
        });
      });
      return { id: 'camp-' + cp.id, name: camp.name || 'One-day camp', kind: 'daycamp', sub: [camp.time, camp.location].filter(Boolean).join(' · '), kids };
    });
  }

  function dayData(day) {
    const m = marks(day);
    const groups = summerGroups(day, m).concat(dayCampGroups(day, m));
    groups.forEach(g => g.kids.sort((a, b) => (a.last + a.first).localeCompare(b.last + b.first)));
    return groups;
  }

  // Next and previous days that have anyone booked, so the arrows skip weekends and empty days.
  function campDays() {
    const set = new Set();
    (config.weeks || []).forEach(w => {
      for (let d = new Date(w.start + 'T12:00:00Z'); d.toISOString().slice(0, 10) <= w.end; d.setUTCDate(d.getUTCDate() + 1)) {
        const s = d.toISOString().slice(0, 10);
        if (dow(s) !== 0 && dow(s) !== 6) set.add(s);
      }
    });
    try { db.prepare("SELECT json_extract(data, '$.date') d FROM day_camps WHERE status != 'draft'").all().forEach(r => r.d && set.add(r.d)); } catch { /* no day camps */ }
    return [...set].sort();
  }

  async function handle(req, res, url) {
    const p = url.pathname;
    if (p !== '/checkin' && !p.startsWith('/api/checkin')) return false;
    const me = staffUser(req);
    if (!me) { needStaff(res); return true; }

    if (req.method === 'GET' && p === '/checkin') {
      send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'checkin.html')), 'text/html; charset=utf-8');
      return true;
    }
    if (req.method === 'GET' && p === '/api/checkin') {
      const t = today(), day = isDay(url.searchParams.get('day')) ? url.searchParams.get('day') : t;
      send(res, 200, { me: { name: me.name, role: me.role }, today: t, day, campDays: campDays(), groups: dayData(day), title: config.campName });
      return true;
    }
    if (req.method === 'POST' && p === '/api/checkin') {
      let b; try { b = JSON.parse(await readBody(req) || '{}'); } catch { b = {}; }
      const day = str(b.day, 10), kid = str(b.kid, 40), action = str(b.action, 10);
      if (!isDay(day) || !/^[cd]:\d+:\d+$/.test(kid) || !['in', 'out', 'undo'].includes(action)) { send(res, 400, { errors: ['Bad request.'] }); return true; }
      if (!dayData(day).some(g => g.kids.some(k => k.kid === kid))) { send(res, 400, { errors: ['That camper is not booked on this day.'] }); return true; }
      const now = new Date().toISOString(), cur = db.prepare('SELECT * FROM checkins WHERE day = ? AND kid = ?').get(day, kid);
      if (action === 'in') {
        db.prepare(`INSERT INTO checkins (day, kid, in_at, in_by) VALUES (?, ?, ?, ?)
          ON CONFLICT(day, kid) DO UPDATE SET in_at = COALESCE(in_at, excluded.in_at), in_by = COALESCE(in_by, excluded.in_by)`).run(day, kid, now, me.name);
      } else if (action === 'out') {
        const who = str(b.pickedUpBy, 120);
        if (!who) { send(res, 400, { errors: ['Who picked them up?'] }); return true; }
        db.prepare(`INSERT INTO checkins (day, kid, in_at, in_by, out_at, out_by, picked_up_by) VALUES (?, ?, NULL, NULL, ?, ?, ?)
          ON CONFLICT(day, kid) DO UPDATE SET out_at = excluded.out_at, out_by = excluded.out_by, picked_up_by = excluded.picked_up_by`).run(day, kid, now, me.name, who);
      } else if (cur) {
        // undo the last step: check-out first, then check-in
        if (cur.out_at) db.prepare('UPDATE checkins SET out_at = NULL, out_by = NULL, picked_up_by = NULL WHERE day = ? AND kid = ?').run(day, kid);
        else db.prepare('DELETE FROM checkins WHERE day = ? AND kid = ?').run(day, kid);
      }
      send(res, 200, { ok: true });
      return true;
    }
    send(res, 404, { error: 'Not found' });
    return true;
  }

  return { handle };
};
