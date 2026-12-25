import { compass, latestWind, pickFlow } from './wind.js';
const $ = id => document.getElementById(id);
const D = globalThis.deck;
const FT = 0.3048;
const COLOR = { arrival: [26, 95, 180], departure: [196, 17, 108] };
const INK = [19, 36, 46];

const state = { from: 220, speed: 9, arrivals: true, departures: true, stretch: 6, selected: null, flat: false };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let data, context, map, still = [];

const get = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
// ---------- which lines are in use ----------
const flowNow = () => pickFlow(data.flows, state.from, state.speed);
const wanted = p => p.kind === 'arrival' ? state.arrivals : state.departures;
/** How strongly to draw a flow: full for the likely one, faint for the other when wind doesn't decide. */
const strength = flow => { const f = flowNow(); return flow === f.best.id ? 1 : f.decisive ? 0 : 0.3; };
const z = ft => state.flat ? 0 : Math.max(0, ft - data.airport.elevationFt) * FT * state.stretch;
const lift = p => [p[0], p[1], z(p[2])];
const isSelected = p => state.selected && p.proc === state.selected.proc && p.kind === state.selected.kind;

// ---------- map layers ----------
function buildLayers() {
  const f = flowNow(), sel = state.selected;
  const paths = data.paths.filter(p => wanted(p) && strength(p.flow) > 0);
  const alpha = p => 255 * strength(p.flow) * (sel && !isSelected(p) ? 0.22 : 1);
  const color = (p, a = 1) => [...COLOR[p.kind], alpha(p) * a];
  const key = [f.best.id, f.decisive, state.arrivals, state.departures, state.stretch, state.flat, sel?.proc, sel?.kind].join();
  const always = { depthCompare: 'always', depthWriteEnabled: false };
  const layers = [
    new D.PathLayer({ id: 'runways', data: data.runways, getPath: r => r.ends.map(e => [e.lon, e.lat]), getColor: INK, getWidth: r => r.widthFt * FT, widthMinPixels: 3, capRounded: false, parameters: always }),
    new D.PathLayer({ id: 'shadows', visible: !state.flat, data: paths, getPath: p => p.pts.map(q => [q[0], q[1]]), getColor: p => [...INK, alpha(p) * 0.16], widthUnits: 'pixels', getWidth: 3, parameters: always, updateTriggers: { getColor: key } }),
  ];
  if (!state.flat) layers.push(new D.SolidPolygonLayer({
    id: 'curtains', _full3d: true, material: false,
    data: paths.filter(p => !p.est).flatMap(p => p.pts.slice(1).map((b, i) => ({ p, a: p.pts[i], b }))),
    getPolygon: d => [[d.a[0], d.a[1], 0], [d.b[0], d.b[1], 0], lift(d.b), lift(d.a)],
    getFillColor: d => color(d.p, 0.09), parameters: { depthWriteEnabled: false, cullMode: 'none' },
    updateTriggers: { getPolygon: key, getFillColor: key },
  }));
  layers.push(new D.PathLayer({
    id: 'paths', data: paths, getPath: p => p.pts.map(lift), getColor: p => color(p), widthUnits: 'pixels',
    getWidth: p => isSelected(p) ? 5 : p.part === 'approach' ? 3.5 : 2.5, billboard: true, jointRounded: true, capRounded: true,
    getDashArray: p => p.est ? [5, 4] : [0, 0], extensions: [new D.PathStyleExtension({ highPrecisionDash: true })],
    pickable: true, onClick: ({ object }) => { select(object); return true; },
    parameters: always,      // lines that cross or overlap flicker if they compete on depth
    updateTriggers: { getPath: key, getColor: key, getWidth: key },
  }));
  layers.push(new D.TextLayer({
    id: 'places', data: context.places.filter(p => p.rank < 3 || state.zoomedIn), getPosition: p => [p.lon, p.lat], getText: p => p.name,
    getSize: p => p.rank === 1 ? 16 : 13, getColor: [77, 98, 110], fontFamily: 'Overpass, sans-serif', fontWeight: 600,
    fontSettings: { sdf: true }, outlineWidth: 3, outlineColor: [251, 251, 242, 230], parameters: always,
  }));
  // The picked route all the way to or from the runway, estimated parts included.
  if (sel) layers.push(new D.PathLayer({
    id: 'picked', data: data.routes.filter(r => isSelected(r) && r.flow === f.best.id), getPath: r => r.pts.map(lift), getColor: r => [...COLOR[r.kind], 130],
    widthUnits: 'pixels', getWidth: 9, billboard: true, jointRounded: true, capRounded: true, parameters: always, updateTriggers: { getPath: key },
  }));
  const labels = labelsFor(sel);
  layers.push(
    new D.ScatterplotLayer({ id: 'fixes', data: labels.filter(l => l.dot), getPosition: l => lift(l.at), getFillColor: [255, 255, 255], getLineColor: l => COLOR[l.kind], stroked: true, lineWidthUnits: 'pixels', getLineWidth: 2, radiusUnits: 'pixels', getRadius: 4, billboard: true, parameters: always, updateTriggers: { getPosition: key } }),
    new D.TextLayer({
      id: 'labels', data: labels, getPosition: l => lift(l.at), getText: l => l.text, getSize: 13, getColor: l => COLOR[l.kind], fontFamily: 'Overpass, sans-serif', fontWeight: 800,
      getPixelOffset: [0, -15], background: true, getBackgroundColor: [251, 251, 242, 225], backgroundPadding: [5, 2], parameters: always,
      updateTriggers: { getPosition: key },
    }));
  return layers;
}

