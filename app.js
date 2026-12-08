'use strict';
/* Roadwatch – drowsiness logic. Everything runs locally; there is no network, storage or logging code here.
   Thresholds are in CFG / SENS. measure() and update() only need FaceMesh landmarks + frame size, so a hardware
   camera can feed them later. */
(() => {
const $ = id => document.getElementById(id);
const EYE_L = [362,385,387,263,373,380], EYE_R = [33,160,158,133,153,144];
const LID_L = [362,382,381,380,374,373,390,249,263,466,388,387,386,385,384,398], LID_R = [33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246];
const LIP = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const SENS = { low: { ratio: 0.68 }, normal: { ratio: 0.72 }, high: { ratio: 0.78 } };   // fraction of the driver's own open-eye EAR
const CFG = { closeAlarmS: 2.0, blinkMaxS: 0.5, earMin: 0.15, earMax: 0.27, earDefault: 0.20, openOn: 0.11, openOff: 0.085, jawGain: 1.03, yawnS: 1.0, yawnGapS: 0.35, pitchDev: 15, yawAway: 35, rollDeg: 25, headS: 1.5, awayS: 3,
  perclosWinS: 60, yawnWinS: 300, noFaceCautionS: 3, noFaceAlarmS: 6, calibS: 4, alertScore: 70, cautionScore: 35 };
const S = { running:false, looping:false, busy:false, calib:null, base:{}, cal0:0, lastT:0, e:null, mar:0, mo:0, yawnLast:0, isClosed:false, closedAt:null, yawnAt:null, yawnLatched:false,
  headAt:null, awayAt:null, noFaceAt:null, pc:[], yawns:[], blinks:[], slow:[], tr:[], events:[], alerts:0, longest:0, level:'idle', disp:0, lastBeep:0, lastUI:0, lastTr:0,
  stream:null, fm:null, ac:null, lock:null, night:false, dark:false, luma:128, lumaT:0, proc:null, small:null, expSet:false, fc:0, fpsT:0, fps:0,
  cvBg:'#dde7ec', col:{ ok:'#0f8f72', warn:'#b86e00', bad:'#d62839', dim:'#4d6572' }, q:null };
const video = $('cam'), cv = $('view'), ctx = cv.getContext('2d');
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
const pct = (a, p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const thrOf = () => clamp(S.base.ear * (SENS[$('sens').value] || SENS.normal).ratio, CFG.earMin, CFG.earMax);   // EAR below this = eye closed
const setBody = l => { document.body.dataset.level = l; };
const say = (t, h) => { $('status').textContent = t; if (h !== undefined) $('hint').textContent = h; };
const log = t => {
  const n = new Date(), p = v => String(v).padStart(2, '0');
  S.events.unshift(p(n.getHours()) + ':' + p(n.getMinutes()) + ':' + p(n.getSeconds()) + '  ' + t); S.events.length = Math.min(S.events.length, 8);
  const ol = $('events'); ol.textContent = '';
  S.events.forEach(e => { const li = document.createElement('li'); li.textContent = e; ol.appendChild(li); });
};

/* ---- measurements (3D landmarks, so a turned head distorts them less) ---- */
function measure(lm, w, h) {
  const P = i => ({ x: lm[i].x * w, y: lm[i].y * h, z: lm[i].z * w });
  const d = (a, b) => { const A = P(a), B = P(b); return Math.hypot(A.x - B.x, A.y - B.y, A.z - B.z); };
  const earOf = k => (d(k[1], k[5]) + d(k[2], k[4])) / (2 * d(k[0], k[3]));
  const deg = r => r * 180 / Math.PI;
  const A = P(234), B = P(454), T = P(10), C = P(152), E1 = P(33), E2 = P(263), N = P(1);
  return {
    ear: (earOf(EYE_L) + earOf(EYE_R)) / 2,
    mar: d(13, 14) / d(78, 308),
    mo: d(13, 14) / d(10, 152),            // lip gap / face height: no eye landmarks involved
    jaw: d(2, 152) / d(234, 454),          // nose base to chin / cheek width: still valid with sunglasses
    yaw: deg(Math.atan2(B.z - A.z, B.x - A.x)),
    pitch: deg(Math.atan2(C.z - T.z, C.y - T.y)),
    roll: deg(Math.atan2(B.y - A.y, B.x - A.x)),   // from the cheeks, not the eyes
    size: Math.hypot(A.x - B.x, A.y - B.y) / w, cx: N.x / w, cy: N.y / h
  };
}

function update(m, now) {
  const dt = Math.min(0.5, (now - (S.lastT || now)) / 1000); S.lastT = now;
  S.e = S.e == null ? m.ear : S.e + 0.55 * (m.ear - S.e);          // light smoothing against landmark jitter
  S.mar = S.mar + 0.5 * (m.mar - S.mar); S.mo = S.mo + 0.5 * (m.mo - S.mo);
  if (S.calib) {
    if (Math.abs(m.yaw) < 20) S.calib.s.push(m);
    const el = (now - S.calib.t0) / 1000;
    say('Calibrating', Math.abs(m.yaw) < 20 ? 'Look at the road with eyes open and mouth closed. ' + Math.max(0, Math.ceil(CFG.calibS - el)) + ' s' : 'Face the camera for a moment.');
    if (el >= CFG.calibS && S.calib.s.length >= 25) {
      const s = S.calib.s;
      S.base = { ear: pct(s.map(x => x.ear), 0.8), jaw: med(s.map(x => x.jaw)), pitch: med(s.map(x => x.pitch)), yaw: med(s.map(x => x.yaw)) };
      if (!$('sun').checked && S.base.ear < 0.2) { S.base = {}; S.calib = { t0: now, s: [] }; log('Calibration retry: open your eyes fully'); return { level: 'calib', score: 0, m }; }
      S.cal0 = S.base.ear; S.calib = null; S.e = null; log('Calibrated (open-eye EAR ' + S.cal0.toFixed(2) + ')');
    }
    return { level: 'calib', score: 0, m };
  }
  const yawD = Math.abs(m.yaw - (S.base.yaw || 0)), pitchD = m.pitch - (S.base.pitch || 0);
  const away = yawD > CFG.yawAway;                                  // head turned: eye and mouth readings are unreliable
  const nod = Math.abs(pitchD) > CFG.pitchDev || Math.abs(m.roll) > CFG.rollDeg;
  const thr = thrOf();
  const usable = !$('sun').checked && !away;
  const was = S.isClosed;
  S.isClosed = usable && (was ? S.e < thr * 1.08 : S.e < thr);       // hysteresis: needs a clear reopen
  if (S.isClosed && !was) S.closedAt = now;
  if (!S.isClosed && was) {
    const dur = now - S.closedAt;
    if (dur > 60 && dur < CFG.blinkMaxS * 1000) S.blinks.push(now);   // a blink: logged, never scored
    if (dur >= 1000) log('Eyes closed ' + (dur / 1000).toFixed(1) + ' s');
    S.closedAt = null;
  }
  if (!usable) S.closedAt = null;
  const closeS = S.isClosed ? (now - S.closedAt) / 1000 : 0;
  S.longest = Math.max(S.longest, closeS);
  S.pc.push([now, dt, S.isClosed && closeS > CFG.blinkMaxS ? 1 : 0]);   // closures under 0.5 s (blinks) are not counted
  const win = t => now - t < CFG.perclosWinS * 1000;
  while (S.pc.length && !win(S.pc[0][0])) S.pc.shift();
  S.blinks = S.blinks.filter(win); S.slow = S.slow.filter(win);
  const tot = S.pc.reduce((a, r) => a + r[1], 0), cl = S.pc.reduce((a, r) => a + r[1] * r[2], 0);
  const perclos = tot > 0 ? cl / tot : 0;
  if (usable && !S.isClosed && S.level === 'ok' && S.e > S.base.ear * 0.92)   // baseline follows slow lighting/pose drift
    S.base.ear = clamp(S.base.ear + 0.002 * (S.e - S.base.ear), S.cal0 * 0.85, S.cal0 * 1.15);

  const cand = !away && S.mo > (S.yawnAt != null ? CFG.openOff : CFG.openOn) && m.jaw > (S.base.jaw || 0) * CFG.jawGain;
  if (cand) {
    S.yawnLast = now; S.yawnAt = S.yawnAt ?? now;
    if (!S.yawnLatched && (now - S.yawnAt) / 1000 >= CFG.yawnS) { S.yawnLatched = true; S.yawns.push(now); log('Yawn'); }
  } else if (S.yawnAt != null && (now - S.yawnLast) / 1000 > CFG.yawnGapS) { S.yawnAt = null; S.yawnLatched = false; }   // brief dropouts don't reset a yawn
  S.yawns = S.yawns.filter(t => now - t < CFG.yawnWinS * 1000);

  S.headAt = nod ? (S.headAt ?? now) : null; S.awayAt = away ? (S.awayAt ?? now) : null;
  const headS = S.headAt ? (now - S.headAt) / 1000 : 0, awayS = S.awayAt ? (now - S.awayAt) / 1000 : 0;
  const closePart = clamp((closeS - CFG.blinkMaxS) / (CFG.closeAlarmS - CFG.blinkMaxS), 0, 1) * 40;
  const other = Math.min(1, perclos / 0.20) * 40 + Math.min(3, S.yawns.length) / 3 * 25 + Math.min(1, headS / CFG.headS) * 20 + Math.min(1, awayS / CFG.awayS) * 20;
  const score = Math.min(100, other + closePart);
  const alarm = closeS >= CFG.closeAlarmS || headS >= CFG.headS * 1.5 || other >= CFG.alertScore;   // eyes alone alarm at exactly 2 s
  const level = alarm ? 'alert' : score >= CFG.cautionScore ? 'caution' : 'ok';
  return { level, score, m, thr, perclos, closeS, pitchD, yawD, headS, away };
}

/* ---- theme and night vision ---- */
const clockNight = () => { const h = new Date().getHours(); return h >= 19 || h < 6; };
function setTheme(dark) {
  const r = document.documentElement; r.dataset.theme = dark ? 'night' : 'day';
  const cs = getComputedStyle(r), g = n => cs.getPropertyValue(n).trim();
  S.cvBg = g('--canvas') || '#0b1720'; S.col = { ok: g('--ok'), warn: g('--warn'), bad: g('--bad'), dim: g('--dim') };
}
function sampleLight(now) {
  if (now - S.lumaT < 500 || video.readyState < 2) return; S.lumaT = now;
  const c = S.small || (S.small = Object.assign(document.createElement('canvas'), { width: 32, height: 24 }));
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(video, 0, 0, 32, 24);
  const d = x.getImageData(0, 0, 32, 24).data; let t = 0;
  for (let i = 0; i < d.length; i += 4) t += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  S.luma += (t / 768 - S.luma) * 0.4;
  S.dark = S.dark ? S.luma < 85 : S.luma < 60;
  const mode = $('nv').value;
  S.night = mode === 'on' || (mode === 'auto' && S.dark);
  setTheme(S.dark || clockNight());
  const t0 = S.stream && S.stream.getVideoTracks()[0];
  if (t0 && S.night !== S.expSet) {
    S.expSet = S.night;
    try { const cap = t0.getCapabilities && t0.getCapabilities();
      if (cap && cap.exposureCompensation) t0.applyConstraints({ advanced: [{ exposureCompensation: S.night ? cap.exposureCompensation.max * 0.7 : 0 }] }).catch(() => {}); } catch (_) {}
  }
}
function enhanced() {
  const w = video.videoWidth, h = video.videoHeight, f = 'filter' in CanvasRenderingContext2D.prototype;
  const c = S.proc || (S.proc = document.createElement('canvas'));
  if (c.width !== w) { c.width = w; c.height = h; }
  const x = c.getContext('2d', { willReadFrequently: !f });
  const g = Math.min(3.5, Math.max(1.4, 110 / Math.max(S.luma, 12)));
  if (f) { x.filter = 'brightness(' + g.toFixed(2) + ') contrast(1.2)'; x.drawImage(video, 0, 0, w, h); x.filter = 'none'; }
  else {
    x.drawImage(video, 0, 0, w, h); const im = x.getImageData(0, 0, w, h), d = im.data;
    const lut = new Uint8ClampedArray(256).map((_, i) => 255 * Math.pow(i / 255, 1 / g));
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    x.putImageData(im, 0, 0);
  }
  return c;
}

/* ---- drawing ---- */
function outline(lm, idx, w, h) {
  ctx.beginPath(); idx.forEach((i, k) => { const x = lm[i].x * w, y = lm[i].y * h; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.closePath(); ctx.stroke();
}
function drawFace(lm, w, h, r) {
  const k = w / 640; ctx.lineWidth = 2.5 * k; ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.4; ctx.strokeStyle = S.col.dim; outline(lm, OVAL, w, h); ctx.globalAlpha = 1;
  ctx.strokeStyle = S.isClosed ? S.col.bad : S.col.ok; outline(lm, LID_L, w, h); outline(lm, LID_R, w, h);
  ctx.strokeStyle = S.yawnAt ? S.col.warn : S.col.ok; outline(lm, LIP, w, h);
}
function drawTrace(now) {
  const c = $('trace'), x = c.getContext('2d'), W = c.width, H = c.height, T = 20000;
  x.clearRect(0, 0, W, H); x.lineWidth = 2; x.lineJoin = 'round';
  const line = (i, max, col) => { x.strokeStyle = col; x.beginPath(); S.tr.forEach((p, k) => { const px = W - (now - p[0]) / T * W, py = H - 8 - clamp(p[i] / max, 0, 1) * (H - 16); k ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke(); };
  if (S.base.ear) { const y = H - 8 - clamp(thrOf() / 0.45, 0, 1) * (H - 16); x.setLineDash([6, 5]); x.strokeStyle = S.col.bad; x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); x.setLineDash([]); }
  line(1, 0.45, S.col.ok); line(2, 1, S.col.warn);
}

/* ---- per-frame ---- */
function onResults(res) {
  if (!S.running) return;
  const now = performance.now(), w = video.videoWidth, h = video.videoHeight;
  if (cv.width !== w) { cv.width = w; cv.height = h; }
  S.fc++; if (now - S.fpsT > 1000) { S.fps = Math.round(S.fc * 1000 / (now - S.fpsT)); S.fc = 0; S.fpsT = now; }
  const lm = res.multiFaceLandmarks && res.multiFaceLandmarks[0];
  ctx.fillStyle = S.cvBg; ctx.fillRect(0, 0, w, h);
  if ($('img').checked) ctx.drawImage(S.night && S.proc ? S.proc : video, 0, 0, w, h);
  if (!lm) {
    S.q = null; S.noFaceAt = S.noFaceAt ?? now; S.closedAt = null; S.isClosed = false;
    const s = (now - S.noFaceAt) / 1000;
    return render({ level: s >= CFG.noFaceAlarmS ? 'alert' : s >= CFG.noFaceCautionS ? 'caution' : (S.calib ? 'calib' : 'ok'), score: Math.min(100, s * 12) },
      s >= CFG.noFaceCautionS ? 'Face not visible' : (S.calib ? 'Calibrating' : null), 'Keep your face in view of the camera.');
  }
  S.noFaceAt = null;
  const m = measure(lm, w, h); S.q = m;
  const r = update(m, now);
  drawFace(lm, w, h, r);
  render(r);
}

const TEXT = { ok: ['Awake', 'Eyes open, head steady.'], caution: ['Getting tired', 'Plan a break at the next safe stop.'], alert: ['Wake up. Pull over', 'Stop at the next safe place and rest.'], calib: ['Calibrating', ''] };
const chip = (id, t, ok) => { const e = $(id); e.textContent = t; e.className = ok == null ? '' : ok ? 'ok' : 'bad'; };
function render(r, title, hint) {
  const now = performance.now();
  if (r.level !== S.level) {
    if (r.level === 'alert') { S.alerts++; log('Alarm: wake up'); } else if (r.level === 'caution') log('Getting tired');
    S.level = r.level; setBody(r.level);
  }
  if (r.level === 'alert' && now - S.lastBeep > 900) { S.lastBeep = now; beep(); }
  if (now - S.lastTr > 100) { S.lastTr = now; S.tr.push([now, S.e ?? 0, S.mar]); while (S.tr.length && now - S.tr[0][0] > 20000) S.tr.shift(); drawTrace(now); }
  if (now - S.lastUI < 100) return; S.lastUI = now;
  S.disp += (r.score - S.disp) * 0.25;
  $('needle').style.setProperty('--pos', S.disp.toFixed(1) + '%');
  $('meterbox').setAttribute('aria-valuenow', Math.round(S.disp));
  $('nvTag').hidden = !S.night;
  if (r.level !== 'calib') say(title || TEXT[r.level][0], hint || TEXT[r.level][1]);
  const q = S.q;
  chip('qLight', S.luma < 35 ? 'Light: too dark' : S.luma > 210 ? 'Light: too bright' : 'Light: good', S.luma >= 35 && S.luma <= 210);
  chip('qFace', !q ? 'Face: not found' : q.size < 0.18 ? 'Face: move closer' : q.size > 0.7 ? 'Face: move back' : Math.abs(q.cx - 0.5) > 0.22 ? 'Face: centre it' : 'Face: good',
    !!q && q.size >= 0.18 && q.size <= 0.7 && Math.abs(q.cx - 0.5) <= 0.22);
  chip('qFps', 'Speed: ' + S.fps + ' fps', S.fps >= 10);
  $('viewbox').classList.toggle('good', !!q && q.size >= 0.18 && q.size <= 0.7);
  if (r.m) {
    $('mEar').textContent = $('sun').checked ? 'Off (sunglasses)' : S.base.ear ? Math.round(clamp(S.e / S.base.ear, 0, 1.3) * 100) + '%' : r.m.ear.toFixed(2);
    $('mMar').textContent = S.mar.toFixed(2) + (S.yawnAt ? ' yawning' : '');
    $('mHead').textContent = r.pitchD == null ? '–' : Math.round(r.pitchD) + '° / ' + Math.round(r.yawD) + '°';
    $('mPc').textContent = r.perclos == null || $('sun').checked ? '–' : Math.round(r.perclos * 100) + '%';
    $('mBlink').textContent = S.blinks.length;
  }
  $('mYawn').textContent = S.yawns.length; $('mLong').textContent = S.longest.toFixed(1) + ' s'; $('mAlarm').textContent = S.alerts;
}

function beep() {
  if (!$('snd').checked) return;
  try { navigator.vibrate && navigator.vibrate([250, 100, 250]); } catch (_) {}
  const a = S.ac; if (!a) return;
  const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
  o.type = 'square'; o.frequency.value = 880;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  o.connect(g); g.connect(a.destination); o.start(); o.stop(t + 0.4);
}

async function loop() {
  if (!S.running || document.hidden) { S.looping = false; return; }
  S.looping = true;
  if (video.readyState >= 2 && !S.busy) {
    S.busy = true;
    try { sampleLight(performance.now()); await S.fm.send({ image: S.night ? enhanced() : video }); } catch (_) { say('Detection stopped', 'Reload the page and try again.'); }
    S.busy = false;
  }
  if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(loop); else requestAnimationFrame(loop);
}
const kick = () => { if (S.running && !S.looping) loop(); };

function calibrate() { S.calib = { t0: performance.now(), s: [] }; S.base = {}; S.e = null; S.isClosed = false; setBody('calib'); S.level = 'calib'; S.closedAt = S.yawnAt = S.headAt = S.awayAt = null; }

async function start() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('Camera unavailable', 'Open this page over HTTPS or on localhost.'); return; }
  $('go').disabled = true;
  try {
    S.ac = S.ac || new (window.AudioContext || window.webkitAudioContext)(); await S.ac.resume();
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    video.srcObject = S.stream; await video.play();
    if (!S.fm) {
      S.fm = new FaceMesh({ locateFile: f => 'vendor/' + f });
      S.fm.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: 0.6, minTrackingConfidence: 0.6 });
      S.fm.onResults(onResults);
    }
    S.running = true; S.lastT = 0; S.pc = []; S.tr = []; calibrate();
    try { S.lock = await navigator.wakeLock.request('screen'); } catch (_) {}
    $('go').textContent = 'Stop monitoring'; $('recal').disabled = false; $('drive').disabled = false; loop();
  } catch (e) {
    say(e.name === 'NotAllowedError' ? 'Camera blocked' : 'Camera error',
      e.name === 'NotAllowedError' ? 'Allow camera access for this site in your browser settings, then press Start.' : 'No usable camera found.');
  }
  $('go').disabled = false;
}

function stop() {
  S.running = false;
  if (S.stream) S.stream.getTracks().forEach(t => t.stop());
  S.stream = null; video.srcObject = null;
  if (S.lock) { S.lock.release().catch(() => {}); S.lock = null; }
  S.level = 'idle'; setBody('idle'); S.disp = 0; S.night = false; S.expSet = false; S.q = null; $('nvTag').hidden = true; setTheme(clockNight());
  $('needle').style.setProperty('--pos', '0%'); ctx.fillStyle = S.cvBg; ctx.fillRect(0, 0, cv.width, cv.height);
  document.body.classList.remove('drive'); $('drive').textContent = 'Drive mode'; $('drive').disabled = true;
  say('Stopped', 'Camera released. Nothing was saved.');
  $('go').textContent = 'Start monitoring'; $('recal').disabled = true;
}

function clearData() {
  S.yawns = []; S.pc = []; S.blinks = []; S.slow = []; S.tr = []; S.events = []; S.alerts = 0; S.longest = 0;
  $('events').innerHTML = ''; const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Nothing yet.'; $('events').appendChild(li);
  ['mYawn', 'mAlarm'].forEach(i => { $(i).textContent = '0'; }); $('mLong').textContent = '0.0 s'; $('mPc').textContent = '–'; $('mBlink').textContent = '–';
}

setTheme(clockNight());
$('go').addEventListener('click', () => S.running ? stop() : start());
$('recal').addEventListener('click', () => { calibrate(); log('Recalibrating'); });
$('clear').addEventListener('click', clearData);
$('sun').addEventListener('change', () => {   // eyes hidden: ignore them, and let the tracker accept a less certain face
  const on = $('sun').checked; S.isClosed = false; S.closedAt = null;
  if (S.fm) S.fm.setOptions({ maxNumFaces: 1, refineLandmarks: true, minDetectionConfidence: on ? 0.4 : 0.6, minTrackingConfidence: on ? 0.4 : 0.6 });
  if (S.running) log(on ? 'Sunglasses mode: tracking yawns and head only' : 'Sunglasses mode off: tracking eyes again');
});
$('drive').addEventListener('click', () => { const on = document.body.classList.toggle('drive'); $('drive').textContent = on ? 'Exit drive mode' : 'Drive mode'; });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.running) say('Paused', 'Monitoring only works while this screen stays open.'); else kick(); });
window.addEventListener('pagehide', stop);
})();
