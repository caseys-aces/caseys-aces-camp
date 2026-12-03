// Shared price math, used by the sign-up page and by the server (so families
// see exactly what they will be charged).
//
// Rules (copied from how RegFox was set up in 2026):
//  - Each week is priced by option (4-day / 5-day) and HOA membership.
//  - Siblings: every camper after the first gets a flat sibling discount.
//  - Discount codes (e.g. returning camper 10%) apply per camper.
//  - Only ONE discount per camper: whichever saves the family more.
(function (root) {
  function findCode(config, code) {
    if (!code) return null;
    var c = String(code).trim().toUpperCase();
    return (config.discountCodes || []).find(function (d) { return d.code.toUpperCase() === c; }) || null;
  }
  function round(n) { return Math.round(n * 100) / 100; }

  function priceRegistration(config, isMember, campers, code) {
    var lines = [], discounts = [];
    var codeObj = findCode(config, code);
    var sibling = (config.siblingDiscount || 0);
    campers.forEach(function (c, ci) {
      var name = ((c.firstName || '') + ' ' + (c.lastName || '')).trim() || 'Camper ' + (ci + 1);
      var sub = 0;
      (c.weeks || []).forEach(function (sel) {
        var week = config.weeks.find(function (w) { return w.id === sel.weekId; });
        var opt = config.options.find(function (o) { return o.id === sel.optionId; });
        if (!week || !opt) return;
        var base = isMember ? opt.price.member : opt.price.nonMember;
        sub += base;
        lines.push({ camperIndex: ci, camper: name, weekId: week.id, week: week.label,
          optionId: opt.id, option: opt.label, base: base });
      });
      if (!sub) return;
      var codeAmt = codeObj ? round(sub * codeObj.percent / 100) : 0;
      var sibAmt = ci > 0 ? Math.min(sibling, sub) : 0;
      if (codeAmt || sibAmt) {
        if (codeAmt >= sibAmt) discounts.push({ camperIndex: ci, camper: name, label: codeObj.label + ' (' + codeObj.percent + '%)', amount: codeAmt });
        else discounts.push({ camperIndex: ci, camper: name, label: 'Sibling discount', amount: sibAmt });
      }
    });
    var subtotal = lines.reduce(function (s, l) { return s + l.base; }, 0);
    var discountTotal = round(discounts.reduce(function (s, d) { return s + d.amount; }, 0));
    return { lines: lines, discounts: discounts, subtotal: subtotal, discountTotal: discountTotal,
      total: round(subtotal - discountTotal), codeValid: !code || !!codeObj, code: codeObj ? codeObj.code : '' };
  }
  if (typeof module !== 'undefined') module.exports = { priceRegistration: priceRegistration };
  else root.priceRegistration = priceRegistration;
})(this);