const nm = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180), a[1] - b[1]) * 60;
/** Route names some way out; with one route picked, each of its published points instead. */
function labelsFor(sel) {
  const live = o => wanted(o) && strength(o.flow) === 1;
  if (sel) {
    const seen = new Set();
    return data.paths.filter(p => live(p) && isSelected(p)).flatMap(p => p.fixes).filter(x => !seen.has(x.name) && seen.add(x.name))
      .map(x => ({ at: [x.lon, x.lat, x.ft], text: `${x.name} ${x.ft.toLocaleString()} ft`, kind: sel.kind, dot: true }));
  }
  const home = [data.airport.lon, data.airport.lat], seen = new Set();
  return data.routes.filter(r => live(r) && !seen.has(r.proc) && seen.add(r.proc)).map(r => {
    const at = r.pts.reduce((best, p) => Math.abs(nm(p, home) - 22) < Math.abs(nm(best, home) - 22) ? p : best);
    return { at, text: r.proc, kind: r.kind };
  });
}

// ---------- moving planes ----------
let clock = 0, last = 0;
const tracks = () => data.routes.filter(r => wanted(r) && strength(r.flow) === 1 && (!state.selected || isSelected(r) || state.selected.part === 'approach'));
function planes() {
  const out = [];
  for (const r of tracks()) {
    r.along ??= r.pts.reduce((a, p, i) => { a.push(i ? a[i - 1] + nm(r.pts[i - 1], p) : 0); return a; }, []);
    const total = r.along.at(-1), gap = 45;
    for (let d = clock % gap; d < total; d += gap) {
      let i = r.along.findIndex(v => v > d); if (i < 1) i = 1;
      const t = (d - r.along[i - 1]) / (r.along[i] - r.along[i - 1]), a = r.pts[i - 1], b = r.pts[i];
      out.push({ kind: r.kind, at: a.map((v, k) => v + (b[k] - v) * t) });
    }
  }
  return out;
}
function draw() {
  const moving = $('moving').checked;
  map.setProps({ layers: [...still, moving && new D.ScatterplotLayer({
    id: 'planes', data: planes(), getPosition: d => lift(d.at), getFillColor: d => COLOR[d.kind], getLineColor: [255, 255, 255], stroked: true,
    lineWidthUnits: 'pixels', getLineWidth: 1.5, radiusUnits: 'pixels', getRadius: 5.5, billboard: true, parameters: { depthCompare: 'always' },
  })] });
}
function tick(now) {
  if (!$('moving').checked) { last = 0; return; }
  if (last) clock += Math.min(100, now - last) / 1000 * 2.2;    // nautical miles a second
  last = now;
  draw();
  requestAnimationFrame(tick);
}

