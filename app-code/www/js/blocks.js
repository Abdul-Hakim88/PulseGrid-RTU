'use strict';
/* ================= Block logic (additive) =================
   A Scratch / Factory I/O style builder that lives in the app.

   - Rules are built from blocks: a WHEN part (conditions on a reading,
     comparisons, AND/OR, a time window) and a THEN part (relay actions).
   - Rules are stored as JSON in localStorage ('rtu_rules') and can be
     exported to a file or pasted back in.
   - The engine evaluates every rule on every telemetry frame that arrives
     and fires a rule once on the false -> true edge (no spamming the ESP32).
   - The logic runs in the phone. If the phone disconnects, closes the app or
     leaves the Wi-Fi, rules stop firing and the relays keep their last state.
   - Nothing here touches the offline assistant, the protection engine or the
     measurement screens; it only calls the existing setRelay()/relay state.
*/
(function () {

  var STORE = 'rtu_rules';
  var SRC = {
    v: { label: 'Voltage', unit: 'V', field: 'v' },
    i: { label: 'Current', unit: 'mA', field: 'iMa' },
    p: { label: 'Power', unit: '', field: 'p' },
    f: { label: 'Frequency', unit: 'Hz', field: 'f' },
    t: { label: 'Temperature', unit: '\u00B0C', field: 'tC' },
    /* ADDED: power factor, measured on the Arduino (0..1). readValue()
       returns null when the field is undefined (old firmware, DC mode),
       which makes the comparison false, so a rule never fires on a
       missing PF. */
    q: { label: 'Power factor', unit: '', field: 'pf' },
    /* ADDED: vibration level = piezo burst peak-to-peak (counts). 0-4 idle,
       ~10-130 running, >= 150 spike event. Same null-on-missing safety. */
    z: { label: 'Vibration level', unit: 'cts', field: 'pzPtp' }
  };
  var OPS = ['>', '<', '>=', '<=', '='];
  var ACTS = { on: 'Relay ON', off: 'Relay OFF', toggle: 'Toggle', pulse: 'Pulse' };

  var DB = { enabled: true, rules: [] };
  var selRule = null;      // rule id that palette taps append to
  var ACTOR = { 1: null, 2: null };   // who last moved each relay: {who, at}
  var byRule = null;       // name of the rule currently acting (set around setRelay)
  var lastRender = 0;

  function $(id) { return document.getElementById(id); }
  function now() { return Date.now(); }
  function hhmmss(t) {
    var d = new Date(t);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /* ---------- storage ---------- */
  function load() {
    try {
      var j = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (j && Array.isArray(j.rules)) {
        DB.enabled = j.enabled !== false;
        DB.rules = j.rules.map(function (r, i) {
          return {
            id: r.id || ('r' + (i + 1)), name: r.name || ('Rule ' + (i + 1)),
            on: r.on !== false, match: r.match === 'any' ? 'any' : 'all',
            conds: Array.isArray(r.conds) ? r.conds : [],
            time: r.time || { on: false, from: '08:00', to: '18:00' },
            acts: Array.isArray(r.acts) ? r.acts : [],
            hits: +r.hits || 0, lastAt: +r.lastAt || 0
          };
        });
      }
    } catch (e) {}
  }
  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        enabled: DB.enabled,
        rules: DB.rules.map(function (r) {
          return {
            id: r.id, name: r.name, on: r.on, match: r.match, conds: r.conds,
            time: r.time, acts: r.acts, hits: r.hits, lastAt: r.lastAt
          };
        })
      }));
    } catch (e) { toast('Could not save the rules', true); }
  }

  /* ---------- helpers over rules ---------- */
  function newId() { return 'r' + (now() % 100000); }
  function ruleById(id) {
    for (var i = 0; i < DB.rules.length; i++) if (DB.rules[i].id === id) return DB.rules[i];
    return null;
  }
  function addRule() {
    var n = DB.rules.length + 1;
    var r = {
      id: newId(), name: 'Rule ' + n, on: true, match: 'all',
      conds: [], time: { on: false, from: '08:00', to: '18:00' },
      acts: [], hits: 0, lastAt: 0
    };
    DB.rules.push(r); selRule = r.id; save(); render();
    return r;
  }
  function summary() {
    if (!DB.rules.length) return 'no block rules';
    var on = DB.rules.filter(function (r) { return r.on; }).length;
    return on + ' of ' + DB.rules.length + ' rules active' + (DB.enabled ? '' : ' (master switch off)');
  }

  /* ---------- evaluation ---------- */
  function readValue(src, r) {
    var s = SRC[src]; if (!s || !r) return null;
    var v = r[s.field];
    return (typeof v === 'number' && isFinite(v)) ? v : null;
  }
  function cmp(a, op, b) {
    if (a === null) return false;
    if (op === '>') return a > b;
    if (op === '<') return a < b;
    if (op === '>=') return a >= b;
    if (op === '<=') return a <= b;
    return Math.abs(a - b) < 1e-9;
  }
  function inWindow(t, w) {
    if (!w || !w.on) return true;
    function m(s) { var p = String(s || '0:0').split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
    var cur = t.getHours() * 60 + t.getMinutes(), a = m(w.from), b = m(w.to);
    if (a === b) return true;
    return a < b ? (cur >= a && cur <= b) : (cur >= a || cur <= b);   // wraps midnight
  }
  function evalRule(rule, r, t) {
    if (!inWindow(t, rule.time)) return false;
    if (!rule.conds.length) return false;         // a rule with no condition never fires
    var res = rule.conds.map(function (c) {
      var v = readValue(c.src, r);
      return cmp(v, c.op, +c.val);
    });
    return rule.match === 'any' ? res.some(Boolean) : res.every(Boolean);
  }

  /* ---------- acting on relays ---------- */
  function doAction(a, ruleName) {
    var ch = a.ch === 2 ? 2 : 1;
    byRule = ruleName;
    try {
      if (a.t === 'on') setRelay(ch, 1);
      else if (a.t === 'off') setRelay(ch, 0);
      else if (a.t === 'toggle') setRelay(ch, relay[ch].req ? 0 : 1);
      else if (a.t === 'pulse') {
        setRelay(ch, 1);
        setTimeout(function () { byRule = ruleName + ' (pulse end)'; setRelay(ch, 0); byRule = null; }, Math.max(50, +a.ms || 500));
      }
    } finally {
      if (a.t !== 'pulse') byRule = null;
    }
  }

  // Called from setRelay() in app.js so the screen can say who acted last.
  function noteRelayCall(ch, st) {
    var who;
    if (byRule) who = 'rule "' + byRule + '"';
    else if (window.GUARD && GUARD.low) who = 'protection';
    else who = 'you (manual)';
    ACTOR[ch] = { who: who, at: now(), state: st };
    scheduleRender();
  }

  function fire(rule) {
    rule.hits++; rule.lastAt = now();
    rule.acts.forEach(function (a) { doAction(a, rule.name); });
    save();
    if ($('page-logic') && $('page-logic').classList.contains('active')) render();
  }

  /* ---------- frame hook ---------- */
  function onFrame(r) {
    if (!DB.enabled || !DB.rules.length) return;
    var t = new Date();
    DB.rules.forEach(function (rule) {
      if (!rule.on) { rule.firing = false; rule.cnt = 0; return; }
      var truth = evalRule(rule, r, t);
      if (!truth) { rule.cnt = 0; rule.firing = false; return; }
      rule.cnt = (rule.cnt || 0) + 1;
      var need = 1;
      rule.conds.forEach(function (c) { var n = +c.n || 1; if (n > need) need = n; });
      if (!rule.firing && rule.cnt >= need) { rule.firing = true; fire(rule); }
    });
    scheduleRender();
  }

  var renderTimer = null;
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(function () {
      renderTimer = null;
      if ($('page-logic') && $('page-logic').classList.contains('active')) render();
    }, 400);
  }

  /* ---------- rendering ---------- */
  function condText(c) {
    var s = SRC[c.src] || SRC.v;
    return s.label + ' ' + c.op + ' ' + c.val + (s.unit ? ' ' + s.unit : '') +
      ((+c.n || 1) > 1 ? ' for ' + (+c.n) + ' readings' : '');
  }
  function actText(a) {
    var t = ACTS[a.t] || a.t;
    if (a.t === 'pulse') return t + ' CH' + a.ch + ' for ' + (a.ms || 500) + ' ms';
    return t + ' CH' + a.ch;
  }

  function blockEl(kind, label, ruleId, index) {
    var d = document.createElement('div');
    d.className = 'bl-block bl-' + kind;
    d.dataset.rule = ruleId; d.dataset.kind = kind; d.dataset.index = index;
    d.innerHTML = '<span class="bl-btxt"></span><b class="bl-x">&times;</b>';
    d.querySelector('.bl-btxt').textContent = label;
    d.querySelector('.bl-x').onclick = function (ev) { ev.stopPropagation(); removeBlock(ruleId, kind, index); };
    d.onclick = function () { editBlock(ruleId, kind, index); };
    attachDrag(d, { type: 'move', ruleId: ruleId, kind: kind, index: index });
    return d;
  }

  function render() {
    var host = $('blRules'); if (!host) return;
    var en = $('blEnabled'); if (en) en.checked = DB.enabled;
    host.innerHTML = '';
    if (!DB.rules.length) {
      host.innerHTML = '<div class="empty">No rules yet. Tap "+ New rule", then tap the blocks you want.<br>' +
        '\u0645\u0641\u064a\u0634 \u0642\u0648\u0627\u0639\u062f. \u0627\u0636\u063a\u0637 "+ New rule" \u062b\u0645 \u0627\u062e\u062a\u0627\u0631 \u0627\u0644\u0628\u0644\u0648\u0643\u0627\u062a.</div>';
      renderWho();
      return;
    }
    DB.rules.forEach(function (rule) {
      var card = document.createElement('div');
      card.className = 'bl-rule' + (rule.id === selRule ? ' sel' : '') + (rule.on ? '' : ' off');
      card.dataset.rule = rule.id;

      var head = document.createElement('div');
      head.className = 'bl-rhead';
      head.innerHTML =
        '<input class="bl-name" value="" maxlength="28">' +
        '<label class="tgl"><input type="checkbox" class="bl-on"><span>On</span></label>' +
        '<button class="bl-del" type="button">Delete</button>';
      var nameIn = head.querySelector('.bl-name');
      nameIn.value = rule.name;
      nameIn.onchange = function () { rule.name = this.value.trim() || rule.name; save(); };
      var onIn = head.querySelector('.bl-on');
      onIn.checked = rule.on;
      onIn.onchange = function () { rule.on = this.checked; save(); render(); };
      head.querySelector('.bl-del').onclick = function () {
        DB.rules = DB.rules.filter(function (x) { return x.id !== rule.id; });
        if (selRule === rule.id) selRule = DB.rules.length ? DB.rules[0].id : null;
        save(); render();
      };
      card.appendChild(head);

      var when = document.createElement('div');
      when.className = 'bl-zone';
      when.dataset.zone = 'when'; when.dataset.rule = rule.id;
      when.innerHTML = '<div class="bl-zlab">WHEN <span class="bl-match"></span></div>';
      var mSel = document.createElement('select');
      mSel.className = 'bl-matchsel';
      mSel.innerHTML = '<option value="all">all of</option><option value="any">any of</option>';
      mSel.value = rule.match;
      mSel.onchange = function () { rule.match = this.value; save(); };
      when.querySelector('.bl-match').appendChild(mSel);
      rule.conds.forEach(function (c, i) { when.appendChild(blockEl('cond', condText(c), rule.id, i)); });
      if (!rule.conds.length) when.insertAdjacentHTML('beforeend', '<div class="bl-hint">tap a condition block above</div>');
      card.appendChild(when);

      var timeRow = document.createElement('div');
      timeRow.className = 'bl-time';
      timeRow.innerHTML = '<label class="tgl"><input type="checkbox" class="bl-ton"><span>Only between</span></label>' +
        '<span class="bl-timeopts"></span>';
      var ton = timeRow.querySelector('.bl-ton');
      var opts = timeRow.querySelector('.bl-timeopts');
      ton.checked = !!rule.time.on;
      function drawTimes() {
        opts.innerHTML = rule.time.on
          ? '<input class="bl-from" type="time" value="' + rule.time.from + '">' +
            '<span class="tiny">and</span>' +
            '<input class="bl-to" type="time" value="' + rule.time.to + '">'
          : '<span class="tiny">always active</span>';
        var f = opts.querySelector('.bl-from'), t2 = opts.querySelector('.bl-to');
        if (f) f.onchange = function () { rule.time.from = this.value; save(); };
        if (t2) t2.onchange = function () { rule.time.to = this.value; save(); };
      }
      drawTimes();
      ton.onchange = function () { rule.time.on = this.checked; save(); drawTimes(); };
      card.appendChild(timeRow);

      var then = document.createElement('div');
      then.className = 'bl-zone';
      then.dataset.zone = 'then'; then.dataset.rule = rule.id;
      then.innerHTML = '<div class="bl-zlab">THEN</div>';
      rule.acts.forEach(function (a, i) { then.appendChild(blockEl('act', actText(a), rule.id, i)); });
      if (!rule.acts.length) then.insertAdjacentHTML('beforeend', '<div class="bl-hint">tap an action block above</div>');
      card.appendChild(then);

      var foot = document.createElement('div');
      foot.className = 'bl-foot';
      foot.textContent = 'fired ' + rule.hits + ' time' + (rule.hits === 1 ? '' : 's') +
        (rule.lastAt ? ', last ' + hhmmss(rule.lastAt) : '') +
        (rule.firing ? ' \u00B7 active now' : '');
      card.appendChild(foot);

      card.onclick = function (ev) {
        if (ev.target.closest('.bl-block') || ev.target.closest('input') || ev.target.closest('button') ||
            ev.target.closest('select')) return;
        selRule = rule.id; render();
      };
      host.appendChild(card);
    });
    renderWho();
  }

  function renderWho() {
    var box = $('blWho'); if (!box) return;
    var out = [];
    [1, 2].forEach(function (ch) {
      var st = (window.relay && relay[ch].conf) ? 'ON' : 'OFF';
      var a = ACTOR[ch];
      out.push('<div class="bl-who"><b>CH' + ch + '</b> ' + st + ' \u2014 last: ' +
        (a ? a.who + ' at ' + hhmmss(a.at) : 'nothing yet') + '</div>');
    });
    if (window.GUARD && GUARD.low) out.push('<div class="bl-who bad">Protection is latched: relay ' + GUARD.relayCh +
      ' stays OFF until you reset it in the AI Agent chat.</div>');
    box.innerHTML = out.join('');
  }

  /* ---------- editing ---------- */
  function addBlock(kind, ruleId, payload) {
    var rule = ruleById(ruleId) || DB.rules[DB.rules.length - 1] || addRule();
    if (kind === 'cond') rule.conds.push(payload);
    else rule.acts.push(payload);
    selRule = rule.id; save(); render();
  }
  function removeBlock(ruleId, kind, index) {
    var rule = ruleById(ruleId); if (!rule) return;
    if (kind === 'cond') rule.conds.splice(index, 1); else rule.acts.splice(index, 1);
    save(); render();
  }
  function editBlock(ruleId, kind, index) {
    var rule = ruleById(ruleId); if (!rule) return;
    var b = (kind === 'cond' ? rule.conds : rule.acts)[index];
    if (!b) return;
    var sheet = $('sheet');
    if (kind === 'cond') {
      sheet.innerHTML = '<h3>Condition</h3>' +
        '<label>Reading</label><select id="ebSrc">' +
        Object.keys(SRC).map(function (k) {
          return '<option value="' + k + '">' + SRC[k].label + (SRC[k].unit ? ' (' + SRC[k].unit + ')' : '') + '</option>';
        }).join('') + '</select>' +
        '<label>Compare</label><select id="ebOp">' + OPS.map(function (o) { return '<option>' + o + '</option>'; }).join('') + '</select>' +
        '<label>Value</label><input type="text" id="ebVal" inputmode="decimal" value="' + b.val + '">' +
        '<label>For how many readings in a row (1 = immediately)</label><input type="text" id="ebN" inputmode="numeric" value="' + (b.n || 1) + '">' +
        '<div class="row"><button class="btn danger" id="ebDel">Delete</button><button class="btn primary" id="ebOk">Save</button></div>';
    } else {
      sheet.innerHTML = '<h3>Action</h3>' +
        '<label>Do</label><select id="ebType">' + Object.keys(ACTS).map(function (k) {
          return '<option value="' + k + '">' + ACTS[k] + '</option>';
        }).join('') + '</select>' +
        '<label>Relay</label><select id="ebCh"><option value="1">CH1</option><option value="2">CH2</option></select>' +
        '<label>Pulse length (ms) \u2014 used by Pulse only</label><input type="text" id="ebMs" inputmode="numeric" value="' + (b.ms || 500) + '">' +
        '<div class="row"><button class="btn danger" id="ebDel">Delete</button><button class="btn primary" id="ebOk">Save</button></div>';
      $('ebType').value = b.t; $('ebCh').value = String(b.ch || 1);
    }
    $('modal').classList.remove('hidden');
    if (kind === 'cond') { $('ebSrc').value = b.src; $('ebOp').value = b.op; }
    $('ebDel').onclick = function () { $('modal').classList.add('hidden'); removeBlock(ruleId, kind, index); };
    $('ebOk').onclick = function () {
      if (kind === 'cond') {
        var v = parseFloat(String($('ebVal').value).replace(',', '.'));
        if (!isFinite(v)) { toast('Enter a number', true); return; }
        b.src = $('ebSrc').value; b.op = $('ebOp').value; b.val = v;
        b.n = Math.max(1, parseInt($('ebN').value, 10) || 1);
      } else {
        b.t = $('ebType').value; b.ch = Number($('ebCh').value) || 1;
        b.ms = Math.max(50, parseInt($('ebMs').value, 10) || 500);
      }
      $('modal').classList.add('hidden'); save(); render();
    };
  }

  /* ---------- drag & drop (pointer events, works on touch) ---------- */
  var ghost = null, dragData = null;

  function attachDrag(el, data) {
    el.addEventListener('pointerdown', function (ev) {
      if (ev.target.classList && ev.target.classList.contains('bl-x')) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      dragData = data;
      var startX = ev.clientX, startY = ev.clientY, moved = false;
      var label = el.dataset.pal ? el.dataset.pal : (el.querySelector('.bl-btxt') ? el.querySelector('.bl-btxt').textContent : '');

      function onMove(e) {
        if (!moved && Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY) < 8) return;
        if (!moved) {
          moved = true;
          ghost = document.createElement('div');
          ghost.className = 'bl-ghost';
          ghost.textContent = label;
          document.body.appendChild(ghost);
          el.classList.add('bl-dragging');
        }
        ghost.style.left = (e.clientX - 40) + 'px';
        ghost.style.top = (e.clientY - 20) + 'px';
        var zone = zoneAt(e.clientX, e.clientY);
        document.querySelectorAll('.bl-zone').forEach(function (z) { z.classList.toggle('over', z === zone); });
        // keep long rule lists usable on a phone: auto-scroll near the edges
        var pg = $('page-logic');
        if (pg) {
          if (e.clientY < 140) pg.scrollTop -= 14;
          else if (e.clientY > window.innerHeight - 170) pg.scrollTop += 14;
        }
        e.preventDefault();
      }
      function onUp(e) {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        document.removeEventListener('pointercancel', onUp);
        el.classList.remove('bl-dragging');
        document.querySelectorAll('.bl-zone').forEach(function (z) { z.classList.remove('over'); });
        if (ghost) { ghost.remove(); ghost = null; }
        if (!moved) { dragData = null; return; }   // a tap, handled by the element's own click
        var zone = zoneAt(e.clientX, e.clientY);
        dropInto(zone, dragData);
        dragData = null;
      }
      document.addEventListener('pointermove', onMove, { passive: false });
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp);
    });
  }

  function zoneAt(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el) return null;
    var z = el.closest ? el.closest('.bl-zone') : null;
    return z || null;
  }

  function dropInto(zone, data) {
    if (!zone) return;
    var ruleId = zone.dataset.rule, want = zone.dataset.zone;
    if (data.type === 'new') {
      if (data.kind === 'cond' && want !== 'when') return toast('Conditions go in WHEN', true);
      if (data.kind === 'act' && want !== 'then') return toast('Actions go in THEN', true);
      addBlock(data.kind, ruleId, data.payload);
    } else if (data.type === 'move') {
      if (data.kind === 'cond' && want !== 'when') return toast('Conditions go in WHEN', true);
      if (data.kind === 'act' && want !== 'then') return toast('Actions go in THEN', true);
      var rule = ruleById(data.ruleId); if (!rule) return;
      var arr = data.kind === 'cond' ? rule.conds : rule.acts;
      var moved = arr.splice(data.index, 1)[0];
      var target = ruleById(ruleId); if (!target) return;
      (data.kind === 'cond' ? target.conds : target.acts).push(moved);
      save(); render();
    }
  }

  /* ---------- palette ---------- */
  function palette() {
    var host = $('blPalette'); if (!host) return;
    var items = [
      { kind: 'cond', pal: 'Voltage (V)', payload: { src: 'v', op: '>', val: 240, n: 1 } },
      { kind: 'cond', pal: 'Current (mA)', payload: { src: 'i', op: '>', val: 2000, n: 1 } },
      { kind: 'cond', pal: 'Power', payload: { src: 'p', op: '>', val: 500, n: 1 } },
      { kind: 'cond', pal: 'Frequency (Hz)', payload: { src: 'f', op: '<', val: 49, n: 1 } },
      { kind: 'cond', pal: 'Temperature', payload: { src: 't', op: '>', val: 45, n: 1 } },
      { kind: 'cond', pal: 'Power factor', payload: { src: 'q', op: '<', val: 0.85, n: 1 } },
      { kind: 'cond', pal: 'Vibration level', payload: { src: 'z', op: '>', val: 150, n: 1 } },
      { kind: 'act', pal: 'Relay ON', payload: { t: 'on', ch: 1 } },
      { kind: 'act', pal: 'Relay OFF', payload: { t: 'off', ch: 1 } },
      { kind: 'act', pal: 'Toggle', payload: { t: 'toggle', ch: 2 } },
      { kind: 'act', pal: 'Pulse', payload: { t: 'pulse', ch: 2, ms: 500 } }
    ];
    host.innerHTML = '<div class="bl-palgroup"><div class="bl-pallab">CONDITION</div><div class="bl-palrow" id="blPalCond"></div></div>' +
                     '<div class="bl-palgroup"><div class="bl-pallab">ACTION</div><div class="bl-palrow" id="blPalAct"></div></div>';
    function chip(parent, it) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'bl-chip ' + (it.kind === 'cond' ? 'bl-c-cond' : 'bl-c-act');
      b.textContent = it.pal; b.dataset.pal = it.pal;
      b.onclick = function () {
        var rid = selRule || (DB.rules.length ? DB.rules[DB.rules.length - 1].id : addRule().id);
        addBlock(it.kind, rid, JSON.parse(JSON.stringify(it.payload)));
      };
      attachDrag(b, { type: 'new', kind: it.kind, payload: it.payload });
      parent.appendChild(b);
    }
    items.filter(function (i) { return i.kind === 'cond'; }).forEach(function (i) { chip($('blPalCond'), i); });
    items.filter(function (i) { return i.kind === 'act'; }).forEach(function (i) { chip($('blPalAct'), i); });
  }

  /* ---------- JSON view / test ---------- */
  function jsonSheet() {
    var txt = JSON.stringify({ enabled: DB.enabled, rules: DB.rules.map(function (r) {
      return { id: r.id, name: r.name, on: r.on, match: r.match, conds: r.conds, time: r.time, acts: r.acts };
    }) }, null, 2);
    $('sheet').innerHTML = '<h3>Rules as JSON</h3>' +
      '<p class="tiny">This is exactly what the app stores. Edit and press Load to replace the rules.</p>' +
      '<textarea id="blJsonText" spellcheck="false"></textarea>' +
      '<div class="row"><button class="btn" id="blJsonCopy">Copy</button>' +
      '<button class="btn primary" id="blJsonSave">Save file</button></div>' +
      '<div class="row"><button class="btn" id="blJsonCancel">Cancel</button>' +
      '<button class="btn" id="blJsonLoad">Load</button></div>';
    $('blJsonText').value = txt;
    $('modal').classList.remove('hidden');
    $('blJsonCancel').onclick = function () { $('modal').classList.add('hidden'); };
    $('blJsonCopy').onclick = function () {
      var t = $('blJsonText'); t.select();
      try { document.execCommand('copy'); toast('Copied'); } catch (e) { toast('Select and copy manually', true); }
    };
    $('blJsonSave').onclick = function () {
      var name = 'rtu_logic_' + new Date().toISOString().slice(0, 10) + '.json';
      var b64 = btoa(unescape(encodeURIComponent($('blJsonText').value)));
      bridge('saveFile', [name, b64, 'application/json']).then(function (p) { toast('Saved: ' + p); })
        .catch(function () { toast('Could not save the file', true); });
    };
    $('blJsonLoad').onclick = function () {
      try {
        var j = JSON.parse($('blJsonText').value);
        if (!j || !Array.isArray(j.rules)) throw new Error('no rules array');
        localStorage.setItem(STORE, JSON.stringify(j));
        load(); $('modal').classList.add('hidden'); render(); toast('Rules loaded');
      } catch (e) { toast('Invalid JSON: ' + e.message, true); }
    };
  }

  function testNow() {
    var r = (window.state && state.reading && (state.reading.demo || (state.connected && state.reading.fresh))) ? state.reading : null;
    var t = new Date();
    var lines = DB.rules.map(function (rule) {
      var truth = r ? evalRule(rule, r, t) : false;
      return rule.name + ': ' + (!r ? 'no live reading' : truth ? 'WOULD FIRE now' : 'not now');
    });
    if (!DB.rules.length) lines.push('No rules yet.');
    $('sheet').innerHTML = '<h3>Test against the current reading</h3><p class="tiny">Nothing is switched by this test.</p>' +
      '<pre class="bl-pre"></pre><div class="row"><button class="btn primary" id="blTestOk">OK</button></div>';
    $('sheet').querySelector('.bl-pre').textContent = lines.join('\n');
    $('modal').classList.remove('hidden');
    $('blTestOk').onclick = function () { $('modal').classList.add('hidden'); };
  }

  /* ---------- enter / init ---------- */
  function onEnter() { render(); }
  function init() {
    load();
    palette();
    var en = $('blEnabled');
    if (en) {
      en.checked = DB.enabled;
      en.onchange = function () { DB.enabled = this.checked; save(); };
    }
    var nb = $('blNew'); if (nb) nb.onclick = function () { addRule(); };
    var jb = $('blJson'); if (jb) jb.onclick = jsonSheet;
    var tb = $('blTest'); if (tb) tb.onclick = testNow;
    var bb = $('blBack'); if (bb) bb.onclick = function () { showPage('dash'); };
    render();
  }

  window.RtuLogic = {
    init: init, onEnter: onEnter, onFrame: onFrame,
    noteRelayCall: noteRelayCall, summary: summary
  };
})();
