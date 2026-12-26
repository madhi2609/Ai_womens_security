'use strict';

const DEFAULT_VOICE_SOS_PHRASE = 'Help me, activate SOS';
const VOICE_SOS_ENABLED_KEY = 'voiceSosEnabled_v1';
const VOICE_SOS_PHRASE_KEY = 'voiceSosPhrase_v1';
const MIN_CONFIDENCE = 0.72;
const ACTIVATION_COOLDOWN_MS = 8000;

function normalizeEmergencyPhrase(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isValidEmergencyPhrase(value) {
  const normalized = normalizeEmergencyPhrase(value);
  return normalized.length >= 12 && normalized.split(' ').filter(Boolean).length >= 3;
}

function matchesEmergencyPhrase(transcript, phrase, confidence, minConfidence = MIN_CONFIDENCE) {
  // expo-speech-recognition maps a missing Android confidence score to 0.
  // Treat zero, negative, or absent scores as unavailable and enforce the
  // threshold only for positive scores; exact normalized text is always required.
  if (!isValidEmergencyPhrase(phrase)) return false;
  if (Number.isFinite(confidence) && confidence > 0 && confidence < minConfidence) return false;
  const expected = normalizeEmergencyPhrase(phrase);
  const heard = normalizeEmergencyPhrase(transcript);
  return Boolean(expected && heard && expected === heard);
}

function getVoiceActivationTrigger({ recognitionOnlyTest = false, endToEndTest = false } = {}) {
  if (recognitionOnlyTest) return null;
  return endToEndTest ? 'voice_test' : 'voice';
}

function evaluateVoiceRecognition({ mode, transcript, phrase, confidence, isFinal, handled = false }) {
  const phraseMatched = Boolean(isFinal) && matchesEmergencyPhrase(transcript, phrase, confidence);
  const duplicate = Boolean(handled);
  const trigger = mode === 'ACTUAL' ? 'voice' : mode === 'DEVELOPMENT_TEST' ? 'voice_test' : null;
  return {
    phraseMatched,
    duplicate,
    shouldActivate: phraseMatched && !duplicate && trigger !== null,
    trigger: phraseMatched && !duplicate ? trigger : null,
  };
}

function createVoiceActivationGuard(cooldownMs = ACTIVATION_COOLDOWN_MS) {
  let lastClaimAt = 0;
  return {
    claim(now, { active = false, inProgress = false } = {}) {
      if (active) return 'An SOS is already active.';
      if (inProgress) return 'SOS activation is already in progress.';
      if (now - lastClaimAt < cooldownMs) return 'Voice SOS cooldown is active.';
      lastClaimAt = now;
      return null;
    },
  };
}

module.exports = {
  DEFAULT_VOICE_SOS_PHRASE,
  VOICE_SOS_ENABLED_KEY,
  VOICE_SOS_PHRASE_KEY,
  MIN_CONFIDENCE,
  ACTIVATION_COOLDOWN_MS,
  normalizeEmergencyPhrase,
  isValidEmergencyPhrase,
  matchesEmergencyPhrase,
  getVoiceActivationTrigger,
  evaluateVoiceRecognition,
  createVoiceActivationGuard,
};
