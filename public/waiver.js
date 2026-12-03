// Builds the printable "signed waivers" page for one registration.
// Shared by the server (/waiver/... and /admin/waiver/...) and the browser-only preview.
(function (root) {
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function when(iso, tz) {
    try {
      return new Date(iso).toLocaleString('en-US', { timeZone: tz || 'America/New_York', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    } catch (e) { return new Date(iso).toString(); }
  }
  function para(text) {
    return String(text || '').split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
  }
  function waiverDoc(cfg, reg) {
    var d = reg.data, p = d.parent || {};
    var campers = (d.campers || []).map(function (c) {
      return '<li>' + esc(c.firstName + ' ' + c.lastName) + (c.dob ? ' <span class="m">(born ' + esc(c.dob) + ')</span>' : '') + '</li>';
    }).join('');
    var signedAt = when(d.signedAt || reg.created_at, cfg.timeZone);
    var sig = '<div class="sig">' +
      (d.signatureImage && /^data:image\/png;base64,/.test(d.signatureImage) ? '<img src="' + d.signatureImage + '" alt="Signature">' : '') +
      '<div><strong>' + esc(d.signature) + '</strong>, parent or legal guardian</div><div class="m">Signed electronically ' + esc(signedAt) + '</div></div>';
    var title = 'Signed waivers - ' + (p.lastName || '') + ' - registration ' + reg.id;
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + esc(title) + '</title><style>' +
      'body{margin:0;background:#f6f4ec;color:#1d2a22;font:15px/1.55 Georgia,"Times New Roman",serif}' +
      '.page{max-width:760px;margin:24px auto;background:#fff;padding:40px 44px;border:1px solid #dcd8c9;border-radius:8px}' +
      'h1{font-size:24px;margin:0 0 2px}h2{font-size:18px;margin:28px 0 6px;border-bottom:1px solid #dcd8c9;padding-bottom:4px}' +
      '.m{color:#5d6b62;font-size:13px}.box{font-family:system-ui,sans-serif;font-size:14px}' +
      '.choice{font-family:system-ui,sans-serif;font-weight:600;margin:8px 0}' +
      '.sig{margin-top:14px;font-family:system-ui,sans-serif}.sig img{display:block;max-width:320px;max-height:120px;border-bottom:1px solid #1d2a22;margin-bottom:4px}' +
      '.bar{position:sticky;top:0;background:#17583a;color:#fff;padding:10px 16px;text-align:center;font:500 14px system-ui,sans-serif}' +
      '.bar button{font:600 15px system-ui,sans-serif;background:#d4e34a;color:#1d2a22;border:0;border-radius:99px;padding:8px 18px;margin-left:10px;cursor:pointer}' +
      'ul{margin:4px 0 0;padding-left:20px}' +
      '@media (max-width:600px){.page{margin:0;border:0;border-radius:0;padding:24px 18px}}' +
      '@media print{.bar{display:none}body{background:#fff}.page{border:0;margin:0;padding:0;max-width:none}}' +
      '</style></head><body>' +
      '<div class="bar">To save a copy, choose <b>Save as PDF</b> in the print window.<button type="button" onclick="window.print()">Save or print</button></div>' +
      '<div class="page">' +
      '<h1>' + esc(cfg.campName) + ' ' + esc(cfg.year) + '</h1>' +
      '<div class="m">' + esc(cfg.organizer) + ' · Signed waivers for registration #' + esc(reg.id) + '</div>' +
      '<h2>Family</h2><div class="box"><div><strong>' + esc(p.firstName + ' ' + p.lastName) + '</strong>' + (p.relation ? ' (' + esc(p.relation) + ')' : '') + '</div>' +
      '<div>' + esc(p.email) + ' · ' + esc(p.phone) + '</div>' + (p.address ? '<div>' + esc(p.address) + '</div>' : '') +
      '<div style="margin-top:8px">Camper' + ((d.campers || []).length > 1 ? 's' : '') + ':</div><ul>' + campers + '</ul></div>' +
      '<h2>1. Participation waiver</h2>' + para(d.waiverText || cfg.waiverText) +
      '<div class="choice">' + (d.waiverAccepted ? '&#9745; Accepted' : '&#9744; Not accepted') + '</div>' +
      '<h2>2. Photo waiver</h2>' + para(d.photoWaiverText || cfg.photoWaiverText) +
      '<div class="choice">' + (d.photoRelease ? '&#9745; Yes, photos and videos are OK' : '&#9746; No, please do not photograph my camper(s)') + '</div>' +
      '<h2>3. Refund policy</h2>' + para(d.refundPolicyText || cfg.refundPolicy) +
      '<div class="choice">' + (d.refundAccepted ? '&#9745; Agreed' : '&#9744; Not agreed') + '</div>' +
      '<h2>Signature</h2>' + sig +
      '</div></body></html>';
  }
  if (typeof module !== 'undefined') module.exports = { waiverDoc: waiverDoc };
  else root.waiverDoc = waiverDoc;
})(this);
