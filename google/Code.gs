/**
 * Casey's Aces camp registrations -> this Google Sheet.
 *
 * The camp website sends a full, fresh copy of all registrations here after
 * every change. This script rewrites these tabs (and only these tabs):
 *   "Families", "All campers", and one tab per camp week.
 * Any other tabs you add to this spreadsheet are left alone.
 *
 * Setup: see SETUP.md. The only thing to change below is SECRET.
 */

// Make up a long password and type the SAME one into the website's settings
// (GOOGLE_SHEET_SECRET). It stops anyone else from writing to this sheet.
const SECRET = 'CHANGE-ME-to-a-long-random-password';

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const data = JSON.parse(e.postData.contents);
    if (SECRET.indexOf('CHANGE-ME') === 0) return reply({ ok: false, error: 'Set SECRET in the Apps Script first.' });
    if (data.secret !== SECRET) return reply({ ok: false, error: 'Wrong secret' });

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    writeTab(ss, 'Families', data.families);
    writeTab(ss, 'All campers', data.allCampers);
    (data.weeks || []).forEach(function (w) { writeTab(ss, w.name, w.rows); });

    const stamp = 'Updated automatically by the camp website · ' +
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMM d, yyyy h:mm a');
    const first = ss.getSheetByName('Families') || ss.getSheets()[0];
    first.getRange(1, 1).setNote(stamp);
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// Lets you open the web app link in a browser to check it's alive.
function doGet() {
  return reply({ ok: true, message: 'Camp sheet connector is running.' });
}

function writeTab(ss, name, rows) {
  if (!rows || !rows.length) return;
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();
  const width = rows[0].length;
  const clean = rows.map(function (r) {
    const row = r.slice(0, width);
    while (row.length < width) row.push('');
    // Stop spreadsheet formulas sneaking in through form answers.
    return row.map(function (v) { return (typeof v === 'string' && /^[=+\-@]/.test(v)) ? "'" + v : v; });
  });
  sh.getRange(1, 1, clean.length, width).setValues(clean);
  sh.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#e8f1ea');
  sh.setFrozenRows(1);
  if (sh.getMaxRows() > clean.length + 1) {
    // keep the sheet tidy when rows were removed (e.g. a cancellation)
    sh.getRange(clean.length + 1, 1, sh.getMaxRows() - clean.length, width).clearContent();
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