// ---------- panel ----------
const list = runways => runways.length > 1 ? `${runways.slice(0, -1).join(', ')} and ${runways.at(-1)}` : runways[0];
const inOrder = f => [...f.runways].sort();
function renderText() {
  const f = flowNow(), way = compass(f.best.course);
  $('answer').textContent = f.decisive
    ? `Planes should be landing and taking off toward the ${way}, on runways ${list(inOrder(f.best))}.`
    : state.speed ? `This wind doesn't settle it. Bold lines show the ${way} direction, which it slightly favors; the other direction is faint.`
      : 'With no wind, either direction works. One is bold and the other is faint.';
  $('reading').textContent = state.speed ? `From the ${compass(state.from)}, ${String(state.from).padStart(3, '0')}° at ${state.speed} knots` : 'No wind';
  $('speed').value = state.speed;
  const hand = $('hand'); hand.setAttribute('transform', `rotate(${state.from})`); hand.style.opacity = state.speed ? 1 : 0.35;
  $('dial').setAttribute('aria-valuenow', state.from);
  $('dial').setAttribute('aria-valuetext', `${state.from} degrees, ${compass(state.from)}`);
}
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
function renderRoutes() {
  const f = flowNow(), box = $('routes'), focused = document.activeElement?.dataset?.key;
  box.replaceChildren(...[['arrival', 'Arrival routes'], ['departure', 'Departure routes']].filter(([k]) => wanted({ kind: k })).map(([kind, title]) => {
    const rows = new Map();
    for (const p of data.paths) if (p.kind === kind && p.flow === f.best.id && p.part !== 'link') rows.has(p.proc) ? rows.get(p.proc).push(p) : rows.set(p.proc, [p]);
    const wrap = el('div'); wrap.style.setProperty('--c', `var(--${kind === 'arrival' ? 'arr' : 'dep'})`);
    wrap.append(el('h2', { textContent: title }));
    for (const [proc, parts] of [...rows].sort((a, b) => (a[1][0].part === 'approach') - (b[1][0].part === 'approach') || a[0].localeCompare(b[0]))) {
      const one = parts[0], open = isSelected(one);
      const where = one.part === 'approach' ? 'final approach' : kind === 'arrival' ? `from the ${one.from}` : `to the ${one.to}`;
      const b = el('button', { type: 'button', onclick: () => select(one) }, el('b', { textContent: proc.replace('_RNP Z', ' curved') }), el('span', { textContent: where }));
      b.dataset.key = kind + proc; b.setAttribute('aria-expanded', open);
      wrap.append(b);
      if (open) {
        const seen = new Set(), body = el('tbody');
        for (const x of parts.flatMap(p => p.fixes)) if (!seen.has(x.name) && seen.add(x.name))
          body.append(el('tr', {}, el('th', { scope: 'row', textContent: x.name.replace(/^RW/, 'Runway ') }), el('td', { textContent: x.limit || 'none' }), el('td', { textContent: `${x.ft.toLocaleString()} ft` })));
        wrap.append(el('table', {}, el('thead', {}, el('tr', {}, el('th', { textContent: 'Point' }), el('th', { textContent: 'Published limit' }), el('th', { textContent: 'Drawn at' }))), body));
      }
    }
    return wrap;
  }));
  if (focused) box.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}
function update() {
  const f = flowNow();
  // A route that isn't used in the new direction can't stay picked.
  if (state.selected && !data.paths.some(p => isSelected(p) && wanted(p) && p.flow === f.best.id)) state.selected = null;
  renderText(); renderRoutes();
  still = buildLayers(); draw();
}
function select(p) {
  state.selected = p && !isSelected(p) ? { proc: p.proc, kind: p.kind, part: p.part } : null;
  update();
}

// ---------- wind ----------
let manual = false;
function setWind(from, speed, source) {
  state.from = ((Math.round(from) % 360) + 360) % 360; state.speed = speed;
  $('source').textContent = source; update();
}
const byHand = (from, speed) => { manual = true; setWind(from, speed, 'Wind set by you'); };
async function currentWind(asked) {
  if (asked) { manual = false; $('source').textContent = 'Checking the airport weather station…'; }
  try {
    const w = latestWind(await get(`https://api.weather.gov/stations/${data.airport.icao}/observations?limit=12`));
    if (manual) return;                                       // the dial was moved while this loaded
    if (!w) throw new Error('no wind in recent reports');
    const at = w.time.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    const old = Date.now() - w.time > 2 * 3600e3 ? ', which is out of date' : '';
    if (w.from == null) setWind(state.from, Math.min(w.speed, 4), `Light and variable at ${at}${old}. The dial direction is not measured.`);
    else setWind(w.from, w.speed, `Measured at the airport ${at}${old}`);
  } catch (e) {
    console.warn('current wind:', e.message);
    if (!manual) $('source').textContent = asked ? "Couldn't get the current wind. The dial is unchanged." : "Example wind. Couldn't get the current one.";
  }
}
function setUpDial() {
  const dial = $('dial'), [a, b] = data.runways.find(r => r.lengthFt >= 6000).ends;
  const course = data.flows[a.id.replace(/\D/g, '')].course;
  dial.innerHTML = `<circle r="97" fill="#fff" stroke="#13242e" stroke-width="2"/>
    ${Array.from({ length: 36 }, (_, i) => `<path d="M0-95V${i % 9 ? -88 : -82}" stroke="#13242e" stroke-width="${i % 9 ? 1 : 2.5}" transform="rotate(${i * 10})"/>`).join('')}
    ${[['N', 0, -66], ['E', 70, 6], ['S', 0, 78], ['W', -70, 6]].map(([t, x, y]) => `<text x="${x}" y="${y}" text-anchor="middle" font-size="18" font-weight="600" fill="#13242e">${t}</text>`).join('')}
    <g transform="rotate(${course})" fill="#13242e"><rect x="-11" y="-36" width="6" height="72"/><rect x="5" y="-28" width="6" height="54"/></g>
    <g id="hand"><path d="M0-34L-15-62H-5V-92H5V-62H15Z" fill="#a8551b" stroke="#fff" stroke-width="2"/></g>`;
  const turn = e => {
    const r = dial.getBoundingClientRect();
    byHand(Math.round(Math.atan2(e.clientX - r.x - r.width / 2, -(e.clientY - r.y - r.height / 2)) * 18 / Math.PI) * 10, state.speed);
  };
  dial.onpointerdown = e => { dial.setPointerCapture(e.pointerId); turn(e); };
  dial.onpointermove = e => { if (dial.hasPointerCapture(e.pointerId)) turn(e); };
  dial.onkeydown = e => {
    const step = { ArrowRight: 10, ArrowUp: 10, ArrowLeft: -10, ArrowDown: -10 }[e.key];
    if (step) { e.preventDefault(); byHand(state.from + step, state.speed); }
  };
}

