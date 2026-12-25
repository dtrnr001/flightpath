// Turns the FAA's coded procedures for one airport into 3D lines for the map.
//   node tools/build-paths.mjs KRDU   ->  site/data/krdu.json
//
// What is published: where each line goes, and altitude limits at some points.
// What is estimated here: the exact height between and around those limits, and the "est" links
// that join published pieces where controllers normally steer the plane.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from './cifp.mjs';
import { arcTo, bearing, dist, move, norm360, projection, turnTowards, unit } from './geo.mjs';

const DESCENT = 318;                 // ft per nm on a 3 degree descent
const CRUISE = 30000;                // don't draw estimated heights above this
const DOWNWIND_JOIN = 6000;          // ft, typical height leaving the end of an arrival route

/** [lowest, highest] height allowed at a leg, from the published limit. */
export function limits(leg) {
  const a = leg.altitudeConstraint;
  if (!a) return [0, Infinity];
  switch (a.descriptor) {
    case '@': return [a.primaryFt, a.primaryFt];
    case '-': return [0, a.primaryFt];
    case 'B': return [a.secondaryFt, a.primaryFt];
    default: return [a.primaryFt, Infinity];   // "+" and the glide-slope variants: at or above
  }
}

export function limitText(leg) {
  const a = leg.altitudeConstraint, f = n => n.toLocaleString('en-US');
  if (!a) return '';
  switch (a.descriptor) {
    case '@': return `at ${f(a.primaryFt)} ft`;
    case '-': return `at or below ${f(a.primaryFt)} ft`;
    case 'B': return `${f(a.secondaryFt)} to ${f(a.primaryFt)} ft`;
    default: return `at or above ${f(a.primaryFt)} ft`;
  }
}

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
/** Estimated airliner climb: steep to 10,000 ft, then gentler. */
export const climb = (elev, nm) => {
  const h = elev + nm * 500;
  return Math.min(CRUISE, h <= 10000 ? h : 10000 + (h - 10000) * 0.6);
};

