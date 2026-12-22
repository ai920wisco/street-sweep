// Street coverage + position along a route. No DOM in here.
import { dist, bearing, angle, segDist, decode } from './util.js';
const SPACING = 15, NEAR = 22, DONE = 0.75, CELL = 0.0005;

export class Streets {
  constructor(data) {
    Object.assign(this, { id: data.id, name: data.name, center: data.center, routes: data.routes });
    this.edges = data.edges.map(([p, n, r, one, len], i) => ({ i, pts: decode(p), name: data.names[n], route: r, one, len, hit: null, done: false }));
    this.grid = new Map();
    for (const e of this.edges) if (e.route >= 0) { // sample points every ~15 m
      e.sp = [];
      for (let k = 1; k < e.pts.length; k++) {
        const a = e.pts[k - 1], b = e.pts[k], n = Math.max(1, Math.round(dist(a, b) / SPACING)), h = bearing(a, b);
        for (let j = 0; j < n; j++) { const f = (j + .5) / n; e.sp.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, h]); }
      }
      e.hit = new Uint8Array(e.sp.length); e.n = 0;
      e.sp.forEach((s, j) => { const c = this.cell(s); (this.grid.get(c) || this.grid.set(c, []).get(c)).push([e, j]); });
    }
    this.routes.forEach((r, i) => { r.i = i; r.edges = this.edges.filter(e => e.route === i); r.len = r.edges.reduce((s, e) => s + e.len, 0); });
    this.last = null;
  }
  cell(p) { return Math.floor(p[0] / CELL) * 1e6 + Math.floor(p[1] / CELL); }
  // Feed a GPS fix. Returns the streets that just became fully driven.
  drive(p, t, acc) {
    if (acc > 40) return [];
    const a = this.last;
    if (!a || t - a.t > 15000 || dist(a.p, p) > 400) { this.last = { p, t }; return []; }
    const d = dist(a.p, p); if (d < 8) { a.t = Math.max(a.t, t - 10000); return []; }
    this.last = { p, t };
    const h = bearing(a.p, p), out = [], steps = Math.max(1, Math.ceil(d / 30)), seen = new Set();
    for (let k = 0; k <= steps; k++) {
      const q = [a.p[0] + (p[0] - a.p[0]) * k / steps, a.p[1] + (p[1] - a.p[1]) * k / steps];
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) {
        const c = this.cell([q[0] + i * CELL, q[1] + j * CELL]); if (seen.has(c)) continue; seen.add(c);
        for (const [e, s] of this.grid.get(c) || []) {
          if (e.done || e.hit[s]) continue;
          const sp = e.sp[s], g = Math.abs(angle(h, sp[2])), off = e.one ? g : Math.min(g, 180 - g);
          if (off > 40 || segDist(sp, a.p, p)[0] > NEAR) continue; // heading must line up, so crossing a street doesn't count
          e.hit[s] = 1; e.n++;
          if (e.n >= e.sp.length * DONE) { e.done = true; out.push(e); }
        }
      }
    }
    return out;
  }
  mark(e, v) { e.done = v; e.hit.fill(v ? 1 : 0); e.n = v ? e.hit.length : 0; }
  pct(r) { return r.edges.reduce((s, e) => s + (e.done ? e.len : 0), 0) / r.len; }
  total() { let a = 0, b = 0; for (const r of this.routes) { a += r.len; b += this.pct(r) * r.len; } return [b, a]; }
  save() { return this.edges.filter(e => e.n).map(e => [this.key(e), e.done ? 1 : [...e.hit].join('')]); }
  key(e) { const a = e.pts[0], b = e.pts.at(-1); return `${a}|${b}|${e.len}`; } // survives a map rebuild
  load(rows) { const m = new Map(rows || []); for (const e of this.edges) if (e.hit) { const v = m.get(this.key(e)); if (v === 1) this.mark(e, true); else if (v && v.length === e.hit.length) { e.hit.set([...v].map(Number)); e.n = e.hit.reduce((a, b) => a + b, 0); } } }
  merge(rows) { // add progress from a backup; never un-drives a street
    const m = new Map(rows || []);
    for (const e of this.edges) {
      const v = e.hit && !e.done && m.get(this.key(e));
      if (v === 1) this.mark(e, true);
      else if (v && v.length === e.hit.length) { [...v].forEach((c, j) => { if (c === '1') e.hit[j] = 1; }); e.n = e.hit.reduce((a, b) => a + b, 0); if (e.n >= e.sp.length * DONE) e.done = true; }
    }
  }
  nearest(p, max) { let b = null, m = max; for (const e of this.edges) if (e.route >= 0) { if (Math.abs(e.pts[0][0] - p[0]) > .03) continue; for (let k = 1; k < e.pts.length; k++) { const d = segDist(p, e.pts[k - 1], e.pts[k])[0]; if (d < m) { m = d; b = e; } } } return b; }
}

