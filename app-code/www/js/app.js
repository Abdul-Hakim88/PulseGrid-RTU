'use strict';
/* ================= RTU Monitor =================
   Talks to the ESP32 over Wi-Fi (HTTP):
     GET /api/data               -> readings + mode
     GET /api/mode?set=1|2       -> choose mode (1 AC, 2 DC)
     GET /cmd?c=A|D|?            -> one-character version of the same
     GET /api/relay              -> relay states {ch1:{req,conf,ackAgeMs}, ch2:{...}}
     GET /api/relay?ch=1&set=1|0 -> drive relay channel 1 or 2 ON/OFF (active-low)
*/
var $ = function (s) { return document.querySelector(s); };
var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

var I = {"bolt": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13 2 4 14h7l-1 8 9-12h-7z\"/></svg>", "cur": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M8 12h8M13 9l3 3-3 3\"/></svg>", "plug": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5\"/></svg>", "wave": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 12c3-8 5-8 8 0s5 8 8 0 3-4 4-3\"/></svg>", "clock": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"13\" r=\"8\"/><path d=\"M12 9v4l3 2M9 2h6\"/></svg>", "chip": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"6\" y=\"6\" width=\"12\" height=\"12\" rx=\"2\"/><path d=\"M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4\"/></svg>", "trend": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 3v18h18M7 14l4-4 3 3 5-6\"/></svg>", "grid": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/><rect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1\"/></svg>", "ai": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"4\" y=\"7\" width=\"16\" height=\"12\" rx=\"3\"/><path d=\"M12 7V3M9 13h.01M15 13h.01M9 16.5h6\"/></svg>", "hist": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2\"/></svg>", "doc": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 14l2 2 4-4\"/></svg>", "trash": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3\"/></svg>", "send": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M22 2 11 13M22 2l-7 20-4-9-9-4z\"/></svg>", "vib": "<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M2 12h3l3-8 4 16 3-12 2 4h5\"/></svg>"};
var MODES = { 1: 'AC', 2: 'DC' };
var CMD = { 1: 'A', 2: 'D' };
var cfg = {
  host: localStorage.getItem('rtu_host') || '192.168.4.1',
  demo: localStorage.getItem('rtu_demo') === '1',
  log: localStorage.getItem('rtu_log') !== '0',
  /* ---- ADDED: API RTU (online assistant) ----
     The key and the model name live here, in the app's own config.
     They can be changed without editing this file by setting the
     localStorage keys 'rtu_api_key' and 'rtu_api_model'. */
  apiKey: localStorage.getItem('rtu_api_key') || 'AQ.Ab8RN6J_SLlfOQjS4BglEDZqgdydEh9Kekq4t_N0yinoijBLog',
  apiModel: localStorage.getItem('rtu_api_model') || 'gemini-helium'
};
var _savedMode = Number(localStorage.getItem('rtu_mode') || 1);
if (_savedMode !== 1 && _savedMode !== 2) _savedMode = 1;   // old installs may have mode 3 saved
var state = {
  mode: _savedMode,
  reading: null,       // last reading object (normalised)
  connected: false,
  fails: 0,
  everConnected: false,
  pendingMode: 0,
  trend: [],
  tempTrend: [],
  pfTrend: [],          // ADDED: power factor page trend (AC mode only)
  pzTrend: []           // ADDED: vibration level trend (piezo, both modes)
};
// Relay state mirrors the ESP32 /api/relay reply:
//   req  = what the ESP32 last sent to the Nano (desired)
//   conf = last state the Nano acked (actual)
//   ok   = relay endpoint reachable
var relay = {
  1: { req: 0, conf: 0, ackMs: 0, ok: false },
  2: { req: 0, conf: 0, ackMs: 0, ok: false }
};
var relayFails = 0;

/* ---------- protection (guard) ----------
   Limits set by the user through the assistant wizard, then enforced
   automatically against every live reading. Trips the load relay OFF
   after LIMIT_N consecutive over-limit readings, latches until the
   user resets, and re-enforces after a manual relay re-enable. */
var GUARD = {
  on: false,           // armed and limits enforced
  wizard: 0,           // >0 while the setup chat is running
  acMax: 0, dcMax: 0, tempMax: 0,   // 0 = no limit for that quantity
  relayCh: 0,          // relay the load is on (0 = none/unknown)
  trips: 0,            // total trips since install
  lastTrip: null,      // {what, value, limit, at}
  over: null,          // current over-limit event being counted {what, value, limit, n}
  low: null            // latched trip (relay must stay OFF until reset)
};
try {
  var _g = JSON.parse(localStorage.getItem('rtu_guard') || 'null');
  if (_g) GUARD.on = !!_g.on; GUARD.acMax = +_g.acMax || 0; GUARD.dcMax = +_g.dcMax || 0;
  GUARD.tempMax = +_g.tempMax || 0; GUARD.relayCh = +_g.relayCh || 0; GUARD.trips = +_g.trips || 0;
  GUARD.lastTrip = _g.lastTrip || null;
} catch (e) {}
function guardSave() {
  try { localStorage.setItem('rtu_guard', JSON.stringify({
    on: GUARD.on, acMax: GUARD.acMax, dcMax: GUARD.dcMax, tempMax: GUARD.tempMax,
    relayCh: GUARD.relayCh, trips: GUARD.trips, lastTrip: GUARD.lastTrip
  })); } catch (e) {}
}
var LIMIT_N = 3;       // consecutive readings over the limit before tripping
var hist = [];
try { hist = JSON.parse(localStorage.getItem('rtu_hist') || '[]'); } catch (e) { hist = []; }
var MAX_HIST = 20000;
var histDirty = false;

/* ---------- vibration (piezo) engine ----------
   The piezo on the Uno's A4 reads transformer / device vibration. From the
   project's own test sessions the signal behaves like this:
     - no device, or the device is off/removed: pz constant forever
       (any offset), burst peak-to-peak 0..4 (pure ADC noise)
     - device running normally: level (peak-to-peak) roughly 10..130 and
       the mean wanders slowly up and down ("oscillation")
     - an event (mount, knock, inrush, removal): pz jumps or the burst
       peak-to-peak hits ~150+ counts ("spikes hard", their words: 0->200)
   The app classifies every frame into idle / run / event with exactly
   those thresholds, keeps a small event log in localStorage, and block
   rules can react to the vibration level like any other source. */
var PZ = {
  FLAT_PTP: 5,       // burst peak-to-peak at or below this = "flat" (ADC noise)
  FLAT_FRAMES: 6,    // ~3 s of consecutive flat frames before we call it OFF
  RUN_PTP: 10,       // sustained activity at or above this = vibrating
  EVENT: 150,        // burst peak-to-peak >= this while running = spike event;
                     // also the instant (single-frame) quiet-shift threshold
  JUMP: 110,         // quiet level-jump threshold (alert at +110 counts).
                     // Fires after 2 consecutive quiet frames >= this, or at
                     // once for a single quiet frame >= EVENT. NOT applied
                     // while running: the real sessions show a normal
                     // envelope wanders the mean by 110..260 counts for
                     // consecutive frames — a flat 110 there would fire
                     // ~every 10 s (8 false events per 200 frames, measured).
  MEAN_EVT: 130,     // burst-mean event line (user request, from their rig
                     // screenshots): normally running holds the mean at
                     // ~24..31 (level 18..66); a disturbance drives it to
                     // 178..258 while the burst stays below the 150 line.
                     // mean >= 130 = event; re-arms below MEAN_REARM.
  MEAN_REARM: 115,   // hysteresis: the event re-arms only below this, so
                     // chatter around the 130 line cannot spam the log
  state: 'unknown',  // unknown | idle | run | event
  level: null,       // rolling baseline of the pz mean
  flatStreak: 0,
  pendingJump: false, // last frame was a quiet >= JUMP shift (primed, needs a 2nd)
  meanHot: false,    // latched while the mean is above the 130 line
  lastEvent: null,
  events: []          // [{t, type: 'start'|'stop'|'spike', mag}] newest last
};
try {
  var _pzEv = JSON.parse(localStorage.getItem('rtu_pz_events') || 'null');
  if (_pzEv && Array.isArray(_pzEv.events)) PZ.events = _pzEv.events.slice(-50);
} catch (e) {}
function pzSave() {
  try { localStorage.setItem('rtu_pz_events', JSON.stringify({ events: PZ.events.slice(-50) })); } catch (e) {}
}
function pzEvent(type, mag) {
  PZ.lastEvent = { t: Date.now(), type: type, mag: Math.round(mag || 0) };
  PZ.events.push(PZ.lastEvent);
  if (PZ.events.length > 50) PZ.events.splice(0, PZ.events.length - 50);
  pzSave();
  toast(type === 'spike' ? 'Vibration event: +' + PZ.lastEvent.mag + ' counts'
      : type === 'start' ? 'Vibration started \u2014 device is running'
      : 'Vibration stopped \u2014 device off / removed');
}
// Called on every frame (both modes). The order matters: spikes are checked
// first, and the baseline follows a spike so one displacement cannot re-fire
// every frame or block the 'stop' detection after a removal.
function pzTick(r) {
  if (r.pz === undefined || r.pzPtp === undefined) { PZ.state = 'unknown'; return; }
  var pz = r.pz, ptp = r.pzPtp;
  if (PZ.level === null) PZ.level = pz;
  var jump = Math.abs(pz - PZ.level);
  var quiet = ptp <= PZ.FLAT_PTP;
  var wasIdle = PZ.state === 'idle';
  /* Mean rule (user request, from their rig screenshots): normally running
     holds the mean at ~24..31 and a disturbance drives it to 178..258 while
     the burst stays below the 150 line — the burst rules never fire there.
     So the mean crossing 130 IS the event: it logs once per crossing and the
     state stays EVENT (latched) until the mean re-arms below 115. Under the
     line the display behaves exactly as before (running normal / idle). */
  var wasHot = PZ.meanHot;
  if (pz >= PZ.MEAN_EVT) PZ.meanHot = true;
  else if (pz <= PZ.MEAN_REARM) PZ.meanHot = false;
  var meanEvt = PZ.meanHot && !wasHot;               // rising edge across 130
  /* Five ways to be an event, matching how the tests actually behaved:
     - mean:  the burst mean crosses 130 (the rig's normal band tops out
              well below it; measured normal 24..31, disturbed 178..258)
     - jolt:  the burst itself shakes hard — peak-to-peak >= EVENT counts
              while running; >= JUMP (110) when the gear was quiet, where
              the noise floor is 0..4 (a single knock on idle equipment)
     - shift: the level jumps >= JUMP (110) counts while the burst is
              quiet — mounting / removing / squeezing the sensor
              ("from 0 to 200"). Needs 2 consecutive frames so a one-frame
              settle after a real event does not re-fire; a single quiet
              frame >= EVENT (150) still fires instantly (bench-verified).
     - big:   a jump of 2x EVENT or more, whatever the burst does
     A plain jump of 110..300 counts WHILE the device is already running is
     NOT an event: a normal envelope wanders the mean by up to ~260 counts
     for consecutive frames in the test data ("increments and decrements
     randomly") — the +110 rule therefore only runs while the burst is
     quiet. */
  var jolt = ptp >= (wasIdle ? PZ.JUMP : PZ.EVENT);
  var shift = quiet && (jump >= PZ.EVENT ||
                        (jump >= PZ.JUMP && PZ.pendingJump));
  var big = jump >= 2 * PZ.EVENT;
  PZ.pendingJump = quiet && jump >= PZ.JUMP;   // prime for the next frame
  if (jolt || shift || big || meanEvt) {               // spike event
    if (PZ.state !== 'event') {
      var mag = Math.max(jump, ptp);
      if (meanEvt) mag = Math.max(mag, pz - PZ.MEAN_EVT);
      pzEvent('spike', mag);
    }
    PZ.state = 'event'; PZ.flatStreak = 0;
    /* Follow the displacement (not frozen): the same jump must not re-fire
       every frame, and the classifier must still be able to reach 'stop'
       once the level has settled somewhere new (e.g. after a removal). */
    PZ.level += 0.4 * (pz - PZ.level);
    return;
  }
  if (PZ.meanHot) {                          // mean still above 130: hold EVENT
    PZ.state = 'event'; PZ.flatStreak = 0;   // (already logged; do not re-log)
    PZ.level += 0.4 * (pz - PZ.level);       // chase it so the drop back to
    return;                                  // normal is not a fake jump
  }
  if (ptp >= PZ.RUN_PTP) {                           // vibrating
    if (PZ.state === 'idle' || PZ.state === 'unknown') pzEvent('start');
    PZ.state = 'run'; PZ.flatStreak = 0;
    PZ.level += 0.15 * (pz - PZ.level);               // slow rolling baseline
  } else {                                           // flat
    PZ.flatStreak++;
    if ((PZ.state === 'run' || PZ.state === 'event') && PZ.flatStreak >= PZ.FLAT_FRAMES) {
      pzEvent('stop'); PZ.state = 'idle'; PZ.level = pz;
    } else if (PZ.state === 'unknown' && PZ.flatStreak >= PZ.FLAT_FRAMES) {
      PZ.state = 'idle';
    }
    if (PZ.state === 'idle') PZ.level += 0.3 * (pz - PZ.level);   // re-anchor
  }
}
function pzStateText() {
  if (PZ.state === 'run') return ['RUNNING', ''];
  if (PZ.state === 'idle') return ['IDLE', 'dim'];
  if (PZ.state === 'event') return ['EVENT', 'bad'];
  return ['--', 'dim'];
}

