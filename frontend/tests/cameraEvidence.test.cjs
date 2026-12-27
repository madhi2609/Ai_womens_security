const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (relativePath) => fs.readFileSync(path.join(__dirname, relativePath), 'utf8');

test('temporary camera test UI and screen are removed while SOS evidence capture remains mounted', () => {
  const source = read('../screens/SOSScreen.js');
  assert.doesNotMatch(source, /CameraEvidenceTest|Camera Evidence Test|openCameraEvidenceTest/);
  assert.match(source, /<SOSEvidenceCapture/);
  assert.match(source, /alertId=\{captureAlertId\}/);
});

test('automatic SOS evidence mount is scheduled before awaiting direct SIM SMS dispatch', () => {
  const source = read('../screens/SOSScreen.js');
  const sosConfirmation = source.indexOf('stage=alert_confirmed');
  const evidenceMount = source.indexOf('setCaptureAlertId(response.alert_id)', sosConfirmation);
  const smsResult = source.indexOf('let effectiveSmsStatus = response.sms_status', sosConfirmation);
  const simSmsAwait = source.indexOf('await sendDirectSimSms(', sosConfirmation);
  assert.ok(sosConfirmation >= 0);
  assert.ok(evidenceMount > sosConfirmation);
  assert.ok(smsResult > evidenceMount);
  assert.ok(simSmsAwait > evidenceMount);
  assert.match(source, /setSmsDeliveries\(effectiveSmsDeliveries\)/);
  assert.match(source, /durationSeconds=\{recordingDuration\}/);
});

test('manual HOLD activation delegates through the shared SOS handler and sends direct SIM SMS when backend is unconfigured', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /activateEmergency\('hold-to-activate'/);
  const activateAt = source.indexOf('const activateEmergency = async');
  const evidenceConsentAt = source.indexOf('const enableEvidenceRecording = async', activateAt);
  const activation = source.slice(activateAt, evidenceConsentAt);
  assert.match(activation, /alertActiveRef\.current\s*\|\|\s*activationInProgressRef\.current/);
  assert.match(activation, /getForegroundLocation\(/);
  assert.match(activation, /submitSOSAlert\(/);
  assert.match(activation, /persistSosActivation\(/);
  assert.match(activation, /response\.sms_status/);
  assert.match(activation, /sendDirectSimSms\(/);
  assert.match(activation, /activation_method: trigger === 'voice' \|\| trigger === 'shake' \? trigger : 'button'/);
  assert.match(source, /getEmergencyContacts\(\)/);
  assert.match(source, /formatSosSmsMessage\(/);
  assert.match(source, /DirectSms\.sendSms\(/);
  assert.match(source, /lastConfirmedAlertIdRef\.current\s*=\s*response\.alert_id/);
  assert.match(source, /alertId=\{captureAlertId\}/);
});

test('shake and voice triggers delegate to the same idempotent SOS activation handler', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /activateEmergencyRef\.current\?\.\('shake'\)/);
  assert.match(source, /activateEmergencyRef\.current\?\.\('voice'\)/);
  assert.match(source, /const activateEmergency = async/);
  assert.match(source, /alertActiveRef\.current \|\| activationInProgressRef\.current/);
});

test('Android SOS starts SIM location sharing and stops it on resolve or account change', () => {
  const source = read('../screens/SOSScreen.js');
  const nativeService = read('../android/app/src/main/java/com/anonymous/womenssecurity/SOSLocationService.kt');
  const nativeModule = read('../android/app/src/main/java/com/anonymous/womenssecurity/DirectSmsModule.kt');
  assert.match(source, /startLiveLocationSharing\(alertId, String\(userId\), JSON\.stringify\(recipients\)\)/);
  assert.match(source, /stopLiveLocationSharing\(alertId\)/);
  assert.match(source, /previousUserId.*DirectSms/s);
  assert.match(nativeService, /handler\.postDelayed\(this, 120_000\)/);
  assert.match(nativeService, /SmsHelper\.sendSmsText\(/);
  assert.match(nativeModule, /sendMultipartTextMessage\(/);
  assert.match(nativeService, /ACTION_STOP/);
});

test('confirmed SOS exposes live GPS, backend, SMS, and evidence outcomes without changing manual activation', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /GPS: \{runtimeDiagnostics\.gps\.startsWith\('captured'\) \? 'LOCATION CAPTURED'/);
  assert.match(source, /Backend Status: \{runtimeDiagnostics\.backend\}/);
  assert.match(source, /Emergency Contact SMS: \{smsStatus \? getSmsDeliveryLabel\(smsStatus\) : 'PENDING'\}/);
  assert.match(source, /Last Location Update:/);
  assert.match(source, /Evidence: \{evidenceStatusLabel\}/);
  assert.match(source, /runtimeDiagnostics\.lastError/);
  assert.match(source, /FAILED: pendingEvidenceUri \? 'Upload failed; recording saved locally' : 'Recording failed'/);
  assert.match(source, /cameraNavigation: `failed: \$\{message\}`/);
  assert.match(source, /evidenceUpload: result\.uri \? 'failed; local retry copy available'/);
  assert.match(source, /cameraNavigation: status === 'camera_ready'/);
  assert.match(source, /recording: status === 'recording'/);
  assert.match(source, /activateEmergency\('hold-to-activate'/);
});

test('automatic capture records audio and progresses through save and upload states', () => {
  const source = read('../components/SOSEvidenceCapture.js');
  assert.match(source, /mute=\{false\}/);
  assert.match(source, /camera\.recordAsync\(\{\s*maxDuration:\s*durationSeconds/);
  assert.match(source, /onStatus\("saving"\)/);
  assert.match(source, /onStatus\("uploading"\)/);
  assert.match(source, /uploadSOSEvidence\(alertId, uploadUri/);
});

test('fresh installs automatically capture evidence after SOS unless the user explicitly opted out', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /const enabled = consent !== 'false'/);
  assert.match(source, /evidenceConsentRef\.current = savedConsent !== 'false'/);
  assert.match(source, /setCaptureAlertId\(response\.alert_id\)/);
  assert.match(source, /camera and microphone\s+permissions are requested after the SOS is confirmed/i);
});
