// Background for the map: county outlines and town names, so it makes sense even without map tiles.
// Also copies the drawing library into the site. Only needs re-running when one of those changes.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { feature, mesh } from 'topojson-client';
const require = createRequire(import.meta.url);
const topo = JSON.parse(fs.readFileSync(require.resolve('us-atlas/counties-10m.json'), 'utf8'));
const BOX = { w: -82.5, e: -75, s: 33.4, n: 38.6 };
const inBox = ([x, y]) => x > BOX.w && x < BOX.e && y > BOX.s && y < BOX.n;
const lines = object => mesh(topo, object).coordinates
  .flatMap(line => {                       // cut lines where they leave the box
    const out = [[]];
    for (const p of line) inBox(p) ? out.at(-1).push(p.map(n => +n.toFixed(3))) : out.at(-1).length && out.push([]);
    return out;
  }).filter(l => l.length > 1);
// Land as county shapes would be heavy; states are enough to colour land against sea.
const land = feature(topo, topo.objects.states).features
  .filter(f => [37, 51, 45, 47, 54, 21, 13, 24, 10].includes(+f.id))   // NC, VA, SC, TN, WV, KY, GA, MD, DE
  .flatMap(f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map(p => p[0]))
  .filter(r => r.length > 12).map(r => r.map(p => p.map(n => +n.toFixed(3))));
const places = [
  ['Raleigh', 35.779, -78.638, 1], ['Durham', 35.994, -78.899, 1], ['Chapel Hill', 35.913, -79.056, 2], ['Cary', 35.791, -78.781, 2],
  ['Apex', 35.733, -78.850, 3], ['Morrisville', 35.823, -78.826, 3], ['Wake Forest', 35.980, -78.510, 2], ['Garner', 35.711, -78.614, 3],
  ['Clayton', 35.651, -78.456, 3], ['Knightdale', 35.788, -78.481, 3], ['Hillsborough', 36.075, -79.100, 3], ['Pittsboro', 35.720, -79.177, 3],
  ['Fuquay-Varina', 35.584, -78.800, 3], ['Holly Springs', 35.651, -78.834, 3], ['Creedmoor', 36.122, -78.686, 3], ['Oxford', 36.311, -78.591, 3],
  ['Sanford', 35.480, -79.180, 2], ['Burlington', 36.096, -79.438, 2], ['Greensboro', 36.073, -79.792, 1], ['Fayetteville', 35.053, -78.878, 1],
  ['Rocky Mount', 35.938, -77.791, 2], ['Wilson', 35.721, -77.916, 2], ['Goldsboro', 35.385, -77.993, 2], ['Smithfield', 35.508, -78.339, 3],
  ['Louisburg', 36.099, -78.301, 3], ['Roxboro', 36.394, -78.983, 3], ['Henderson', 36.330, -78.399, 3], ['Danville', 36.586, -79.395, 2],
].map(([name, lat, lon, rank]) => ({ name, lat, lon, rank }));
fs.writeFileSync('site/data/context.json', JSON.stringify({ land, counties: lines(topo.objects.counties), places }));
fs.copyFileSync('node_modules/deck.gl/dist.min.js', 'site/vendor/deck.gl-9.4.2.min.js');
fs.copyFileSync('node_modules/deck.gl/LICENSE', 'site/vendor/deck.gl-LICENSE.txt');
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.js', 'site/vendor/maplibre-gl-5.24.1.js');
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.css', 'site/vendor/maplibre-gl-5.24.1.css');
fs.copyFileSync('node_modules/maplibre-gl/LICENSE.txt', 'site/vendor/maplibre-gl-LICENSE.txt');
console.log((fs.statSync('site/data/context.json').size / 1024).toFixed(0), 'KB');