export class Guide {
  constructor(st, r) {
    this.r = r;
    this.steps = r.steps.map(s => { const e = st.edges[Math.abs(s) - 1]; return { e, pts: s < 0 ? [...e.pts].reverse() : e.pts, len: e.len, need: e.route === r.i }; });
    this.steps.forEach((s, k) => { if (k) s.turn = this.turn(this.steps[k - 1], s); });
    this.restart();
  }
  turn(a, b) {
    const x = bearing(a.pts.at(-2), a.pts.at(-1)), y = bearing(b.pts[0], b.pts[1]), t = angle(x, y), g = Math.abs(t), n = b.e.name || 'the unnamed road', same = a.e.name === b.e.name;
    if (g > 150) return 'Turn around on ' + n;
    if (g < 45) return same || !b.e.name || g < 12 && !a.e.name ? null : 'Continue onto ' + n;
    return `Turn ${t > 0 ? 'right' : 'left'} ${same ? 'to stay on' : 'onto'} ${n}`;
  }
  restart() { const k = this.steps.findIndex(s => s.need && !s.e.done); this.k = Math.max(0, k); this.miss = 0; this.joined = false; this.off = false; this.end = false; }
  get start() { return this.steps[this.k].pts[0]; }
  fit(s, p, h) { let b = [1e9, 0]; let run = 0; for (let i = 1; i < s.pts.length; i++) { const L = dist(s.pts[i - 1], s.pts[i]), [d, f] = segDist(p, s.pts[i - 1], s.pts[i]); if ((h == null || Math.abs(angle(h, bearing(s.pts[i - 1], s.pts[i]))) < 55) && d < b[0]) b = [d, run + f * L]; run += L; } return b; }
  update(p, h) {
    let best = -1, m = 1e9, at = 0;
    for (let k = this.k; k < Math.min(this.steps.length, this.k + 7); k++) { const [d, a] = this.fit(this.steps[k], p, h), c = d + (k - this.k) * 4; if (d < 28 && c < m) { m = c; best = k; at = a; } }
    if (best < 0 && (!this.joined || this.miss >= 3)) // rejoin further along
      for (let k = 0; k < this.steps.length; k++) { const s = this.steps[k]; if (!s.need || s.e.done) continue; const [d, a] = this.fit(s, p, h); if (d < 25) { best = k; at = a; break; } }
    if (best >= 0) { this.k = best; this.at = at; this.miss = 0; this.joined = true; this.off = false; } else if (++this.miss > 3) this.off = true;
    const s = this.steps[this.k];
    if (this.joined && (this.k === this.steps.length - 1 && s.len - this.at < 25 || this.steps.every(x => !x.need || x.e.done))) this.end = true;
    if (!this.joined || this.off) return { off: true, d: dist(p, this.start), to: this.start, street: s.e.name };
    let d = Math.max(0, s.len - this.at), k = this.k + 1;
    while (k < this.steps.length && !this.steps[k].turn) d += this.steps[k++].len;
    return { off: false, d, k, text: k < this.steps.length ? this.steps[k].turn : 'Finish the route' };
  }
}
