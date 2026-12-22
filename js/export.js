import { $, esc, toast, db, hooks } from './util.js';
import { photos, streetView, restorePhotos } from './photos.js';
import { csv, zip, unzip, deliver } from './media.js';
import { person, mailing } from './skip.js';

const z = n => String(n).padStart(2, '0');
const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
const file = p => `${stamp(p.time).replace(/[: ]/g, '-')}_${p.parcel.address.replace(/[^\w]+/g, '-')}_${p.id.slice(0, 4)}.jpg`;
const COLS = {
  'Address': p => p.parcel.address, 'City': p => p.parcel.city, 'State': p => p.parcel.state, 'Zip': p => p.parcel.zip, 'County': p => p.parcel.county,
  'Owner': p => p.parcel.owner, 'Owner 2': p => p.parcel.owner2, 'Owner mailing address': p => p.parcel.mail, 'Mail goes elsewhere': p => p.parcel.absentee,
  'Parcel ID': p => p.parcel.parcel, 'Assessed value': p => p.parcel.assessed, 'Est. market value': p => p.parcel.market, 'Property class': p => p.parcel.cls, 'Tax year': p => p.parcel.year,
  'Condition': p => p.tags.join('; '), 'Notes': p => p.notes, 'Photo file': file, 'Photo taken': p => stamp(p.time),
  'Photo latitude': p => p.pos?.[0].toFixed(6), 'Photo longitude': p => p.pos?.[1].toFixed(6),
  'Street View': p => { const a = p.pos || p.parcel.c; return a ? streetView(a, p.parcel.c, p.dir).url : ''; },
  'Address confirmed': p => stamp(p.confirmed), 'Route': p => p.route
};
const toCsv = list => csv(Object.keys(COLS), list.map(p => Object.values(COLS).map(f => f(p))));

const SKIP = ['Property Address', 'Property City', 'Property State', 'Property Zip', 'Owner First Name', 'Owner Last Name', 'Owner 2 First Name', 'Owner 2 Last Name', 'Owner Full Name', 'Owner Type', 'Mailing Address', 'Mailing City', 'Mailing State', 'Mailing Zip', 'Full Mailing Address', 'Parcel ID', 'County', 'Tags', 'Notes'];
function skipCsv(list) { // one row per property, even with several photos
  const by = new Map();
  for (const p of list) { const k = (p.parcel.address + '|' + (p.parcel.parcel || '')).toUpperCase(); by.set(k, [...(by.get(k) || []), p]); }
  return csv(SKIP, [...by.values()].map(ps => {
    const a = ps[0].parcel, o = person(a.owner), q = person(a.owner2), m = mailing(a.mail), uniq = l => [...new Set(l.filter(Boolean))].join('; ');
    return [a.address, a.city, a.state, a.zip, o.first, o.last, q.first, q.last, [a.owner, a.owner2].filter(Boolean).join(' & '), o.kind, m.street, m.city, m.state, m.zip, a.mail, a.parcel, a.county, uniq(ps.flatMap(p => p.tags)), uniq(ps.map(p => p.notes))];
  }));
}
async function backup() {
  const list = photos.map(({ blob, near, ...p }) => p);
  return zip([{ name: 'backup.json', blob: new Blob([JSON.stringify({ app: 'street-sweep', version: 1, saved: Date.now(), progress: hooks.progress(), photos: list })]) },
    ...photos.map(p => ({ name: `photos/${p.id}.jpg`, blob: p.blob }))]);
}
async function restore(f) {
  const z = await unzip(f), j = z.has('backup.json') ? JSON.parse(await z.get('backup.json').text()) : {};
  if (j.app !== 'street-sweep' || j.version !== 1 || !Array.isArray(j.photos)) throw new Error('This is not a Street Sweep backup');
  const list = j.photos.map(p => {
    const b = z.get(`photos/${p.id}.jpg`);
    if (!/^[\w-]{8,64}$/.test(p.id) || !b) throw new Error('This backup is incomplete');
    return { ...p, tags: p.tags || [], notes: p.notes || '', blob: b.slice(0, b.size, 'image/jpeg') };
  });
  hooks.merge(j.progress);
  return restorePhotos(list);
}

