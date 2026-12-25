// Turns repeated "who is near the airport" answers into flown tracks.
// A point is [seconds since 1970, longitude, latitude, feet above sea level].
export const KEEP = 3 * 3600;          // seconds of history to publish
const GAP = 5 * 60;                    // a longer silence than this starts a new track
const TOP = 18000;                     // ft; higher traffic is only passing over
const GEOID = 104;                     // ft; GPS height at RDU reads this much below sea-level height

/** Adds one feed answer (ADS-B Exchange v2 format) to the tracks, in place. */
export function addSample(tracks, feed, fallbackNow) {
  const now = feed.now ? feed.now / 1000 : fallbackNow;
  for (const a of feed.ac ?? []) {
    if (a.lat == null || a.lon == null || a.alt_baro === 'ground' || (a.seen_pos ?? 0) > 30) continue;
    const ft = a.alt_geom != null ? a.alt_geom + GEOID : a.alt_baro;
    if (typeof ft !== 'number' || ft > TOP) continue;
    const t = Math.round(now - (a.seen_pos ?? 0));
    const point = [t, +a.lon.toFixed(4), +a.lat.toFixed(4), Math.round(ft / 25) * 25];
    // Airline-style callsigns only; private aircraft stay anonymous.
    const call = /^[A-Z]{3}\d[A-Z0-9]*$/.test((a.flight ?? '').trim()) ? a.flight.trim() : undefined;
    let track = tracks.findLast(k => k.key === a.hex);
    if (!track || t - track.pts.at(-1)[0] > GAP) tracks.push(track = { key: a.hex, pts: [] });
    if (track.pts.length && t <= track.pts.at(-1)[0]) continue;      // the same position again
    if (call) { track.call = call; if (a.t) track.type = a.t; }
    track.pts.push(point);
  }
}

/** Drops tracks that ended too long ago or never became a line. */
export const prune = (tracks, now) => tracks.filter(k => now - k.pts.at(-1)[0] <= KEEP && (k.pts.length > 1 || now - k.pts.at(-1)[0] <= GAP));

const miles = (p, airport) => Math.hypot((p[1] - airport.lon) * Math.cos(airport.lat * Math.PI / 180), p[2] - airport.lat) * 60;
/** 'arrival', 'departure' or null: does this track end or start low beside the airport? */
export function kindOf(track, airport) {
  const near = p => miles(p, airport) < 8 && p[3] < airport.elevationFt + 3000;
  const first = track.pts[0], last = track.pts.at(-1);
  if (near(last) && last[3] < first[3] - 500) return 'arrival';
  if (near(first) && last[3] > first[3] + 500) return 'departure';
  return null;
}

/** The published file. Aircraft without an airline callsign get no identifying details. */
export const publish = (tracks, now, airport) => ({
  updated: Math.round(now),
  source: 'adsb.lol (ODbL)',
  tracks: tracks.map(({ call, type, pts, ...k }) => ({ call, type, kind: kindOf({ pts }, airport), pts })),
});
