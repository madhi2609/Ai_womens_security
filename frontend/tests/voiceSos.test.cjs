const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_VOICE_SOS_PHRASE,
  normalizeEmergencyPhrase,
  isValidEmergencyPhrase,
  matchesEmergencyPhrase,
  getVoiceActivationTrigger,
  evaluateVoiceRecognition,
  createVoiceActivationGuard,
} = require('../services/voiceSos.cjs');

const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');

test('default and custom emergency phrases require a sufficiently distinct phrase', () => {
  assert.equal(DEFAULT_VOICE_SOS_PHRASE, 'Help me, activate SOS');
  assert.equal(isValidEmergencyPhrase(DEFAULT_VOICE_SOS_PHRASE), true);
  assert.equal(isValidEmergencyPhrase('help me'), false);
  assert.equal(isValidEmergencyPhrase('a b c'), false);
});

test('exact complete phrase matches punctuation and case, but rejects partial or similar speech', () => {
  assert.equal(normalizeEmergencyPhrase(' HELP me, activate SOS! '), 'help me activate sos');
  assert.equal(matchesEmergencyPhrase('HELP me activate SOS!', DEFAULT_VOICE_SOS_PHRASE, 0.92), true);
  assert.equal(matchesEmergencyPhrase('Help me, activate', DEFAULT_VOICE_SOS_PHRASE, 0.98), false);
  assert.equal(matchesEmergencyPhrase('Help me, activate so', DEFAULT_VOICE_SOS_PHRASE, 0.98), false);
  assert.equal(matchesEmergencyPhrase('Please help me, activate SOS', DEFAULT_VOICE_SOS_PHRASE, 0.98), false);
});

test('low confidence is rejected while providers without confidence can still match exact text', () => {
  assert.equal(matchesEmergencyPhrase(DEFAULT_VOICE_SOS_PHRASE, DEFAULT_VOICE_SOS_PHRASE, 0.71), false);
  // Android exposes 0 when its speech service did not return confidence scores.
  assert.equal(matchesEmergencyPhrase(DEFAULT_VOICE_SOS_PHRASE, DEFAULT_VOICE_SOS_PHRASE, 0), true);
  assert.equal(matchesEmergencyPhrase(DEFAULT_VOICE_SOS_PHRASE, DEFAULT_VOICE_SOS_PHRASE, -1), true);
  assert.equal(matchesEmergencyPhrase(DEFAULT_VOICE_SOS_PHRASE, DEFAULT_VOICE_SOS_PHRASE, undefined), true);
  assert.equal(matchesEmergencyPhrase('hello help me', DEFAULT_VOICE_SOS_PHRASE, undefined), false);
});

test('recognition-only test can never select SOS activation, while production and E2E use the shared handler trigger', () => {
  assert.equal(getVoiceActivationTrigger({ recognitionOnlyTest: true }), null);
  assert.equal(getVoiceActivationTrigger(), 'voice');
  assert.equal(getVoiceActivationTrigger({ endToEndTest: true }), 'voice_test');
  assert.equal(getVoiceActivationTrigger({ recognitionOnlyTest: true, endToEndTest: true }), null);
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /Promise\.resolve\(handler\(activationTrigger\)\)/);
  assert.match(source, /const beginVoiceEndToEndTest = async/);
  assert.match(source, /__DEV__ \? \(/);
  assert.match(source, /SMS is restricted to explicitly configured development test numbers/);
  assert.match(source, /activation_method: \['voice', 'voice_test'\]\.includes\(trigger\)/);
  assert.match(source, /trigger === 'shake'/);
});

