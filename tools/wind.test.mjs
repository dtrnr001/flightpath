import test from 'node:test';
import assert from 'node:assert/strict';
import { latestWind, pickFlow, readObservation } from '../site/wind.js';
const flows = { '05': { course: 45, runways: ['05L', '05R'] }, '23': { course: 225, runways: ['23L', '23R'] } };

test('planes point into the wind', () => {
  assert.equal(pickFlow(flows, 220, 10).best.id, '23');
  assert.equal(pickFlow(flows, 40, 10).best.id, '05');
  assert.ok(pickFlow(flows, 220, 10).decisive);
});
test('light wind and straight crosswind do not decide', () => {
  assert.equal(pickFlow(flows, 220, 3).decisive, false);
  assert.equal(pickFlow(flows, 135, 20).decisive, false);
});
const obs = (dir, speed, unitCode = 'wmoUnit:km_h-1') => ({ properties: { timestamp: '2026-12-25T01:51:00+00:00', windDirection: { value: dir }, windSpeed: { value: speed, unitCode } } });
test('weather observations convert to knots', () => {
  assert.equal(readObservation(obs(220, 18.52)).speed, 10);
  assert.equal(readObservation(obs(220, 5, 'wmoUnit:m_s-1')).speed, 10);
});
test('calm, variable and missing wind are told apart', () => {
  assert.deepEqual([readObservation(obs(null, 0)).from, readObservation(obs(null, 0)).speed], [0, 0]);
  assert.equal(readObservation(obs(null, 7.4)).from, null);
  assert.equal(readObservation(obs(220, null)), null);
  assert.equal(readObservation({}), null);
});

test('a report with blank wind falls back to the newest one that has it', () => {
  const at = (time, o) => { o.properties.timestamp = time; return o; };
  const features = [at('2026-12-25T02:51:00Z', obs(null, null)), at('2026-12-25T01:51:00Z', obs(200, 18.52)), at('2026-12-25T02:20:00Z', obs(210, 14.8))];
  assert.equal(latestWind({ features }).from, 210);
  assert.equal(latestWind({ features: features.slice(0, 1) }), null);
  assert.equal(latestWind({}), null);
});
