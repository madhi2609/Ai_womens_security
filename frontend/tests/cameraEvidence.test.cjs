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

test('automatic SOS evidence mount is scheduled before awaiting the SMS workflow', () => {
  const source = read('../screens/SOSScreen.js');
  const sosConfirmation = source.indexOf('stage=alert_confirmed');
  const evidenceMount = source.indexOf('setCaptureAlertId(response.alert_id)', sosConfirmation);
  const smsAwait = source.indexOf('await sendDirectSimSms(response.alert_id', sosConfirmation);
  assert.ok(sosConfirmation >= 0);
  assert.ok(evidenceMount > sosConfirmation);
  assert.ok(smsAwait > evidenceMount);
  assert.match(source, /durationSeconds=\{recordingDuration\}/);
});

test('Voice SOS delegates to the shared SOS handler and preserves manual HOLD activation', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /Promise\.resolve\(handler\(activationTrigger\)\)/);
  assert.match(source, /activateEmergency\('hold-to-activate'/);
  assert.match(source, /const handler = activateEmergencyRef\.current;/);
  assert.match(source, /voiceActivationGuardRef\.current\.claim/);
  assert.match(source, /activateEmergencyRef\.current\s*=\s*activateEmergency;/);
  const activateAt = source.indexOf('const activateEmergency = async');
  const evidenceConsentAt = source.indexOf('const enableEvidenceRecording = async', activateAt);
  const activation = source.slice(activateAt, evidenceConsentAt);
  assert.match(activation, /alertActiveRef\.current\s*\|\|\s*activationInProgressRef\.current/);
  assert.match(activation, /getForegroundLocation\(/);
  assert.match(activation, /submitSOSAlert\(/);
  assert.match(activation, /persistSosActivation\(/);
  assert.match(activation, /sendDirectSimSms\(/);
  assert.match(activation, /backendSmsStillPending/);
  assert.match(activation, /activation_method: \['voice', 'voice_test'\]\.includes\(trigger\)/);
  assert.match(activation, /trigger === 'shake'/);
  assert.match(source, /lastConfirmedAlertIdRef\.current\s*=\s*response\.alert_id/);
  assert.match(source, /alertId=\{captureAlertId\}/);
});

test('confirmed SOS exposes live GPS, backend, SMS, and evidence outcomes without changing manual activation', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /GPS: \{runtimeDiagnostics\.gps\.startsWith\('captured'\) \? 'LOCATION CAPTURED'/);
  assert.match(source, /Backend: \{runtimeDiagnostics\.backend\}/);
  assert.match(source, /SMS: \{smsStatus \? getSmsDeliveryLabel\(smsStatus\) : 'NOT SENT'\}/);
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
