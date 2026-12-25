// Small flat-map geometry helpers. Positions are nautical miles east (x) and north (y) of the
// airport, which is accurate enough for drawing within a couple of hundred miles.
const RAD = Math.PI / 180;

export const norm360 = d => ((d % 360) + 360) % 360;
/** Unit vector pointing along a true course. */
export const unit = course => [Math.sin(course * RAD), Math.cos(course * RAD)];
export const bearing = (a, b) => norm360(Math.atan2(b[0] - a[0], b[1] - a[1]) / RAD);
export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const move = (p, course, nm) => { const u = unit(course); return [p[0] + u[0] * nm, p[1] + u[1] * nm]; };

export function projection(lat0, lon0) {
  const k = Math.cos(lat0 * RAD);
  return {
    toXY: ({ lat, lon }) => [(lon - lon0) * 60 * k, (lat - lat0) * 60],
    toLonLat: ([x, y]) => [lon0 + x / (60 * k), lat0 + y / 60],
  };
}

/** Points along a constant-radius turn that ends at `end` flying `endCourse`; excludes `start`. */
export function arcTo(start, end, endCourse, turn, stepDeg = 6) {
  const side = turn === 'L' ? -90 : 90;
  // The centre is square to the course at the end point and equally far from both ends.
  const toCentre = unit(endCourse + side);
  const d = [end[0] - start[0], end[1] - start[1]];
  const along = d[0] * toCentre[0] + d[1] * toCentre[1];
  if (Math.abs(along) < 1e-6) return [end];
  const r = -(d[0] ** 2 + d[1] ** 2) / (2 * along);
  if (r <= 0) return [end];
  const c = [end[0] + toCentre[0] * r, end[1] + toCentre[1] * r];
  const from = bearing(c, start);
  const sweep = turn === 'L' ? norm360(from - bearing(c, end)) : norm360(bearing(c, end) - from);
  const n = Math.max(1, Math.ceil(sweep / stepDeg));
  const pts = [];
  for (let i = 1; i < n; i++) pts.push(move(c, from + (turn === 'L' ? -1 : 1) * sweep * i / n, r));
  pts.push(end);
  return pts;
}

/** Fly from `start` on `course`, straight for `straight` nm, then turn towards `target` and go there. */
export function turnTowards(start, course, target, { straight = 2, radius = 2, step = 0.15 } = {}) {
  let p = move(start, course, straight), c = course;
  const pts = [p], maxTurn = step / radius / RAD;
  for (let i = 0; i < 400; i++) {
    const off = ((bearing(p, target) - c + 540) % 360) - 180;
    if (Math.abs(off) <= maxTurn) break;
    c += Math.sign(off) * maxTurn;
    p = move(p, c, step);
    pts.push(p);
  }
  pts.push(target);
  return pts;
}
