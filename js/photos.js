import { $, esc, dist, bearing, toast, db } from './util.js';
import { lookup } from './parcels.js';
import { exif, shrink, loadImage } from './media.js';

export const photos = [];
const subs = [];
export const onPhotos = f => subs.push(f);
const changed = () => { subs.forEach(f => f()); if (!$('#view-photos').hidden) drawPhotos(); };
const TAGS = ['Vacant', 'Overgrown', 'Roof damage', 'Boarded up', 'Siding or paint', 'Junk in yard', 'Mail piling up', 'Fire damage'];
const urls = new Map();
const url = p => { if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(p.blob)); return urls.get(p.id); };
const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const unconfirmed = () => photos.filter(p => p.status !== 'confirmed');

export async function loadPhotos() {
  photos.push(...(await db.photos()).sort((a, b) => b.time - a.time));
  changed();
}
export async function addPhoto(src, w, h, meta) {
  const p = { id: crypto.randomUUID(), status: 'new', tags: [], notes: '', ...meta, blob: await shrink(src, w, h) };
  await db.savePhoto(p);
  photos.push(p);
  photos.sort((a, b) => b.time - a.time);
  changed();
  if (p.pos) find(p).catch(() => {}); // look up now if there is signal; otherwise at review
  return p;
}
async function find(p) {
  p.near = await lookup(p.pos, p.dir);
  p.guess = p.near[0]?.address || '';
  if (photos.includes(p)) await db.savePhoto(p); // it may have been deleted meanwhile
  changed();
}

let retrying = false;
export async function retryLookups() { // photos taken without signal
  if (retrying || !navigator.onLine) return;
  retrying = true;
  for (const p of unconfirmed().filter(x => x.pos && !x.near)) { try { await find(p); } catch { break; } }
  retrying = false;
}
window.addEventListener('online', retryLookups);
setInterval(retryLookups, 60000);
export async function restorePhotos(list) { // adds what is missing; photos already on this phone are left alone
  const have = new Set(photos.map(p => p.id)), add = list.filter(p => !have.has(p.id));
  for (const p of add) { await db.savePhoto(p); photos.push(p); }
  photos.sort((a, b) => b.time - a.time);
  changed(); retryLookups();
  return add.length;
}
const twin = (p, x) => x && photos.find(q => q.id !== p.id && q.status === 'confirmed' && (x.parcel ? q.parcel.parcel === x.parcel && q.parcel.address === x.address : q.parcel.address.toUpperCase() === x.address.toUpperCase()));

export async function importFiles(files, track, extra = {}) {
  let ok = 0, noPos = 0;
  for (const f of files) {
    try {
      const x = await exif(f), img = await loadImage(f);
      const time = x.time || (extra.pos ? Date.now() : f.lastModified);
      let pos = x.pos || extra.pos || null;
      if (!pos && x.time) { // no location in the photo: use where the car was at that minute
        let b = null;
        for (const t of track) if (!b || Math.abs(t[0] - time) < Math.abs(b[0] - time)) b = t;
        if (b && Math.abs(b[0] - time) < 60000) pos = [b[1], b[2]];
      }
      if (!pos) noPos++;
      await addPhoto(img, img.naturalWidth, img.naturalHeight, { pos, dir: x.dir ?? null, time, acc: extra.acc ?? null, route: extra.route || '' });
      ok++;
    } catch (e) { console.error(e); toast(`Could not read ${f.name}`); }
  }
  if (ok) toast(`${ok} photo${ok > 1 ? 's' : ''} added.${noPos ? ` ${noPos} had no location, so you will place ${noPos > 1 ? 'them' : 'it'} on the map.` : ''}`, 5000);
}

export function drawPhotos() {
  const v = $('#view-photos'), todo = unconfirmed(), ok = photos.filter(p => p.status === 'confirmed');
  const row = p => `<li><button data-id="${p.id}"><img src="${url(p)}" alt=""><span class="t"><b>${esc(p.parcel?.address || (p.guess ? p.guess + '?' : 'Address needed'))}</b>
    <small>${when(p.time)}${p.tags.length ? ' · ' + esc(p.tags.join(', ')) : ''}</small></span></button></li>`;
  v.innerHTML = `<div class="head"><h1>Photos</h1><button id="p-imp">Add from camera roll</button></div>
    ${todo.length ? `<button class="main" id="p-go" style="width:100%">Confirm ${todo.length} address${todo.length > 1 ? 'es' : ''}</button><ul class="list">${todo.map(row).join('')}</ul>`
      : `<p>${photos.length ? 'Every photo has a confirmed address.' : 'No photos yet. Take them while driving, or add them from your camera roll.'}</p>`}
    ${ok.length ? `<h2>Confirmed (${ok.length})</h2><ul class="list">${ok.map(row).join('')}</ul>` : ''}`;
  $('#p-imp').onclick = () => $('#file-import').click();
  if (todo.length) $('#p-go').onclick = () => startReview(todo[0].id);
  v.onclick = e => { const b = e.target.closest('[data-id]'); if (b) startReview(b.dataset.id); };
}

