// Watches traffic near RDU for a few minutes and updates the published tracks.
//   node tools/collect-flights.mjs <state.json> <flights.json> [minutes]
// state.json carries tracks from one run to the next and stays on the runner's cache, not the web.
import fs from 'node:fs';
import { addSample, prune, publish } from './flights.mjs';

const [, , stateFile, outFile, minutes = '5'] = process.argv;
const { airport } = JSON.parse(fs.readFileSync(new URL('../site/data/krdu.json', import.meta.url)));
const url = `https://api.adsb.lol/v2/point/${airport.lat.toFixed(3)}/${airport.lon.toFixed(3)}/40`;
const EVERY = 20_000, stop = Date.now() + minutes * 60_000;

let tracks = [], good = 0, bad = 0;
try { tracks = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { console.log('starting with no history'); }
do {
  const started = Date.now();
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'flight-map' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    addSample(tracks, await res.json(), Date.now() / 1000); good++;
  } catch (e) { bad++; console.log('sample failed:', e.message); }
  if (bad >= 5 && !good) break;                         // the feed is down; don't keep knocking
  await new Promise(r => setTimeout(r, Math.max(0, EVERY - (Date.now() - started))));
} while (Date.now() < stop);
if (!good) { console.error('no positions received'); process.exit(1); }
tracks = prune(tracks, Date.now() / 1000);
const out = publish(tracks, Date.now() / 1000, airport);
fs.writeFileSync(stateFile, JSON.stringify(tracks));
fs.writeFileSync(outFile, JSON.stringify(out));
const n = k => out.tracks.filter(t => t.kind === k).length;
console.log(`${good} samples (${bad} failed): ${out.tracks.length} tracks, ${n('arrival')} arrivals, ${n('departure')} departures, ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB`);