/* ---------- helpers ---------- */
function pad(n) { return (n < 10 ? '0' : '') + n; }
function fmtTime(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
function fmtDate(t) { var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function hasArabic(s) { return /[\u0600-\u06FF]/.test(s); }
function toast(msg, err) {
  var t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast hidden'; }, 3200);
}
function fmtCurrent(mA) {   // returns [value string, unit]
  var a = Math.abs(mA);
  if (a >= 1000) return [(mA / 1000).toFixed(3), 'A'];
  return [mA.toFixed(a < 100 ? 2 : 1), 'mA'];
}
function fmtFreq(f) {
  if (f >= 1000) return [(f / 1000).toFixed(3), 'kHz'];
  return [f.toFixed(2), 'Hz'];
}
function fmtPower(p, mode) {
  var u = mode === 1 ? 'VA' : 'W';
  if (Math.abs(p) < 1) return [(p * 1000).toFixed(1), 'm' + u];
  return [p.toFixed(p < 100 ? 2 : 1), u];
}
function bridge(name, args) {
  return new Promise(function (res, rej) {
    if (window.cordova && cordova.exec) cordova.exec(res, rej, 'RtuNative', name, args || []);
    else rej('no-native');
  });
}

/* ---------- networking ---------- */
function url(path) { return 'http://' + cfg.host + path; }
function fetchJson(path, ms) {
  var ctl = ('AbortController' in window) ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 2500);
  return fetch(url(path), { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
    .then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .catch(function (e) { clearTimeout(timer); throw e; });
}
function normalise(j) {
  return {
    mode: Number(j.mode) || 1, fresh: !!j.fresh, ageMs: j.ageMs,
    v: Number(j.v) || 0, iMa: Number(j.i_mA) || 0, p: Number(j.p_W) || 0, f: Number(j.f_Hz) || 0,
    tC: Number(j.t_C) || 0,
    /* ADDED: the power factor fields sent by the merged ESP32 sketch.
       pf = P / S as measured on the Arduino (-1..1).
       An older ESP32 firmware that does not send them leaves pf undefined,
       which shows as "not measured" rather than a fake value. */
    pf: (j.pf === undefined || j.pf === null || isNaN(Number(j.pf))) ? undefined : Number(j.pf),
    /* ADDED: piezo vibration from the merged Uno sketch. pz = burst mean
       (the level the sensor sits at), pzPtp = burst peak-to-peak (the
       vibration level). Missing on an older ESP32/Uno pair -> undefined. */
    pz: (j.pz === undefined || j.pz === null || isNaN(Number(j.pz))) ? undefined : Number(j.pz),
    pzPtp: (j.pz_ptp === undefined || j.pz_ptp === null || isNaN(Number(j.pz_ptp))) ? undefined : Number(j.pz_ptp),
    t: Date.now(), demo: false
  };
}
var demoT = 0;
/* ADDED: demo vibration generator, re-centred to the rig's real numbers
   (photos 16:44-16:45): idle mean ~10, normal running mean ~24..31 with
   level 15..60, disturbances that drive the mean to 178..258 while the
   burst stays below 150 — exactly the case the mean rule now catches.
   72-frame cycle: idle -> gentle +110 quiet shift -> mount -> running with
   two mid-run mean disturbances -> removal -> idle knock -> idle. */
function demoPz() {
  var t = demoT % 72;
  var n = function (a) { return (Math.random() - 0.5) * a; };
  if (t < 5) return { pz: 10 + n(2), pzPtp: Math.max(0, Math.round(2 + n(3))) };        // no device
  if (t === 5) return { pz: 125 + n(3), pzPtp: Math.max(0, Math.round(2 + n(3))) };     // quiet shift frame 1: +115 primes
  if (t === 6) return { pz: 155 + n(3), pzPtp: Math.max(0, Math.round(2 + n(3))) };     // frame 2: confirms (+110) AND crosses the 130 mean line
  if (t < 13) return { pz: 10 + n(2), pzPtp: Math.max(0, Math.round(2 + n(3))) };       // settled back, stop logged
  if (t < 15) return { pz: 200 + n(40), pzPtp: Math.round(320 + Math.abs(n(150))) };    // mount spike
  if (t < 58) {                                                                         // running (mean ~28, level 15..45 — like the rig)
    var mean = 28 + 6 * Math.sin(t / 6) + n(3);
    var lvl = 20 + 15 * Math.abs(Math.sin(t / 2.5)) + n(8);
    if (t >= 24 && t < 28) {                                                            // photo 16:46-37: mean 258, level ~120 (< 150)
      return { pz: [258, 190, 120, 60][t - 24] + n(6),
               pzPtp: Math.round([120, 100, 80, 50][t - 24] + Math.abs(n(15))) };
    }
    if (t >= 41 && t < 45) {                                                            // photo 16:46-40: mean 178, level ~90
      return { pz: [178, 130, 90, 45][t - 41] + n(6),
               pzPtp: Math.round([90, 75, 60, 40][t - 41] + Math.abs(n(12))) };
    }
    return { pz: mean, pzPtp: Math.round(lvl) };
  }
  if (t < 60) return { pz: 60 + n(20), pzPtp: Math.round(290 + Math.abs(n(100))) };     // removal spike
  if (t === 68) return { pz: 10 + n(2), pzPtp: Math.round(120 + Math.abs(n(20))) };     // single gentle knock while idle -> fires at 110
  return { pz: 10 + n(2), pzPtp: Math.max(0, Math.round(2 + n(3))) };                    // idle again
}
function demoReading(mode) {
  demoT += 1;
  var n = function (a) { return (Math.random() - 0.5) * a; };
  var pz = demoPz();
  if (mode === 1) {
    var v = 220 + n(4), i = 1800 + n(200) + 150 * Math.sin(demoT / 8);
    var pf = Math.min(1, Math.max(0, 0.87 + n(0.06)));   // ADDED: demo load is mildly inductive
    return { mode: 1, fresh: true, v: v, iMa: i, p: v * i / 1000, f: 50 + n(0.1), tC: 25 + n(3) + 1.5 * Math.sin(demoT / 30), pf: pf, pz: pz.pz, pzPtp: pz.pzPtp, t: Date.now(), demo: true };
  }
  var v2 = 12 + n(0.1), i2 = 450 + n(15);
  return { mode: 2, fresh: true, v: v2, iMa: i2, p: v2 * i2 / 1000, f: 0, tC: 25 + n(3), pz: pz.pz, pzPtp: pz.pzPtp, t: Date.now(), demo: true };
}
function applyReading(r) {
  state.reading = r;
  if (!r.demo) state.mode = r.mode;
  localStorage.setItem('rtu_mode', String(state.mode));
  var tv = r.p;   // trend always shows power now (no frequency mode)
  if (!state.trend.length || state.trendMode !== state.mode) { state.trend = []; state.trendMode = state.mode; }
  state.trend.push(tv); if (state.trend.length > 60) state.trend.shift();
  state.tempTrend.push(r.tC); if (state.tempTrend.length > 60) state.tempTrend.shift();
  if (r.mode === 1) state.pfTrend.push(r.pf === undefined ? null : r.pf);   // ADDED
  if (state.pfTrend.length > 60) state.pfTrend.shift();
  if (r.mode === 2) state.pfTrend = [];                                      // ADDED: DC has no PF
  pzTick(r);                                                                 // ADDED: vibration classifier
  state.pzTrend.push(r.pzPtp === undefined ? null : r.pzPtp);                // ADDED: level trend
  if (state.pzTrend.length > 60) state.pzTrend.shift();
  guardCheck(r);
  guardReenforce(r);
  if (window.RtuLogic) { try { RtuLogic.onFrame(r); } catch (e) {} }   // ADDED: block logic
  render();
}

/* ---------- guard engine ---------- */
// Returns the active limit for the current reading, or null.
// Current is evaluated against the limit of the reading's own mode
// (AC limit in AC mode, DC limit in DC mode); temperature always.
function guardLimits(r) {
  var out = [];
  if (GUARD.acMax > 0 && r.mode === 1) out.push({ what: 'AC current', field: 'iMa', limit: GUARD.acMax, unit: 'mA' });
  if (GUARD.dcMax > 0 && r.mode === 2) out.push({ what: 'DC current', field: 'iMa', limit: GUARD.dcMax, unit: 'mA' });
  if (GUARD.tempMax > 0) out.push({ what: 'temperature', field: 'tC', limit: GUARD.tempMax, unit: '\u00B0C' });
  return out.length ? out : null;
}
function guardCheck(r) {
  if (!GUARD.on || GUARD.low) return;      // disarmed, or already latched
  var lims = guardLimits(r);
  if (!lims) { GUARD.over = null; return; }
  // first over-limit quantity wins (they are checked in order)
  var hit = null;
  for (var i = 0; i < lims.length && !hit; i++) {
    if (r[lims[i].field] > lims[i].limit) hit = lims[i];
  }
  if (!hit) {
    if (GUARD.over) { GUARD.over = null; renderGuard(); }
    return;
  }
  // same quantity continuing? count readings; a different one restarts the count
  if (!GUARD.over || GUARD.over.what !== hit.what) GUARD.over = { what: hit.what, limit: hit.limit, value: r[hit.field], n: 0 };
  GUARD.over.value = r[hit.field]; GUARD.over.n++;
  if (GUARD.over.n >= LIMIT_N) guardTrip(hit, r[hit.field]);
  renderGuard();
}
function guardTrip(hit, value) {
  GUARD.over = null;
  GUARD.low = { what: hit.what, limit: hit.limit, at: Date.now() };
  GUARD.trips++; GUARD.lastTrip = { what: hit.what, value: value, limit: hit.limit, at: Date.now() };
  guardSave();
  if (GUARD.relayCh) setRelay(GUARD.relayCh, 0);          // cut the load
  var msg = '\u26A0 Protection tripped: ' + hit.what + ' hit ' + value.toFixed(1) + ' ' + hit.unit +
    ' (limit ' + hit.limit + '). Relay ' + GUARD.relayCh + ' turned OFF and latched.' +
    ' Say "reset protection" in the chat to re-arm.';
  toast(msg, true);
  addMsg(msg, 'bot'); _chatSeenTrip = false;               // surface it in an open chat
  renderGuard();
}
// If the user turns the load relay back ON while a limit is still being
// exceeded, re-trip after one reading (no full N-count debounce).
function guardReenforce(r) {
  if (!GUARD.on || !GUARD.relayCh) return;
  if (relay[GUARD.relayCh].conf !== 1) return;             // relay actually ON
  var lims = guardLimits(r);
  if (!lims) return;
  for (var i = 0; i < lims.length; i++) {
    if (r[lims[i].field] > lims[i].limit) { guardTrip(lims[i], r[lims[i].field]); return; }
  }
}
var busy = false;
function poll() {
  if (cfg.demo) { state.connected = false; applyReading(demoReading(state.mode)); setConn('demo'); return; }
  if (busy) return; busy = true;
  fetchJson('/api/data').then(function (j) {
    busy = false; state.fails = 0; state.connected = true; state.everConnected = true;
    applyReading(normalise(j)); setConn(j.fresh ? 'ok' : 'nodata');
  }).catch(function (e) {
    busy = false; state.fails++;
    if (state.fails >= 2) { state.connected = false; setConn('off', String(e && e.message || e)); render(); }
    if (state.fails % 3 === 0) bridge('bindWifi').catch(function () {});
  });
}
function setMode(m) {
  if (cfg.demo) { state.mode = m; state.trend = []; applyReading(demoReading(m)); return; }
  state.pendingMode = m; render();
  fetchJson('/api/mode?set=' + m, 3000).then(function (j) {
    state.pendingMode = 0; applyReading(normalise(j));
    if (Number(j.mode) !== m) toast('ESP32 did not switch mode', true);
  }).catch(function () { state.pendingMode = 0; toast('Could not reach the ESP32', true); render(); });
}

/* ---------- relays ---------- */
function _applyRelayJson(j) {
  [1, 2].forEach(function (ch) {
    var o = j['ch' + ch];
    if (o) {
      relay[ch].req = Number(o.req) || 0;
      relay[ch].conf = Number(o.conf) || 0;
      relay[ch].ackMs = Number(o.ackAgeMs) || 0;
      relay[ch].ok = true;
    }
  });
}
function pollRelay() {
  if (cfg.demo) return;
  fetchJson('/api/relay', 2500).then(function (j) {
    relayFails = 0; _applyRelayJson(j); renderRelays();
  }).catch(function () {
    relayFails++;
    if (relayFails >= 2) { relay[1].ok = false; relay[2].ok = false; renderRelays(); }
  });
}
function setRelay(ch, st) {
  if (window.RtuLogic) { try { RtuLogic.noteRelayCall(ch, st); } catch (e) {} }   // ADDED: who acted last
  // A latched trip keeps the load relay OFF; manual ON is refused.
  if (GUARD.low && ch === GUARD.relayCh && st === 1) {
    toast('Protection is latched. Say "reset protection" in the chat first.', true);
    renderRelays();
    return;
  }
  if (cfg.demo) {
    relay[ch].req = st; relay[ch].conf = st; relay[ch].ok = true;
    renderRelays(); toast('Demo: relay ' + ch + ' ' + (st ? 'ON' : 'OFF'));
    return;
  }
  relay[ch].req = st; renderRelays();   // optimistic
  fetchJson('/api/relay?ch=' + ch + '&set=' + st, 3000).then(function (j) {
    _applyRelayJson(j); renderRelays();
  }).catch(function () { toast('Could not reach the ESP32 (relay)', true); });
}
function renderRelays() {
  [1, 2].forEach(function (ch) {
    var btn = $('#r' + ch), s = relay[ch];
    var on = !!s.req, pending = (s.req !== s.conf), known = s.ok || cfg.demo;
    btn.className = 'relay' + (on ? ' on' : '') + (pending ? ' pending' : '') + (!known ? ' unk' : '');
    btn.querySelector('.rl-state').textContent = known ? (on ? 'ON' : 'OFF') : '--';
  });
  renderGuard();
  var ack = $('#relayAck');
  if (cfg.demo) { ack.textContent = 'Demo mode \u2014 relays are simulated'; ack.className = 'stat dim'; return; }
  if (!relay[1].ok && !relay[2].ok) { ack.textContent = 'Relay module not reachable'; ack.className = 'stat bad'; return; }
  var p1 = relay[1].req !== relay[1].conf, p2 = relay[2].req !== relay[2].conf;
  if (p1 || p2) { ack.textContent = 'Waiting for Nano confirmation...'; ack.className = 'stat warn'; }
  else { ack.textContent = 'Both channels confirmed'; ack.className = 'stat dim'; }
}

/* ---------- connection banner ---------- */
function setConn(kind, msg) {
  var dot = $('#dot'), tx = $('#connText'), b = $('#banner');
  $('#ipChip').textContent = cfg.host;
  dot.className = 'dot ' + (kind === 'ok' ? 'ok' : kind === 'demo' || kind === 'nodata' ? 'demo' : 'bad');
  tx.textContent = kind === 'ok' ? 'CONNECTED' : kind === 'demo' ? 'DEMO MODE' : kind === 'nodata' ? 'NO DATA FROM NANO' : 'OFFLINE';
  if (kind === 'ok') { b.className = 'banner hidden'; return; }
  b.className = 'banner' + (kind === 'off' ? '' : ' demo');
  if (kind === 'off') {
    $('#bTitle').textContent = 'ESP32 not reachable';
    $('#bSub').textContent = 'Join the Wi-Fi "RTU-ESP32", then check the address (' + cfg.host + ')';
    $('#bBtn').textContent = 'Demo'; $('#bBtn').onclick = function () { setDemo(true); };
  } else if (kind === 'nodata') {
    $('#bTitle').textContent = 'ESP32 connected, no data from the Nano';
    $('#bSub').textContent = 'Check the Nano to ESP32 wiring (GPIO16/17) and power';
    $('#bBtn').textContent = ''; $('#bBtn').onclick = null;
  } else {
    $('#bTitle').textContent = 'Demo data (not real measurements)';
    $('#bSub').textContent = 'Tap Exit to go back to the real ESP32';
    $('#bBtn').textContent = 'Exit'; $('#bBtn').onclick = function () { setDemo(false); };
  }
  $('#bBtn').style.display = $('#bBtn').textContent ? '' : 'none';
}
function setDemo(on) {
  cfg.demo = on; localStorage.setItem('rtu_demo', on ? '1' : '0');
  state.trend = []; state.reading = null; state.fails = 0; render(); poll();
}

/* ---------- dashboard render ---------- */
function card(cls, ico, title, valHtml, extra, full) {
  return '<div class="card ' + cls + (full ? ' full' : '') + '"><div class="c-head"><span class="ico">' + ico + '</span>' + title + '</div>' + valHtml + (extra || '') + '</div>';
}
function valHtml(v, u, big) { return '<div class="val' + (big ? ' big' : '') + '">' + v + '<u>' + u + '</u></div>'; }
function render() {
  $$('#modeSeg button').forEach(function (b) {
    var m = Number(b.dataset.m);
    b.className = (m === state.mode ? 'active ' : '') + (m === state.pendingMode ? 'pending' : '');
  });
  var r = state.reading, m = state.mode, html = '';
  var dash = '--';
  var ok = r && (cfg.demo || state.connected) && r.fresh;
  var notes = { 1: 'AC mode: voltage, current, mains frequency and power factor. Total power = V x I (apparent power, VA).',
                2: 'DC mode: voltage and current. Total power = V x I (W).' };
  $('#modeNote').textContent = notes[m] || notes[1];
  // m is 1 (AC) or 2 (DC) only
  var vs = ok ? r.v.toFixed(m === 1 ? 1 : 3) : dash;
  var cs = ok ? fmtCurrent(r.iMa) : [dash, 'mA'];
  var ps = ok ? fmtPower(r.p, m) : [dash, m === 1 ? 'VA' : 'W'];
  var vStat = '', vBar = '';
  if (ok && m === 1) {
    var pct = Math.min(100, r.v / 300 * 100);
    var st = r.v < 1 ? ['No voltage', 'dim'] : r.v < 198 ? ['Low voltage', 'warn'] : r.v > 242 ? ['High voltage', 'bad'] : ['Normal (220 V +/-10%)', ''];
    vBar = '<div class="bar2"><div style="width:' + pct + '%"></div></div>'; vStat = '<div class="stat ' + st[1] + '">' + st[0] + '</div>';
  } else if (ok) {
    vBar = '<div class="bar2"><div style="width:' + Math.min(100, r.v / 32 * 100) + '%"></div></div>'; vStat = '<div class="stat dim">0 - 32 V range</div>';
  }
  html += card('c-v', I.bolt, 'VOLTAGE', valHtml(vs, 'V'), vBar + vStat);
  html += card('c-i', I.cur, 'CURRENT', valHtml(cs[0], cs[1]), ok ? '<div class="stat dim">' + (r.iMa / 1000).toFixed(4) + ' A</div>' : '');
  html += card('c-p', I.plug, 'TOTAL POWER', valHtml(ps[0], ps[1]), '<div class="stat dim">V x I</div>');
  if (m === 1) {
    var fs = ok ? fmtFreq(r.f) : [dash, 'Hz'];
    var fst = ok ? (r.f === 0 ? ['No signal', 'dim'] : Math.abs(r.f - 50) <= 0.5 ? ['Stable 50 Hz', ''] : ['Away from 50 Hz', 'warn']) : ['', 'dim'];
    html += card('c-f', I.wave, 'FREQUENCY', valHtml(fs[0], fs[1]), '<div class="stat ' + fst[1] + '">' + fst[0] + '</div><div class="stat dim">mains (D2)</div>');
    /* ADDED: power factor card (value measured on the Arduino, 200 ms V x I window).
       r.pf undefined = old firmware without the PF fields: honest "not measured". */
    var pfs = (ok && r.pf !== undefined) ? r.pf.toFixed(3) : dash;
    var pfStat = (ok && r.pf !== undefined) ? (r.pf < 0 ? ['Capacitive load (negative PF)', 'warn']
      : r.pf < 0.5 ? ['Poor power factor', 'warn']
      : r.pf < 0.9 ? ['Reactive load', '']
      : ['Good power factor', '']) : ['not measured (old firmware?)', 'dim'];
    html += card('c-pf', I.plug, 'POWER FACTOR', valHtml(pfs, ''), '<div class="stat ' + pfStat[1] + '">' + pfStat[0] + '</div><div class="stat dim">P / S \u00B7 measured</div>');
  } else {
    html += card('c-f', I.clock, 'MODE', valHtml('DC', ''), '<div class="stat dim">Frequency not used</div>');
  }
  /* ADDED: vibration card (piezo on A4, both modes — it is a separate
     sensor). r.pzPtp undefined = old firmware: honest "not measured". */
  var vibOk = ok && r.pzPtp !== undefined;
  var vibVal = vibOk ? String(r.pzPtp) : dash;
  var vibSt = !vibOk ? ['not measured (old firmware?)', 'dim']
    : PZ.state === 'run' ? ['Vibrating \u2014 device running', '']
    : PZ.state === 'idle' ? ['No vibration', 'dim']
    : PZ.state === 'event' ? ['EVENT \u2014 spike!', 'bad']
    : ['waiting', 'dim'];
  html += card('c-z', I.vib, 'VIBRATION', valHtml(vibVal, 'cts'), '<div class="stat ' + vibSt[1] + '">' + vibSt[0] + '</div><div class="stat dim">piezo A4 \u00B7 peak-to-peak</div>');
  $('#cards').innerHTML = html;
  $('#trendTitle').textContent = 'POWER TREND';
  $('#liveTag').textContent = ok ? '\u25CF live' : '\u25CB waiting';
  drawTrend();
  $('#dashFoot').textContent = r && ok ? 'Last update ' + fmtTime(r.t) + (r.demo ? ' (demo)' : '') : '';
  if ($('#page-temp').classList.contains('active')) renderTemp();
  if ($('#page-pf').classList.contains('active')) renderPf();      // ADDED: PF page
  if ($('#page-vib').classList.contains('active')) renderVib();    // ADDED: vibration page
}
function drawTrend() {
  var c = $('#trend'); if (!c) return;
  var ctx = c.getContext('2d'), w = c.width, h = c.height; ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#1f2d47'; ctx.lineWidth = 1;
  for (var g = 1; g < 4; g++) { ctx.beginPath(); ctx.moveTo(0, h * g / 4); ctx.lineTo(w, h * g / 4); ctx.stroke(); }
  var d = state.trend; if (d.length < 2) return;
  var mn = Math.min.apply(null, d), mx = Math.max.apply(null, d); if (mx - mn < 1e-6) { mx += 1; mn -= 1; }
  var padd = (mx - mn) * 0.15; mn -= padd; mx += padd;
  var xs = function (i) { return 6 + (w - 12) * i / 59; }, ys = function (v) { return h - 8 - (h - 16) * (v - mn) / (mx - mn); };
  var x0 = xs(60 - d.length);
  ctx.beginPath(); d.forEach(function (v, i) { var x = xs(60 - d.length + i); i ? ctx.lineTo(x, ys(v)) : ctx.moveTo(x, ys(v)); });
  ctx.strokeStyle = '#3fa0ff'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(xs(59), h); ctx.lineTo(x0, h); ctx.closePath();
  var gr = ctx.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(63,160,255,.35)'); gr.addColorStop(1, 'rgba(63,160,255,0)');
  ctx.fillStyle = gr; ctx.fill();
}

/* ---------- temperature page ---------- */
var tStats = null;   // {n, avg, min, max} from history; recomputed on demand
function tempStatus(t) {
  if (t < 0) return ['Freezing', 'warn'];
  if (t < 10) return ['Cold', 'dim'];
  if (t <= 40) return ['Normal (10 - 40 \u00B0C)', ''];
  if (t <= 55) return ['Warm \u2014 check airflow', 'warn'];
  return ['Hot \u2014 risk of damage', 'bad'];
}
function renderTemp() {
  var r = state.reading;
  var ok = r && (cfg.demo || state.connected) && r.fresh;
  var vEl = $('#tempVal'), stEl = $('#tempStat'), fill = $('#tempFill');
  if (!ok) {
    vEl.innerHTML = '--<u>&deg;C</u>'; fill.style.width = '0%';
    stEl.textContent = 'waiting for data'; stEl.className = 'stat dim';
  } else {
    var t = r.tC;
    vEl.innerHTML = t.toFixed(2) + '<u>&deg;C</u>';
    var pct = Math.max(0, Math.min(100, (t + 10) / 85 * 100));   // -10..75 C span
    fill.style.width = pct.toFixed(1) + '%';
    var s = tempStatus(t);
    stEl.textContent = s[0]; stEl.className = 'stat ' + s[1];
  }
  $('#tempLiveTag').textContent = ok ? '\u25CF live' : '\u25CB waiting';
  // min / avg / max from history (history already stores tC per reading)
  var a = hist.map(function (h) { return h.x; }).filter(function (x) { return typeof x === 'number'; });
  if (a.length) {
    var s2 = a.reduce(function (x, y) { return x + y; }, 0);
    $('#tMinV').innerHTML = Math.min.apply(null, a).toFixed(1) + '<u>&deg;C</u>';
    $('#tAvgV').innerHTML = (s2 / a.length).toFixed(1) + '<u>&deg;C</u>';
    $('#tMaxV').innerHTML = Math.max.apply(null, a).toFixed(1) + '<u>&deg;C</u>';
  } else {
    $('#tMinV').innerHTML = $('#tAvgV').innerHTML = $('#tMaxV').innerHTML = '--<u>&deg;C</u>';
  }
  drawTempTrend();
}
function drawTempTrend() {
  var c = $('#tempTrend'); if (!c) return;
  var ctx = c.getContext('2d'), w = c.width, h = c.height; ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#1f2d47'; ctx.lineWidth = 1;
  for (var g = 1; g < 4; g++) { ctx.beginPath(); ctx.moveTo(0, h * g / 4); ctx.lineTo(w, h * g / 4); ctx.stroke(); }
  var d = state.tempTrend; if (d.length < 2) return;
  var mn = Math.min.apply(null, d), mx = Math.max.apply(null, d); if (mx - mn < 1e-6) { mx += 1; mn -= 1; }
  var padd = (mx - mn) * 0.15; mn -= padd; mx += padd;
  var xs = function (i) { return 6 + (w - 12) * i / 59; }, ys = function (v) { return h - 8 - (h - 16) * (v - mn) / (mx - mn); };
  var x0 = xs(60 - d.length);
  ctx.beginPath(); d.forEach(function (v, i) { var x = xs(60 - d.length + i); i ? ctx.lineTo(x, ys(v)) : ctx.moveTo(x, ys(v)); });
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(xs(59), h); ctx.lineTo(x0, h); ctx.closePath();
  var gr = ctx.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,179,71,.35)'); gr.addColorStop(1, 'rgba(255,179,71,0)');
  ctx.fillStyle = gr; ctx.fill();
}

/* ---------- power factor page ---------- */
function pfStatus(pf) {
  if (pf < 0) return ['Capacitive load \u2014 current leads voltage', 'warn'];
  if (pf < 0.5) return ['Poor \u2014 mostly reactive current', 'warn'];
  if (pf < 0.9) return ['Reactive load \u2014 capacitors or PFC could help', ''];
  return ['Good \u2014 efficient use of the current drawn', ''];
}
function renderPf() {
  var r = state.reading;
  var ok = r && (cfg.demo || state.connected) && r.fresh && r.mode === 1;
  var vEl = $('#pfVal'), stEl = $('#pfStat'), fill = $('#pfFill');
  if (!ok || r.pf === undefined) {
    vEl.innerHTML = '--<u>cos&nbsp;\u00D8</u>'; fill.style.width = '0%';
    stEl.textContent = !ok ? (state.mode === 2 ? 'PF is an AC quantity \u2014 switch to AC mode' : 'waiting for data')
                           : 'not measured \u2014 old ESP32 firmware (no pf in /api/data)';
    stEl.className = 'stat dim';
  } else {
    var pf = r.pf;
    vEl.innerHTML = pf.toFixed(3) + '<u>cos&nbsp;\u00D8</u>';
    fill.style.width = (Math.abs(pf) * 100).toFixed(1) + '%';
    var s = pfStatus(pf);
    stEl.textContent = s[0]; stEl.className = 'stat ' + s[1];
  }
  $('#pfLiveTag').textContent = ok ? '\u25CF live' : '\u25CB waiting';
  // average PF from history (mode-1 readings with a saved pf)
  var a = hist.filter(function (h) { return h.m === 1 && typeof h.q === 'number'; })
              .map(function (h) { return h.q; });
  if (a.length) {
    var avg = a.reduce(function (x, y) { return x + y; }, 0) / a.length;
    $('#pAvgV').innerHTML = avg.toFixed(3) + '<u>cos&nbsp;\u00D8</u>';
  } else $('#pAvgV').innerHTML = '--<u>cos&nbsp;\u00D8</u>';
  drawPfTrend();
}
function drawPfTrend() {
  var c = $('#pfTrend'); if (!c) return;
  var ctx = c.getContext('2d'), w = c.width, h = c.height; ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#1f2d47'; ctx.lineWidth = 1;
  for (var g = 1; g < 4; g++) { ctx.beginPath(); ctx.moveTo(0, h * g / 4); ctx.lineTo(w, h * g / 4); ctx.stroke(); }
  var d = state.pfTrend.filter(function (v) { return v !== null; });   // null = old firmware frame
  if (d.length < 2) return;
  var mn = 0, mx = 1;                                  // fixed 0..1 scale (PF is a ratio)
  var xs = function (i) { return 6 + (w - 12) * i / 59; }, ys = function (v) { return h - 8 - (h - 16) * (v - mn) / (mx - mn); };
  var x0 = xs(60 - d.length);
  ctx.beginPath(); d.forEach(function (v, i) { var x = xs(60 - d.length + i); i ? ctx.lineTo(x, ys(v)) : ctx.moveTo(x, ys(v)); });
  ctx.strokeStyle = '#9d6bff'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(xs(59), h); ctx.lineTo(x0, h); ctx.closePath();
  var gr = ctx.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(157,107,255,.35)'); gr.addColorStop(1, 'rgba(157,107,255,0)');
  ctx.fillStyle = gr; ctx.fill();
}

/* ---------- vibration page ---------- */
function renderVib() {
  var r = state.reading;
  var ok = r && (cfg.demo || state.connected) && r.fresh;
  var hasPz = ok && r.pzPtp !== undefined;
  var st = pzStateText();
  var vEl = $('#vibState'), stEl = $('#vibStat'), fill = $('#vibFill');
  vEl.textContent = st[0];
  vEl.className = 'val big vz-' + (PZ.state === 'run' ? 'run' : PZ.state === 'event' ? 'event' : 'idle');
  if (!hasPz) {
    fill.style.width = '0%';
    stEl.textContent = ok ? 'not measured \u2014 old firmware (no pz in /api/data)' : 'waiting for data';
    stEl.className = 'stat dim';
  } else {
    fill.style.width = Math.min(100, r.pzPtp / 2).toFixed(1) + '%';   // 200+ counts = full bar
    stEl.textContent = PZ.state === 'run' ? 'Running normally \u2014 level ' + Math.round(r.pzPtp) + ' counts'
      : PZ.state === 'event' ? 'Spike detected \u2014 see the event log'
      : 'No vibration \u2014 device off or not mounted';
    stEl.className = 'stat ' + st[1];
  }
  $('#vibLiveTag').textContent = ok ? '\u25CF live' : '\u25CB waiting';
  $('#vibLvl').innerHTML = hasPz ? String(Math.round(r.pzPtp)) + '<u>cts</u>' : '--<u>cts</u>';
  $('#vibMean').innerHTML = hasPz ? r.pz.toFixed(1) + '<u>cts</u>' : '--<u>cts</u>';
  $('#vibEvN').innerHTML = String(PZ.events.length) + '<u></u>';
  // event log, newest first
  var ev = PZ.events.slice(-10).reverse();
  $('#vibEvents').innerHTML = ev.length
    ? ev.map(function (e) {
        var cls = e.type === 'spike' ? 'ev-spike' : e.type === 'start' ? 'ev-start' : 'ev-stop';
        var txt = e.type === 'spike' ? 'Spike +' + e.mag + ' counts'
          : e.type === 'start' ? 'Vibration started \u2014 device is running'
          : 'Vibration stopped \u2014 device off / removed';
        return '<div class="ev ' + cls + '"><span>' + fmtTime(e.t) + '</span><b>' + txt + '</b></div>';
      }).join('')
    : '<div class="stat dim">no events yet</div>';
  drawVibTrend();
}
function drawVibTrend() {
  var c = $('#vibTrend'); if (!c) return;
  var ctx = c.getContext('2d'), w = c.width, h = c.height; ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#1f2d47'; ctx.lineWidth = 1;
  for (var g = 1; g < 4; g++) { ctx.beginPath(); ctx.moveTo(0, h * g / 4); ctx.lineTo(w, h * g / 4); ctx.stroke(); }
  // event threshold guide line at 150 counts
  var ysF = function (v) { return h - 8 - (h - 16) * v / 200; };      // fixed 0..200 scale
  ctx.strokeStyle = '#5b2230'; ctx.setLineDash([5, 5]); ctx.beginPath();
  ctx.moveTo(0, ysF(150)); ctx.lineTo(w, ysF(150)); ctx.stroke(); ctx.setLineDash([]);
  var d = state.pzTrend.filter(function (v) { return v !== null; });  // null = old firmware frame
  if (d.length < 2) return;
  var xs = function (i) { return 6 + (w - 12) * i / 59; };
  var x0 = xs(60 - d.length);
  ctx.beginPath(); d.forEach(function (v, i) { var x = xs(60 - d.length + i); i ? ctx.lineTo(x, ysF(v)) : ctx.moveTo(x, ysF(v)); });
  ctx.strokeStyle = '#2ad4d4'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(xs(59), h); ctx.lineTo(x0, h); ctx.closePath();
  var gr = ctx.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(42,212,212,.35)'); gr.addColorStop(1, 'rgba(42,212,212,0)');
  ctx.fillStyle = gr; ctx.fill();
}

/* ---------- protection card render ---------- */
function renderGuard() {
  var card = $('#guardCard'), st = $('#guardStat');
  if (!card || !st) return;
  card.className = 'card wide guard';
  if (GUARD.low) {
    card.className = 'card wide guard tripped';
    st.className = 'stat bad';
    st.textContent = 'TRIPPED \u2014 ' + GUARD.low.what + ' over ' + GUARD.low.limit +
      ' at ' + fmtTime(GUARD.low.at) + ' \u2014 relay ' + GUARD.relayCh + ' OFF (latched)';
    return;
  }
  if (!GUARD.on) {
    st.className = 'stat dim';
    st.textContent = (GUARD.acMax || GUARD.dcMax || GUARD.tempMax)
      ? 'limits saved but disarmed \u2014 say "arm protection" in the chat'
      : 'not configured \u2014 say "set up protection" in the chat';
    return;
  }
  // armed: show limits + current warning state
  card.className = 'card wide guard armed';
  var bits = [];
  if (GUARD.acMax) bits.push('AC \u2264 ' + GUARD.acMax + ' mA');
  if (GUARD.dcMax) bits.push('DC \u2264 ' + GUARD.dcMax + ' mA');
  if (GUARD.tempMax) bits.push('T \u2264 ' + GUARD.tempMax + ' \u00B0C');
  if (GUARD.relayCh) bits.push('load relay ' + GUARD.relayCh);
  if (GUARD.over) {
    st.className = 'stat warn';
    st.textContent = 'ARMED \u2014 ' + GUARD.over.what + ' at ' + GUARD.over.value.toFixed(1) +
      ' (limit ' + GUARD.over.limit + '), ' + (LIMIT_N - GUARD.over.n) + ' more readings before trip';
  } else {
    st.className = 'stat';
    st.textContent = 'ARMED \u2014 limits OK \u00B7 ' + bits.join(' \u00B7 ');
  }
}

/* ---------- history ---------- */
function saveHist() { try { localStorage.setItem('rtu_hist', JSON.stringify(hist)); histDirty = false; } catch (e) { toast('Storage full, export and clear history', true); } }
function logTick() {
  if (!cfg.log) return;
  var r = state.reading; if (!r || !r.fresh) return;
  if (!cfg.demo && !state.connected) return;
  if (Date.now() - r.t > 4000) return;
  hist.push({ t: Date.now(), m: r.mode, v: r.v, i: r.iMa, p: r.p, f: r.f, x: r.tC, q: r.pf, w: (r.pzPtp === undefined ? undefined : Math.round(r.pzPtp)), d: r.demo ? 1 : 0 });
  if (hist.length > MAX_HIST) hist.splice(0, hist.length - MAX_HIST);
  histDirty = true;
  if ($('#page-hist').classList.contains('active')) renderHist();
}
function renderHist() {
  $('#histCount').textContent = hist.length;
  var tb = $('#histTable tbody'), rows = '';
  var n = Math.min(hist.length, 150);
  for (var k = 0; k < n; k++) {
    var h = hist[hist.length - 1 - k], isF = h.m === 3, isD = h.m === 2;
    rows += '<tr><td>' + fmtTime(h.t) + (h.d ? '*' : '') + '</td><td>' + (MODES[h.m] || '--') + '</td><td>' + (isF ? '-' : h.v.toFixed(isD ? 3 : 1)) + '</td><td>' + (isF ? '-' : h.i.toFixed(1)) +
      '</td><td>' + (isF ? '-' : h.p.toFixed(3)) + '</td><td>' + (h.m === 1 && typeof h.q === 'number' ? h.q.toFixed(3) : '-') + '</td><td>' + (isD ? '-' : h.f.toFixed(2)) + '</td><td>' + (typeof h.x === 'number' ? h.x.toFixed(1) : '-') + '</td><td>' + (typeof h.w === 'number' ? h.w : '-') + '</td></tr>';
  }
  tb.innerHTML = rows;
  $('#histEmpty').style.display = hist.length ? 'none' : '';
  $('#histTable').style.display = hist.length ? '' : 'none';
}
function exportXlsx() {
  if (!hist.length) { toast('No history to export yet', true); return; }
  var rows = [['#', 'Date', 'Time', 'Mode', 'Voltage (V)', 'Current (mA)', 'Current (A)', 'Total power (W for DC, VA for AC)', 'Power factor', 'Frequency (Hz)', 'Temperature (C)', 'Vibration (p-p)', 'Source']];
  hist.forEach(function (h, i) {
    var f = h.m === 3, dc = h.m === 2;
    rows.push([i + 1, fmtDate(h.t), fmtTime(h.t), MODES[h.m] || '--',
      f ? '' : Number(h.v.toFixed(3)), f ? '' : Number(h.i.toFixed(3)), f ? '' : Number((h.i / 1000).toFixed(6)),
      f ? '' : Number(h.p.toFixed(4)),
      (!f && typeof h.q === 'number') ? Number(h.q.toFixed(3)) : '',
      dc ? '' : Number(h.f.toFixed(2)),
      typeof h.x === 'number' ? Number(h.x.toFixed(2)) : '',
      (typeof h.w === 'number') ? h.w : '',
      h.d ? 'Demo' : 'Live']);
  });
  var ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 6 }, { wch: 12 }, { wch: 10 }, { wch: 8 }, { wch: 13 }, { wch: 14 }, { wch: 12 }, { wch: 32 }, { wch: 12 }, { wch: 15 }, { wch: 14 }, { wch: 14 }, { wch: 8 }];
  var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'RTU history');
  var d = new Date(), name = 'RTU_history_' + fmtDate(d) + '_' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.xlsx';
  var b64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  bridge('saveFile', [name, b64, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']).then(function (p) {
    toast('Saved: ' + p);
  }).catch(function (e) {
    if (e === 'no-native') { // desktop browser fallback
      var bin = atob(b64), arr = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([arr])); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('Downloaded ' + name);
    } else toast('Could not save the file: ' + e, true);
  });
}
function confirmSheet(title, text, yesLabel, onYes) {
  $('#sheet').innerHTML = '<h3>' + title + '</h3><p>' + text + '</p><div class="row"><button class="btn" id="mNo">Cancel</button><button class="btn danger" id="mYes">' + yesLabel + '</button></div>';
  $('#modal').classList.remove('hidden');
  $('#mNo').onclick = function () { $('#modal').classList.add('hidden'); };
  $('#mYes').onclick = function () { $('#modal').classList.add('hidden'); onYes(); };
}
function clearHist() { hist = []; saveHist(); renderHist(); toast('History cleared'); }

