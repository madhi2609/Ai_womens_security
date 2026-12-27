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

function formatSosSmsMessage(alertId, coords, occurredAt, userName) {
  const location = Number.isFinite(coords?.latitude) && Number.isFinite(coords?.longitude)
    ? `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`
    : 'Location unavailable';
  const identity = userName ? `\nName: ${String(userName).trim()}` : '';
  return `🚨 EMERGENCY ALERT!\n\nI need immediate help. My SOS has been activated through SafeSteps.${identity}\n\nMy current location:\n${location}\n\nPlease contact me immediately and arrange emergency assistance.\n\nThis is an automated emergency alert.\n\nAlert #${alertId ?? 'pending'} · ${occurredAt}`;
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
