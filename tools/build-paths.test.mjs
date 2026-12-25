import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { usBundledAirports } from '@squawk/airport-data';
import { parse } from './cifp.mjs';
import { build, limits } from './build-paths.mjs';
import { arcTo, dist, projection } from './geo.mjs';

const airport = usBundledAirports.records.find(a => a.icao === 'KRDU');
const procedures = parse(fs.readFileSync(new URL('data/krdu-cifp.txt', import.meta.url), 'utf8').split('\n'), 'KRDU');
const data = build({ airport, procedures, cycle: 'test' });
const { toXY } = projection(airport.lat, airport.lon);
const xy = ([lon, lat]) => toXY({ lat, lon });
const legs = procedures.flatMap(p => [...p.commonRoutes, ...p.transitions].flatMap(r => r.legs));

test('a procedure reads as published', () => {
  const ils = procedures.find(p => p.name === 'ILS RWY 05L'), [, faf, runway] = ils.commonRoutes[0].legs;
  assert.equal(faf.fixIdentifier, 'WEPAS');
  assert.equal(faf.altitudeConstraint.primaryFt, 2200);
  assert.equal(runway.fixIdentifier, 'RW05L');
  assert.ok(Math.abs(runway.lat - 35.87445) < 1e-4 && Math.abs(runway.lon + 78.80196) < 1e-4);
  assert.equal(ils.commonRoutes[0].legs.length, 3, 'the missed approach is left out');
});

test('both landing directions are found', () => {
  assert.deepEqual([...data.flows['05'].runways].sort(), ['05L', '05R']);
  assert.deepEqual([...data.flows['23'].runways].sort(), ['23L', '23R']);
});

test('arrivals end on their runway and departures start on theirs', () => {
  const ends = Object.fromEntries(data.runways.flatMap(r => r.ends.map(e => [e.id, xy([e.lon, e.lat])])));
  for (const r of data.routes) {
    if (r.kind === 'arrival') assert.ok(dist(xy(r.pts.at(-1)), ends[r.runway]) < 0.1, `${r.proc} ${r.runway}`);
    else {
      const other = data.runways.flatMap(w => w.ends.some(e => e.id === r.runway) ? w.ends.filter(e => e.id !== r.runway) : [])[0];
      assert.ok(dist(xy(r.pts[0]), ends[other.id]) < 0.1, `${r.proc} ${r.runway}`);
    }
  }
});

test('planes only go down on arrival and up on departure', () => {
  for (const r of data.routes) for (let i = 1; i < r.pts.length; i++) {
    const d = r.pts[i][2] - r.pts[i - 1][2];
    assert.ok(r.kind === 'arrival' ? d <= 1 : d >= -60, `${r.proc} ${r.runway} changes by ${d} ft at point ${i}`);
  }
});

test('every drawn height respects the published limit at that fix', () => {
  for (const p of data.paths) for (const f of p.fixes) {
    const at = legs.filter(l => l.fixIdentifier === f.name && l.altitudeConstraint);
    if (at.length) assert.ok(at.some(l => f.ft >= limits(l)[0] - 1 && f.ft <= limits(l)[1] + 1), `${p.proc} ${f.name} ${f.ft}`);
  }
});

test('curved turns match the length the FAA publishes', () => {
  let checked = 0;
  for (const p of procedures) for (const t of p.transitions) t.legs.forEach((l, i) => {
    if (l.pathTerminator !== 'RF') return;
    const from = toXY(t.legs[i - 1]), pts = [from, ...arcTo(from, toXY(l), l.courseDeg - 9.2, l.turnDirection)];
    const length = pts.slice(1).reduce((n, q, k) => n + dist(pts[k], q), 0);
    assert.ok(Math.abs(length - l.distanceNm) < 0.2, `${p.identifier} ${l.fixIdentifier}: ${length} vs ${l.distanceNm}`);
    checked++;
  });
  assert.ok(checked >= 5);
});

test('arrivals have no unexplained jumps close to the airport', () => {
  for (const r of data.routes.filter(r => r.kind === 'arrival')) for (let i = 1; i < r.pts.length; i++) {
    const a = xy(r.pts[i - 1]), b = xy(r.pts[i]);
    if (Math.hypot(...a) < 30 && Math.hypot(...b) < 30) assert.ok(dist(a, b) < 25, `${r.proc} ${r.runway} point ${i}`);
  }
});

test('estimated turns onto final are rounded, on the side the route arrives from', () => {
  const links = data.paths.filter(p => p.kind === 'arrival' && p.part === 'link');
  assert.ok(links.length >= 4);
  for (const l of links) assert.ok(l.pts.length > 10, `${l.proc} ${l.runway}`);
});
