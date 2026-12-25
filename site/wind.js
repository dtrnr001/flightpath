// Which way RDU is likely working for a given wind. Planes land and take off into the wind.
export const DECISIVE = 5;   // knots along the runway; below this, wind alone doesn't settle it

/** flows: {"05": {course: 45, runways: [...]}, ...}; from: degrees true the wind blows from. */
export function pickFlow(flows, from, speed) {
  const scored = Object.entries(flows)
    .map(([id, f]) => ({ id, ...f, headwind: speed * Math.cos((from - f.course) * Math.PI / 180) }))
    .sort((a, b) => b.headwind - a.headwind);
  const [best, other] = scored;
  return { best, other, decisive: best.headwind >= DECISIVE, crosswind: Math.abs(speed * Math.sin((from - best.course) * Math.PI / 180)) };
}

const NAMES = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const compass = deg => NAMES[Math.round(deg / 45) % 8];

/** The newest usable wind in a list of observations. Some reports arrive with the wind left blank. */
export function latestWind(json) {
  return (json?.features ?? []).map(readObservation).filter(Boolean).sort((a, b) => b.time - a.time)[0] ?? null;
}

/** Reads a National Weather Service observation. Returns null when it has no usable wind. */
export function readObservation(json) {
  const o = json?.properties, s = o?.windSpeed;
  if (s?.value == null) return null;
  const knots = Math.round(s.value * (/km_h/.test(s.unitCode) ? 0.539957 : /m_s/.test(s.unitCode) ? 1.943844 : NaN));
  if (!Number.isFinite(knots)) return null;
  const from = o.windDirection?.value;
  if (from == null && knots > 0) return { from: null, speed: knots, time: new Date(o.timestamp) };   // "variable"
  return { from: from ?? 0, speed: knots, time: new Date(o.timestamp) };
}
