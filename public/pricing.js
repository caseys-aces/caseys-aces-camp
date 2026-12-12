// Shared price math, used by the sign-up page and by the server (so families
// see exactly what they will be charged).
//
// Rules (copied from how RegFox was set up in 2026):
//  - Each week is priced by option (4-day / 5-day) and HOA membership.
//  - Siblings: every camper after the first gets the sibling discount off each week.
//  - Discount codes (e.g. returning camper 10%) apply per camper.
//  - Only ONE discount per camper: whichever saves the family more.
(function (root) {
  function findCode(config, code) {
    if (!code) return null;
    var c = String(code).trim().toUpperCase();
    return (config.discountCodes || []).find(function (d) { return d.code.toUpperCase() === c; }) || null;
  }
  // A week may limit its day options (e.g. a 4-day-only holiday week).
  function weekOptions(config, week) {
    if (!week || !Array.isArray(week.options) || !week.options.length) return config.options;
    return config.options.filter(function (o) { return week.options.indexOf(o.id) >= 0; });
  }
  function round(n) { return Math.round(n * 100) / 100; }

  function priceRegistration(config, isMember, campers, code) {
    var lines = [], discounts = [];
    var codeObj = findCode(config, code);
    var sibling = (config.siblingDiscount || 0);
    campers.forEach(function (c, ci) {
      var name = ((c.firstName || '') + ' ' + (c.lastName || '')).trim() || 'Camper ' + (ci + 1);
      var sub = 0, nWeeks = 0;
      (c.weeks || []).forEach(function (sel) {
        var week = config.weeks.find(function (w) { return w.id === sel.weekId; });
        var opt = weekOptions(config, week).find(function (o) { return o.id === sel.optionId; });
        if (!week || !opt) return;
        var base = isMember ? opt.price.member : opt.price.nonMember;
        sub += base; nWeeks++;
        lines.push({ camperIndex: ci, camper: name, weekId: week.id, week: week.fullLabel || week.label,
          optionId: opt.id, option: opt.label, base: base });
      });
      if (!sub) return;
      var codeAmt = codeObj ? round(sub * codeObj.percent / 100) : 0;
      var sibAmt = ci > 0 ? Math.min(sibling * nWeeks, sub) : 0;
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

  // ----- camp sites and ages -----
  // Each site has its own age range; each week belongs to one site.
  // A camper's age is counted on the first day of the first week of camp.
  function ageOn(dob, on) {
    var b = String(dob).split('-').map(Number), d = String(on).split('-').map(Number);
    if (b.length !== 3 || d.length !== 3 || b.some(isNaN) || d.some(isNaN)) return NaN;
    var a = d[0] - b[0];
    if (d[1] < b[1] || (d[1] === b[1] && d[2] < b[2])) a--;
    return a;
  }
  function prepareConfig(config) {
    var sites = (config.sites && config.sites.length) ? config.sites
      : [{ id: 'main', name: '', ageMin: config.ageMin, ageMax: config.ageMax }];
    config.sites = sites;
    var multi = sites.length > 1;
    config.weeks.forEach(function (w) {
      var site = sites.find(function (x) { return x.id === w.site; }) || sites[0];
      w.site = site.id;
      w.siteName = site.name;
      w.fullLabel = multi ? site.name + ' · ' + w.label : w.label;
    });
    config.ageAsOf = config.weeks.map(function (w) { return w.start; }).sort()[0];
    config.ageMin = Math.min.apply(null, sites.map(function (x) { return x.ageMin; }));
    config.ageMax = Math.max.apply(null, sites.map(function (x) { return x.ageMax; }));
    return config;
  }
  function eligibleSites(config, dob) {
    var age = ageOn(dob, config.ageAsOf);
    if (isNaN(age)) return [];
    return config.sites.filter(function (x) { return age >= x.ageMin && age <= x.ageMax; });
  }

  var api = { priceRegistration: priceRegistration, prepareConfig: prepareConfig, eligibleSites: eligibleSites, ageOn: ageOn, weekOptions: weekOptions };
  if (typeof module !== 'undefined') module.exports = api;
  else Object.keys(api).forEach(function (k) { root[k] = api[k]; });
})(this);