/* ---------- settings ---------- */
function openSettings() {
  $('#sheet').innerHTML = '<h3>Settings</h3><label>ESP32 address</label><input type="text" id="hostIn" value="' + cfg.host + '" autocapitalize="off" autocomplete="off">' +
    '<p style="margin-top:10px">Default <b>192.168.4.1</b> when the phone is joined to the ESP32 hotspot (name <b>RTU-ESP32</b>). If the ESP32 joined your router, type its IP from the Serial Monitor.</p>' +
    '<label><input type="checkbox" id="demoIn" ' + (cfg.demo ? 'checked' : '') + '> Demo data (no hardware)</label>' +
    '<div class="row"><button class="btn" id="sCancel">Cancel</button><button class="btn primary" id="sSave">Save</button></div>';
  $('#modal').classList.remove('hidden');
  $('#sCancel').onclick = function () { $('#modal').classList.add('hidden'); };
  $('#sSave').onclick = function () {
    var h = $('#hostIn').value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || '192.168.4.1';
    cfg.host = h; localStorage.setItem('rtu_host', h); state.fails = 0; relayFails = 0;
    var dm = $('#demoIn').checked; $('#modal').classList.add('hidden');
    if (dm !== cfg.demo) setDemo(dm); else { setConn(state.connected ? 'ok' : 'off'); poll(); pollRelay(); }
  };
}

