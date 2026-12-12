// Shared bits for the caseysaces.com pages: header, helpers, signature pad, waiver block.
(function () {
  var S = window.SITE = {};
  S.el = function (id) { return document.getElementById(id); };
  S.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  S.money = function (n) { n = Number(n); return '$' + (n % 1 ? n.toFixed(2) : n.toFixed(0)); };
  S.DAYS = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
  S.dayList = function (days) {
    var n = days.map(function (d) { return S.DAYS[d] || d; });
    return n.length < 3 ? n.join(' & ') : n.slice(0, -1).join(', ') + ' & ' + n[n.length - 1];
  };
  S.longDate = function (ymd) { return new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); };
  S.post = function (url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, body: j }; }); });
  };
  S.getJSON = function (url) { return fetch(url).then(function (r) { return r.json(); }); };

  var COURT = '<svg class="court" viewBox="0 0 520 330" role="img" aria-label="Tennis court with a rolling ball"><defs>' +
    '<radialGradient id="ballGrad" cx=".35" cy=".32" r=".75"><stop offset="0" stop-color="#f3fb9a"/><stop offset=".55" stop-color="#d7ea3a"/><stop offset="1" stop-color="#a9bd1c"/></radialGradient>' +
    '<linearGradient id="courtGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a7fc0"/><stop offset="1" stop-color="#2a68a6"/></linearGradient></defs>' +
    '<polygon points="70,300 450,300 380,60 140,60" fill="#1f6e48"/><polygon points="100,290 420,290 360,72 160,72" fill="url(#courtGrad)"/>' +
    '<g fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"><polygon points="100,290 420,290 360,72 160,72"/>' +
    '<line x1="140" y1="290" x2="183" y2="72"/><line x1="380" y1="290" x2="337" y2="72"/><line x1="125" y1="222" x2="395" y2="222"/><line x1="178" y1="128" x2="342" y2="128"/><line x1="260" y1="222" x2="260" y2="128"/></g>' +
    '<g><rect x="112" y="152" width="296" height="30" fill="#14241b" opacity=".18" transform="translate(6 10)"/><g stroke="#e9eef0" stroke-width="1" opacity=".55">' +
    '<line x1="112" y1="160" x2="408" y2="160"/><line x1="112" y1="168" x2="408" y2="168"/><line x1="112" y1="176" x2="408" y2="176"/></g>' +
    '<rect x="112" y="150" width="296" height="6" fill="#fff"/><rect x="106" y="146" width="7" height="40" rx="2" fill="#d9dee0"/><rect x="407" y="146" width="7" height="40" rx="2" fill="#d9dee0"/></g>' +
    '<g class="roll"><ellipse cx="260" cy="272" rx="19" ry="5" fill="#14241b" opacity=".28"/><g class="spin"><g transform="translate(260 248) scale(.7) translate(-330 -222)">' +
    '<circle cx="330" cy="222" r="34" fill="url(#ballGrad)"/><path d="M301 206c18 4 30 18 30 40M359 238c-18-4-30-18-30-40" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".9"/></g></g></g></svg>';

  // opts: {title, small, lead, facts:[html], cta:[html], slim, current}
  S.header = function (site, opts) {
    var home = location.pathname === '/' ? '/' : '/home';
    var links = [['Lessons', home + '#lessons', 'lessons'], ['One-day camps', home + '#camps', 'camps']];
    if (site.summerCamp && site.summerCamp.show) links.push(['Summer camp', site.summerCamp.link, 'summer']);
    links.push(['About Casey', home + '#about', 'about']);
    var nav = '<nav class="bar-nav"><a class="brand" href="' + home + '">' + S.esc(site.shortName) + '<i></i></a>' +
      links.map(function (l) { return '<a href="' + l[1] + '"' + (opts.current === l[2] ? ' aria-current="page"' : '') + '>' + l[0] + '</a>'; }).join('') +
      '<a class="cta" href="/lessons/signup">Sign up</a></nav>';
    var h = document.createElement('header');
    h.className = 'top' + (opts.slim ? ' slim' : '');
    h.innerHTML = nav + '<div class="wrap"><div><h1>' + S.esc(opts.title) + (opts.small ? '<small>' + S.esc(opts.small) + '</small>' : '') + '</h1>' +
      (opts.lead ? '<p class="lead">' + S.esc(opts.lead) + '</p>' : '') +
      (opts.facts && opts.facts.length ? '<div class="facts">' + opts.facts.map(function (f) { return '<span>' + f + '</span>'; }).join('') + '</div>' : '') +
      (opts.cta && opts.cta.length ? '<div class="hero-cta">' + opts.cta.join('') + '</div>' : '') +
      '</div>' + (opts.slim ? '' : COURT) + '</div>';
    document.body.insertBefore(h, document.body.firstChild);
    if (site.testMode) { var t = document.createElement('div'); t.style.cssText = 'background:#d7ea3a;color:#14241b;text-align:center;font-size:14px;font-weight:600;padding:6px 16px'; t.textContent = 'Test mode: sign-ups here are practice only. No real card is charged.'; document.body.insertBefore(t, h); }
    document.title = (opts.pageTitle ? opts.pageTitle + ' · ' : '') + site.businessName;
  };
  S.footer = function (site) {
    var f = document.createElement('footer'); f.className = 'foot';
    f.innerHTML = S.esc(site.businessName) + ' · ' + S.esc(site.locationName) + ', ' + S.esc(site.location) +
      ' · <a href="tel:' + S.esc(site.contactPhone.replace(/\D/g, '')) + '">' + S.esc(site.contactPhone) + '</a> · <a href="mailto:' + S.esc(site.contactEmail) + '">' + S.esc(site.contactEmail) + '</a>';
    document.body.appendChild(f);
  };

  // Waivers + signature block. Returns {read()} which gives the fields for the server.
  S.waiverBlock = function (box, site) {
    box.innerHTML =
      '<h2>Photo / video release</h2><div class="waiver">' + S.esc(site.photoReleaseText) + '</div>' +
      '<div class="toggle" style="margin-bottom:18px"><label><input type="radio" name="photo" value="yes"> Yes, I grant permission</label><label><input type="radio" name="photo" value="no"> No, I do not grant permission</label></div>' +
      '<h2>Participation waiver, release of liability &amp; medical authorization</h2><div class="waiver">' + S.esc(site.waiverText) + '</div>' +
      '<label class="check"><input type="checkbox" id="waiverOk"> <span>I have read and agree to the waiver above.</span></label>' +
      '<h3 style="margin-top:16px">Sign here <span style="color:var(--danger)">*</span></h3><p class="sub" style="margin-bottom:8px">Use your finger or mouse.</p>' +
      '<div class="sigpad"><div class="line"></div><span class="hint" id="sigHint">Sign above the line</span><canvas id="sigCanvas" aria-label="Signature pad"></canvas></div>' +
      '<div class="sig-actions"><span>Date: ' + new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + '</span><button type="button" id="sigClear">Clear</button></div>' +
      '<div style="max-width:380px"><label class="req" for="sigName">Type your full legal name</label><input id="sigName" type="text" autocomplete="name"></div>' +
      '<p class="sub" style="margin-top:10px">' + S.esc(site.esignText) + '</p>';
    var cv = S.el('sigCanvas'), ctx = cv.getContext('2d'), drawn = false, down = false, last = null;
    function size() { var r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1; cv.width = r.width * d; cv.height = r.height * d; ctx.setTransform(d, 0, 0, d, 0, 0);
      ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = getComputedStyle(document.body).color; drawn = false; S.el('sigHint').hidden = false; }
    function pt(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    cv.addEventListener('pointerdown', function (e) { down = true; last = pt(e); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', function (e) { if (!down) return; var p = pt(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; if (!drawn) { drawn = true; S.el('sigHint').hidden = true; } });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { cv.addEventListener(n, function () { down = false; }); });
    S.el('sigClear').onclick = size;
    new ResizeObserver(function () { if (!drawn) size(); }).observe(cv);
    return {
      read: function () {
        var ph = box.querySelector('input[name=photo]:checked');
        return { photoRelease: ph ? ph.value : '', waiverAccepted: S.el('waiverOk').checked, signature: S.el('sigName').value, signatureImage: drawn ? cv.toDataURL('image/png') : '' };
      }
    };
  };

  // Phone boxes format as (xxx) xxx-xxxx while typing; the address box gets the address finder when a Maps key is set.
  function fmt(inp) {
    var pos = inp.selectionStart, before = inp.value.slice(0, pos).replace(/\D/g, '').length;
    var d = inp.value.replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); d = d.slice(0, 10);
    var v = d.length > 6 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : d.length > 3 ? '(' + d.slice(0, 3) + ') ' + d.slice(3) : d.length ? '(' + d : '';
    inp.value = v;
    var n = 0, i = 0; while (i < v.length && n < before) { if (/\d/.test(v[i])) n++; i++; }
    if (document.activeElement === inp) inp.setSelectionRange(i, i);
  }
  S.formFields = function (root, site) {
    [].forEach.call(root.querySelectorAll('input[type=tel]'), function (inp) {
      inp.placeholder = '(770) 555-1234'; inp.inputMode = 'tel';
      inp.addEventListener('input', function () { fmt(inp); });
    });
    var a = root.querySelector('#pAddress');
    if (a && site.mapsKey && window.setupAddressFinder) window.setupAddressFinder(a, site.mapsKey);
  };

  S.showErrors = function (box, list) {
    box.style.display = 'block';
    box.innerHTML = '<strong>Please fix:</strong><ul>' + list.map(function (x) { return '<li>' + S.esc(x) + '</li>'; }).join('') + '</ul>';
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
})();