// ---------- start ----------
/** The map underneath. MapLibre handles all the panning, pinching and turning; deck.gl only draws on top. */
function baseMap(view) {
  const lines = (type, coordinates) => ({ type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type, coordinates } } });
  const base = new maplibregl.Map({
    container: 'map', ...view, minZoom: 6, maxZoom: 15, maxPitch: 75, pixelRatio: Math.min(devicePixelRatio, 2),
    attributionControl: { compact: true }, renderWorldCopies: false,
    style: {
      version: 8,
      sources: {
        land: lines('MultiPolygon', context.land.map(ring => [ring])),
        counties: lines('MultiLineString', context.counties),
        streets: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 17, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' },
      },
      layers: [
        { id: 'sea', type: 'background', paint: { 'background-color': '#bfe3ee' } },
        { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#fbfbf2' } },
        { id: 'streets', type: 'raster', source: 'streets', paint: { 'raster-opacity': 0.5, 'raster-saturation': -0.75 } },
        { id: 'counties', type: 'line', source: 'counties', paint: { 'line-color': '#a8551b', 'line-opacity': 0.3 } },
      ],
    },
  });
  base.on('error', e => console.warn('map:', e.error?.message));   // a missing street tile is not a failure
  return base;
}

function start() {
  const narrow = innerWidth <= 640, touch = matchMedia('(pointer: coarse)').matches;
  const view = flat => ({ center: [data.airport.lon, data.airport.lat], zoom: narrow ? 8.3 : 9.2, pitch: flat ? 0 : 62, bearing: flat ? 0 : -20 });
  const base = baseMap(view(false));
  map = new D.MapboxOverlay({
    pickingRadius: touch ? 16 : 8, useDevicePixels: Math.min(devicePixelRatio, 2),
    getTooltip: ({ object }) => object?.proc && { text: `${object.proc.replace('_RNP Z', ' curved')}\n${object.part === 'link' ? 'Estimated link, steered by controllers' : object.part === 'approach' ? 'Final approach' : object.kind === 'arrival' ? `Arrival from the ${object.from}` : `Departure to the ${object.to}`}`, style: { font: '600 14px/1.4 Overpass, sans-serif', background: '#13242e', color: '#fff', borderRadius: '4px' } },
    onClick: ({ object }) => { if (!object && state.selected) select(null); },
    onError: e => console.error(e),
    layers: [],
  });
  base.addControl(map);
  base.on('zoomend', () => { const near = base.getZoom() > 9.4; if (near !== !!state.zoomedIn) { state.zoomedIn = near; still = buildLayers(); draw(); } });
  setUpDial();
  $('edition').textContent = `Routes from the FAA edition dated ${new Date(data.cycle + 'T12:00').toLocaleDateString([], { dateStyle: 'long' })}.`;
  $('speed').oninput = e => byHand(state.from, +e.target.value);
  $('live').onclick = () => currentWind(true);
  for (const id of ['arrivals', 'departures']) $(id).onchange = e => { state[id] = e.target.checked; update(); };
  $('height').oninput = e => { state.stretch = +e.target.value; $('times').textContent = state.stretch; update(); };
  $('view').onclick = () => {
    state.flat = !state.flat; $('view').textContent = state.flat ? 'View in 3D' : 'View from above';
    base.easeTo({ ...view(state.flat), duration: calm ? 0 : 800 }); update();
  };
  $('moving').checked = !calm;
  $('moving').onchange = () => { draw(); requestAnimationFrame(tick); };
  setWind(state.from, state.speed, 'Example wind');
  $('loading').remove();
  requestAnimationFrame(tick);
  currentWind(false);
}

try {
  [data, context] = await Promise.all([get('data/krdu.json'), get('data/context.json')]);
  start();
} catch (e) {
  console.error(e);
  $('loading').textContent = 'The flight paths could not be loaded. Try reloading the page.';
}
