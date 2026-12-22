import { $, esc, dist, bearing, move, toast, db, DEMO, hooks } from './util.js';
import { Streets, Guide } from './streets.js';
import { startReview, drawPhotos, addPhoto, retryLookups, importFiles, photos, loadPhotos, onPhotos } from './photos.js';
import { drawExport } from './export.js';

const S = { streets: null, pos: null, heading: null, acc: null, route: null, guide: null, driving: false, track: [] };
let AREA = '', areas = [];

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, preferCanvas: true }).setView([44.513, -88.013], 12);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
map.attributionControl.setPrefix(false);
const canvas = L.canvas({ padding: 0.3 }), layers = [];
const pins = L.layerGroup().addTo(map), routeLine = L.layerGroup().addTo(map);
const me = L.marker([0, 0], { icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [22, 22] }), interactive: false, zIndexOffset: 1000 });
let follow = true;
map.on('dragstart', () => { follow = false; });

function paint(r) {
  const line = (color, weight, opacity) => L.polyline([], { renderer: canvas, color, weight, opacity, interactive: false }).addTo(map);
  const y = layers[r.i] ||= { todo: line('#d2430f', 3, 0.55), done: line('#0b7a4b', 5, 0.85) };
  y.todo.setLatLngs(r.edges.filter(e => !e.done).map(e => e.pts));
  y.done.setLatLngs(r.edges.filter(e => e.done).map(e => e.pts));
}
function paintRoute() {
  routeLine.clearLayers();
  if (!S.route) return;
  L.polyline(S.guide.steps.filter(s => !s.need).map(s => s.pts), { color: '#1c56c9', weight: 3, dashArray: '4 7', interactive: false }).addTo(routeLine);
  L.polyline(S.route.edges.filter(e => !e.done).map(e => e.pts), { color: '#1c56c9', weight: 6, opacity: 0.8, interactive: false }).addTo(routeLine);
  if (!S.guide.joined) L.circleMarker(S.guide.start, { radius: 10, color: '#fff', weight: 3, fillColor: '#12503a', fillOpacity: 1 }).bindTooltip('Start', { permanent: true, direction: 'top' }).addTo(routeLine);
}
map.on('click', ev => {
  if (S.driving || !S.streets) return;
  const p = [ev.latlng.lat, ev.latlng.lng];
  const metresPerPixel = 40075016 * Math.cos(p[0] * Math.PI / 180) / 2 ** (map.getZoom() + 8);
  const e = S.streets.nearest(p, metresPerPixel * 18);
  if (!e) return;
  const d = document.createElement('div');
  d.innerHTML = `<b>${esc(e.name || 'Unnamed road')}</b><br>${e.done ? 'Driven' : 'Not driven yet'}<br>
    <button data-a="m">Mark as ${e.done ? 'not driven' : 'driven'}</button><button data-a="r">Open route ${esc(S.streets.routes[e.route].name)}</button>`;
  L.popup().setLatLng(ev.latlng).setContent(d).openOn(map);
  d.onclick = x => {
    const a = x.target.dataset.a;
    if (!a) return;
    map.closePopup();
    if (a === 'r') return pick(e.route);
    S.streets.mark(e, !e.done);
    paint(S.streets.routes[e.route]); paintRoute(); saveSoon(); dock();
  };
});
onPhotos(() => {
  pins.clearLayers();
  let wait = 0;
  for (const p of photos) {
    const ok = p.status === 'confirmed', at = p.parcel?.c || p.pos;
    if (!ok) wait++;
    if (!at) continue;
    const icon = L.divIcon({ className: '', html: `<div class="pin ${ok ? 'ok' : ''}" style="width:20px;height:20px"></div>`, iconSize: [20, 20], iconAnchor: [10, 24] });
    L.marker(at, { icon }).on('click', () => { if (!S.driving) startReview(p.id); }).addTo(pins);
  }
  $('#badge').hidden = !wait;
  $('#badge').textContent = wait;
});

/* ---------- saving ---------- */
let saveTimer;
const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 2000); };
function saveNow() {
  clearTimeout(saveTimer);
  Promise.all([db.set('cover:' + AREA, S.streets.save()), db.set('track', S.track.slice(-20000))])
    .catch(() => toast('Could not save progress. Check phone storage.'));
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S.streets) saveNow(); } else if (S.driving) awake(); });