test('callback evaluation keeps TEST harmless and activates only exact final ACTUAL results once', () => {
  const exact = 'Help me, activate SOS';
  assert.deepEqual(evaluateVoiceRecognition({ mode: 'TEST', transcript: exact, phrase: exact, confidence: 0, isFinal: true }), {
    phraseMatched: true, duplicate: false, shouldActivate: false, trigger: null,
  });
  assert.deepEqual(evaluateVoiceRecognition({ mode: 'ACTUAL', transcript: exact, phrase: exact, confidence: 0.9, isFinal: true }), {
    phraseMatched: true, duplicate: false, shouldActivate: true, trigger: 'voice',
  });
  for (const transcript of ['Help me, activate', 'hello help me', 'Please help me, activate SOS']) {
    assert.equal(evaluateVoiceRecognition({ mode: 'ACTUAL', transcript, phrase: exact, confidence: 0.99, isFinal: true }).shouldActivate, false);
  }
  assert.equal(evaluateVoiceRecognition({ mode: 'ACTUAL', transcript: exact, phrase: exact, confidence: 0.99, isFinal: false }).shouldActivate, false);
  assert.deepEqual(evaluateVoiceRecognition({ mode: 'ACTUAL', transcript: exact, phrase: exact, confidence: 0.99, isFinal: true, handled: true }), {
    phraseMatched: true, duplicate: true, shouldActivate: false, trigger: null,
  });
});

test('actual Voice SOS cannot be replaced by recognition-only mode and activates before async work', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /if \(voiceEnabledRef\.current \|\| voiceEndToEndTestModeRef\.current\)[\s\S]*?Turn off actual Voice SOS before starting the recognition-only test/);
  assert.match(source, /disabled=\{voiceEnabled \|\| voiceEndToEndTestMode\}/);
  const actualActivation = source.indexOf("if (mode === 'ACTUAL') setVoiceStatus('VOICE SOS ACTIVATED')");
  const stopRecognition = source.indexOf('      stop();', actualActivation);
  const invokeHandler = source.indexOf('Promise.resolve(handler(activationTrigger))', stopRecognition);
  assert.ok(actualActivation >= 0 && stopRecognition > actualActivation && invokeHandler > stopRecognition);
  assert.match(source, /voiceHandledRef\.current = true;[\s\S]*?Promise\.resolve\(handler\(activationTrigger\)\)/);
  assert.match(source, /cameraNavigation: `failed: \$\{message\}`/);
  assert.match(source, /evidenceUpload: result\.uri \? 'failed; local retry copy available'/);
  assert.match(source, /getSmsDeliveryLabel\(effectiveSmsStatus\)/);
});

test('Voice SOS activation guard blocks active, in-progress, and duplicate cooldown requests', () => {
  const guard = createVoiceActivationGuard(8000);
  assert.equal(guard.claim(10000), null);
  assert.equal(guard.claim(10001), 'Voice SOS cooldown is active.');
  assert.equal(guard.claim(20000, { active: true }), 'An SOS is already active.');
  assert.equal(guard.claim(20000, { inProgress: true }), 'SOS activation is already in progress.');
  assert.equal(guard.claim(20000), null);
});

test('foreground recognition uses exact results and delegates through the same shared handler as manual SOS', () => {
  const source = read('../screens/SOSScreen.js');
  assert.match(source, /ExpoSpeechRecognitionModule\.start\(/);
  assert.match(source, /if \(!event\?\.isFinal \|\| !heard\) return/);
  assert.match(source, /evaluateVoiceRecognition\(/);
  assert.match(source, /Promise\.resolve\(handler\(activationTrigger\)\)/);
  assert.match(source, /activateEmergency\('hold-to-activate'/);
  assert.match(source, /activateEmergencyRef\.current\s*=\s*activateEmergency;/);
  assert.match(source, /const canListen = \(\) => mounted && isFocused && appIsActive/);
  assert.match(source, /subscriptions\.forEach\(\(subscription\) => subscription\.remove\(\)\)/);
  assert.match(source, /setVoiceStatus\('Emergency SOS Activated'\)/);
  assert.match(source, /setVoiceStatus\('Phrase Recognized'\)/);
  assert.match(source, /setVoiceStatus\('Recognition Failed'\)/);
  assert.match(source, /androidIntentOptions:/);
  assert.match(source, /speechTimeoutRef/);
  assert.match(source, /voiceHandledRef\.current\) return/);
});

