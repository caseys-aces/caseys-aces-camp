// Address finder for the home address box, using Google Places (New).
// Turned on only when the server has GOOGLE_MAPS_BROWSER_KEY set; otherwise
// the box stays a plain text field. Results are limited to US addresses, with the Roswell/Marietta/Woodstock area first.
(function () {
  function setup(input, key) {
    if (!input || !key) return;
    window.__placesReady = function () { attach(input); };
    var s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key) +
      '&libraries=places&loading=async&callback=__placesReady';
    s.async = true;
    document.head.appendChild(s);
  }

  // Show addresses near Roswell, Marietta and Woodstock, GA first (one circle covering all three).
  var NEAR = { center: { lat: 34.026, lng: -84.477 }, radius: 40000 };

  function attach(input) {
    var places = google.maps.places, token = null, timer = null, items = [], active = -1;
    var wrap = input.parentNode; wrap.style.position = 'relative';
    var list = document.createElement('ul');
    list.className = 'addr-list'; list.setAttribute('role', 'listbox'); list.id = input.id + 'List';
    list.hidden = true; wrap.appendChild(list);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false');
    input.setAttribute('autocomplete', 'off');

    function close() { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); }
    function show() {
      if (!items.length) return close();
      list.innerHTML = '';
      items.forEach(function (s, i) {
        var li = document.createElement('li');
        li.setAttribute('role', 'option'); li.id = list.id + i;
        li.textContent = s.placePrediction.text.toString();
        if (i === active) { li.className = 'on'; input.setAttribute('aria-activedescendant', li.id); }
        li.addEventListener('mousedown', function (e) { e.preventDefault(); pick(i); });
        list.appendChild(li);
      });
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
    }
    function pick(i) {
      var p = items[i] && items[i].placePrediction; if (!p) return;
      input.value = p.text.toString(); close();
      var place = p.toPlace();
      place.fetchFields({ fields: ['formattedAddress'] }).then(function () {
        if (place.formattedAddress) input.value = place.formattedAddress.replace(/, USA$/, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }).catch(function () {});
      token = null; // a pick ends the billing session
    }
    input.addEventListener('input', function (e) {
      if (!e.isTrusted) return;
      clearTimeout(timer);
      var q = input.value.trim();
      if (q.length < 4) { items = []; return close(); }
      timer = setTimeout(function () {
        if (!token) token = new places.AutocompleteSessionToken();
        places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: q, sessionToken: token, includedRegionCodes: ['us'], locationBias: NEAR, includedPrimaryTypes: ['street_address', 'premise', 'subpremise']
        }).then(function (r) {
          if (input.value.trim() !== q) return;
          items = (r.suggestions || []).filter(function (s) { return s.placePrediction; }).slice(0, 5);
          active = -1; show();
        }).catch(function () { items = []; close(); });
      }, 250);
    });
    input.addEventListener('keydown', function (e) {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); show(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); show(); e.preventDefault(); }
      else if (e.key === 'Enter' && active >= 0) { pick(active); e.preventDefault(); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
  }

  window.setupAddressFinder = setup;
})();