export function build({ airport, procedures, cycle }) {
  const elev = airport.elevationFt;
  const { toXY, toLonLat } = projection(airport.lat, airport.lon);
  const ends = Object.fromEntries(airport.runways.flatMap(r => r.ends.map(e => [e.id, {
    id: e.id, xy: toXY(e), elev: e.elevationFt, tdz: e.tdzElevationFt, magCourse: e.ils?.localizerMagneticCourseDeg,
    lengthFt: r.lengthFt, opposite: r.ends.find(o => o.id !== e.id).id,
  }])));
  for (const e of Object.values(ends)) e.course = bearing(e.xy, ends[e.opposite].xy);
  // Magnetic to true: compare the published localizer course with the runway's real direction.
  const ils = Object.values(ends).find(e => e.magCourse);
  const variation = ils.course - ils.magCourse;
  const trueCourse = mag => norm360(mag + variation);

  // The parallel airline runways make the two "flows" (05 and 23 at RDU).
  const main = Object.values(ends).filter(e => e.lengthFt >= 6000);
  const flows = {};
  for (const e of main) (flows[e.id.replace(/\D/g, '')] ??= []).push(e.id);

  const paths = [], routes = [], skipped = [];
  const point = (xy, alt) => { const [lon, lat] = toLonLat(xy); return [+lon.toFixed(5), +lat.toFixed(5), Math.round(alt)]; };
  const sideOf = (xy, flow) => {              // which parallel runway is nearer this spot
    const u = unit(ends[flows[flow][0]].course + 90);
    const across = p => p[0] * u[0] + p[1] * u[1];
    return [...flows[flow]].sort((a, b) => (across(ends[a].xy) - across(ends[b].xy)) * Math.sign(across(xy)))[flows[flow].length - 1];
  };

  // Shared state per flow: heights already settled at a fix, and pieces already drawn.
  const state = Object.fromEntries(Object.keys(flows).map(f => [f, { alt: new Map(), drawn: new Set() }]));

  /** The lowest "at or below" limit passed along these legs; a descending plane can't be above it after. */
  const ceiling = (legs, before = Infinity) => Math.min(before, ...legs.map(l => limits(l)[1]));

  /** Heights for legs that run towards the airport, worked out backwards from the last one. */
  function descentHeights(legs, flow, lastAlt, before = Infinity) {
    const { alt } = state[flow], out = [];
    for (let i = legs.length - 1; i >= 0; i--) {
      const l = legs[i], known = alt.get(l.fixIdentifier);
      const next = legs[i + 1];
      const ideal = next ? out[i + 1] + DESCENT * dist(toXY(l), toXY(next)) : lastAlt;
      out[i] = known ?? clamp(Math.min(ideal, CRUISE, ceiling(legs.slice(0, i + 1), before)), limits(l));
      if (known == null) alt.set(l.fixIdentifier, out[i]);
    }
    return out;
  }

  /** Full-detail points for legs, curves included. */
  function trace(legs, alts) {
    const out = [{ xy: toXY(legs[0]), alt: alts[0], leg: 0 }];
    for (let i = 1; i < legs.length; i++) {
      const l = legs[i], a = toXY(legs[i - 1]), b = toXY(l);
      const seg = l.pathTerminator === 'RF' ? arcTo(a, b, trueCourse(l.courseDeg), l.turnDirection) : [b];
      let total = 0, run = 0, prev = a;
      for (const p of seg) { total += dist(prev, p); prev = p; }
      prev = a;
      for (const p of seg) {
        run += dist(prev, p); prev = p;
        out.push({ xy: p, alt: alts[i - 1] + (alts[i] - alts[i - 1]) * run / total, leg: i });
      }
    }
    return out;
  }

  const fixesOf = (legs, alts) => legs.map((l, i) => {
    const [lon, lat, ft] = point(toXY(l), alts[i]);
    return { name: l.fixIdentifier, lon, lat, ft, limit: limitText(l) };
  });

  /** Adds a published line, leaving out any part another line in this flow already covers. */
  function addPublished(info, legs, alts) {
    const { drawn } = state[info.flow];
    const traced = trace(legs, alts);
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        const used = traced.filter(p => run.includes(p.leg));
        paths.push({ ...info, est: false, pts: used.map(p => point(p.xy, p.alt)), fixes: fixesOf(run.map(i => legs[i]), run.map(i => alts[i])) });
      }
      run = [];
    };
    for (let i = 1; i < legs.length; i++) {
      const key = `${legs[i - 1].fixIdentifier}>${legs[i].fixIdentifier}:${legs[i].pathTerminator === 'RF' ? 'RF' : 'line'}`;
      if (drawn.has(key)) { flush(); continue; }
      drawn.add(key);
      if (!run.length) run.push(i - 1);
      run.push(i);
    }
    flush();
    return traced;
  }
  function addEstimate(info, pts) {
    paths.push({ ...info, est: true, pts: pts.map(p => point(p.xy, p.alt)), fixes: [] });
  }
  const located = legs => legs.filter(l => l.lat != null && !['FM', 'VM'].includes(l.pathTerminator));

  // ---- Final approaches. ILS lines plus the curved satellite (RNP) ones; the other published
  // approaches to these runways follow the same ground track.
  const approaches = {};                       // runway -> entry fix -> traced points to the runway
  const joinFix = {};                          // runway -> where controllers usually turn planes onto final
  for (const [flow, ids] of Object.entries(flows)) for (const id of ids) {
    const forRunway = procedures.filter(p => p.type === 'IAP' && p.runway === id);
    const ilsProc = forRunway.find(p => p.approachType === 'ILS');
    const curved = forRunway.filter(p => p.transitions.some(t => t.legs.some(l => l.pathTerminator === 'RF')));
    if (!ilsProc) { skipped.push(`no ILS for runway ${id}`); continue; }
    approaches[id] = {};
    joinFix[id] = ilsProc.commonRoutes[0].legs[0];
    const add = (proc, transitions) => {
      const final = located(proc.commonRoutes[0].legs);
      for (const t of [...transitions].sort((a, b) => b.legs.length - a.legs.length)) {
        const legs = [...located(t.legs).filter(l => l.fixIdentifier !== final[0].fixIdentifier || l.pathTerminator === 'RF'), ...final];
        // An RF turn ends on the first fix of the final segment, so keep only one copy of it.
        const unique = legs.filter((l, i) => i === 0 || l.fixIdentifier !== legs[i - 1].fixIdentifier);
        const alts = descentHeights(unique, flow, ends[id].elev + 50);
        const traced = addPublished({ kind: 'arrival', part: 'approach', flow, runway: id, proc: proc.name, via: t.name }, unique, alts);
        approaches[id][t.name] ??= traced;
        unique.forEach((l, i) => { approaches[id][l.fixIdentifier] ??= traced.filter(p => p.leg >= i); });
      }
    };
    add(ilsProc, ilsProc.transitions);
    for (const p of curved) add(p, p.transitions.filter(t => t.legs.some(l => l.pathTerminator === 'RF')));
  }

  /** Estimated link from the end of an arrival route: fly alongside the runway, turn back onto final. */
  function linkToFinal(last, alt, runway) {
    const from = toXY(last), join = toXY(joinFix[runway]), landing = ends[runway].course;
    const u = unit(landing), v = unit(landing + 90);
    const rel = [from[0] - join[0], from[1] - join[1]];
    const along = rel[0] * u[0] + rel[1] * u[1], across = rel[0] * v[0] + rel[1] * v[1];
    // Start the turn back level with the usual joining point, or a little past the route's end.
    const out = Math.min(0, along - 1);
    const turnOnto = move(join, landing, out), abeam = move(turnOnto, landing + 90, across);
    const joinAlt = state[runway.replace(/\D/g, '')].alt.get(joinFix[runway].fixIdentifier);
    const xy = [from, abeam, ...arcTo(abeam, turnOnto, landing, across > 0 ? 'R' : 'L'), ...(out < 0 ? [join] : [])];
    let total = 0, run = 0;
    for (let i = 1; i < xy.length; i++) total += dist(xy[i - 1], xy[i]);
    return xy.map((p, i) => { if (i) run += dist(xy[i - 1], p); return { xy: p, alt: alt + (joinAlt - alt) * run / total }; });
  }

  // ---- Arrival routes (STARs)
  const compass = xy => ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(bearing([0, 0], xy) / 45) % 8];
  for (const star of procedures.filter(p => p.type === 'STAR')) {
    const runwayTransitions = star.transitions.filter(t => /^RW\d/.test(t.name));
    if (!runwayTransitions.length) { skipped.push(`${star.identifier}: not tied to a runway direction`); continue; }
    const enroute = star.transitions.filter(t => !/^RW\d/.test(t.name)).sort((a, b) => b.legs.length - a.legs.length);
    const common = located(star.commonRoutes[0].legs);
    const from = compass(toXY(common[0]));
    for (const rt of runwayTransitions) {
      const m = rt.name.match(/^RW(\d\d)([LRCB]?)$/), flow = m[1];
      if (!flows[flow]) continue;
      const tail = located(rt.legs), last = tail.at(-1);
      const runway = m[2] === 'B' || !m[2] ? sideOf(toXY(last), flow) : flow + m[2];
      const info = { kind: 'arrival', part: 'route', flow, runway, proc: star.identifier, from };
      const lastAlt = clamp(DOWNWIND_JOIN, limits(last));
      const enrouteCeiling = Math.min(...enroute.map(t => ceiling(located(t.legs))));
      const tailAlts = descentHeights(tail, flow, lastAlt, ceiling(common, enrouteCeiling));
      const tailTrace = addPublished(info, tail, tailAlts);
      const commonAlts = descentHeights(common, flow, tailAlts[0], enrouteCeiling);
      const commonTrace = addPublished(info, common, commonAlts);
      let first = null;
      for (const t of enroute) {
        const legs = located(t.legs), traced = addPublished({ ...info, via: t.name }, legs, descentHeights(legs, flow, commonAlts[0]));
        first ??= traced;
      }
      // Continue to the runway: a published approach if one starts here, otherwise an estimate.
      let rest = approaches[runway]?.[last.fixIdentifier];
      // "Fly this heading until told otherwise": drawn as a link only when it runs alongside the runway,
      // away from landing. The others point straight at a published approach.
      const heading = rt.legs.find(l => l.pathTerminator === 'FM')?.courseDeg;
      const vectored = heading != null && Math.abs(norm360(trueCourse(heading) - ends[runway].course) - 180) < 30;
      if (vectored || !rest) {
        const link = linkToFinal(last, tailAlts.at(-1), runway);
        addEstimate({ ...info, part: 'link' }, link);
        rest ??= [...link, ...approaches[runway][joinFix[runway].fixIdentifier].slice(1)];
      }
      const all = [...(first ?? []), ...commonTrace, ...tailTrace, ...rest];
      routes.push({ kind: 'arrival', flow, runway, proc: star.identifier, pts: all.filter((p, i) => !i || dist(p.xy, all[i - 1].xy) > 0.01).map(p => point(p.xy, p.alt)) });
    }
  }

  // ---- Departure routes (SIDs). RDU's start at a fix some miles out; controllers steer planes there.
  for (const sid of procedures.filter(p => p.type === 'SID')) {
    const runwayTransitions = sid.transitions.filter(t => /^RW\d/.test(t.name));
    const enroute = sid.transitions.filter(t => !/^RW\d/.test(t.name)).sort((a, b) => b.legs.length - a.legs.length);
    const common = sid.commonRoutes[0] ? located(sid.commonRoutes[0].legs) : [];
    let drawnAny = false;
    for (const flow of Object.keys(flows)) {
      const rt = runwayTransitions.find(t => t.name.startsWith(`RW${flow}`));
      const trunk = [...(rt ? located(rt.legs) : []), ...common].filter((l, i, a) => !i || l.fixIdentifier !== a[i - 1].fixIdentifier);
      // Skip departures that are only "fly the runway heading and wait for instructions".
      if (trunk.length < 2) continue;
      drawnAny = true;
      const start = toXY(trunk[0]), runway = sideOf(start, flow), lift = ends[runway];
      const linkXY = [ends[lift.opposite].xy, ...turnTowards(ends[lift.opposite].xy, lift.course, start)];
      let run = 0;
      const link = linkXY.map((xy, i) => { if (i) run += dist(linkXY[i - 1], xy); return { xy, alt: climb(lift.elev, run) }; });
      const heights = (legs, startNm) => {
        let nm = startNm;
        return legs.map((l, i) => { if (i) nm += dist(toXY(legs[i - 1]), toXY(l)); return clamp(climb(elev, nm), limits(l)); });
      };
      const info = { kind: 'departure', part: 'route', flow, runway, proc: sid.identifier, to: compass(toXY(trunk.at(-1))) };
      addEstimate({ ...info, part: 'link' }, link);
      const trunkTrace = addPublished(info, trunk, heights(trunk, run));
      let trunkNm = run;
      trunk.forEach((l, i) => { if (i) trunkNm += dist(toXY(trunk[i - 1]), toXY(l)); });
      let first = null;
      for (const t of enroute) {
        const legs = located(t.legs);
        const traced = addPublished({ ...info, via: t.name }, legs, heights(legs, trunkNm));
        first ??= traced;
      }
      const all = [...link, ...trunkTrace, ...(first ?? [])];
      routes.push({ kind: 'departure', flow, runway, proc: sid.identifier, pts: all.filter((p, i) => !i || dist(p.xy, all[i - 1].xy) > 0.01).map(p => point(p.xy, p.alt)) });
    }
    if (!drawnAny) skipped.push(`${sid.identifier}: radar vectors only, no set track`);
  }

  return {
    airport: { icao: airport.icao, id: airport.faaId, name: airport.name, lat: airport.lat, lon: airport.lon, elevationFt: elev },
    cycle,
    runways: airport.runways.map(r => ({ id: r.id, lengthFt: r.lengthFt, widthFt: r.widthFt, ends: r.ends.map(e => ({ id: e.id, lat: e.lat, lon: e.lon })) })),
    flows: Object.fromEntries(Object.entries(flows).map(([f, ids]) => [f, { runways: ids, course: Math.round(ends[ids[0]].course) }])),
    paths, routes, skipped,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const icao = process.argv[2] ?? 'KRDU';
  const lines = fs.readFileSync(`tools/data/${icao.toLowerCase()}-cifp.txt`, 'utf8').split('\n');
  const { usBundledAirports } = await import('@squawk/airport-data');
  const airport = usBundledAirports.records.find(a => a.icao === icao);
  if (!airport) throw new Error(`No airport ${icao}`);
  const result = build({
    airport, cycle: lines[0].match(/\d{4}-\d\d-\d\d/)[0], procedures: parse(lines, icao),
  });
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data', `${icao.toLowerCase()}.json`);
  fs.writeFileSync(out, JSON.stringify(result));
  console.log(`${icao} (FAA edition ${result.cycle}): ${result.paths.length} lines, ${result.routes.length} full routes, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
  if (result.skipped.length) console.log('Left out:\n  ' + result.skipped.join('\n  '));
}