export async function drawExport() {
  const ok = photos.filter(p => p.status === 'confirmed').sort((a, b) => a.time - b.time), wait = photos.length - ok.length, homes = new Set(ok.map(p => (p.parcel.address + '|' + (p.parcel.parcel || '')).toUpperCase())).size, key = (await db.get('gkey')) || '';
  $('#view-export').innerHTML = `<h1>Export</h1>
    <div class="panel"><h2>${homes} confirmed propert${homes === 1 ? 'y' : 'ies'}${ok.length > homes ? `, ${ok.length} photos` : ''}</h2>
      <p>${wait ? `${wait} photo${wait > 1 ? 's' : ''} without a confirmed address will be left out.` : 'The CSV has the address, owner, mailing address, values, condition and notes.'}</p>
      <div class="row"><button class="main" id="x-csv" ${ok.length ? '' : 'disabled'}>Export CSV</button><button id="x-zip" ${ok.length ? '' : 'disabled'}>CSV and photos (ZIP)</button></div>
      <button id="x-skip" style="width:100%;margin-top:8px" ${ok.length ? '' : 'disabled'}>CSV for skip tracing</button></div>
    <div class="panel"><h2>Backup</h2><p>One file with every photo, address, note and driven street. Restoring adds what is missing and never erases what is here.</p>
      <div class="row"><button id="x-back">Save backup</button><button id="x-rest">Restore backup</button></div><input type="file" id="x-file" accept=".zip,application/zip" hidden></div>
    <div class="panel"><h2>Google Street View key</h2>
      <p>Optional. Shows Street View beside your photo instead of opening Google Maps. In Google Cloud, turn on the Maps Embed API, make a key, and limit it to this site's address. It is saved only on this phone.</p>
      <input type="text" id="x-k" aria-label="Google Maps key" autocomplete="off" spellcheck="false" value="${esc(key)}"><button id="x-s" style="margin-top:8px">Save key</button></div>
    <div class="panel"><h2>Where your data is</h2>
      <p>Photos and driven streets are saved only on this phone. Save a backup after each drive, because clearing browser data erases them. On iPhone, add this to your Home Screen (Share, then Add to Home Screen) before your first drive and always open it from there. Safari can clear sites it thinks you stopped using, and the Home Screen copy keeps its own separate data.</p></div>
    <p class="credit">Streets: © OpenStreetMap contributors. Property records: Wisconsin Statewide Parcel Map. Records can be out of date, so check ownership before you act on it.</p>`;
  const name = 'street-sweep-' + stamp(Date.now()).slice(0, 10), sheet = () => new Blob([toCsv(ok)], { type: 'text/csv' });
  $('#x-csv').onclick = () => deliver(name + '.csv', sheet());
  $('#x-zip').onclick = async e => {
    e.target.disabled = true;
    try { await deliver(name + '.zip', await zip([{ name: name + '.csv', blob: sheet() }, ...ok.map(p => ({ name: 'photos/' + file(p), blob: p.blob }))])); }
    catch (x) { toast('Export failed: ' + x.message); }
    e.target.disabled = false;
  };
  $('#x-skip').onclick = () => deliver(name + '-skip-trace.csv', new Blob([skipCsv(ok)], { type: 'text/csv' }));
  $('#x-back').onclick = async e => { e.target.disabled = true; try { await deliver(name + '-backup.zip', await backup()); } catch (x) { toast('Backup failed: ' + x.message); } e.target.disabled = false; };
  $('#x-rest').onclick = () => $('#x-file').click();
  $('#x-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const n = await restore(f); await drawExport(); toast(`Restored ${n} photo${n === 1 ? '' : 's'} and your driven streets`); } catch (x) { toast('Not restored: ' + x.message, 6000); }
  };
  $('#x-s').onclick = async () => { await db.set('gkey', $('#x-k').value.trim()); toast('Saved'); };
}
