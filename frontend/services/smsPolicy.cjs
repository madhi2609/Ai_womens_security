function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  return digits;
}

function filterSmsRecipients(savedPhones, { developmentMode, testPhoneNumbers = [] }) {
  const uniquePhones = [...new Set((savedPhones || []).filter(Boolean))];
  if (!developmentMode) return uniquePhones;
  const allowed = new Set(testPhoneNumbers.map(normalizePhone).filter(Boolean));
  return uniquePhones.filter((phone) => allowed.has(normalizePhone(phone)));
}

function formatSosSmsMessage(alertId, coords, occurredAt) {
  const alertReference = alertId == null ? '' : ` #${alertId}`;
  const location = Number.isFinite(coords?.latitude) && Number.isFinite(coords?.longitude)
    ? `Location: https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`
    : 'Location unavailable: GPS coordinates could not be obtained. Please contact me to confirm my location.';
  return `SafeSteps SOS emergency alert${alertReference}. I need help. Time: ${occurredAt}. ${location}`;
}

function claimSmsAlert(sentAlerts, userId, alertId) {
  const key = `${userId}:${alertId}`;
  if (sentAlerts.has(key)) return false;
  sentAlerts.add(key);
  return true;
}

function getPermissionDeniedDeliveries(recipients) {
  return recipients.map((recipient) => ({
    ...recipient,
    status: 'permission_denied',
    delivery_confirmation: 'unavailable',
  }));
}

module.exports = {
  claimSmsAlert,
  filterSmsRecipients,
  formatSosSmsMessage,
  getPermissionDeniedDeliveries,
};
