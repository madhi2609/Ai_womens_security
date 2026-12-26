const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createShakeActivationDetector,
} = require('../services/shakeSos.cjs');

test('three distinct acceleration peaks within the window activate shake SOS', () => {
  const detector = createShakeActivationDetector();

  assert.equal(detector.evaluate(2, 0, 0, 1000), false);
  assert.equal(detector.evaluate(2, 0, 0, 1100), false);
  assert.equal(detector.evaluate(2, 0, 0, 1250), false);
  assert.equal(detector.evaluate(2, 0, 0, 1500), true);
});

test('small motion and peaks too close together do not activate shake SOS', () => {
  const detector = createShakeActivationDetector();

  assert.equal(detector.evaluate(1, 0, 0, 1000), false);
  assert.equal(detector.evaluate(2, 0, 0, 1100), false);
  assert.equal(detector.evaluate(2, 0, 0, 1200), false);
  assert.equal(detector.evaluate(2, 0, 0, 1300), false);
});

test('activation requires peaks inside the rolling detection window', () => {
  const detector = createShakeActivationDetector();

  detector.evaluate(2, 0, 0, 1000);
  detector.evaluate(2, 0, 0, 1500);
  assert.equal(detector.evaluate(2, 0, 0, 2000), true);
  assert.equal(detector.evaluate(2, 0, 0, 4000), false);
});
