import test from 'node:test';
import assert from 'node:assert/strict';
import { addSample, KEEP, kindOf, prune, publish } from './flights.mjs';
const airport = { lat: 35.878, lon: -78.787, elevationFt: 435 };
const plane = o => ({ hex: 'abc123', flight: 'DAL12   ', t: 'B738', lat: 35.9, lon: -78.8, alt_baro: 3000, seen_pos: 0, ...o });
const at = (s, ...ac) => ({ now: s * 1000, ac });

test('samples of one plane join into one track, and a long silence starts another', () => {
  const k = [];
  addSample(k, at(1000, plane())); addSample(k, at(1020, plane({ lat: 35.91 }))); addSample(k, at(1020, plane({ lat: 35.91 })));
  assert.equal(k.length, 1); assert.equal(k[0].pts.length, 2);
  addSample(k, at(2000, plane()));
  assert.equal(k.length, 2);
});
test('planes on the ground, too high or without a fresh position are skipped', () => {
  const k = [];
  addSample(k, at(1000, plane({ alt_baro: 'ground' }), plane({ alt_baro: 35000 }), plane({ lat: undefined }), plane({ seen_pos: 50 })));
  assert.equal(k.length, 0);
});
test('private aircraft are published without a name, type or hex code', () => {
  const k = [];
  addSample(k, at(1000, plane({ flight: 'N123AB' }))); addSample(k, at(1020, plane({ flight: 'N123AB', lat: 36 })));
  const text = JSON.stringify(publish(k, 1020, airport));
  assert.doesNotMatch(text, /N123AB|abc123|B738/);
});
test('arrivals and departures are told apart, and old tracks go', () => {
  const down = { pts: [[0, -78.4, 36.2, 9000], [600, -78.77, 35.9, 900]] }, up = { pts: [[0, -78.77, 35.9, 900], [600, -78.4, 36.2, 9000]] };
  assert.equal(kindOf(down, airport), 'arrival'); assert.equal(kindOf(up, airport), 'departure');
  assert.equal(kindOf({ pts: [[0, -78.4, 36.2, 9000], [600, -79, 35.5, 9000]] }, airport), null);
  assert.equal(prune([down], 600 + KEEP + 1).length, 0);
});
