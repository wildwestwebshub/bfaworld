// BFA App forms (/app/<id>/): shows the running total, and messages after a missing answer or a cancelled payment.
// The Worker recalculates the price itself (worker/stripe.js priceLines); this is only the on-screen summary.
(function () {
  var q = new URLSearchParams(location.search), e = document.getElementById('form-error'), f = document.getElementById('form');
  if (!f) return;
  if (q.get('missing')) { e.textContent = 'Please fill in: ' + q.get('missing'); e.hidden = false; }
  if (q.get('badfile')) { e.textContent = 'This file is too big or not a photo/PDF (max 10 MB): ' + q.get('badfile'); e.hidden = false; }
  f.querySelectorAll('input[type=file]').forEach(function (i) {
    i.addEventListener('change', function () { var x = i.files[0]; i.setCustomValidity(x && x.size > 10485760 ? 'This file is bigger than 10 MB.' : ''); i.reportValidity(); });
  });
  if (q.get('payment') === 'cancelled') { e.textContent = 'Payment was cancelled, so your form was not finished. Please submit it again to pay.'; e.hidden = false; }
  // "show_if": show a question only after a certain answer. Hidden questions are switched off, so they aren't sent or required.
  var deps = f.querySelectorAll('[data-show-field]');
  function vis() {
    deps.forEach(function (el) {
      var src = f.querySelectorAll('[name="' + el.dataset.showField + '"]'), want = JSON.parse(el.dataset.showEquals), on = false;
      src.forEach(function (s) {
        var box = s.closest('.field');
        if (box && box.hidden) return;
        if ((s.type === 'radio' || s.type === 'checkbox') ? s.checked && want.indexOf(s.value) >= 0 : want.indexOf(s.value) >= 0) on = true;
      });
      el.hidden = !on;
      el.querySelectorAll('input,select,textarea').forEach(function (i) { i.disabled = !on; });
    });
  }
  if (deps.length) { f.addEventListener('change', vis); vis(); }
  var P = JSON.parse((document.getElementById('pay-data') || {}).textContent || 'null');
  function money(c) { return '$' + (c / 100).toFixed(2); }
  function calc() {
    var lines = [], sub = 0;
    function add(l, c, n) { n = n || 1; if (c > 0 && n > 0) { lines.push([l + (n > 1 ? ' × ' + n : ''), c * n]); sub += c * n; } }
    P.items.forEach(function (i) { add(i.label, i.cents, 1); });
    P.fields.forEach(function (x) {
      var els = f.querySelectorAll('[name="' + x.name + '"]:not(:disabled)');
      els.forEach(function (el) {
        if (x.type === 'checkbox' && el.checked) add(x.label, x.c);
        else if (x.type === 'quantity') add(x.label, x.c, Math.max(0, Math.floor(+el.value || 0)));
        else if (x.oc && (el.type === 'radio' || el.type === 'checkbox')) { if (el.checked && x.oc[el.value]) add(x.label + ': ' + el.value, x.oc[el.value]); }
        else if (x.oc && el.tagName === 'SELECT' && x.oc[el.value]) add(x.label + ': ' + el.value, x.oc[el.value]);
      });
    });
    var fee = sub > 0 ? Math.round(sub * (P.fee.percent || 0) / 100) + (P.fee.fixed_cents || 0) : 0;
    if (fee > 0) lines.push([P.fee.label, fee]);
    var card = sub > 0 && P.fee.card && P.fee.card.percent ? Math.round(sub * P.fee.card.percent / 100) : 0;
    if (card > 0) lines.push([P.fee.card.label || 'Convenience fee', card]);
    fee += card;
    document.getElementById('pay-lines').innerHTML = lines.map(function (l) {
      return '<tr><th>' + String(l[0]).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }) + '</th><td>' + money(l[1]) + '</td></tr>';
    }).join('');
    document.getElementById('pay-total').textContent = money(sub + fee);
  }
  if (P) { f.addEventListener('input', calc); f.addEventListener('change', calc); calc(); }
  f.addEventListener('submit', function () { var b = this.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Sending…'; });
})();
