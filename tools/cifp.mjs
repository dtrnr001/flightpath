// Reads the FAA's CIFP file (ARINC 424: fixed-width text, one leg per 132-character line).
// Column numbers below are 1-based, as in the specification.
const col = (line, from, to = from) => line.slice(from - 1, to).trim();
const num = s => s === '' ? undefined : Number(s);
const region = 'USA';

/** Every line needed for one airport: its own records plus the points its procedures refer to. */
export function extract(lines, icao) {
  const own = lines.filter(l => l[4] === 'P' && col(l, 7, 10) === icao);
  const refs = new Set(own.filter(isLeg).flatMap(l => [fixKey(l), centerKey(l)]).filter(Boolean));
  const others = lines.filter(l => {
    const k = pointKey(l);
    return k && refs.has(k) && !(l[4] === 'P' && col(l, 7, 10) === icao);
  });
  return [...own.filter(l => isLeg(l) || pointKey(l)), ...others];
}

const primary = l => l[21] === ' ' || l[21] === '0' || l[21] === '1';
const isLeg = l => l[4] === 'P' && 'DEF'.includes(l[12]) && (l[38] === '0' || l[38] === '1');
// How a leg names its fix: section, country code and name. Terminal points also need the airport.
const makeKey = (section, code, ident, airport) => `${section}|${code}|${ident}|${section[0] === 'P' ? airport : ''}`;
const fixKey = l => col(l, 30, 34) && makeKey(l.slice(36, 38), col(l, 35, 36), col(l, 30, 34), col(l, 7, 10));
const centerKey = l => col(l, 107, 111) && makeKey(l.slice(114, 116), col(l, 113, 114), col(l, 107, 111), col(l, 7, 10));

/** The matching key for a line that defines a point, or null for any other line. */
function pointKey(l) {
  if (l.slice(1, 4) !== region || !primary(l)) return null;
  if (l[4] === 'E' && l[5] === 'A') return makeKey('EA', col(l, 20, 21), col(l, 14, 18));
  if (l[4] === 'D') return makeKey(`D${l[5]}`, col(l, 20, 21), col(l, 14, 17));
  if (l[4] === 'P' && 'ACGN'.includes(l[12])) {
    const airport = col(l, 7, 10), code = l[12] === 'C' || l[12] === 'N' ? col(l, 20, 21) : col(l, 11, 12);
    return makeKey(`P${l[12]}`, code, l[12] === 'A' ? airport : col(l, 14, 18), airport);
  }
  return null;
}

const angle = s => {      // N35522803 or W078474814, in degrees, minutes, seconds and hundredths
  const m = s.match(/^([NSEW])(\d{2,3})(\d\d)(\d{4})$/);
  return m ? (/[SW]/.test(m[1]) ? -1 : 1) * (+m[2] + m[3] / 60 + m[4] / 360000) : undefined;
};
function position(l) {
  let lat = angle(col(l, 33, 41)), lon = angle(col(l, 42, 51));
  if (lat == null && l[4] === 'D') { lat = angle(col(l, 56, 64)); lon = angle(col(l, 65, 74)); }   // DME-only station
  return lat == null || lon == null ? null : { lat, lon };
}

const altitude = s => s.startsWith('FL') ? +s.slice(2) * 100 : num(s);
function leg(l, points) {
  const out = { pathTerminator: col(l, 48, 49), seq: +col(l, 27, 29) };
  if (fixKey(l)) {
    out.fixIdentifier = col(l, 30, 34);
    const p = points.get(fixKey(l));
    if (!p) throw new Error(`No position for ${out.fixIdentifier} in ${col(l, 14, 19)}`);
    Object.assign(out, p);
  }
  const turn = col(l, 44), course = col(l, 71, 74), first = altitude(col(l, 85, 89)), second = altitude(col(l, 90, 94));
  if (turn) out.turnDirection = turn;
  if (/^\d{4}$/.test(course)) out.courseDeg = course / 10;
  if (/^\d{4}$/.test(col(l, 75, 78))) out.distanceNm = col(l, 75, 78) / 10;
  if (first != null || second != null) out.altitudeConstraint = { descriptor: col(l, 83) || '@', primaryFt: first ?? second, ...(first != null && second != null && { secondaryFt: second }) };
  return out;
}

const APPROACH = { I: 'ILS', L: 'LOC', H: 'RNAV_RNP', R: 'RNAV' };

/** Procedures for one airport, from lines returned by extract() or a whole file. */
export function parse(lines, icao) {
  const points = new Map();
  for (const l of lines) { const k = pointKey(l); if (k) { const p = position(l); if (p) points.set(k, p); } }
  const procs = new Map();
  for (const l of lines) {
    if (!isLeg(l) || col(l, 7, 10) !== icao) continue;
    const kind = { D: 'SID', E: 'STAR', F: 'IAP' }[l[12]], id = col(l, 14, 19), route = l[19], via = col(l, 21, 25);
    if (!procs.has(kind + id)) {
      const p = { type: kind, identifier: id, name: id, common: [], byName: new Map(), missed: false };
      const m = kind === 'IAP' && id.match(/^([A-Z])(\d\d[LRC]?)-?([A-Z]?)$/);
      if (m) Object.assign(p, { runway: m[2], approachType: APPROACH[m[1]] ?? m[1], name: `${APPROACH[m[1]] ?? m[1]} ${m[3] ? m[3] + ' ' : ''}RWY ${m[2]}` });
      procs.set(kind + id, p);
    }
    const p = procs.get(kind + id);
    const isCommon = kind === 'IAP' ? route !== 'A' : route === '2' || route === '5';
    if (isCommon) {
      if (kind === 'IAP' && l[41] === 'M') p.missed = true;    // everything from here is the go-around
      if (!p.missed) p.common.push(leg(l, points));
    } else {
      if (!p.byName.has(via)) p.byName.set(via, []);
      p.byName.get(via).push(leg(l, points));
    }
  }
  const sorted = legs => legs.sort((a, b) => a.seq - b.seq);
  return [...procs.values()].map(({ common, byName, missed, ...p }) => ({
    ...p,
    commonRoutes: common.length ? [{ legs: sorted(common) }] : [],
    transitions: [...byName].map(([name, legs]) => ({ name, legs: sorted(legs) })),
  }));
}
