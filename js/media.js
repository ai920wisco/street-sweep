// EXIF reading, resizing, CSV and ZIP writing. No libraries.
export async function exif(file) { // JPEG only; returns {pos, dir, time} where present
  const v = new DataView(await file.slice(0, 262144).arrayBuffer()), out = {};
  try {
    if (v.getUint16(0) !== 0xFFD8) return out;
    let o = 2; while (o < v.byteLength - 10) { const m = v.getUint16(o), n = v.getUint16(o + 2); if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) break; if (m === 0xFFDA) return out; o += 2 + n; }
    const T = o + 10, le = v.getUint16(T) === 0x4949, u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
    const dir = p => { const m = {}, n = u16(p); for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; m[u16(e)] = { ty: u16(e + 2), n: u32(e + 4), e }; } return m; };
    const rat = (t, i = 0) => { const p = T + u32(t.e + 8) + i * 8; return u32(p) / u32(p + 4); };
    const str = t => { const p = t.n > 4 ? T + u32(t.e + 8) : t.e + 8; let s = ''; for (let i = 0; i < t.n - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
    const root = dir(T + u32(T + 4));
    if (root[0x8769]) { const x = dir(T + u32(root[0x8769].e + 8)); if (x[0x9003]) { const m = str(x[0x9003]).match(/\d+/g).map(Number); out.time = new Date(m[0], m[1] - 1, ...m.slice(2)).getTime(); } }
    if (root[0x8825]) { const g = dir(T + u32(root[0x8825].e + 8)); if (g[2] && g[4]) { const d = t => rat(t) + rat(t, 1) / 60 + rat(t, 2) / 3600, la = d(g[2]) * (str(g[1]) === 'S' ? -1 : 1), lo = d(g[4]) * (str(g[3]) === 'W' ? -1 : 1); if (la && lo) out.pos = [la, lo]; } if (g[17]) { const b = rat(g[17]); if (isFinite(b)) out.dir = b; } }
  } catch { /* damaged or unusual EXIF: treat as missing */ }
  return out;
}
export async function shrink(src, w, h, max = 1600) {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r, x) => c.toBlob(b => b ? r(b) : x(new Error('Could not save photo')), 'image/jpeg', .85));
}
export async function loadImage(file) { const u = URL.createObjectURL(file), i = new Image(); i.src = u; try { await i.decode(); return i; } finally { setTimeout(() => URL.revokeObjectURL(u), 5000); } }

const cell = v => { let s = String(v ?? ''); if (/^[=+@\t\r]|^-(?!\d)/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const csv = (cols, rows) => '\ufeff' + [cols, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

const TBL = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n; });
export async function zip(files) { // [{name, blob}] stored uncompressed (JPEGs don't shrink)
  const parts = [], cd = []; let off = 0;
  for (const f of files) {
    const d = new Uint8Array(await f.blob.arrayBuffer()), n = new TextEncoder().encode(f.name); let c = -1; for (const b of d) c = TBL[(c ^ b) & 255] ^ c >>> 8; c = ~c >>> 0;
    const h = (sig, len) => { const v = new DataView(new ArrayBuffer(len)), q = sig === 0x02014b50 ? 2 : 0; v.setUint32(0, sig, true); if (q) v.setUint16(4, 20, true); v.setUint16(4 + q, 20, true); v.setUint16(6 + q, 0x800, true); v.setUint16(12 + q, 0x21, true); v.setUint32(14 + q, c, true); v.setUint32(18 + q, d.length, true); v.setUint32(22 + q, d.length, true); v.setUint16(26 + q, n.length, true); return v; };
    parts.push(h(0x04034b50, 30), n, d); const e = h(0x02014b50, 46); e.setUint32(42, off, true); cd.push(e, n); off += 30 + n.length + d.length;
  }
  const size = cd.reduce((s, x) => s + x.byteLength, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cd, e], { type: 'application/zip' });
}
export async function unzip(file) { // reads the ZIPs written above; returns Map(name -> Blob)
  const v = new DataView(await file.arrayBuffer()), out = new Map();
  let e = v.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This is not a backup file');
  let o = v.getUint32(e + 16, true);
  for (let k = v.getUint16(e + 10, true); k > 0; k--) {
    if (v.getUint32(o, true) !== 0x02014b50 || v.getUint16(o + 10, true) !== 0) throw new Error('This file was changed after it was saved');
    const size = v.getUint32(o + 20, true), n = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true), start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    if (start + size > v.byteLength) throw new Error('This backup is incomplete');
    out.set(new TextDecoder().decode(new Uint8Array(v.buffer, o + 46, n)), new Blob([new Uint8Array(v.buffer, start, size)]));
    o += 46 + n + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
export async function deliver(name, blob) { // share sheet on phones, download elsewhere
  const f = new File([blob], name, { type: blob.type });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