/* ---------- confirm screen: your photo beside Street View, with lots to tap ---------- */
let m = null, session = 0;
function close() { session++; m?.remove(); m = null; $('#review').hidden = true; changed(); }

export async function startReview(id) {
  const p = photos.find(x => x.id === id), mine = ++session, el = $('#review');
  if (!p) return close();
  const key = (await db.get('gkey')) || '';
  if (mine !== session) return;
  let sel = p.parcel || null;
  const tags = new Set(p.tags);
  m?.remove(); m = null;
  el.innerHTML = `<div class="head"><h1>Is this the right house?</h1><button id="v-x">Close</button></div>
    <p class="addr" id="v-a">Looking up address…</p><p class="facts" id="v-f"></p>
    <p class="dup" id="v-dup" hidden></p>
    <div class="cmp"><figure><figcaption>Your photo</figcaption><img src="${url(p)}" alt="Photo you took"></figure>
      <figure><figcaption>Google Street View</figcaption><div id="v-sv"></div></figure></div>
    <label>Wrong house? Tap the right lot</label><div id="pmap"></div>
    <label for="v-m">Or type the address</label><input type="text" id="v-m" autocomplete="off" value="${esc(p.parcel?.manual ? p.parcel.address : '')}">
    <label>Condition</label><div class="chips">${TAGS.map(t => `<button data-t="${t}" aria-pressed="${tags.has(t)}">${t}</button>`).join('')}</div>
    <label for="v-n">Notes</label><textarea id="v-n" rows="2">${esc(p.notes)}</textarea>
    <div class="foot row"><button class="danger" id="v-d">Delete</button><button id="v-s">Skip</button><button class="main" id="v-ok" style="flex:2" disabled>Address matches</button></div>`;
  el.hidden = false; el.scrollTop = 0;
  m = L.map('pmap').setView(p.pos || [44.513, -88.013], p.pos ? 19 : 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21, attribution: '© OpenStreetMap' }).addTo(m);
  m.attributionControl.setPrefix(false);
  const lots = L.layerGroup().addTo(m);
  let shapes = new Map();
  const say = t => { $('#v-a').textContent = t; };

  const street = () => {
    const to = sel?.c, from = p.pos || to, box = $('#v-sv');
    if (!from) { box.className = 'nokey'; box.innerHTML = '<p>Place the photo on the map first.</p>'; return; }
    const link = streetView(from, to, p.dir);
    if (key) {
      const src = `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&location=${link.at}&heading=${link.h}&fov=75`;
      box.className = '';
      if (box.dataset.src !== src) box.innerHTML = `<iframe title="Street View" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" src="${esc(src)}"></iframe><a href="${esc(link.url)}" target="_blank" rel="noopener">Open in Google Maps</a>`;
      box.dataset.src = src;
    } else {
      box.className = 'nokey';
      box.innerHTML = `<a class="btn" href="${esc(link.url)}" target="_blank" rel="noopener">Open Street View</a><p>It may open facing the wrong way on a phone, so swipe to turn. To see it here beside your photo, add a Google key on the Export tab.</p>`;
    }
  };
  const same = q => sel && q.parcel === sel.parcel && q.address === sel.address;
  const choose = x => {
    sel = x;
    $('#v-ok').disabled = !x;
    say(x ? [x.address, x.city].filter(Boolean).join(', ') : 'Tap the house on the map');
    $('#v-f').textContent = x && !x.manual ? [x.owner && `Owner ${[x.owner, x.owner2].filter(Boolean).join(' & ')}`, x.absentee === 'Yes' && `Mail goes to ${x.mail}`, x.market && `Est. market value $${Number(x.market).toLocaleString()}`].filter(Boolean).join(' · ') : '';
    const d = twin(p, x);
    $('#v-dup').hidden = !d;
    if (d) $('#v-dup').textContent = `Already on your list from ${when(d.time)}. Confirming adds this as a second photo.`;
    shapes.forEach((s, q) => s.setStyle(same(q) ? { color: '#0b7a4b', weight: 4, fillOpacity: 0.35 } : { color: '#1c56c9', weight: 1.5, fillOpacity: 0.06 }));
    street();
  };
  const drawLots = () => {
    lots.clearLayers(); shapes = new Map();
    for (const q of p.near || []) {
      shapes.set(q, L.polygon(q.rings).on('click', e => { L.DomEvent.stop(e); $('#v-m').value = ''; choose(q); }).addTo(lots));
      L.marker(q.c, { interactive: false, icon: L.divIcon({ className: 'num', html: esc(q.num), iconSize: [44, 20] }) }).addTo(lots);
    }
    if (p.pos) L.circleMarker(p.pos, { radius: 7, color: '#fff', weight: 2, fillColor: '#d2430f', fillOpacity: 1 }).bindTooltip('Photo taken here').addTo(lots);
  };
  m.on('click', async e => { // outside the lots already loaded
    const c = [e.latlng.lat, e.latlng.lng];
    p.pos ||= c;
    say('Looking up address…');
    try {
      const l = await lookup(c, null);
      if (mine !== session) return;
      p.near = [...l, ...(p.near || []).filter(a => !l.some(b => b.parcel === a.parcel))];
      if (m.getZoom() < 18) m.setView(c, 19);
      drawLots(); choose(l[0] || null);
    } catch { if (mine === session) { toast('Could not reach the property records'); choose(sel); } }
  });
  $('#v-m').oninput = e => {
    const t = e.target.value.trim();
    choose(t ? { manual: true, address: t, c: sel?.c, state: 'WI' } : p.near?.[0] || null);
  };
  el.querySelector('.chips').onclick = e => {
    const t = e.target.dataset.t;
    if (!t) return;
    if (!tags.delete(t)) tags.add(t);
    e.target.setAttribute('aria-pressed', tags.has(t));
  };
  const keep = async () => { p.tags = [...tags]; p.notes = $('#v-n').value.trim(); await db.savePhoto(p); };
  // Next unconfirmed photo after this one in the list. Skipping past the last one closes the screen.
  const after = () => unconfirmed().find(x => x.id !== p.id && x.time <= p.time);
  $('#v-ok').onclick = async () => {
    const was = { status: p.status, parcel: p.parcel, confirmed: p.confirmed }, next = after() || unconfirmed().find(x => x.id !== p.id);
    Object.assign(p, { status: 'confirmed', parcel: { ...sel, rings: undefined }, confirmed: Date.now() });
    try { await keep(); } catch { Object.assign(p, was); return toast('Could not save. Check phone storage.'); }
    changed();
    if (next) startReview(next.id); else { close(); toast('All addresses confirmed'); }
  };
  $('#v-s').onclick = async () => { await keep(); const n = after(); if (n) startReview(n.id); else close(); };
  $('#v-x').onclick = async () => { await keep(); close(); };
  let armed = false;
  $('#v-d').onclick = async e => {
    if (!armed) { armed = true; e.target.textContent = 'Tap again to delete'; return; }
    await db.deletePhoto(p.id);
    photos.splice(photos.indexOf(p), 1);
    URL.revokeObjectURL(urls.get(p.id)); urls.delete(p.id);
    close();
  };

  street();
  if (!p.pos) { choose(sel); if (!sel) say('This photo has no location. Tap the map where you took it.'); return; }
  if (!p.near) {
    try { await find(p); } catch {
      if (mine === session) { choose(sel); if (!sel) say('Could not reach the property records. Type the address, or try again with a signal.'); }
      return;
    }
  }
  if (mine !== session) return;
  drawLots(); choose(sel || p.near[0] || null);
  if (!sel) say('No property found here. Tap the map nearer the house.');
}

export function streetView(from, to, dir) { // official Google Maps link, camera pointed at the house
  const h0 = Math.round(to && dist(from, to) > 3 ? bearing(from, to) : dir ?? 0), h = h0 > 180 ? h0 - 360 : h0;
  const at = `${from[0].toFixed(6)},${from[1].toFixed(6)}`;
  return { at, h, url: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${at}&heading=${h}` };
}