/* ---------- assistant (offline, rule based) ---------- */
var chatLog = [];
var awaitingClear = false;
var _chatSeenTrip = false;    // has the trip message been shown in the open chat?

/* ---------- protection wizard ----------
   Steps: 1 AC limit, 2 DC limit, 3 temperature limit, 4 relay channel,
   5 confirm. "skip"/"none" leaves that limit at 0 (disabled). */
// Parses a number with optional unit from free text: "2", "2a", "2000 mA",
// "45", "\u0645\u0644\u064a" etc. Returns {v: mA, ok} or null.
function parseLimit(s) {
  s = String(s).trim().toLowerCase().replace(/[,\u060c]/g, '.')
       .replace(/\u0645\u0644\u064a/g, 'ma').replace(/\u0623\u0645\u0628\u064a\u0631/g, 'a')
       .replace(/\u062f\u0631\u062c\u0629 \u0627\u0644\u062d\u0631\u0627\u0631\u0629|\u062f\u0631\u062c\u0629/g, '')
       .replace(/amp|amps|ampere|amperes|milliamp|milliamps|milliamperes/g, '')
       .replace(/\bmili\b|\bmil\b/g, 'ma')
       .replace(/[^0-9.\- ]/g, ' ');
  var m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  var v = parseFloat(m[0]);
  if (!isFinite(v) || v <= 0) return null;
  var mA = /\bma\b|\bmili\b/.test(s) ? v : v < 10 ? v * 1000 : v;   // "2" -> 2 A, "2000 mA" -> 2000 mA
  return { v: mA };
}
function parseTemp(s) {
  s = String(s).trim().toLowerCase().replace(/[^0-9.\- ]/g, ' ');
  var m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  var v = parseFloat(m[0]);
  return (isFinite(v) && v > 0 && v < 200) ? { v: v } : null;
}
function parseRelayCh(s) {
  s = String(s).toLowerCase();
  var m = s.match(/\b(?:ch|channel|relay|relais|ri|channel\s*)\s*([12])\b/) || s.match(/^([12])$/);
  if (m) return Number(m[1]);
  if (/\bnone\b|\bno\b|\bskip\b|\bnothing\b|\bzero\b|^0$|مفيش|لا يوجد/.test(s)) return 0;
  return -1;   // recognised but ambiguous -> let the caller re-ask
}
function guardSummary(ar) {
  function lim(v, unit) { return v > 0 ? v + ' ' + unit : 'no limit'; }
  var relayTxt = GUARD.relayCh ? ('relay ' + GUARD.relayCh) : 'no relay';
  if (ar) {
    return '\u062d\u0645\u0627\u064a\u0629: ' + (GUARD.on ? '\u0641\u0639\u0651\u0627\u0644\u0629' : '\u0645\u0637\u0641\u064a\u0629') +
      '\n\u0623\u0642\u0635\u0649 \u062a\u064a\u0627\u0631 AC: ' + lim(GUARD.acMax, 'mA') +
      '\n\u0623\u0642\u0635\u0649 \u062a\u064a\u0627\u0631 DC: ' + lim(GUARD.dcMax, 'mA') +
      '\u0623\u0642\u0635\u0649 \u062d\u0631\u0627\u0631\u0629: ' + lim(GUARD.tempMax, '\u00B0C') +
      '\u0627\u0644\u062d\u0645\u0644 \u0639\u0644\u0649: ' + relayTxt +
      '\u0645\u0631\u0627\u062a \u0641\u0635\u0644: ' + GUARD.trips;
  }
  return 'Protection: ' + (GUARD.on ? 'ARMED' : 'off') +
    '\nMax AC current: ' + lim(GUARD.acMax, 'mA') +
    '\nMax DC current: ' + lim(GUARD.dcMax, 'mA') +
    '\nMax temperature: ' + lim(GUARD.tempMax, '\u00B0C') +
    '\nLoad relay: ' + relayTxt +
    '\nTrips so far: ' + GUARD.trips;
}
var _wz = { vals: {} };   // wizard scratch: collected values before arming
function startGuardWizard(ar) {
  GUARD.wizard = 1; _wz = { vals: {} };
  return ans('\u0645\u0631\u062d\u0628\u0627ً \u0645\u0639\u0648\u064a\u0632 \u0627\u0644\u062d\u0645\u0627\u064a\u0629. \u0647\u0633\u0623\u0644\u0643 4 \u0623\u0633\u0626\u0644\u0629 \u062b\u0645 \u0623\u0645\u0644\u0627 \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062a.',
             'Protection setup started. I will ask 4 questions, then arm.', ar);
}
function guardWizardReply(q, t, ar) {
  var step = GUARD.wizard;
  // abort at any step
  if (hasArabic(q) ? /الغ|كسل|خروج|كنسل/.test(t) : /cancel|abort|stop|quit|exit/.test(t)) {
    GUARD.wizard = 0; return ans('\u0625\u0644\u063a\u0627\u0621 \u0627\u0644\u0645\u0639\u0648\u064a\u0632.', 'Wizard cancelled.', ar);
  }
  var skip = /skip|none|nothing|لا يوجد|مفيش|مش عايز|تجاوز|تخطي/.test(t) || /^(no|0|لا|skip|none)$/.test(t.trim());
  if (step <= 3) {
    var p = (step === 3) ? parseTemp(q) : parseLimit(q);
    if (skip) { _wz.vals['v' + step] = 0; GUARD.wizard++; return guardWizardAsk(GUARD.wizard, ar); }
    if (!p) return ans('\u0645\u0641\u0647\u0645\u062a\u0634 \u0627\u0644\u0642\u064a\u0645\u0629. \u0645\u0648\u0644\u064a\u0634 \u0631\u0642\u0645 \u0645\u062b\u0627\u0644 "500" \u0648\u0644\u0627 "2" \u0623\u0648 \u0627\u0643\u062a\u0628 "لا يوجد" \u0644\u0644\u062a\u062e\u0637\u064a\u0651.',
        'I did not get a number. Try "500", "2" or "none" to skip.', ar);
    _wz.vals['v' + step] = (step === 3) ? p.v : p.v;
    GUARD.wizard++;
    return guardWizardAsk(GUARD.wizard, ar);
  }
  if (step === 4) {
    var ch = parseRelayCh(q);
    if (ch === -1) return ans('\u0627\u0644\u0642\u0648\u0644 \u0623\u0648\u0644 \u0648\u0644\u0627 \u062a\u0627\u0646\u064a.', 'Say 1 or 2 (or "none").', ar);
    _wz.vals.relayCh = ch;
    GUARD.wizard++;
    // show collected values and ask to confirm
    function lim(v, unit) { return v > 0 ? v + ' ' + unit : 'no limit'; }
    var en = 'Set limits:\n\u2022 AC current: ' + lim(_wz.vals.v1, 'mA') +
      '\n\u2022 DC current: ' + lim(_wz.vals.v2, 'mA') +
      '\n\u2022 Temperature: ' + lim(_wz.vals.v3, '\u00B0C') +
      '\n\u2022 Load relay: ' + (_wz.vals.relayCh ? 'relay ' + _wz.vals.relayCh : 'none') +
      '\nArm protection now? (yes / no)';
    var ar2 = '\u0627\u0644\u062d\u062f\u0648\u062f:\n\u2022 \u062a\u064a\u0627\u0631 AC: ' + lim(_wz.vals.v1, 'mA') +
      '\n\u2022 \u062a\u064a\u0627\u0631 DC: ' + lim(_wz.vals.v2, 'mA') +
      '\n\u2022 \u062d\u0631\u0627\u0631\u0629: ' + lim(_wz.vals.v3, '\u00B0C') +
      '\n\u2022 \u0631\u064a\u0644\u0627\u064a \u0627\u0644\u062d\u0645\u0644: ' + (_wz.vals.relayCh ? '\u0631\u064a\u0644\u0627\u064a ' + _wz.vals.relayCh : '\u0645\u0641\u064a\u0634') +
      '\n\u0623\u0634\u063a\u0644 \u0627\u0644\u062d\u0645\u0627\u064a\u0629 \u062f\u0644\u0648\u0642\u062a\u064a\u061f (\u0646\u0639\u0645 / \u0644\u0627)';
    return ans(ar2, en, ar);
  }
  if (step === 5) {
    if (/^(yes|y|ok|confirm|sure|نعم|اه|أه|ايوه|تمام|شغل|اشغل)/.test(t)) {
      GUARD.acMax = _wz.vals.v1 || 0; GUARD.dcMax = _wz.vals.v2 || 0;
      GUARD.tempMax = _wz.vals.v3 || 0; GUARD.relayCh = _wz.vals.relayCh || 0;
      GUARD.on = true; GUARD.low = null; GUARD.over = null; GUARD.wizard = 0;
      guardSave(); renderGuard();
      return ans('\u062a\u0645! \u0627\u0644\u062d\u0645\u0627\u064a\u0629 \u0634\u063a\u0627\u0644\u0629.\n' + guardSummary(ar),
                 'Done! Protection is ARMED.\n' + guardSummary(false), ar);
    }
    GUARD.wizard = 0;   // anything else = no
    return ans('\u0627\u062a\u0645\u0646\u0639\u062a \u0645\u0646 \u0627\u0644\u062a\u0634\u063a\u064a\u0644 \u0644\u0646\u0641\u0633\u064a\u0627\u064a.', 'OK, not armed. Values discarded.', ar);
  }
  GUARD.wizard = 0;
  return guardSummary(ar);
}
function guardWizardAsk(step, ar) {
  var qs = {
    1: ['\u0623\u0642\u0635\u0649 \u062a\u064a\u0627\u0631 AC \u0627\u0644\u0645\u0633\u0645\u0648\u062d \u0628\u0647 \u0643\u0627\u0645 \u0645\u0644\u064a \u0623\u0645\u0628\u064a\u0631\u061f (\u0642\u0648\u0644 \u0645\u0644\u064a / \u0631\u0642\u0645 / \u0644\u0627 \u062a\u0648\u062c\u062f \u0644\u0644\u062a\u062e\u0637\u064a)',
        'What is the maximum allowed AC current, in milliamps or amps? (say "mA", a number, or "none" to skip)'],
    2: ['\u0623\u0642\u0635\u0649 \u062a\u064a\u0627\u0631 DC \u0627\u0644\u0645\u0633\u0645\u0648\u062d \u0628\u0647 \u0643\u0627\u0645 \u0645\u0644\u064a \u0623\u0645\u0628\u064a\u0631\u061f',
        'What is the maximum allowed DC current, in milliamps or amps? (or "none")'],
    3: ['\u0623\u0642\u0635\u0649 \u062f\u0631\u062c\u0629 \u062d\u0631\u0627\u0631\u0629 \u0645\u0633\u0645\u0648\u062d\u0629 \u0628\u0647\u0627 \u0628\u0627\u0644\u0645\u0626\u0648\u064a\u0629\u061f',
        'What is the maximum allowed temperature, in degrees Celsius? (or "none")'],
    4: ['\u0627\u0644\u062d\u0645\u0644 \u0645\u0639\u0644\u0642 \u0639\u0644\u0649 \u0623\u064a \u0631\u064a\u0644\u0627\u064a\u061f (\u0627\u0644\u0623\u0648\u0644 \u0623\u0648 \u0627\u0644\u062a\u0627\u0646\u064a\u060c \u0648\u0644\u0627 \u062d\u0627\u062c\u0629 \u0644\u0644\u062a\u062e\u0637\u064a)',
        'Which relay is the load on? (1 or 2, or "none")']
  };
  var q = qs[step][ar ? 0 : 1];
  if (step === 5) {
    _wz.vals = { acMax: GUARD.acMax, dcMax: GUARD.dcMax, tempMax: GUARD.tempMax, relayCh: GUARD.relayCh };   // reset scratch
    q = ar ? '\u0645\u0637\u0627\u0628\u0642\u0629 \u0645\u0633\u062d\u0648\u062f\u0629 \u0644\u0644\u062d\u0645\u0627\u064a\u0629. \u0627\u0644\u062d\u062f\u064a\u062b \u0645\u0646 \u0647\u0646\u0627 \u0644\u062a\u062c\u062f\u064a\u062f \u0627\u0644\u0645\u0639\u0644\u0648\u0645\u0627\u062a.' : '';
  }
  return q;
}
function addMsg(text, who) {
  var d = document.createElement('div'); d.className = 'msg ' + who + (hasArabic(text) ? ' rtl' : ''); d.textContent = text;
  $('#chat').appendChild(d); $('#chat').scrollTop = $('#chat').scrollHeight;
}
function stats(field, modeFilter) {
  var a = hist.filter(function (h) { return h.m === modeFilter; }).map(function (h) { return h[field]; });
  if (!a.length) return null;
  var s = a.reduce(function (x, y) { return x + y; }, 0);
  return { n: a.length, avg: s / a.length, min: Math.min.apply(null, a), max: Math.max.apply(null, a) };
}
function live() { var r = state.reading; return (r && r.fresh && (cfg.demo || state.connected)) ? r : null; }
function ans(ar, en, a) { return a ? ar : en; }
function respond(q) {
  var t = q.toLowerCase(), ar = hasArabic(q), r = live(), m = state.mode;
  var has = function (re) { return re.test(t); };

  /* ---- protection wizard in progress ---- */
  if (GUARD.wizard) return guardWizardReply(q, t, ar);

  /* ---- protection commands ---- */
  if (has(/protect|guard|limit|alarm|حماية|حمي|حد|تاكيدات/)) {
    if (has(/set|setup|new|configure|اضبط|ظبط|اعداد|اعد|ضبط/)) { startGuardWizard(ar); return guardWizardAsk(1, ar); }
    if (has(/status|show|see|view|عرض|حالة|شوف/)) return guardSummary(ar);
    if (has(/reset|rearm|clear|تصفيض|تصفيص|ريست|مسح|اعد/)) {
      GUARD.low = null; GUARD.over = null; guardSave(); renderGuard();
      return ans('فُكّ القفل وجاهز الحماية تاني. لو الحد لسه متعدي هي فصل الريلاي فوراً.',
                 'Protection re-armed. If a limit is still exceeded it will trip again immediately.', ar);
    }
    if (has(/off|disarm|disable|اطفي|وقف|عطل/)) {
      GUARD.on = false; GUARD.low = null; GUARD.over = null; guardSave(); renderGuard();
      return ans('تم إيقاف الحماية. هقدر أرجّعها لو قلت "شغل الحماية".',
                 'Protection is now off. Say "arm protection" to bring it back.', ar);
    }
    if (has(/on|arm|enable|شغل|activate|تشغيل/)) {
      if (!GUARD.acMax && !GUARD.dcMax && !GUARD.tempMax) { startGuardWizard(ar); return guardWizardAsk(1, ar); }
      GUARD.on = true; GUARD.low = null; guardSave(); renderGuard();
      return ans('الحماية شغّالة دلوقتي.\n' + guardSummary(false), 'Protection is ARMED.\n' + guardSummary(false), ar);
    }
    return guardSummary(ar);
  }
  if (has(/reset protection|فك القفل|تصفيض الحماية/)) {
    GUARD.low = null; GUARD.over = null; guardSave(); renderGuard();
    return ans('فُكّ القفل وجاهز الحماية تاني.', 'Protection re-armed.', ar);
  }

  if (awaitingClear) {
    awaitingClear = false;
    if (has(/^(yes|y|ok|sure|confirm|اه|أه|ايوه|ايوة|نعم|تمام|امسح|احذف)/)) { clearHist(); return ans('تم مسح السجل.', 'History cleared.', ar); }
    return ans('تمام، ما مسحتش حاجة.', 'OK, nothing was deleted.', ar);
  }
  var live0 = function () { return ans('مفيش قراءة حية دلوقتي. اتأكد إن الموبايل متصل بشبكة RTU-ESP32 وإن الـ Nano شغال.', 'No live reading right now. Check that the phone is on the RTU-ESP32 Wi-Fi and the Nano is running.', ar); };
  // relays (checked early so "turn on relay 1" is not swallowed by the mode-switch "turn" keyword)
  if (has(/relay|ريلاي|قاطع|مفتاح|رحلة/)) {
    var rch = has(/relay\s*1|ريلاي\s*1|قاطع\s*1|channel\s*1|ch\s*1|الاول|الأول/) ? 1
            : has(/relay\s*2|ريلاي\s*2|قاطع\s*2|channel\s*2|ch\s*2|التاني|الثاني/) ? 2 : 0;
    var ron = has(/\bon\b|turn on|enable|activate|شغل|اشغل|افتح|تشغيل|فتح/) && !has(/\boff\b|turn off|disable|اطفي|اقفل|اغلق|اطفح|ايقاف|قفل|اغلاق/);
    var roff = has(/\boff\b|turn off|disable|اطفي|اقفل|اغلق|اطفح|ايقاف|قفل|اغلاق/);
    if (rch && ron) { setRelay(rch, 1); return ans('شغّلت الريلاي ' + rch + '.', 'Turning relay ' + rch + ' ON.', ar); }
    if (rch && roff) { setRelay(rch, 0); return ans('اطفيت الريلاي ' + rch + '.', 'Turning relay ' + rch + ' OFF.', ar); }
    if (rch) return ans('الريلاي ' + rch + ' ' + (relay[rch].conf ? 'شغّال' : 'مطفي') + '.', 'Relay ' + rch + ' is ' + (relay[rch].conf ? 'ON' : 'OFF') + '.', ar);
    return ans('في ريلايهين: CH1 و CH2. قول "شغل الريلاي 1" أو "اطفي الريلاي 2".', 'There are two relays: CH1 and CH2. Say "turn on relay 1" or "turn off relay 2".', ar);
  }
  // mode switching
  var sw = has(/\b(switch|change|set|go to|use|select|turn)\b|غير|حول|اختار|شغل|وضع|مود/);
  if (sw || has(/\bmode\b/)) {
    var nm = has(/\bac\b|متردد|اي سي/) ? 1 : has(/\bdc\b|مستمر|دي سي/) ? 2 : 0;
    if (nm && sw) { setMode(nm); return ans('غيّرت الوضع إلى ' + MODES[nm] + '.', 'Switching to ' + MODES[nm] + ' mode.', ar); }
    if (!nm && has(/\bmode\b|وضع|مود/) && !sw) return ans('الوضع الحالي: ' + MODES[m] + '. تقدر تقولي "غير ل DC" مثلاً.', 'Current mode: ' + MODES[m] + '. Say "switch to DC" to change it.', ar);
  }
  if (has(/^(hi|hello|hey|salam|سلام|اهلا|أهلا|هاي|مرحبا|ازيك)/)) return ans('أهلاً! اسألني عن الجهد أو التيار أو القدرة أو التردد، أو تحكم في الريلايهين، أو قولي "ملخص".', 'Hi! Ask me about voltage, current, power or frequency, control the relays, or say "summary".', ar);
  if (has(/clear|delete|امسح|احذف|مسح/) && has(/hist|log|سجل|تاريخ|قراءات/)) { awaitingClear = true; return ans('متأكد إنك عاوز تمسح كل السجل (' + hist.length + ' قراءة)؟ قول "اه" للتأكيد.', 'Delete all ' + hist.length + ' saved readings? Reply "yes" to confirm.', ar); }
  if (has(/export|excel|xlsx|تصدير|اكسل|إكسل|صدر/)) { exportXlsx(); return ans('بجهز ملف Excel وهحفظه في مجلد Downloads/RTU.', 'Creating the Excel file and saving it to Downloads/RTU.', ar); }
  if (has(/average|avg|mean|متوسط/)) {
    var out = [];
    [1, 2].forEach(function (mm) {
      var s = stats('p', mm);
      if (s) out.push(MODES[mm] + ': avg power ' + s.avg.toFixed(2) + (mm === 1 ? ' VA' : ' W') + ' (min ' + s.min.toFixed(2) + ', max ' + s.max.toFixed(2) + ', ' + s.n + ' readings)');
    });
    return out.length ? out.join('\n') : ans('السجل فاضي لسه.', 'History is empty so far.', ar);
  }
  if (has(/max|highest|peak|اعلى|أعلى|اقصى|أقصى|min|lowest|اقل|أقل/)) {
    var want = has(/min|lowest|اقل|أقل/) ? 'min' : 'max', fld = has(/volt|جهد|فولت/) ? 'v' : has(/curr|amp|تيار|امبير/) ? 'i' : has(/freq|تردد/) ? 'f' : 'p';
    var mm2 = (fld === 'f' && m === 2) ? 1 : m, s2 = stats(fld, mm2);
    if (!s2) return ans('مفيش قراءات محفوظة للوضع ' + MODES[mm2] + ' لسه.', 'No saved ' + MODES[mm2] + ' readings yet.', ar);
    var units = { v: 'V', i: 'mA', f: 'Hz', p: mm2 === 1 ? 'VA' : 'W' };
    return want.toUpperCase() + ' (' + MODES[mm2] + ', ' + s2.n + ' readings): ' + s2[want].toFixed(3) + ' ' + units[fld];
  }
  if (has(/how many|count|كام قراءة|عدد/)) return ans('السجل فيه ' + hist.length + ' قراءة.', 'History has ' + hist.length + ' readings.', ar);
  if (has(/connect|offline|wifi|wi-fi|مش متصل|مش بيتصل|اتصل|الاتصال|واي فاي|مش راضي/))
    return ans('خطوات الاتصال:\n1) شغّل الـ ESP32.\n2) من إعدادات الموبايل اتصل بشبكة RTU-ESP32 (الباسورد 12345678).\n3) لو ظهر "no internet" اختار Stay connected.\n4) تأكد إن العنوان في الإعدادات 192.168.4.1.', 'To connect:\n1) Power the ESP32.\n2) Join the phone to Wi-Fi RTU-ESP32 (password 12345678).\n3) If Android says "no internet", choose Stay connected.\n4) Check the address in Settings is 192.168.4.1.', ar);
  if (has(/power factor|pf|معامل القدرة|معامل|قدرة ظاهرية/)) {
    if (m === 2) return ans('معامل القدرة كمية AC. اتحول لوضع AC الأول.', 'Power factor is an AC quantity. Switch to AC mode first.', ar);
    if (!r) return live0();
    if (r.pf === undefined) return ans('الفيرموير الحالي مش بيبعت معامل القدرة. ارفع كود الـ ESP32 والـ Arduino الجديد (بيحتوي PF).',
                                        'This ESP32 firmware does not send power factor. Re-flash the merged ESP32 + Arduino sketches.', ar);
    var kind = r.pf < 0 ? 'capacitive (negative)' : r.pf < 0.5 ? 'poor' : r.pf < 0.9 ? 'inductive' : 'good';
    return ans('معامل القدرة الحالي: ' + r.pf.toFixed(3) + ' (' + kind + ')', 'Power factor: ' + r.pf.toFixed(3) + ' (' + kind + ')', ar);
  }
  if (has(/vibr|اهتز|اهتزاز|transformer|الترانس|محو[لل]/)) {
    if (!r) return live0();
    if (r.pzPtp === undefined) return ans('بيانات الاهتزاز مش متاحة — الفيرموير القديم. ارفع الكود الجديد على اللوحتين.',
                                           'Vibration data is not available \u2014 old firmware. Re-flash both boards with the merged sketches.', ar);
    var vz = PZ.state === 'run' ? 'running (vibrating normally)' : PZ.state === 'idle' ? 'idle \u2014 no vibration' : PZ.state === 'event' ? 'EVENT \u2014 spike detected' : 'unknown';
    var vza = PZ.state === 'run' ? 'شغال (اهتزاز طبيعي)' : PZ.state === 'idle' ? 'ساكن — مفيش اهتزاز' : PZ.state === 'event' ? 'حدث — سبايك!' : 'غير معروف';
    var evTxt = PZ.events.length ? ' \u00B7 last event: ' + fmtTime(PZ.events[PZ.events.length - 1].t) + ' (' + PZ.events[PZ.events.length - 1].type + ', ' + (PZ.events[PZ.events.length - 1].mag || 0) + ')'
                                 : ' \u00B7 no events logged yet';
    var evTxtA = PZ.events.length ? ' \u00B7 آخر حدث: ' + fmtTime(PZ.events[PZ.events.length - 1].t) : ' \u00B7 مفيش أحداث لحد دلوقتي';
    return ans('الاهتزاز: ' + vza + '، المستوى ' + Math.round(r.pzPtp) + ' counts (المتوسط ' + r.pz.toFixed(0) + ')' + evTxtA,
               'Vibration: ' + vz + ', level ' + Math.round(r.pzPtp) + ' counts (mean ' + r.pz.toFixed(0) + ')' + evTxt + ' \u00B7 total events: ' + PZ.events.length, ar);
  }
  if (has(/temp|thermal|heat|درجة الحرارة|حرارة|سخونة|سخن/)) {
    if (!r) return live0();
    return ans('درجة الحرارة الحالية: ' + r.tC.toFixed(2) + ' \u00B0C', 'Current temperature: ' + r.tC.toFixed(2) + ' \u00B0C', ar);
  }
  if (has(/volt|جهد|فولت/)) {
    if (!r) return live0();
    var vs = r.v.toFixed(m === 1 ? 1 : 3) + ' V';
    var note = m === 1 ? (r.v < 198 ? ' (منخفض)' : r.v > 242 ? ' (مرتفع)' : ' (طبيعي)') : '';
    var noteE = m === 1 ? (r.v < 198 ? ' (low)' : r.v > 242 ? ' (high)' : ' (normal)') : '';
    return ans('الجهد ' + MODES[m] + ' الحالي: ' + vs + note, MODES[m] + ' voltage: ' + vs + noteE, ar);
  }
  if (has(/curr|amp|تيار|امبير/)) {
    if (!r) return live0(); var c = fmtCurrent(r.iMa);
    return ans('التيار الحالي: ' + c[0] + ' ' + c[1], 'Current: ' + c[0] + ' ' + c[1], ar);
  }
  if (has(/power|watt|قدرة|قدره|واط/)) {
    if (!r) return live0(); var p = fmtPower(r.p, m);
    return ans('القدرة الكلية (V x I): ' + p[0] + ' ' + p[1], 'Total power (V x I): ' + p[0] + ' ' + p[1], ar);
  }
  if (has(/freq|hz|hertz|تردد|هرتز/)) {
    if (m === 2) return ans('إنت في وضع DC. التردد بيتعرض في وضع AC فقط.', 'You are in DC mode. Frequency is shown in AC mode.', ar);
    if (!r) return live0(); var f = fmtFreq(r.f);
    if (r.f === 0) return ans('مفيش إشارة على مدخل التردد.', 'No signal on the frequency input.', ar);
    return ans('التردد: ' + f[0] + ' ' + f[1] + ' (الزمن الدوري ' + (1000 / r.f).toFixed(3) + ' ms)', 'Frequency: ' + f[0] + ' ' + f[1] + ' (period ' + (1000 / r.f).toFixed(3) + ' ms)', ar);
  }
  if (has(/summary|status|all|everything|report|ملخص|حالة|كل|تقرير|قراءات|ايه الاخبار/)) {
    if (!r) return live0();
    var lines = [ans('الوضع: ', 'Mode: ', ar) + MODES[m] + (r.demo ? ' (demo)' : '')];
    lines.push('V = ' + r.v.toFixed(m === 1 ? 1 : 3) + ' V'); var cc = fmtCurrent(r.iMa); lines.push('I = ' + cc[0] + ' ' + cc[1]); var pp = fmtPower(r.p, m); lines.push('P = ' + pp[0] + ' ' + pp[1]);
    if (m === 1) { lines.push('f = ' + r.f.toFixed(2) + ' Hz'); if (r.pf !== undefined) lines.push('PF = ' + r.pf.toFixed(3)); }
    if (r.pzPtp !== undefined) lines.push('vibration = ' + Math.round(r.pzPtp) + ' cts (' + (PZ.state === 'run' ? 'running' : PZ.state === 'event' ? 'EVENT' : 'idle') + ')');
    lines.push('T = ' + r.tC.toFixed(2) + ' \u00B0C');
    lines.push(ans('الريلاي 1: ' + (relay[1].conf ? 'شغّال' : 'مطفي') + '، الريلاي 2: ' + (relay[2].conf ? 'شغّال' : 'مطفي'), 'Relay 1: ' + (relay[1].conf ? 'ON' : 'OFF') + ', Relay 2: ' + (relay[2].conf ? 'ON' : 'OFF'), ar));
    if (GUARD.on || GUARD.trips) lines.push(ans('الحماية: ' + (GUARD.low ? 'مفصولة (قول "فك القفل")' : 'شغّالة'), 'Protection: ' + (GUARD.low ? 'TRIPPED (say "reset protection")' : 'armed'), ar));
    lines.push(ans('السجل: ' + hist.length + ' قراءة', 'History: ' + hist.length + ' readings', ar));
    return lines.join('\n');
  }
  if (has(/what can you|help|ماذا|تعمل ايه|بتعمل ايه|مساعدة|ساعدني/)) return ans('أقدر: أقرأ الجهد والتيار والقدرة وتردد الشبكة ودرجة الحرارة ومعامل القدرة والاهتزاز، أغيّر الوضع (AC/DC)، أتحكم في الريلايهين (CH1/CH2)، أضبط حدود الحماية وأفصل الريلاي لو اتعدت، أحسب المتوسط والأعلى والأقل من السجل، أصدّر Excel، وأمسح السجل. أنا مساعد مدمج بيشتغل أوفلاين، مش نموذج لغوي كبير.', 'I can read the live voltage, current, power, mains frequency, temperature, power factor and vibration, switch mode (AC/DC), control the two relays (CH1/CH2), set protection limits and trip the load relay when they are exceeded, give average/min/max from history, export Excel and clear history. I am a built-in offline assistant, not a large language model.', ar);
  return ans('مفهمتش السؤال. جرّب: "الجهد كام؟"، "غير ل DC"، "شغل الريلاي 1"، "ملخص"، "اضبط الحماية"، "متوسط القدرة"، أو "ازاي اتصل؟". أنا مساعد مدمج أوفلاين بقدرات محدودة.', 'I did not understand. Try: "what is the voltage?", "switch to DC", "turn on relay 1", "summary", "set up protection", "average power" or "how do I connect?". I am a small offline assistant with limited abilities.', ar);
}
function sendChat(text) {
  text = text.trim(); if (!text) return;
  addMsg(text, 'me');
  setTimeout(function () { var a; try { a = respond(text); } catch (e) { a = 'Error: ' + e.message; } addMsg(a, 'bot'); }, 250);
}

