// Splits public-record owner names and mailing addresses into the separate columns skip tracing services ask for.
// Anything unclear is left blank. The full original text is always exported next to it.
const ORG = /\b(LLC|L L C|LLP|LP|INC|CORP|CORPORATION|CO|COMPANY|TRUST|TR|TRUSTEES?|ESTATE|BANK|CHURCH|CONGREGATION|PARISH|DIOCESE|SCHOOL|UNIVERSITY|COLLEGE|CITY|VILLAGE|TOWN|COUNTY|STATE|USA|UNITED STATES|HOUSING|AUTHORITY|ASSOCIATION|ASSN|PARTNERSHIP|PARTNERS|PROPERTIES|HOLDINGS|RENTALS|INVESTMENTS?|GROUP|FOUNDATION|SOCIETY|CLUB|STORES?|RAILROAD|DISTRICT|DEPARTMENT|DEPT|CONDOMINIUMS?|NATION|TRIBE|MINISTRIES|HOSPITAL|ENTERPRISES|MANAGEMENT|REALTY|DEVELOPMENT|CENTER|CEMETERY|LTD|PLC|SC|SERVICES|SOLUTIONS|APARTMENTS)\b|\d/i;
const TAIL = /[\s,]+(JR|SR|II|III|IV|V)\.?$/i, NOISE = /[\s,]+(ET\s?AL|ETAL|ET\s?UX|LIFE ESTATE)\.?$/i;
export function person(raw) {
  let s = (raw || '').trim();
  if (!s) return { first: '', last: '', kind: '' };
  if (ORG.test(s)) return { first: '', last: '', kind: 'Company or trust' };
  s = s.replace(NOISE, '');
  if (s.includes('&')) return { first: '', last: '', kind: 'Person' }; // several people in one field
  if (s.includes(',')) { const [l, f] = s.split(',').map(x => x.trim()); return { first: (f || '').split(/\s+/)[0], last: l, kind: 'Person' }; }
  const w = s.replace(TAIL, '').split(/\s+/);
  if (w.length < 2) return { first: '', last: s, kind: 'Person' };
  let i = w.length - 1;
  while (i > 1 && /^(VAN|VANDE|VANDEN|VANDER|VON|DE|DEN|DER|DU|LA|LE|ST|MC|MAC|DEL)$/i.test(w[i - 1])) i--; // VAN DEN HEUVEL
  return { first: w[0], last: w.slice(i).join(' '), kind: 'Person' };
}
const CITIES = 'GREEN BAY|DE PERE|DEPERE|ASHWAUBENON|ALLOUEZ|HOWARD|BELLEVUE|SUAMICO|LITTLE SUAMICO|HOBART|LEDGEVIEW|ONEIDA|PULASKI|DENMARK|WRIGHTSTOWN|GREENLEAF|NEW FRANKEN|LUXEMBURG|KEWAUNEE|ALGOMA|STURGEON BAY|ABRAMS|SOBIESKI|OCONTO|OCONTO FALLS|APPLETON|MENASHA|NEENAH|LITTLE CHUTE|KIMBERLY|KAUKAUNA|COMBINED LOCKS|OSHKOSH|MANITOWOC|TWO RIVERS|SEYMOUR|BLACK CREEK|HORTONVILLE|GREENVILLE|FREEDOM|FOND DU LAC|SHAWANO|MARINETTE|MILWAUKEE|MADISON|SHEBOYGAN|WAUSAU|STEVENS POINT|BROOKFIELD|WATERTOWN';
const SUF = 'ST|STREET|AVE?|AVENUE|RD|ROAD|DR|DRIVE|LN|LA|LANE|CT|COURT|CIR|CIRCLE|BLVD|WAY|PL|PLACE|TER|TERR?ACE|TRL?|TRAIL|PKWY|PARKWAY|HWY|SQ|LOOP|RUN|PASS|PATH|PIKE';
const UNIT = '(?:\\s+(?:N|S|E|W|NE|NW|SE|SW))?(?:\\s+(?:(?:APT|STE|SUITE|UNIT|LOT|RM|FL)\\s+\\S+|#\\s?\\S+))*';
const NEAR = new RegExp(`^(.+?)\\s+(${CITIES.split('|').sort((a, b) => b.length - a.length).join('|')})$`);
const FAR = new RegExp(`^(\\S*\\d\\S*\\s.*?\\b(?:${SUF})${UNIT})\\s+([A-Z][A-Z .'-]+)$`);
const BOX = /^(P\.? ?O\.? BOX \S+)\s+([A-Z][A-Z .'-]+)$/;
export function mailing(raw) {
  const m = (raw || '').trim().toUpperCase().replace(/\s+/g, ' ').match(/^(.+?),? ([A-Z]{2}),? (\d{5})(?:-?\d{4})?$/);
  if (!m) return { street: '', city: '', state: '', zip: '' };
  const body = m[1].replace(/,$/, ''), road = /\b(COUNTY|STATE|CTY|TOWN)\b/.test(body);
  const hit = body.match(BOX) || body.match(NEAR) || (road ? null : body.match(FAR));
  let street = hit?.[1] || '', city = (hit?.[2] || '').replace('DEPERE', 'DE PERE');
  if (/^(LOUIS|PAUL|CLOUD|CHARLES|PETERSBURG|FRANCIS|GERMAIN|NAZIANZ)$/.test(city) && / ST$/.test(street)) { street = street.slice(0, -3); city = 'ST ' + city; }
  return { street, city, state: m[2], zip: m[3] };
}