/* ---------- GPS ---------- */
let watch = null, lock = null, sim = null, lastFix = 0, prev = null;
async function awake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* refused in low power mode */ } }
const voice = { on: localStorage.voice !== 'off' };
function say(t) {
  if (!voice.on || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(t));
}
const feet = m => m < 160 ? `${Math.max(50, Math.round(m * 3.281 / 50) * 50)} ft` : `${(m / 1609.34).toFixed(1)} mi`;

function fix(p, acc, t, hd, spd) {
  lastFix = Date.now();
  if (!prev) prev = p;
  else if (dist(prev, p) >= 8) { S.heading = bearing(prev, p); prev = p; }
  if (hd != null && !Number.isNaN(hd) && spd > 2) S.heading = hd;
  S.pos = p; S.acc = acc;
  me.setLatLng(p);
  if (!map.hasLayer(me)) me.addTo(map);
  $('#cam-gps').textContent = `GPS ±${Math.round(acc * 3.281)} ft`;
  if (follow) map.setView(p, Math.max(map.getZoom(), S.driving ? 16 : 14), { animate: !sim });
  if (!S.driving) return;
  S.track.push([Math.round(t), +p[0].toFixed(5), +p[1].toFixed(5)]);
  const fresh = S.streets.drive(p, t, acc);
  if (fresh.length) {
    new Set(fresh.map(e => e.route)).forEach(i => paint(S.streets.routes[i]));
    paintRoute(); progress();
  }
  if (fresh.length || S.track.length % 30 === 0) saveSoon();
  warn(acc > 40 ? 'Weak GPS. Streets are not being counted right now.' : '');
  if (S.guide && acc <= 40) steer(p, spd);
}
function steer(p, spd) {
  const g = S.guide, was = g.joined, ended = g.end, u = g.update(p, S.heading);
  const sign = (a, b) => { $('#sign').hidden = false; $('#sign-dist').textContent = a; $('#sign-text').textContent = b; };
  if (was !== g.joined) paintRoute();
  if (g.end) {
    const left = S.route.edges.filter(e => !e.done).length;
    sign('End of route', left ? `${left} street section${left > 1 ? 's' : ''} still blue on the map` : 'Every street driven');
    if (!ended) say('Route complete');
    return;
  }
  if (u.off) return sign(`${feet(u.d)} away`, `Head to ${u.street || 'the start point'}`);
  sign(feet(u.d), u.text);
  if (u.d < Math.max(60, (spd || 8) * 8) && g.saidStep !== u.k) { g.saidStep = u.k; say(u.text); }
}
function warn(m) { $('#warn').hidden = !m; $('#warn').textContent = m; }
function gpsOn() {
  if (watch !== null || DEMO) return;
  if (!navigator.geolocation) return warn('This browser has no location support.');
  watch = navigator.geolocation.watchPosition(
    g => fix([g.coords.latitude, g.coords.longitude], g.coords.accuracy, g.timestamp, g.coords.heading, g.coords.speed),
    e => warn(e.code === 1 ? 'Location is blocked. Allow it for this site in your phone settings.' : 'Looking for GPS signal…'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
setInterval(() => {
  if (S.driving && !DEMO && Date.now() - lastFix > 10000 && $('#warn').hidden) warn('No GPS for 10 seconds. Streets are not being counted.');
}, 3000);

/* ---------- driving ---------- */
function pick(i) {
  S.route = S.streets.routes[i];
  S.guide = new Guide(S.streets, S.route);
  $('#routes').hidden = true;
  show('drive');
  follow = false;
  paintRoute(); dock();
  map.fitBounds(L.latLngBounds(S.guide.steps.flatMap(s => s.pts)), { paddingTopLeft: [20, 20], paddingBottomRight: [70, 260] });
}
function start() {
  S.driving = true; S.began = Date.now(); follow = true; S.streets.last = null; prev = null; lastFix = Date.now();
  gpsOn(); awake();
  say(S.route ? 'Starting ' + S.route.name : 'Tracking started');
  if (S.pos) map.setView(S.pos, 16);
  map.closePopup(); dock();
  if (DEMO) simulate();
}
function stop() {
  S.driving = false;
  clearInterval(sim); sim = null;
  lock?.release?.(); lock = null;
  if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
  $('#sign').hidden = true; warn(''); saveNow();
  if (S.guide) { S.guide.restart(); paintRoute(); }
  dock();
}
function ptext() {
  const min = Math.round((Date.now() - S.began) / 60000);
  return S.route ? `${Math.round(S.streets.pct(S.route) * 100)}% driven · ${min} of ~${S.route.mins} min` : `Tracking · ${min} min`;
}
function progress() {
  if (!S.driving || !$('#ptext')) return;
  $('#ptext').textContent = ptext();
  if (S.route) $('#prog').style.width = S.streets.pct(S.route) * 100 + '%';
}
setInterval(progress, 15000);
function dock() {
  const d = $('#dock'), r = S.route;
  if (S.driving) {
    d.innerHTML = `<p id="ptext">${ptext()}</p>${r ? `<div class="bar"><i id="prog" style="width:${S.streets.pct(r) * 100}%"></i></div>` : ''}
      <div class="row"><button class="main snap" id="d-snap" style="flex:2">Take photo</button><button id="d-stop">Stop</button></div>`;
    $('#d-snap').onclick = openCamera;
    $('#d-stop').onclick = stop;
  } else if (r) {
    const s = S.guide.start;
    d.innerHTML = `<h2>${esc(r.name)}</h2><p>~${r.mins} min · ${r.miles} mi · ${Math.round(S.streets.pct(r) * 100)}% driven<br>${esc(r.streets.join(', '))}</p>
      <div class="row"><button class="main" id="d-go">Start route</button><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${s[0]},${s[1]}">Directions to start</a></div>
      <div class="row" style="margin-top:8px"><button id="d-list">Other routes</button><button id="d-clear">Close route</button></div>`;
    $('#d-go').onclick = start;
    $('#d-list').onclick = routeList;
    $('#d-clear').onclick = () => { S.route = S.guide = null; paintRoute(); dock(); };
  } else {
    const [a, b] = S.streets.total();
    d.innerHTML = `<h2>${esc(S.streets.name)}</h2><p>${(a / 1609.34).toFixed(1)} of ${Math.round(b / 1609.34)} street miles driven</p>
      <div class="bar"><i style="width:${a / b * 100}%"></i></div>
      <div class="row"><button class="main" id="d-list">Choose a route</button><button id="d-go">Track without a route</button></div>`;
    $('#d-list').onclick = routeList;
    $('#d-go').onclick = start;
  }
}
let community = '';
function routeList() {
  const el = $('#routes'), all = S.streets.routes;
  el.hidden = false;
  el.innerHTML = `<div class="head"><h1>Routes</h1><button id="r-x">Close</button></div>
    ${areas.length > 1 ? `<select id="r-a" aria-label="Metro area" style="margin-bottom:8px">${areas.map(a => `<option value="${esc(a.id)}" ${a.id === AREA ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : ''}
    <select id="r-c" aria-label="Community"><option value="">All communities</option>${[...new Set(all.map(r => r.community))].map(c => `<option ${c === community ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <ul class="list" id="r-l"></ul>`;
  const draw = () => {
    const l = all.filter(r => !community || r.community === community)
      .map(r => ({ r, p: S.streets.pct(r), d: S.pos ? dist(S.pos, new Guide(S.streets, r).start) : null }));
    if (S.pos) l.sort((a, b) => (a.p > 0.98) - (b.p > 0.98) || a.d - b.d);
    $('#r-l').innerHTML = l.map(({ r, p, d }) => `<li><button data-i="${r.i}"><span class="t"><b>${esc(r.name)}</b><small>${esc(r.streets.join(', '))}</small>
      <small>~${r.mins} min · ${r.miles} mi${d != null ? ` · starts ${(d / 1609.34).toFixed(1)} mi away` : ''}</small></span>
      <span class="pct ${p > 0.98 ? 'done' : ''}">${p > 0.98 ? 'Done' : Math.round(p * 100) + '%'}</span></button></li>`).join('');
  };
  draw();
  if (!S.pos && !DEMO) navigator.geolocation?.getCurrentPosition(g => { S.pos = [g.coords.latitude, g.coords.longitude]; if (!el.hidden) draw(); }, () => {});
  $('#r-c').onchange = e => { community = e.target.value; draw(); };
  if ($('#r-a')) $('#r-a').onchange = e => { localStorage.area = e.target.value; saveNow(); setTimeout(() => location.reload(), 300); };
  $('#r-x').onclick = () => { el.hidden = true; };
  $('#r-l').onclick = e => { const b = e.target.closest('[data-i]'); if (b) pick(+b.dataset.i); };
}

/* ---------- camera ---------- */
let stream = null, shot = null;
const where = () => S.pos ? { pos: S.pos, heading: S.heading, acc: S.acc } : null;
async function openCamera() {
  shot = where();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
    $('#cam-video').srcObject = stream;
    $('#camera').hidden = false;
  } catch { $('#file-camera').click(); } // no in-page camera: use the phone's own
}
function closeCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; $('#camera').hidden = true; }
$('#cam-close').onclick = closeCamera;
document.querySelectorAll('.shoot').forEach(b => {
  b.onclick = async () => {
    const v = $('#cam-video'), at = where();
    if (!v.videoWidth) return toast('Camera is still starting');
    const dir = at?.heading != null ? (at.heading + Number(b.dataset.side) + 360) % 360 : null;
    try {
      await addPhoto(v, v.videoWidth, v.videoHeight, { pos: at?.pos || null, acc: at?.acc ?? null, dir, time: Date.now(), route: S.route?.name || '' });
      closeCamera();
      toast('Photo saved. Confirm the address once you are parked.');
    } catch (e) { toast('Photo not saved: ' + e.message); }
  };
});
$('#file-camera').onchange = async e => {
  if (e.target.files.length) await importFiles(e.target.files, S.track, { pos: shot?.pos, acc: shot?.acc, route: S.route?.name || '' });
  e.target.value = '';
};
$('#file-import').onchange = async e => { await importFiles(e.target.files, S.track); e.target.value = ''; };

/* ---------- demo drive (?demo): replays the chosen route at 10x, saved apart from real progress ---------- */
function simulate() {
  if (!S.guide) return;
  const pts = S.guide.steps.slice(S.guide.k).flatMap(s => s.pts);
  let i = 1, p = pts[0], t = Date.now();
  sim = setInterval(() => {
    let left = 14;
    while (left > 0 && i < pts.length) {
      const d = dist(p, pts[i]);
      if (d <= left) { left -= d; p = pts[i++]; } else { p = move(p, bearing(p, pts[i]), left); left = 0; }
    }
    t += 1250;
    fix(move(p, Math.random() * 360, Math.random() * 5), 6, t, null, 11);
    if (i >= pts.length) { clearInterval(sim); sim = null; }
  }, 125);
}

/* ---------- shell ---------- */
function show(v) {
  for (const x of ['drive', 'photos', 'export']) $('#view-' + x).hidden = x !== v;
  document.querySelectorAll('#tabs button').forEach(b => b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (v === 'photos') drawPhotos();
  if (v === 'export') drawExport();
  if (v === 'drive') map.invalidateSize();
}
$('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.view); };
$('#btn-locate').onclick = () => { follow = true; gpsOn(); if (S.pos) map.setView(S.pos, 16); };
const vb = $('#btn-voice');
vb.setAttribute('aria-pressed', voice.on);
vb.onclick = () => {
  voice.on = !voice.on;
  localStorage.voice = voice.on ? 'on' : 'off';
  vb.setAttribute('aria-pressed', voice.on);
  if (!voice.on) window.speechSynthesis?.cancel();
};

try {
  areas = await (await fetch('data/areas.json')).json();
  AREA = (areas.find(a => a.id === localStorage.area) || areas[0]).id;
  const r = await fetch(`data/${AREA}.json`);
  if (!r.ok) throw new Error('Street map missing (' + r.status + ')');
  const streets = new Streets(await r.json());
  streets.load(await db.get('cover:' + AREA));
  S.track = (await db.get('track')) || [];
  S.streets = streets; // only now: saving is allowed once S.streets is set, and must never run before saved progress is loaded
  S.streets.routes.forEach(paint);
  hooks.progress = () => ({ area: AREA, rows: S.streets.save() });
  hooks.merge = c => { if (c.area !== AREA) throw new Error('This backup is for a different metro'); S.streets.merge(c.rows); S.streets.routes.forEach(paint); paintRoute(); saveNow(); dock(); };
  await loadPhotos();
  retryLookups();
  map.setView(S.streets.center, 12);
  dock();
  navigator.storage?.persist?.();
} catch (e) {
  $('#dock').innerHTML = `<h2>The app could not load</h2><p>${esc(e.message)}. Check your connection and reload.</p>`;
  console.error(e);
}
if ('serviceWorker' in navigator && !DEMO && location.hostname !== 'localhost') navigator.serviceWorker.register('sw.js');
if (DEMO) window.sweep = { S, fix, photos };
