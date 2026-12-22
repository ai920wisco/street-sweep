export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const R = 6371000, rad = Math.PI / 180;
export const dist = (a, b) => Math.hypot((b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), (b[0] - a[0]) * rad) * R;
export const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * rad), b[0] - a[0]) / rad + 360) % 360;
export const angle = (a, b) => ((b - a + 540) % 360) - 180;          // signed turn from a to b
export const xy = (o, p) => [(p[1] - o[1]) * rad * Math.cos(o[0] * rad) * R, (p[0] - o[0]) * rad * R]; // metres from o
export const move = (p, brg, m) => [p[0] + m * Math.cos(brg * rad) / R / rad, p[1] + m * Math.sin(brg * rad) / R / rad / Math.cos(p[0] * rad)];
export function segDist(p, a, b) { // distance from p to a-b, and fraction along it
  const [ax, ay] = xy(p, a), [bx, by] = xy(p, b), dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
  return [Math.hypot(ax + t * dx, ay + t * dy), t];
}
export function decode(s) {
  const o = []; let i = 0, a = 0, b = 0;
  const f = () => { let r = 0, h = 0, c; do { c = s.charCodeAt(i++) - 63; r |= (c & 31) << h; h += 5; } while (c >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { a += f(); b += f(); o.push([a / 1e5, b / 1e5]); }
  return o;
}
let tt;
export function toast(m, ms = 3500) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => t.hidden = true, ms); }
export const DEMO = new URLSearchParams(location.search).has('demo');

export const hooks = {}; // set by app.js so other screens can read and merge driving progress

/* storage: everything stays on this phone */
const open = new Promise((res, rej) => {
  const r = indexedDB.open(DEMO ? 'sweep-demo' : 'sweep', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const run = async (store, mode, fn) => { const db = await open; return new Promise((res, rej) => { const t = db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); };
export const db = {
  get: k => run('kv', 'readonly', s => s.get(k)), set: (k, v) => run('kv', 'readwrite', s => s.put(v, k)),
  photos: () => run('photos', 'readonly', s => s.getAll()), savePhoto: p => run('photos', 'readwrite', s => s.put(p)), deletePhoto: id => run('photos', 'readwrite', s => s.delete(id))
};