/* ---------- navigation + init ---------- */
var _chatGreeted = false;   // has the proactive protection ask been shown?
function showPage(p) {
  $$('.page').forEach(function (e) { e.classList.remove('active'); });
  $('#page-' + p).classList.add('active');
  $$('.bar button').forEach(function (b) { b.classList.toggle('active', b.dataset.p === p); });
  if (p === 'hist') renderHist();
  if (p === 'dash') drawTrend();
  if (p === 'temp') renderTemp();
  if (p === 'pf') renderPf();                                   // ADDED: PF page
  if (p === 'vib') renderVib();                                 // ADDED: vibration page
  if (p === 'ai') chatOnEnter();
  if (p === 'apirtu' && window.RtuApi) RtuApi.onEnter();       // ADDED: API RTU page
  if (p === 'logic' && window.RtuLogic) RtuLogic.onEnter();    // ADDED: block logic page
}
function chatOnEnter() {
  // a latched trip is always surfaced first, once
  if (GUARD.low && !_chatSeenTrip) {
    _chatSeenTrip = true;
    var lt = GUARD.lastTrip;
    addMsg('\u26A0 Protection tripped at ' + (lt ? fmtTime(lt.at) : '?') + ': ' + GUARD.low.what +
      ' exceeded ' + GUARD.low.limit + '. Relay ' + GUARD.relayCh + ' is OFF and latched.' +
      ' Say "reset protection" to re-arm.', 'bot');
    return;
  }
  // otherwise, if protection was never configured, offer to set it up (once)
  if (!_chatGreeted) {
    _chatGreeted = true;
    if (!GUARD.on && !GUARD.acMax && !GUARD.dcMax && !GUARD.tempMax) {
      addMsg('I can also protect your system: tell me the maximum AC current, DC current and temperature, and which relay the load is on. If a limit is exceeded I turn that relay OFF automatically.\n\nأقدر كمان أحمي نظامك: قولّي أقصى تيار AC و DC ودرجة الحرارة والريلاي اللي عليه الحمل، وأنا أفصله لو اتعدى الحد. اضغط "Set up protection" أو اكتب "اضبط الحماية".', 'bot');
    } else if (!GUARD.on) {
      addMsg('Protection limits are saved but currently disarmed. Say "arm protection" to enable them again.\n\nالحدود محفوظة بس الحماية مطفية. اكتب "شغل الحماية" لإرجاعها.', 'bot');
    }
  }
}
function init() {
  $$('.bar button').forEach(function (b) { b.onclick = function () { showPage(b.dataset.p); }; });
  $$('#modeSeg button').forEach(function (b) { b.onclick = function () { setMode(Number(b.dataset.m)); }; });
  $('#r1').onclick = function () { setRelay(1, relay[1].req ? 0 : 1); };
  $('#r2').onclick = function () { setRelay(2, relay[2].req ? 0 : 1); };
  $('#settingsBtn').onclick = openSettings;
  $('#logicBtn').onclick = function () { showPage('logic'); };   // ADDED: block logic page
  $('#modal').onclick = function (e) { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); };
  $('#exportBtn').onclick = exportXlsx;
  $('#clearBtn').onclick = function () {
    if (!hist.length) { toast('History is already empty'); return; }
    confirmSheet('Clear history?', 'This deletes all ' + hist.length + ' saved readings from the phone. Export first if you need them.', 'Delete all', clearHist);
  };
  $('#logToggle').checked = cfg.log;
  $('#logToggle').onchange = function () { cfg.log = this.checked; localStorage.setItem('rtu_log', cfg.log ? '1' : '0'); };
  $('#chatForm').onsubmit = function (e) { e.preventDefault(); var i = $('#chatInput'); var v = i.value; i.value = ''; sendChat(v); };
  var chips = ['Set up protection', 'Summary', 'Voltage?', 'Current?', 'Power?', 'Power factor?', 'Vibration?', 'Frequency?', 'Switch to DC', 'Turn on relay 1', 'ملخص', 'اضبط الحماية', 'الجهد كام؟'];
  $('#chips').innerHTML = chips.map(function (c) { return '<button type="button">' + c + '</button>'; }).join('');
  $$('#chips button').forEach(function (b) { b.onclick = function () { sendChat(b.textContent); }; });
  addMsg('Hi! I am the RTU assistant. I run on this phone with no internet. I can read the live values, switch mode, control the relays and export Excel. I am a rule-based assistant, not a large language model.\n\nأهلاً! أنا مساعد RTU بشتغل على الموبايل من غير إنترنت.', 'bot');
  render(); renderRelays(); renderGuard(); setConn(cfg.demo ? 'demo' : 'off'); renderHist();
  if (window.RtuApi) RtuApi.init();        // ADDED: API RTU page
  if (window.RtuLogic) RtuLogic.init();    // ADDED: block logic page
  bridge('bindWifi').catch(function () {});
  poll(); setInterval(poll, 1000);
  pollRelay(); setInterval(pollRelay, 2000);
  setInterval(logTick, 5000);
  setInterval(function () { if (histDirty) saveHist(); }, 15000);
  document.addEventListener('visibilitychange', function () { if (document.hidden && histDirty) saveHist(); else bridge('bindWifi').catch(function () {}); });
  document.addEventListener('pause', function () { if (histDirty) saveHist(); }, false);
  document.addEventListener('resume', function () { bridge('bindWifi').catch(function () {}); }, false);
}
document.addEventListener('DOMContentLoaded', init);
