// Property lookup from Wisconsin's public statewide parcel layer (all counties, so new metros need no change).
import { xy, bearing, angle, dist, segDist } from './util.js';
const URL_ = 'https://services3.arcgis.com/n6uYoouQZW75n5WI/arcgis/rest/services/Wisconsin_Statewide_Parcels_DB/FeatureServer/0/query';
const F = 'PARCELID,OWNERNME1,OWNERNME2,PSTLADRESS,SITEADRESS,ADDNUM,PLACENAME,ZIPCODE,CNTASSDVALUE,ESTFMKVALUE,PROPCLASS,TAXROLLYEAR,CONAME';
const title = s => (s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

export async function lookup(pos, brg, radius = 70) {
  const q = new URLSearchParams({ geometry: `${pos[1]},${pos[0]}`, geometryType: 'esriGeometryPoint', inSR: 4326, outSR: 4326, distance: radius, units: 'esriSRUnit_Meter', outFields: F, returnGeometry: true, geometryPrecision: 6, resultRecordCount: 80, f: 'json' });
  const r = await fetch(URL_ + '?' + q, { signal: AbortSignal.timeout(20000) }), j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error?.message || 'Property lookup failed');
  return rank(j.features.map(f => ({ ...clean(f.attributes), rings: f.geometry.rings.map(g => g.map(([x, y]) => [y, x])) })).filter(p => p.address), pos, brg);
}
function clean(a) {
  const site = (a.SITEADRESS || '').trim(), mail = (a.PSTLADRESS || '').trim();
  return { parcel: a.PARCELID, address: site, num: a.ADDNUM || site.split(' ')[0], city: title((a.PLACENAME || '').replace(/^(CITY|VILLAGE|TOWN) OF /i, '')), state: 'WI', zip: (a.ZIPCODE || '').slice(0, 5),
    owner: a.OWNERNME1 || '', owner2: a.OWNERNME2 || '', mail, absentee: mail && site ? (mail.toUpperCase().startsWith(site.toUpperCase()) ? 'No' : 'Yes') : '',
    assessed: a.CNTASSDVALUE ?? '', market: a.ESTFMKVALUE ?? '', cls: a.PROPCLASS || '', year: a.TAXROLLYEAR || '', county: title(a.CONAME) };
}
export const centre = p => { const g = p.rings[0]; let a = 0, x = 0, y = 0; const o = g[0]; for (let i = 1; i < g.length; i++) { const [x1, y1] = xy(o, g[i - 1]), [x2, y2] = xy(o, g[i]), c = x1 * y2 - x2 * y1; a += c; x += (x1 + x2) * c; y += (y1 + y2) * c; } if (!a) return o; const k = 180 / Math.PI / 6371000; return [o[0] + y / (3 * a) * k, o[1] + x / (3 * a) * k / Math.cos(o[0] / 180 * Math.PI)]; };
function rayHit(p, pos, brg) { // metres along the camera direction to this lot, or null
  const s = Math.sin(brg * Math.PI / 180), c = Math.cos(brg * Math.PI / 180); let best = null;
  for (const g of p.rings) for (let i = 1; i < g.length; i++) {
    const [ax, ay] = xy(pos, g[i - 1]), [bx, by] = xy(pos, g[i]), dx = bx - ax, dy = by - ay, D = s * dy - c * dx; if (Math.abs(D) < 1e-9) continue;
    const t = (ax * dy - ay * dx) / D, u = (ax * c - ay * s) / D; if (t > 0 && u >= 0 && u <= 1 && (best === null || t < best)) best = t;
  }
  return best;
}
export function rank(list, pos, brg) {
  for (const p of list) {
    p.c = centre(p); let near = 1e9;
    for (const g of p.rings) for (let i = 1; i < g.length; i++) near = Math.min(near, segDist(pos, g[i - 1], g[i])[0]);
    p.score = near;
    if (brg != null) { const h = rayHit(p, pos, brg); p.score += Math.abs(angle(brg, bearing(pos, p.c))) / 2 + (h === null ? 40 : h > 70 ? 30 : 0); }
  }
  return list.sort((a, b) => a.score - b.score);
}
