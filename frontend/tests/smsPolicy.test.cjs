const test = require('node:test');
const assert = require('node:assert/strict');
const {
  claimSmsAlert,
  filterSmsRecipients,
  formatSosSmsMessage,
  getPermissionDeniedDeliveries,
} = require('../services/smsPolicy.cjs');

test('development SMS only includes explicitly configured test numbers', () => {
  assert.deepEqual(
    filterSmsRecipients(['+91 98765 43210', '+91 99999 11111'], {
      developmentMode: true,
      testPhoneNumbers: ['919876543210'],
    }),
    ['+91 98765 43210'],
  );
});

test('development SMS fails closed when no test numbers are configured', () => {
  assert.deepEqual(
    filterSmsRecipients(['+91 98765 43210'], { developmentMode: true }),
    [],
  );
});

test('development SMS allowlist matches local and +91 formatted Indian numbers', () => {
  assert.deepEqual(
    filterSmsRecipients(['98765 43210', '+91 99999-11111'], {
      developmentMode: true,
      testPhoneNumbers: ['+91 98765 43210', '9999911111'],
    }),
    ['98765 43210', '+91 99999-11111'],
  );
});

test('non-development mode preserves saved SMS recipients', () => {
  assert.deepEqual(
    filterSmsRecipients(['+91 98765 43210'], { developmentMode: false }),
    ['+91 98765 43210'],
  );
});

test('SOS SMS includes alert ID, time, and the required Google Maps GPS link', () => {
  assert.equal(
    formatSosSmsMessage(
      39,
      { latitude: 12.9716, longitude: 77.5946 },
      '2026-10-22T07:46:20.217Z',
    ),
    'SafeSteps SOS emergency alert #39. I need help. Time: 2026-10-22T07:46:20.217Z. Location: https://www.google.com/maps?q=12.9716,77.5946',
  );
});

test('SOS SMS clearly reports when GPS coordinates are unavailable', () => {
  assert.match(
    formatSosSmsMessage(39, null, '2026-10-22T07:46:20.217Z'),
    /Location unavailable: GPS coordinates could not be obtained/,
  );
  assert.match(
    formatSosSmsMessage(null, null, '2026-10-22T07:46:20.217Z'),
    /SafeSteps SOS emergency alert\./,
  );
});

test('SMS permission denial marks contacts denied without claiming delivery', () => {
  const deliveries = getPermissionDeniedDeliveries([
    { id: 5, contact_name: 'Emergency contact', phone: '+919876543210' },
  ]);

  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].status, 'permission_denied');
  assert.equal(deliveries[0].delivery_confirmation, 'unavailable');
});

test('an SOS SMS can be claimed once per user and alert ID', () => {
  const sentAlerts = new Set();

  assert.equal(claimSmsAlert(sentAlerts, 7, 39), true);
  assert.equal(claimSmsAlert(sentAlerts, 7, 39), false);
  assert.equal(claimSmsAlert(sentAlerts, 8, 39), true);
});
