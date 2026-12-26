import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  NativeModules,
  PermissionsAndroid,
  Platform,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Switch,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import * as Location from 'expo-location';
import { useIsFocused } from '@react-navigation/native';
import {
  Camera,
  useCameraPermissions,
  useMicrophonePermissions,
} from 'expo-camera';
import { File, Paths } from 'expo-file-system';
import SOSEvidenceCapture from '../components/SOSEvidenceCapture';
import { getForegroundLocation } from '../services/location';
import {
  claimSmsAlert,
  filterSmsRecipients,
  formatSosSmsMessage,
  getPermissionDeniedDeliveries,
} from '../services/smsPolicy.cjs';
import {
  getEmergencyContacts,
  getSOSAlertSmsStatus,
  submitSOSAlert,
  uploadSOSEvidence,
} from '../services/safety';
import { isValidIndianMobile, normalizeIndianMobile } from '../services/validation';
import { DEFAULT_VOICE_SOS_PHRASE, VOICE_SOS_ENABLED_KEY, VOICE_SOS_PHRASE_KEY, ACTIVATION_COOLDOWN_MS, isValidEmergencyPhrase, evaluateVoiceRecognition, createVoiceActivationGuard } from '../services/voiceSos.cjs';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { Accelerometer } from 'expo-sensors';
import {
  SHAKE_SOS_ENABLED_KEY,
  createShakeActivationDetector,
} from '../services/shakeSos.cjs';

const PENDING_EVIDENCE_KEY = 'pendingSOSEvidenceUpload_v1';
const PENDING_SOS_REQUEST_KEY = 'pendingSOSRequestId_v1';
const EVIDENCE_CONSENT_KEY = 'sosEvidenceConsent_v1';
const SIM_SMS_STATUS_PREFIX = 'directSimSmsStatus_v1:';
const getSmsStatusMessage = (status) => ({
  sending: 'SMS request is still in progress.',
  accepted: 'SMS provider accepted the request; carrier delivery may be unconfirmed.',
  delivered: 'Carrier confirmed SMS delivery.',
  partially_accepted: 'SMS provider accepted some contacts and rejected or could not send others.',
  partial: 'Android accepted some test SMS requests. Check each contact below.',
  accepted_by_android: 'Android accepted the test SMS request. Carrier delivery confirmation is unavailable.',
  partial_by_android: 'Android accepted some test SMS requests. Check each contact below.',
  failed: 'SMS could not be submitted for one or more contacts.',
  unknown: 'The app closed before it could record the SMS result. It was not resent to avoid duplicates; check the phone’s Messages app and contact before taking further action.',
  no_contacts: 'SOS recorded. No saved emergency contacts were found.',
  permission_denied: 'SOS recorded, but SMS permission was denied.',
  unavailable: 'SOS recorded, but direct SIM SMS is unavailable in this build.',
  development_test_only: 'Development mode: no SMS sent. Configure a dedicated test number to exercise SIM SMS safely.',
  simulated: 'Development backend simulated SMS. No SMS was sent to a phone.',
  blocked_development: 'No backend SMS was sent because development mode blocked the recipient.',
  not_configured: 'No backend SMS was sent because an SMS provider is not configured.',
}[status] || 'SMS status is unavailable.');

const getSmsDeliveryLabel = (status) => {
  if (['sending', 'pending'].includes(status)) return 'SENDING';
  if (['accepted', 'delivered', 'accepted_by_android', 'partial', 'partially_accepted', 'partial_by_android'].includes(status)) {
    if (['partial', 'partially_accepted', 'partial_by_android'].includes(status)) return 'SENT — some contacts accepted';
    return status === 'delivered'
      ? 'SENT — carrier confirmed delivery'
      : status === 'accepted_by_android'
        ? 'SENT — Android accepted; carrier delivery unconfirmed'
        : 'SENT — provider accepted; carrier delivery may be unconfirmed';
  }
  if (['failed', 'invalid_number', 'permission_denied'].includes(status)) return 'FAILED';
  return 'NOT SENT';
};

const SOSScreen = () => {
  const { user } = useAuth();
  const { preferences } = useSettings();
  const recognitionLocale = preferences.language === 'ta' ? 'ta-IN' : preferences.language === 'kn' ? 'kn-IN' : 'en-IN';
  const isFocused = useIsFocused();
  const [alertActive, setAlertActive] = useState(false);
  const [emergencyState, setEmergencyState] = useState('IDLE');
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [shakeEnabled, setShakeEnabled] = useState(true);
  const [shakePreferenceLoaded, setShakePreferenceLoaded] = useState(false);
  const [shakeStatus, setShakeStatus] = useState('Shake SOS Ready');
  const [voicePreferenceLoaded, setVoicePreferenceLoaded] = useState(false);
  const [voicePhrase, setVoicePhrase] = useState(DEFAULT_VOICE_SOS_PHRASE);
  const [voicePhraseDraft, setVoicePhraseDraft] = useState(DEFAULT_VOICE_SOS_PHRASE);
  const [voiceStatus, setVoiceStatus] = useState('Voice SOS Disabled');
  const [voicePermissionStatus, setVoicePermissionStatus] = useState('checking');
  const [voiceError, setVoiceError] = useState('');
  const [voiceTestMode, setVoiceTestMode] = useState(false);
  const [voiceEndToEndTestMode, setVoiceEndToEndTestMode] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState({
    voiceMode: 'OFF',
    recognizedPhrase: 'none',
    phraseMatch: 'not evaluated',
    handler: 'idle',
    gps: 'not requested',
    backend: 'not requested',
    sms: 'NOT SENT',
    testNumbers: 'not checked',
    evidence: 'automatic capture enabled; waiting for SOS confirmation',
    cameraNavigation: 'not requested',
    recording: 'not started',
    evidenceUpload: 'not started',
    lastError: '',
  });
  const [appIsActive, setAppIsActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const [recordingDuration, setRecordingDuration] = useState(60);

  // Hold-to-activate (press-and-hold) state
  const [holdProgress, setHoldProgress] = useState(0); // 0..100
  const [holdActive, setHoldActive] = useState(false);
  const [countdownRemaining, setCountdownRemaining] = useState(null);
  const HOLD_TARGET_SECONDS = 3; // require ~3 seconds
  const holdIntervalRef = useRef(null);
  const holdStartRef = useRef(null);

  // Side-button simulation state
  const [sidePressCount, setSidePressCount] = useState(0);
  const [sidePressMode, setSidePressMode] = useState(3); // 3 or 5 rapid presses
  const sidePressTimeoutRef = useRef(null);

  const alertActiveRef = useRef(alertActive);
  const activationInProgressRef = useRef(false);
  const evidenceRetryInProgressRef = useRef(false);
  const voiceActivationGuardRef = useRef(createVoiceActivationGuard());
  const voiceEnabledRef = useRef(false);
  const voiceTestModeRef = useRef(false);
  const voiceEndToEndTestModeRef = useRef(false);
  const voicePhraseRef = useRef(DEFAULT_VOICE_SOS_PHRASE);
  const voiceHandledRef = useRef(false);
  const shakeDetectorRef = useRef(createShakeActivationDetector());
  const speechStartRef = useRef(null);
  const speechRestartTimerRef = useRef(null);
  const speechTimeoutRef = useRef(null);
  const lastConfirmedAlertIdRef = useRef(null);
  const sosRequestIdRef = useRef(null);
  const sentSimSmsAlertIdsRef = useRef(new Set());
  const currentUserIdRef = useRef(user?.id);
  const activateEmergencyRef = useRef(null);

  const [notificationMessage, setNotificationMessage] = useState('');
  const [smsStatus, setSmsStatus] = useState('');
  const [smsAlertId, setSmsAlertId] = useState(null);
  const [smsDeliveries, setSmsDeliveries] = useState([]);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();
  const [evidenceConsent, setEvidenceConsent] = useState(false);
  const evidenceConsentRef = useRef(false);
  const evidenceConsentLoadedRef = useRef(false);
  const [captureAlertId, setCaptureAlertId] = useState(null);
  const [evidenceState, setEvidenceState] = useState('NOT_ENABLED');
  const [pendingEvidenceUri, setPendingEvidenceUri] = useState(null);
  const [evidenceError, setEvidenceError] = useState('');
  const [evidenceUploadProgress, setEvidenceUploadProgress] = useState(0);
  const [captureAttempt, setCaptureAttempt] = useState(0);

  useEffect(() => {
    alertActiveRef.current = alertActive;
  }, [alertActive]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppIsActive(state === 'active');
    });
    if (AppState.currentState) setAppIsActive(AppState.currentState === 'active');
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    currentUserIdRef.current = user?.id;
    let mounted = true;
    setSmsStatus('');
    setSmsAlertId(null);
    setSmsDeliveries([]);
    setAlertActive(false);
    alertActiveRef.current = false;
    setEmergencyState('IDLE');
    if (!user?.id) return () => { mounted = false; };
    AsyncStorage.getItem(`currentSOSSession:${user.id}`).then(async (raw) => {
      if (!mounted) return;
      if (!raw) return;
      const session = JSON.parse(raw);
      if (!Number.isInteger(session?.id)) return;
      if (session.active === true) {
        setAlertActive(true);
        alertActiveRef.current = true;
        setEmergencyState('RECORDED');
      }
      lastConfirmedAlertIdRef.current = session.id;
      setSmsAlertId(session.id);
      const stored = await AsyncStorage.getItem(`${SIM_SMS_STATUS_PREFIX}${session.id}`);
      if (!mounted) return;
      if (stored) {
        const sms = JSON.parse(stored);
        sentSimSmsAlertIdsRef.current.add(`${user.id}:${session.id}`);
        setSmsStatus(sms.status === 'sending' ? 'unknown' : sms.status);
        setSmsDeliveries(sms.deliveries || []);
      }
      try {
        const backendSms = await getSOSAlertSmsStatus(session.id);
        if (!mounted) return;
        console.info(`[SOS SMS] stage=status_restored_from_backend alert_id=${session.id} overall=${backendSms.sms_status}`);
        if (!stored || ['unknown', 'sending'].includes(JSON.parse(stored)?.status)) {
          setSmsStatus(backendSms.sms_status || 'unknown');
          setSmsDeliveries(backendSms.sms_deliveries || []);
        }
      } catch (error) {
        if (__DEV__) console.warn(`[SOS SMS] stage=backend_status_restore_failed alert_id=${session.id} error=${error?.message || error}`);
      }
    }).catch((error) => {
      if (__DEV__) console.info('[SOS SIM SMS] stage=status_restore_unavailable exception_type=%s', error?.name || 'Error');
    });
    return () => { mounted = false; };
  }, [user?.id]);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(SHAKE_SOS_ENABLED_KEY)
      .then((saved) => {
        if (mounted) {
          setShakeEnabled(saved !== 'false');
          setShakePreferenceLoaded(true);
        }
      })
      .catch((error) => {
        if (mounted) {
          setShakePreferenceLoaded(true);
          setShakeStatus('Saved Shake SOS setting could not be loaded.');
          if (__DEV__) console.warn('[Shake SOS] preference restore failed:', error?.message || error);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!shakeEnabled || !shakePreferenceLoaded || !isFocused || !appIsActive) {
      shakeDetectorRef.current.reset();
      return undefined;
    }

    let subscription;
    let mounted = true;
    const startShakeDetection = async () => {
      try {
        const available = await Accelerometer.isAvailableAsync();
        if (!mounted || !available) {
          if (mounted) setShakeStatus('Accelerometer unavailable on this device.');
          return;
        }
        Accelerometer.setUpdateInterval(100);
        subscription = Accelerometer.addListener(({ x, y, z }) => {
          if (shakeDetectorRef.current.evaluate(x, y, z)) {
            setShakeStatus('Shake detected — activating SOS.');
            activateEmergencyRef.current?.('shake');
          }
        });
        setShakeStatus('Shake SOS Active');
      } catch (error) {
        if (mounted) {
          setShakeStatus('Shake SOS could not start.');
          if (__DEV__) console.warn('[Shake SOS] sensor start failed:', error?.message || error);
        }
      }
    };

    startShakeDetection();
    return () => {
      mounted = false;
      subscription?.remove();
      shakeDetectorRef.current.reset();
    };
  }, [appIsActive, isFocused, shakeEnabled, shakePreferenceLoaded]);

  useEffect(() => {
    let isMounted = true;
    AsyncStorage.getItem(EVIDENCE_CONSENT_KEY)
      .then((consent) => {
        if (!isMounted) return;
        const enabled = consent !== 'false';
        evidenceConsentRef.current = enabled;
        setEvidenceConsent(enabled);
        setEvidenceState(enabled ? 'READY' : 'NOT_ENABLED');
        setRuntimeDiagnostics((current) => ({ ...current, evidence: enabled ? 'automatic capture enabled; waiting for SOS confirmation' : 'NOT ENABLED by user preference' }));
      })
      .catch((error) => {
        console.warn('Could not restore SOS evidence consent:', error?.message || error);
        if (isMounted) {
          setEvidenceError('Saved recording preference could not be restored. Enable recording again before your next SOS.');
        }
      })
      .finally(() => {
        evidenceConsentLoadedRef.current = true;
      });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    AsyncStorage.multiGet([VOICE_SOS_ENABLED_KEY, VOICE_SOS_PHRASE_KEY])
      .then(([enabled, phrase]) => {
        if (!isMounted) return;
        const savedPhrase = phrase?.[1] || DEFAULT_VOICE_SOS_PHRASE;
        setVoicePhrase(savedPhrase);
        setVoicePhraseDraft(savedPhrase);
        voicePhraseRef.current = savedPhrase;
        const isEnabled = enabled?.[1] === 'true';
        setVoiceEnabled(isEnabled);
        voiceEnabledRef.current = isEnabled;
        setRuntimeDiagnostics((current) => ({ ...current, voiceMode: isEnabled ? 'ACTUAL' : 'OFF' }));
      })
      .catch((error) => {
        if (__DEV__) console.warn('[Voice SOS] preference restore failed:', error?.message || error);
        if (isMounted) setVoiceError('Saved Voice SOS settings could not be loaded.');
      })
      .finally(() => { if (isMounted) setVoicePreferenceLoaded(true); });
    ExpoSpeechRecognitionModule.getPermissionsAsync()
      .then((permission) => {
        if (isMounted) setVoicePermissionStatus(permission.granted ? 'granted' : permission.canAskAgain === false ? 'blocked in device settings' : 'not granted');
      })
      .catch(() => { if (isMounted) setVoicePermissionStatus('unavailable'); });
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    let isMounted = true;
    AsyncStorage.getItem(PENDING_EVIDENCE_KEY)
      .then((raw) => {
        if (!raw || !isMounted) return;
        const pending = JSON.parse(raw);
        if (!Number.isInteger(pending.alertId) || typeof pending.uri !== 'string') {
          throw new Error('Saved pending evidence details are invalid.');
        }
        lastConfirmedAlertIdRef.current = pending.alertId;
        const recording = new File(pending.uri);
        if (!recording.exists || recording.size <= 0) {
          setPendingEvidenceUri(null);
          setEvidenceState('FAILED');
          setEvidenceError(
            'The saved recording is no longer available on this device. Retry recording for this SOS event.'
          );
          AsyncStorage.removeItem(PENDING_EVIDENCE_KEY).catch((error) => {
            console.warn(
              'Could not clear missing SOS evidence retry data.',
              error?.name || 'Error'
            );
          });
          return;
        }
        setPendingEvidenceUri(recording.uri);
        setEvidenceState('FAILED');
        setEvidenceError(
          'A previous evidence upload was interrupted. The saved recording is available to retry.'
        );
      })
      .catch((error) => {
        if (__DEV__) {
          console.warn('Could not restore pending SOS evidence upload state.', error);
        }
        if (isMounted) {
          setEvidenceError('Pending evidence retry information could not be restored.');
        }
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (holdIntervalRef.current) {
        clearInterval(holdIntervalRef.current);
        holdIntervalRef.current = null;
      }
      if (sidePressTimeoutRef.current) {
        clearTimeout(sidePressTimeoutRef.current);
        sidePressTimeoutRef.current = null;
      }
    };
  }, []);

  const toggleVoiceSOS = async (enabled) => {
    if (!enabled) {
      voiceEnabledRef.current = false;
      voiceTestModeRef.current = false;
      voiceEndToEndTestModeRef.current = false;
      setVoiceTestMode(false);
      setVoiceEndToEndTestMode(false);
      setVoiceEnabled(false);
      setVoiceStatus('Voice SOS Disabled');
      setVoiceError('');
      setRuntimeDiagnostics((current) => ({ ...current, voiceMode: 'OFF' }));
      await AsyncStorage.setItem(VOICE_SOS_ENABLED_KEY, 'false');
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
      return;
    }
    if (voiceTestModeRef.current) {
      voiceTestModeRef.current = false;
      setVoiceTestMode(false);
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
    }
    if (voiceEndToEndTestModeRef.current) {
      voiceEndToEndTestModeRef.current = false;
      setVoiceEndToEndTestMode(false);
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
    }
    if (!isValidEmergencyPhrase(voicePhrase)) {
      setVoiceError('Choose a phrase with at least three words and 12 characters, then save it.');
      setVoiceStatus('Recognition Failed');
      return;
    }
    try {
      setVoiceStatus('Requesting Microphone Permission');
      setVoiceError('');
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) throw new Error('Android speech recognition is unavailable on this device.');
      setVoiceStatus('Requesting Microphone Permission');
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      setVoicePermissionStatus(permission.granted ? 'granted' : permission.canAskAgain === false ? 'blocked in device settings' : 'denied');
      if (!permission.granted) throw new Error('Microphone permission is required. Enable it in Android Settings to use Voice SOS.');
      await AsyncStorage.setItem(VOICE_SOS_ENABLED_KEY, 'true');
      voiceEnabledRef.current = true;
      setVoiceEnabled(true);
      setVoiceError('');
      setVoiceStatus('Initializing Recognition');
      setRuntimeDiagnostics((current) => ({ ...current, voiceMode: 'ACTUAL', phraseMatch: 'waiting for complete phrase', handler: 'idle' }));
    } catch (error) {
      voiceEnabledRef.current = false;
      setVoiceEnabled(false);
      setVoiceStatus('Recognition Failed');
      setVoiceError(error?.message || 'Voice recognition could not be enabled.');
    }
  };

  const saveVoicePhrase = async () => {
    const phrase = voicePhraseDraft.trim();
    if (!isValidEmergencyPhrase(phrase)) {
      setVoiceError('Use at least three words and 12 characters to reduce accidental matches.');
      return;
    }
    try {
      await AsyncStorage.setItem(VOICE_SOS_PHRASE_KEY, phrase);
      voicePhraseRef.current = phrase;
      setVoicePhrase(phrase);
      setVoicePhraseDraft(phrase);
      setVoiceError('');
      setNotificationMessage('Emergency phrase saved.');
    } catch (error) {
      setVoiceError(error?.message || 'Emergency phrase could not be saved.');
    }
  };

  const testVoiceRecognition = async () => {
    if (voiceEnabledRef.current || voiceEndToEndTestModeRef.current) {
      setVoiceError('Turn off actual Voice SOS before starting the recognition-only test.');
      return;
    }
    if (voiceTestModeRef.current) return;
    try {
      setVoiceStatus('Requesting Microphone Permission');
      setVoiceError('');
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) throw new Error('Android speech recognition is unavailable on this device.');
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      setVoicePermissionStatus(permission.granted ? 'granted' : permission.canAskAgain === false ? 'blocked in device settings' : 'denied');
      if (!permission.granted) throw new Error('Microphone permission is required for the recognition test.');
      voiceTestModeRef.current = true;
      setVoiceTestMode(true);
      setVoiceError('');
      setVoiceStatus('Initializing Recognition');
      setRuntimeDiagnostics((current) => ({ ...current, voiceMode: 'TEST', phraseMatch: 'waiting for complete phrase', handler: 'not invoked (recognition-only test)' }));
    } catch (error) {
      setVoiceStatus('Recognition Failed');
      setVoiceError(error?.message || 'Voice recognition test could not start.');
    }
  };

  const beginVoiceEndToEndTest = async () => {
    try {
      if (!__DEV__) return;
      if (voiceEnabledRef.current) {
        throw new Error('Turn off actual Voice SOS before starting the development full-flow test.');
      }
      if (voiceTestModeRef.current) {
        throw new Error('Stop recognition-only testing before arming the end-to-end test.');
      }
      setVoiceStatus('Requesting Microphone Permission');
      setVoiceError('');
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        throw new Error('Android speech recognition is unavailable on this device.');
      }
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      setVoicePermissionStatus(permission.granted ? 'granted' : permission.canAskAgain === false ? 'blocked in device settings' : 'denied');
      if (!permission.granted) throw new Error('Microphone permission is required for the end-to-end test.');
      voiceEndToEndTestModeRef.current = true;
      setVoiceEndToEndTestMode(true);
      setVoiceError('');
      setVoiceStatus('Initializing Recognition');
      setRuntimeDiagnostics((current) => ({ ...current, voiceMode: 'DEVELOPMENT_TEST', phraseMatch: 'waiting for complete phrase', handler: 'armed; not invoked yet' }));
      console.info('[Voice SOS] stage=development_e2e_armed sms_policy=backend_and_frontend_allowlists_only');
    } catch (error) {
      voiceEndToEndTestModeRef.current = false;
      setVoiceEndToEndTestMode(false);
      setVoiceStatus('Recognition Failed');
      setVoiceError(error?.message || 'Voice SOS end-to-end test could not start.');
    }
  };

  const confirmVoiceEndToEndTest = () => {
    if (!__DEV__) return;
    if (voiceEndToEndTestModeRef.current) {
      voiceEndToEndTestModeRef.current = false;
      setVoiceEndToEndTestMode(false);
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
      setVoiceStatus(voiceEnabledRef.current ? 'Initializing Recognition' : 'Voice SOS Disabled');
      return;
    }
    Alert.alert(
      'Arm development Voice SOS test?',
      'Speaking the saved phrase will create a real SOS test record, request location, and start evidence recording if enabled. SMS is restricted to explicitly configured development test numbers. Do not arm this test unless you are prepared for an SOS record and camera recording.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Arm test', onPress: () => { void beginVoiceEndToEndTest(); } },
      ]
    );
  };

  useEffect(() => { voicePhraseRef.current = voicePhrase; }, [voicePhrase]);
  useEffect(() => { voiceEnabledRef.current = voiceEnabled; }, [voiceEnabled]);
  useEffect(() => { voiceTestModeRef.current = voiceTestMode; }, [voiceTestMode]);
  useEffect(() => { voiceEndToEndTestModeRef.current = voiceEndToEndTestMode; }, [voiceEndToEndTestMode]);

  useEffect(() => {
    if (!voicePreferenceLoaded) return undefined;
    const subscriptions = [];
    let mounted = true;
    let recognitionRunning = false;
    const getRecognitionMode = () => voiceTestModeRef.current
      ? 'TEST'
      : voiceEndToEndTestModeRef.current
        ? 'DEVELOPMENT_TEST'
        : voiceEnabledRef.current
          ? 'ACTUAL'
          : 'OFF';
    const canListen = () => mounted && isFocused && appIsActive && !alertActiveRef.current && getRecognitionMode() !== 'OFF';
    const clearRecognitionTimeout = () => {
      if (speechTimeoutRef.current) clearTimeout(speechTimeoutRef.current);
      speechTimeoutRef.current = null;
    };
    const scheduleRestart = (delay = 500) => {
      if (!canListen()) return;
      if (speechRestartTimerRef.current) clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = setTimeout(() => {
        speechRestartTimerRef.current = null;
        start();
      }, delay);
    };
    const stop = () => {
      recognitionRunning = false;
      clearRecognitionTimeout();
      if (speechRestartTimerRef.current) clearTimeout(speechRestartTimerRef.current);
      speechRestartTimerRef.current = null;
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
    };
    const start = () => {
      if (!canListen() || recognitionRunning) return;
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        setVoiceStatus('Recognition Failed');
        setVoiceError('Speech recognition is unavailable. Install or enable a compatible Android speech recognition service.');
        return;
      }
      try {
        recognitionRunning = true;
        voiceHandledRef.current = false;
        setVoiceStatus('Initializing Recognition');
        setVoiceError('');
        clearRecognitionTimeout();
        speechTimeoutRef.current = setTimeout(() => {
          if (!mounted || !recognitionRunning) return;
          recognitionRunning = false;
          setVoiceStatus('Recognition Failed');
          setVoiceError('Speech recognition timed out before the service started. Check the Android speech service and try again.');
          try { ExpoSpeechRecognitionModule.abort(); } catch {}
        }, 15000);
        ExpoSpeechRecognitionModule.start({
          lang: recognitionLocale,
          interimResults: true,
          maxAlternatives: 5,
          continuous: false,
          contextualStrings: [voicePhraseRef.current],
          androidIntentOptions: {
            EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS: 2500,
            EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS: 1800,
          },
        });
      } catch (error) {
        recognitionRunning = false;
        clearRecognitionTimeout();
        setVoiceStatus('Recognition Failed');
        setVoiceError(error?.message || 'Android speech recognition could not start.');
      }
    };
    speechStartRef.current = start;
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('start', () => {
      if (!mounted || !canListen()) return;
      clearRecognitionTimeout();
      setVoiceStatus('Listening');
    }));
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('result', (event) => {
      if (!mounted || !canListen() || voiceHandledRef.current) return;
      const mode = getRecognitionMode();
      const results = Array.isArray(event?.results) ? event.results : [];
      const alternatives = results.flatMap((result) => Array.isArray(result?.alternatives) ? result.alternatives : [result]);
      const heard = alternatives.find((alternative) => typeof alternative?.transcript === 'string' && alternative.transcript.trim());
      if (heard?.transcript) {
        setVoiceTranscript(heard.transcript);
        setRuntimeDiagnostics((current) => ({
          ...current,
          voiceMode: mode,
          recognizedPhrase: heard.transcript,
          phraseMatch: event?.isFinal ? 'checking complete phrase' : 'partial; not eligible to activate',
        }));
      }
      if (!event?.isFinal || !heard) return;
      const matchingAlternative = alternatives
        .map((alternative) => ({
          alternative,
          decision: evaluateVoiceRecognition({
            mode,
            transcript: alternative?.transcript,
            phrase: voicePhraseRef.current,
            confidence: alternative?.confidence,
            isFinal: true,
            handled: voiceHandledRef.current,
          }),
        }))
        .find(({ decision }) => decision.phraseMatched);
      if (!matchingAlternative) {
        const reason = 'The complete saved phrase was not recognized. Partial or unrelated speech did not activate SOS.';
        setRuntimeDiagnostics((current) => ({ ...current, voiceMode: mode, phraseMatch: 'NO — complete phrase required' }));
        if (voiceTestModeRef.current) {
          voiceHandledRef.current = true;
          setVoiceStatus('Recognition Failed');
          setVoiceError(reason);
          setNotificationMessage(`Recognition test did not match “${voicePhraseRef.current}”. No SOS was created and no SMS was sent.`);
          setRuntimeDiagnostics((current) => ({ ...current, handler: 'not invoked (recognition-only test)' }));
          voiceTestModeRef.current = false;
          setVoiceTestMode(false);
          stop();
        } else if (voiceEndToEndTestModeRef.current) {
          setVoiceStatus('Listening');
          setVoiceError(reason);
        } else {
          setVoiceStatus('Recognition Failed');
          setVoiceError(reason);
        }
        return;
      }
      const { decision } = matchingAlternative;
      if (decision.duplicate) return;
      setRuntimeDiagnostics((current) => ({ ...current, voiceMode: mode, phraseMatch: 'YES — exact complete phrase' }));
      voiceHandledRef.current = true;
      const activationTrigger = decision.trigger;
      if (!activationTrigger) {
        setVoiceStatus('Phrase Recognized');
        setVoiceError('');
        setNotificationMessage(`Recognition test matched “${voicePhraseRef.current}”. No SOS was created and no SMS was sent.`);
        setRuntimeDiagnostics((current) => ({ ...current, handler: 'not invoked (recognition-only test)' }));
        voiceTestModeRef.current = false;
        setVoiceTestMode(false);
        stop();
        return;
      }
      const now = Date.now();
      const reason = voiceActivationGuardRef.current.claim(now, { active: alertActiveRef.current, inProgress: activationInProgressRef.current });
      if (reason) {
        setVoiceStatus('Recognition Failed');
        setVoiceError(reason);
        if (reason === 'Voice SOS cooldown is active.') {
          scheduleRestart(ACTIVATION_COOLDOWN_MS + 100);
        }
        return;
      }
      setVoiceStatus('Phrase Recognized');
      setRuntimeDiagnostics((current) => ({ ...current, handler: 'calling shared SOS handler' }));
      console.info(`[Voice SOS] exact phrase recognized; calling shared SOS handler trigger=${activationTrigger}`);
      if (mode === 'ACTUAL') setVoiceStatus('VOICE SOS ACTIVATED');
      if (activationTrigger === 'voice_test') {
        voiceEndToEndTestModeRef.current = false;
        setVoiceEndToEndTestMode(false);
      }
      stop();
      const handler = activateEmergencyRef.current;
      if (typeof handler !== 'function') {
        setVoiceStatus('Recognition Failed');
        setVoiceError('The shared SOS handler is not ready. Use HOLD FOR SOS.');
        setRuntimeDiagnostics((current) => ({ ...current, handler: 'invocation failed: handler unavailable', lastError: 'Shared SOS handler is unavailable.' }));
        return;
      }
      setRuntimeDiagnostics((current) => ({ ...current, handler: 'invoked exactly once (shared SOS handler)' }));
      Promise.resolve(handler(activationTrigger)).then((result) => {
        if (result?.ok) {
          setRuntimeDiagnostics((current) => ({ ...current, handler: `SOS confirmed${result.alertId ? ` (#${result.alertId})` : ''}`, lastError: '' }));
          if (mode !== 'ACTUAL') setVoiceStatus('Emergency SOS Activated');
        } else {
          const reason = result?.reason || 'SOS handler did not confirm activation.';
          setVoiceStatus('Recognition Failed');
          setVoiceError(reason);
          setRuntimeDiagnostics((current) => ({ ...current, handler: 'invoked; activation failed', lastError: reason }));
          voiceHandledRef.current = false;
          scheduleRestart(2500);
        }
      }).catch((error) => {
        const reason = error?.message || 'Shared SOS handler failed.';
        setVoiceStatus('Recognition Failed');
        setVoiceError(reason);
        setRuntimeDiagnostics((current) => ({ ...current, handler: 'failed', lastError: reason }));
        voiceHandledRef.current = false;
        scheduleRestart(2500);
      });
    }));
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('end', () => {
      recognitionRunning = false;
      clearRecognitionTimeout();
      if (!canListen() || voiceHandledRef.current) return;
      scheduleRestart(450);
    }));
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('error', (event) => {
      recognitionRunning = false;
      clearRecognitionTimeout();
      const code = event?.error || 'unknown';
      if (code === 'aborted') return;
      if (['no-speech', 'speech-timeout', 'busy', 'network', 'network-timeout', 'server'].includes(code) && canListen()) {
        const message = code === 'no-speech'
          ? 'No speech was detected. Listening will retry; speak the complete saved phrase clearly.'
          : code === 'speech-timeout'
            ? 'Recognition timed out. Listening will retry.'
            : ['network', 'network-timeout', 'server'].includes(code)
              ? 'The speech service could not complete recognition. Check your connection; listening will retry.'
              : 'The Android speech service is busy. Listening will retry.';
        setVoiceStatus('Recognition Failed');
        setVoiceError(message);
        scheduleRestart(['network', 'network-timeout', 'server'].includes(code) ? 2500 : 800);
        return;
      }
      setVoiceStatus('Recognition Failed');
      const message = event?.message || `Speech recognition failed (${code}). Check microphone permission, network access, and Android speech services.`;
      setVoiceError(message);
    }));
    if (canListen()) start();
    else setVoiceStatus(
      alertActiveRef.current ? 'Emergency SOS Activated' : 'Voice SOS Disabled'
    );
    return () => {
      mounted = false;
      speechStartRef.current = null;
      stop();
      subscriptions.forEach((subscription) => subscription.remove());
    };
  }, [voicePreferenceLoaded, voiceEnabled, voiceTestMode, voiceEndToEndTestMode, isFocused, appIsActive, alertActive, voicePhrase, recognitionLocale]);

  const setEvidenceDuration = (seconds) => {
    setRecordingDuration(seconds);
    AsyncStorage.setItem('sosEvidenceDurationSeconds_v1', String(seconds)).catch(() => {
      Alert.alert('Duration not saved', 'The evidence duration could not be saved on this device.');
    });
  };

  useEffect(() => {
    AsyncStorage.getItem('sosEvidenceDurationSeconds_v1').then((saved) => {
      const value = Number(saved);
      if ([30, 60, 90].includes(value)) setRecordingDuration(value);
    }).catch(() => {});
  }, []);

  const acknowledgeResponse = async () => {
    setAlertActive(false);
    alertActiveRef.current = false;
    setEmergencyState('IDLE');
    try {
      const sessionKey = `currentSOSSession:${user?.id}`;
      const raw = await AsyncStorage.getItem(sessionKey);
      if (raw) {
        const session = JSON.parse(raw);
        await AsyncStorage.setItem(sessionKey, JSON.stringify({
          ...session,
          active: false,
        }));
      }
    } catch (error) {
      console.warn('Could not update the local SOS session state:', error?.message || error);
    }
    Alert.alert(
      'Alert recorded',
      'This only dismisses the SOS screen. The recorded alert cannot be canceled here. Any SIM SMS result is shown in the alert status; emergency services were not contacted by the backend.'
    );
  };

  const SOS_HISTORY_KEY = 'recentSOSActivations_v1';

  const persistSosActivation = async (meta = {}) => {
    try {
      const raw = await AsyncStorage.getItem(SOS_HISTORY_KEY);
      const list = raw ? JSON.parse(raw) : [];
      list.unshift({ ts: Date.now(), meta });
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const pruned = list.filter((r) => r.ts >= cutoff).slice(0, 50);
      await AsyncStorage.setItem(SOS_HISTORY_KEY, JSON.stringify(pruned));
    } catch (e) {
      console.warn('Failed to persist sos activation', e?.message || e);
    }
  };

  const sendDirectSimSms = async (alertId, coords, occurredAt, userId) => {
    if (!__DEV__) {
      console.warn(`[SOS SIM SMS] stage=not_invoked reason=direct_SIM_is_development_only alert_id=${alertId}`);
      return 'backend_only';
    }
    if (!userId || currentUserIdRef.current !== userId) {
      console.warn(`[SOS SIM SMS] stage=not_invoked reason=missing_or_changed_user alert_id=${alertId}`);
      return 'failed';
    }
    if (!claimSmsAlert(sentSimSmsAlertIdsRef.current, userId, alertId)) {
      console.info(`[SOS SIM SMS] stage=duplicate_send_blocked alert_id=${alertId}`);
      return 'unknown';
    }
    const persistStatus = async (status, deliveries) => {
      if (currentUserIdRef.current !== userId) return status;
      setSmsStatus(status);
      setSmsDeliveries(deliveries);
      try {
        await AsyncStorage.setItem(
          `${SIM_SMS_STATUS_PREFIX}${alertId}`,
          JSON.stringify({ status, deliveries }),
        );
      } catch (error) {
        console.warn('[SOS SIM SMS] stage=status_persist_failed exception_type=%s', error?.name || 'Error');
      }
      return status;
    };

    if (Platform.OS !== 'android' || !NativeModules.DirectSms?.sendSms) {
      console.error('[SOS SIM SMS] stage=native_module_unavailable');
      return persistStatus('unavailable', []);
    }

    await persistStatus('sending', []);
    let contacts;
    try {
      contacts = await getEmergencyContacts();
      if (!Array.isArray(contacts)) throw new Error('Saved emergency contacts response was invalid.');
    } catch (error) {
      console.error(`[SOS SIM SMS] stage=contacts_load_failed exception_type=${error?.name || 'Error'}`);
      return persistStatus('failed', [{ id: 'contacts', contact_name: 'Saved contacts', phone: '', status: 'failed', error_message: 'Could not load saved emergency contacts.' }]);
    }
    if (currentUserIdRef.current !== userId) return;

    const savedRecipients = contacts.map((contact) => ({
      id: contact.id,
      contact_name: contact.name || 'Emergency contact',
      phone: contact.phone || contact.phone_number || '',
    }));
    if (savedRecipients.length === 0) {
      console.info(`[SOS SIM SMS] stage=no_contacts alert_id=${alertId}`);
      return persistStatus('no_contacts', []);
    }
    const developmentTestNumbers = String(process.env.EXPO_PUBLIC_SOS_TEST_PHONE_NUMBERS || '')
      .split(',')
      .map((phone) => phone.trim())
      .filter(Boolean);
    const allowedDevelopmentPhones = __DEV__
      ? new Set(filterSmsRecipients(savedRecipients.map((contact) => contact.phone), {
        developmentMode: true,
        testPhoneNumbers: developmentTestNumbers,
      }))
      : null;
    const recipients = __DEV__
      ? savedRecipients.filter((contact) => allowedDevelopmentPhones.has(contact.phone))
      : savedRecipients;
    setRuntimeDiagnostics((current) => ({ ...current, testNumbers: `${developmentTestNumbers.length} configured; ${recipients.length} saved-contact matches` }));
    console.info(`[SOS SIM SMS] stage=development_allowlist configured_numbers=${developmentTestNumbers.length} saved_contacts=${savedRecipients.length} matched_test_contacts=${recipients.length}`);
    if (__DEV__ && recipients.length === 0) {
      const reason = developmentTestNumbers.length
        ? 'No saved emergency contact matches EXPO_PUBLIC_SOS_TEST_PHONE_NUMBERS after phone normalization.'
        : 'EXPO_PUBLIC_SOS_TEST_PHONE_NUMBERS is not configured; no test SMS was sent.';
      console.warn(`[SOS SIM SMS] stage=development_test_only alert_id=${alertId} reason=${reason}`);
      setRuntimeDiagnostics((current) => ({ ...current, sms: 'NOT SENT', lastError: reason }));
      return persistStatus('development_test_only', savedRecipients.map((contact) => ({
        ...contact,
        status: 'not_sent',
        error_code: 'test_number_not_approved',
        delivery_confirmation: 'unavailable',
      })));
    }
    if (recipients.length === 0) {
      console.info(`[SOS SIM SMS] stage=no_contacts alert_id=${alertId}`);
      return persistStatus('no_contacts', []);
    }

    try {
      const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS, {
        title: 'Allow SafeSteps to send SOS SMS',
        message: 'SafeSteps uses your SIM to text your saved emergency contacts when you activate SOS.',
        buttonPositive: 'Allow',
        buttonNegative: 'Not now',
      });
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        console.warn(`[SOS SIM SMS] stage=permission_denied alert_id=${alertId} permission_status=${permission}`);
        return persistStatus('permission_denied', getPermissionDeniedDeliveries(recipients));
      }
    } catch (error) {
      console.error(`[SOS SIM SMS] stage=permission_request_failed exception_type=${error?.name || 'Error'}`);
      if (__DEV__) {
        console.error('[SOS SIM SMS] permission request detail:', error?.message || 'No error message provided.');
      }
      return persistStatus('permission_denied', getPermissionDeniedDeliveries(recipients));
    }

    if (currentUserIdRef.current !== userId) return;
    const message = formatSosSmsMessage(alertId, coords, occurredAt);
    const hasCoordinates =
      Number.isFinite(coords?.latitude) && Number.isFinite(coords?.longitude);
    console.info(`[SOS SIM SMS] stage=message_location alert_id=${alertId} available=${hasCoordinates} recipient_count=${recipients.length}`);
    const outcomes = [];
    for (const recipient of recipients) {
      if (currentUserIdRef.current !== userId) {
        console.warn(`[SOS SIM SMS] stage=user_changed_before_send alert_id=${alertId}`);
        return 'failed';
      }
      if (!isValidIndianMobile(recipient.phone)) {
        console.warn(`[SOS SIM SMS] stage=invalid_number alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'}`);
        outcomes.push({ ...recipient, status: 'invalid_number', delivery_confirmation: 'unavailable' });
        continue;
      }
      try {
        await NativeModules.DirectSms.sendSms(normalizeIndianMobile(recipient.phone), message);
        console.info(`[SOS SIM SMS] stage=accepted_by_android alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'} delivery_confirmation=unavailable`);
        outcomes.push({ ...recipient, status: 'accepted_by_android', delivery_confirmation: 'unavailable' });
      } catch (error) {
        console.error(`[SOS SIM SMS] stage=send_failed alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'} code=${error?.code || 'unknown'}`);
        if (__DEV__) {
          console.error('[SOS SIM SMS] send failure detail:', error?.message || 'No error message provided.');
        }
        outcomes.push({ ...recipient, status: 'failed', error_code: error?.code || 'SMS_SEND_FAILED', delivery_confirmation: 'unavailable' });
      }
    }
    const acceptedCount = outcomes.filter((item) => item.status === 'accepted_by_android').length;
    return persistStatus(
      acceptedCount === outcomes.length ? 'accepted_by_android' : acceptedCount > 0 ? 'partial_by_android' : 'failed',
      outcomes,
    );
  };

  // Centralized emergency activator
  const activateEmergency = async (trigger = 'manual') => {
    const activationUserId = user?.id;
    if (!activationUserId) {
      const reason = 'No authenticated user ID is available.';
      console.error(`[SOS] stage=activation_blocked trigger=${trigger} reason=${reason}`);
      setRuntimeDiagnostics((current) => ({ ...current, handler: 'blocked', lastError: reason }));
      return { ok: false, reason };
    }
    if (alertActiveRef.current || activationInProgressRef.current) {
      const reason = alertActiveRef.current ? 'An SOS is already active.' : 'An SOS activation is already in progress.';
      console.info(`[SOS] stage=duplicate_activation_ignored trigger=${trigger} reason=${reason}`);
      setRuntimeDiagnostics((current) => ({ ...current, handler: 'blocked', lastError: reason }));
      return { ok: false, reason };
    }
    console.info(`[SOS] stage=activation_started trigger=${trigger} user_id_present=true`);
    setRuntimeDiagnostics((current) => ({ ...current, handler: `active (${trigger})`, gps: 'requesting', backend: 'waiting for location', lastError: '' }));
    activationInProgressRef.current = true;
    try {
      if (!evidenceConsentLoadedRef.current) {
        try {
          const savedConsent = await AsyncStorage.getItem(EVIDENCE_CONSENT_KEY);
          evidenceConsentRef.current = savedConsent !== 'false';
          setEvidenceConsent(evidenceConsentRef.current);
        } catch (error) {
          console.warn('[SOS evidence] stage=consent_restore_failed; continuing_without_recording', error?.name || 'Error');
        }
        evidenceConsentLoadedRef.current = true;
      }
      return await doEmergencyActivation(activationUserId);
    } finally {
      activationInProgressRef.current = false;
    }

    async function doEmergencyActivation(activationUserId) {
      const occurredAt = new Date().toISOString();
      setAlertActive(true);
      alertActiveRef.current = true;
      setEmergencyState('SENDING_LOCATION');
      setNotificationMessage(trigger === 'voice' ? 'Voice SOS phrase detected. Getting your current location...' : 'Getting your current location for the SOS alert...');
      console.info(`[SOS] stage=location_requested trigger=${trigger}`);
      let coords = null;
      let locationWarning = '';
      try {
        const position = await getForegroundLocation({
          accuracy: Location.Accuracy.High,
          timeoutMs: 15000,
        });
        coords = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy_meters: Number.isFinite(position.coords.accuracy)
            ? position.coords.accuracy
            : undefined,
        };
        console.info(
          `[SOS] stage=location_acquired available=true accuracy_meters=${Number.isFinite(coords.accuracy_meters) ? coords.accuracy_meters : 'unknown'}`
        );
        setRuntimeDiagnostics((current) => ({ ...current, gps: `captured (${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)})` }));
      } catch (error) {
        locationWarning =
          error?.message || 'Current location is unavailable; the alert will be sent without GPS coordinates.';
        console.warn(
          `[SOS] stage=location_unavailable exception_type=${error?.name || 'Error'}`
        );
        setRuntimeDiagnostics((current) => ({ ...current, gps: 'unavailable', lastError: locationWarning }));
        if (__DEV__) {
          console.warn('[SOS] location failure detail:', error?.message || 'No error message provided.');
        }
      }
      if (currentUserIdRef.current !== activationUserId) {
        const reason = 'Signed-in user changed before the SOS request was sent.';
        console.error(`[SOS] stage=activation_aborted reason=${reason}`);
        return { ok: false, reason };
      }

      setEmergencyState('SENDING_ALERT');
      setNotificationMessage(
        locationWarning
          ? `Sending SOS without GPS: ${locationWarning}`
          : 'Location acquired. Recording the SOS before requesting contact SMS…'
      );
      try {
        setSmsStatus('sending');
        setSmsAlertId(null);
        setSmsDeliveries([]);
        setRuntimeDiagnostics((current) => ({ ...current, backend: 'submitting SOS record', sms: 'NOT SENT' }));
        console.info(`[SOS] stage=alert_submission_started trigger=${trigger}`);
        const userKey = user?.id ?? user?.email ?? 'unknown';
        const pendingRequestKey = `${PENDING_SOS_REQUEST_KEY}:${userKey}`;
        if (!sosRequestIdRef.current) {
          try {
            sosRequestIdRef.current = await AsyncStorage.getItem(pendingRequestKey);
          } catch (storageError) {
            console.warn('[SOS] stage=request_id_restore_failed', storageError?.message || storageError);
          }
        }
        if (!sosRequestIdRef.current) {
          sosRequestIdRef.current = `sos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          try {
            await AsyncStorage.setItem(pendingRequestKey, sosRequestIdRef.current);
          } catch (storageError) {
            console.warn('[SOS] stage=request_id_persist_failed', storageError?.message || storageError);
          }
        }
        const response = await submitSOSAlert({
          client_request_id: sosRequestIdRef.current,
          activation_method: ['voice', 'voice_test'].includes(trigger)
            ? 'voice'
            : trigger === 'shake'
              ? 'shake'
              : 'button',
          latitude: coords?.latitude ?? null,
          longitude: coords?.longitude ?? null,
          accuracy_meters: coords?.accuracy_meters,
        });
        console.info(`[SOS] stage=backend_response accepted=${response?.accepted === true} alert_id=${response?.alert_id ?? 'missing'} sms_status=${response?.sms_status ?? 'missing'}`);
        setRuntimeDiagnostics((current) => ({ ...current, backend: `response received: ${response?.status || (response?.accepted ? 'accepted' : 'not accepted')}`, sms: getSmsDeliveryLabel(response?.sms_status) }));
        if (currentUserIdRef.current !== activationUserId) {
          const reason = 'Signed-in user changed while the backend request was in flight.';
          console.error(`[SOS] stage=activation_aborted reason=${reason}`);
          return { ok: false, reason };
        }
        if (response?.accepted !== true || !Number.isInteger(response.alert_id)) {
          throw new Error('SafeSteps returned an invalid SOS confirmation. Please check your connection and try again.');
        }
        console.info(
          `[SOS] stage=alert_confirmed alert_id=${response.alert_id} trigger=${trigger}`
        );
        setSmsStatus(response.sms_status || 'unknown');
        setSmsAlertId(response.alert_id);
        const backendDeliveries = Array.isArray(response.sms_deliveries) ? response.sms_deliveries : [];
        setSmsDeliveries(backendDeliveries);
        console.info(`[SOS SMS] stage=backend_status alert_id=${response.alert_id} overall=${response.sms_status || 'missing'} contacts=${backendDeliveries.length}`);
        sosRequestIdRef.current = null;
        AsyncStorage.removeItem(pendingRequestKey).catch((storageError) => {
          console.warn('[SOS] stage=request_id_clear_failed', storageError?.message || storageError);
        });
        lastConfirmedAlertIdRef.current = response.alert_id;
        try {
          await AsyncStorage.setItem(`currentSOSSession:${user?.id}`, JSON.stringify({
            id: response.alert_id,
            active: true,
            timestamp: Date.now(),
            coords: coords
              ? { latitude: coords.latitude, longitude: coords.longitude }
              : null,
          }));
        } catch (storageError) {
          console.warn('The SOS was recorded but its local session state could not be saved:', storageError?.message || storageError);
        }
        await persistSosActivation({ trigger, coords, alertId: response.alert_id });
        setEmergencyState('RECORDED');
        setRuntimeDiagnostics((current) => ({ ...current, backend: `SOS record confirmed (#${response.alert_id})`, sms: getSmsDeliveryLabel(response.sms_status) }));
        setNotificationMessage('SOS confirmed and recorded. Checking SMS results and evidence capture.');
        if (evidenceConsentRef.current) {
          try {
            setRuntimeDiagnostics((current) => ({ ...current, evidence: 'checking camera and microphone permissions', cameraNavigation: 'waiting for camera and microphone permissions', recording: 'not started', evidenceUpload: 'waiting for recording' }));
            console.info('[SOS evidence] stage=checking_permissions');
            if (
              typeof Camera.getCameraPermissionsAsync !== 'function' ||
              typeof Camera.getMicrophonePermissionsAsync !== 'function'
            ) {
              throw new Error(
                'The installed Expo Camera package does not expose its permission-check APIs.'
              );
            }
            let [camera, microphone] = await Promise.all([
              Camera.getCameraPermissionsAsync(),
              Camera.getMicrophonePermissionsAsync(),
            ]);
            if (!camera.granted) {
              console.info('[SOS evidence] stage=requesting_camera_permission');
              camera = await requestCameraPermission();
            }
            if (!microphone.granted) {
              console.info('[SOS evidence] stage=requesting_microphone_permission');
              microphone = await requestMicrophonePermission();
            }
            console.info(
              `[SOS evidence] stage=permissions_checked camera=${camera.granted ? 'granted' : 'denied'} microphone=${microphone.granted ? 'granted' : 'denied'}`
            );
            if (!camera.granted || !microphone.granted) {
              throw new Error('Camera or microphone permission is no longer available. Enable it in Android Settings > Apps > SafeSteps > Permissions. SOS was recorded, but evidence capture could not start.');
            }
            setCaptureAlertId(response.alert_id);
            setEvidenceState('CAMERA_INITIALIZING');
            setEvidenceError('');
            setRuntimeDiagnostics((current) => ({ ...current, evidence: `opening camera for alert #${response.alert_id}`, cameraNavigation: `evidence capture modal opened for SOS #${response.alert_id}` }));
            console.info(
              `[SOS evidence] stage=capture_requested alert_id=${response.alert_id}`
            );
          } catch (error) {
            console.error(
              `[SOS evidence] stage=capture_start_failed exception_type=${error?.name || 'Error'} stack=${error?.stack || 'unavailable'}`
            );
            const message = error?.message || 'Camera and microphone permissions could not be verified.';
            setEvidenceState('FAILED');
            setEvidenceError(message);
            setRuntimeDiagnostics((current) => ({ ...current, evidence: 'FAILED', cameraNavigation: `failed: ${message}`, recording: 'not started', evidenceUpload: 'not attempted', lastError: message }));
            setNotificationMessage(
              `The SOS alert was recorded, but evidence recording could not start: ${message}`
            );
          }
        } else {
          setEvidenceState('NOT_ENABLED');
          const reason = 'Automatic evidence recording is disabled. Turn on “Automatically record each confirmed SOS” before activating SOS.';
          setRuntimeDiagnostics((current) => ({ ...current, evidence: 'NOT ENABLED', cameraNavigation: 'not opened (automatic recording disabled)', recording: 'not started', evidenceUpload: 'not attempted', lastError: reason }));
        }
        // The backend is the production SMS sender. Direct SIM SMS is only a
        // development fallback, and only to the explicit Expo test-number allowlist.
        const backendAcceptedSms = backendDeliveries.some((delivery) =>
          ['accepted', 'delivered'].includes(delivery.status)
        );
        const backendSmsStillPending = backendDeliveries.some((delivery) =>
          ['pending', 'sending'].includes(delivery.status)
        );
        let effectiveSmsStatus = response.sms_status || 'unknown';
        if (__DEV__ && !backendAcceptedSms && !backendSmsStillPending) {
          console.info(`[SOS SMS] backend did not confirm a provider send status=${response.sms_status || 'missing'}; checking the development-only SIM allowlist`);
          effectiveSmsStatus = await sendDirectSimSms(response.alert_id, coords, occurredAt, activationUserId);
        }
        const smsSummary = getSmsStatusMessage(effectiveSmsStatus);
        setSmsStatus(effectiveSmsStatus);
        setRuntimeDiagnostics((current) => ({ ...current, sms: getSmsDeliveryLabel(effectiveSmsStatus) }));
        console.info(`[SOS SMS] stage=final_status alert_id=${response.alert_id} result=${getSmsDeliveryLabel(effectiveSmsStatus)} raw_status=${effectiveSmsStatus}`);
        setNotificationMessage(
          locationWarning
            ? `${response.message} ${locationWarning} ${smsSummary}`
            : `${response.message} ${smsSummary}`
        );
        return { ok: true, alertId: response.alert_id };
      } catch (error) {
        console.error(
          `[SOS] stage=alert_submission_failed exception_type=${error?.name || 'Error'} stack=${error?.stack || 'unavailable'}`
        );
        console.warn('SOS alert could not be recorded:', error?.message || error);
        setRuntimeDiagnostics((current) => ({ ...current, handler: 'failed', backend: 'request failed', lastError: error?.message || 'SOS request failed' }));
        setAlertActive(false);
        alertActiveRef.current = false;
        setSmsStatus('');
        setSmsDeliveries([]);
        setEmergencyState('FAILED');
        const message = error?.message || 'The alert could not be recorded. Check your connection and try again.';
        setNotificationMessage(`SOS was not recorded: ${message} If you are in immediate danger, call your local emergency services.`);
        Alert.alert('SOS not recorded', message);
        return { ok: false, reason: message };
      }
    }
  };

  activateEmergencyRef.current = activateEmergency;

  const toggleShakeSOS = async (enabled) => {
    const previousValue = shakeEnabled;
    setShakeEnabled(enabled);
    setShakeStatus(enabled ? 'Shake SOS Active' : 'Shake SOS Disabled');
    try {
      await AsyncStorage.setItem(SHAKE_SOS_ENABLED_KEY, enabled ? 'true' : 'false');
    } catch (error) {
      setShakeEnabled(previousValue);
      setShakeStatus('Shake SOS setting could not be saved.');
      Alert.alert(
        'Shake SOS setting not saved',
        'Your preference could not be saved. Please try again.'
      );
      if (__DEV__) console.warn('[Shake SOS] preference save failed:', error?.message || error);
    }
  };

  const enableEvidenceRecording = async () => {
    if (evidenceConsent) {
      try {
        await AsyncStorage.setItem(EVIDENCE_CONSENT_KEY, 'false');
        evidenceConsentRef.current = false;
        setEvidenceConsent(false);
        setEvidenceState('NOT_ENABLED');
      } catch (error) {
        Alert.alert(
          'Could not disable recording',
          error?.message || 'Your recording preference could not be updated.'
        );
      }
      return;
    }

    Alert.alert(
      'Enable SOS evidence recording?',
      `SafeSteps will request camera and microphone access after the backend confirms an SOS alert, then show a visible ${recordingDuration}-second video recording with audio. Upload is separate from alert submission and may fail.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: async () => {
            try {
              const camera = cameraPermission?.granted
                ? cameraPermission
                : await requestCameraPermission();
              if (!camera.granted) {
                Alert.alert(
                  'Camera permission denied',
                  'SOS alerts remain available, but video evidence recording is disabled. Enable Camera in Android Settings > Apps > SafeSteps > Permissions to record evidence.'
                );
                return;
              }
              const microphone = microphonePermission?.granted
                ? microphonePermission
                : await requestMicrophonePermission();
              if (!microphone.granted) {
                Alert.alert(
                  'Microphone permission denied',
                  'SOS alerts remain available, but audio evidence recording is disabled. Enable Microphone in Android Settings > Apps > SafeSteps > Permissions to record evidence.'
                );
                return;
              }
              await AsyncStorage.setItem(EVIDENCE_CONSENT_KEY, 'true');
              evidenceConsentRef.current = true;
              setEvidenceConsent(true);
              setEvidenceState('READY');
            } catch (error) {
              Alert.alert(
                'Evidence permissions unavailable',
                error?.message || 'Recording consent could not be enabled.'
              );
            }
          },
        },
      ]
    );
  };

  const completeEvidenceCapture = async (result) => {
    setCaptureAlertId(null);
    setEvidenceUploadProgress(0);
    if (result.status === 'stored') {
      console.info(`[SOS evidence] stage=upload_succeeded alert_id=${lastConfirmedAlertIdRef.current} evidence_id=${result.evidence?.id ?? 'unknown'}`);
      setEvidenceError('');
      setEvidenceState('STORED');
      setRuntimeDiagnostics((current) => ({ ...current, evidence: `stored on server (evidence #${result.evidence?.id ?? 'unknown'})`, evidenceUpload: `stored (evidence #${result.evidence?.id ?? 'unknown'})` }));
      setPendingEvidenceUri(null);
      setEvidenceError('');
      clearPendingEvidence(result.uri);
      setNotificationMessage(
        'The SOS alert was recorded and the server confirmed evidence storage.'
      );
    } else {
      console.warn(`[SOS evidence] stage=upload_or_recording_failed alert_id=${lastConfirmedAlertIdRef.current ?? 'unknown'} has_retry_file=${Boolean(result.uri)}`);
      setEvidenceState('FAILED');
      setRuntimeDiagnostics((current) => ({ ...current, evidence: result.uri ? 'recorded locally; upload failed' : 'FAILED', cameraNavigation: result.uri ? 'camera opened and recording completed' : `failed before recording completed: ${result.error || 'camera or recording error'}`, evidenceUpload: result.uri ? 'failed; local retry copy available' : 'not reached (recording failed)', recording: result.uri ? 'saved locally' : 'failed', lastError: result.error || 'Evidence recording or upload failed.' }));
      setPendingEvidenceUri(result.uri || null);
      setEvidenceError(result.error);
      if (result.uri && Number.isInteger(lastConfirmedAlertIdRef.current)) {
        try {
          await AsyncStorage.setItem(
            PENDING_EVIDENCE_KEY,
            JSON.stringify({
              alertId: lastConfirmedAlertIdRef.current,
              uri: result.uri,
            })
          );
        } catch (error) {
          if (__DEV__) {
            console.warn('Could not save the pending SOS evidence retry record.', error);
          }
          setEvidenceError(
            `${result.error} Retry details could not be saved for app restart.`
          );
        }
      }
      setNotificationMessage(
        `The SOS alert remains recorded, but evidence ${result.uri ? 'upload' : 'recording'} failed: ${result.error}`
      );
    }
  };

  const prepareEvidenceRetry = async (sourceUri) => {
    if (!Number.isInteger(lastConfirmedAlertIdRef.current)) {
      throw new Error('The confirmed SOS event ID is unavailable; evidence cannot be persisted safely.');
    }
    const source = new File(sourceUri);
    if (!source.exists || source.size <= 0) {
      throw new Error('The recorded video is no longer available on this device.');
    }
    const destination = new File(
      Paths.document,
      `sos-${lastConfirmedAlertIdRef.current}-${Date.now()}.mp4`
    );
    await source.copy(destination);
    if (!destination.exists || destination.size <= 0) {
      throw new Error('The recorded video could not be saved for upload retry.');
    }
    if (destination.size > 50 * 1024 * 1024) {
      throw new Error('The recorded video exceeds the 50 MB upload limit.');
    }

    try {
      await AsyncStorage.setItem(
        PENDING_EVIDENCE_KEY,
        JSON.stringify({
          alertId: lastConfirmedAlertIdRef.current,
          uri: destination.uri,
        })
      );
    } catch (error) {
      try { destination.delete(); } catch { /* No durable retry record can reference this copy. */ }
      throw new Error('The recording could not be saved for upload retry. Check device storage and try again.');
    }
    console.info(`[SOS evidence] stage=recording_persisted alert_id=${lastConfirmedAlertIdRef.current} size_bytes=${destination.size}`);
    setEvidenceState('RECORDING_COMPLETED');
    setRuntimeDiagnostics((current) => ({ ...current, evidence: `saved locally at ${destination.uri}` }));
    setNotificationMessage('Video/audio recording completed and saved on this device. Uploading evidence...');
    setPendingEvidenceUri(destination.uri);
    return destination.uri;
  };

  const retryEvidenceUpload = async () => {
    if (
      evidenceRetryInProgressRef.current ||
      !pendingEvidenceUri ||
      !Number.isInteger(lastConfirmedAlertIdRef.current)
    ) {
      return;
    }
    evidenceRetryInProgressRef.current = true;
    const alertId = lastConfirmedAlertIdRef.current;
    setEvidenceState('UPLOADING');
    setEvidenceError('');
    try {
      await uploadSOSEvidence(alertId, pendingEvidenceUri, setEvidenceUploadProgress);
      setEvidenceState('STORED');
      setPendingEvidenceUri(null);
      clearPendingEvidence(pendingEvidenceUri);
      setNotificationMessage(
        'The server confirmed evidence storage for the recorded SOS alert.'
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Evidence upload failed.';
      setEvidenceState('FAILED');
      setEvidenceError(message);
      if (message.includes('no longer available on this device')) {
        setPendingEvidenceUri(null);
        AsyncStorage.removeItem(PENDING_EVIDENCE_KEY).catch((storageError) => {
          console.warn(
            'Could not clear unavailable SOS evidence retry data.',
            storageError?.name || 'Error'
          );
        });
      }
      setNotificationMessage(
        `The SOS alert remains recorded, but evidence upload failed: ${message}`
      );
    } finally {
      evidenceRetryInProgressRef.current = false;
    }
  };
  const retryEvidenceUploadRef = useRef(retryEvidenceUpload);
  retryEvidenceUploadRef.current = retryEvidenceUpload;

  useEffect(() => {
    if (evidenceState !== 'FAILED' || !pendingEvidenceUri || !appIsActive) return undefined;
    const retryTimer = setInterval(() => {
      console.info('[SOS evidence] stage=automatic_retry_attempt interval_seconds=30');
      void retryEvidenceUploadRef.current();
    }, 30000);
    return () => clearInterval(retryTimer);
  }, [evidenceState, pendingEvidenceUri, appIsActive]);

  const retryEvidenceCapture = () => {
    if (!Number.isInteger(lastConfirmedAlertIdRef.current)) return;
    setEvidenceError('');
    setEvidenceState('CAMERA_INITIALIZING');
    setCaptureAttempt((attempt) => attempt + 1);
    setCaptureAlertId(lastConfirmedAlertIdRef.current);
  };

  const clearPendingEvidence = async (uri) => {
    try {
      await AsyncStorage.removeItem(PENDING_EVIDENCE_KEY);
      if (uri) {
        new File(uri).delete();
      }
    } catch (error) {
      if (__DEV__) {
        console.warn('The server stored SOS evidence, but local retry data cleanup failed.', error);
      }
    }
  };

  // Hold-to-activate Handlers
  const handlePanicPressIn = () => {
    if (alertActive) return;
    setHoldActive(true);
    setHoldProgress(0);
    setCountdownRemaining(HOLD_TARGET_SECONDS);
    holdStartRef.current = Date.now();

    const updateIntervalMs = 100;
    const targetMs = HOLD_TARGET_SECONDS * 1000;

    holdIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - holdStartRef.current;
      const progress = Math.min(100, Math.floor((elapsed / targetMs) * 100));
      setHoldProgress(progress);
      setCountdownRemaining(
        Math.max(1, Math.ceil((targetMs - elapsed) / 1000))
      );

      if (elapsed >= targetMs) {
        clearInterval(holdIntervalRef.current);
        holdIntervalRef.current = null;
        setHoldActive(false);
        setHoldProgress(100);
        setCountdownRemaining(null);
        activateEmergency('hold-to-activate', { holdDurationSeconds: HOLD_TARGET_SECONDS });
      }
    }, updateIntervalMs);
  };

  const handlePanicPressOut = () => {
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setHoldActive(false);

    if (holdStartRef.current) {
      const durationSeconds = (Date.now() - holdStartRef.current) / 1000;
      if (durationSeconds < HOLD_TARGET_SECONDS && !alertActive) {
        setHoldProgress(0);
        setCountdownRemaining(null);
        Alert.alert('Hold Cancelled', `Please hold the button for a full ${HOLD_TARGET_SECONDS} seconds to trigger SOS.`);
      }
    }
    holdStartRef.current = null;
  };

  // Side-button press simulator
  const handleSimulatedSidePress = () => {
    if (alertActive) return;
    const nextCount = sidePressCount + 1;
    setSidePressCount(nextCount);

    if (sidePressTimeoutRef.current) {
      clearTimeout(sidePressTimeoutRef.current);
    }

    if (nextCount >= sidePressMode) {
      setSidePressCount(0);
      activateEmergency('side-button');
    } else {
      sidePressTimeoutRef.current = setTimeout(() => {
        setSidePressCount(0);
      }, 2000);
    }
  };

  const evidenceStatusLabel = {
    NOT_ENABLED: 'Not enabled',
    READY: 'Ready for confirmed SOS',
    CAMERA_INITIALIZING: 'Camera initializing',
    CAMERA_READY: 'Camera ready',
    RECORDING: 'Recording',
    SAVING: 'Saving evidence',
    RECORDING_COMPLETED: 'Saving evidence',
    UPLOADING: 'Uploading evidence',
    STORED: 'Evidence saved',
    FAILED: pendingEvidenceUri ? 'Upload failed; recording saved locally' : 'Recording failed',
  }[evidenceState] || evidenceState;

  const displayedVoiceMode = voiceTestMode
    ? 'TEST'
    : voiceEndToEndTestMode
      ? 'DEVELOPMENT_TEST'
      : voiceEnabled
        ? 'ACTUAL'
        : 'OFF';

  return (
    <>
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* Header Banner */}
      <View style={[styles.statusCard, alertActive ? styles.statusCardActive : styles.statusCardIdle]}>
        <Text style={styles.statusTitle}>
          {emergencyState === 'SENDING'
            ? 'SENDING SOS'
            : emergencyState === 'SENDING_LOCATION'
              ? 'SENDING LOCATION'
              : emergencyState === 'SENDING_ALERT'
                ? 'SENDING SOS'
                : emergencyState === 'FAILED'
                  ? 'SOS FAILED'
                  : alertActive
                    ? 'EMERGENCY ACTIVE'
                    : holdActive
                      ? 'SOS COUNTDOWN'
                      : 'READY'}
        </Text>
        <Text style={styles.statusSubtitle}>
          {emergencyState === 'RECORDED'
            ? 'SafeSteps recorded this alert. SMS request and per-contact results are shown below; emergency services were not contacted.'
            : emergencyState === 'SENDING_LOCATION'
              ? 'Getting your current GPS coordinates. The alert will still be sent if location is unavailable.'
              : emergencyState === 'SENDING_ALERT'
                ? 'Submitting your SOS alert to SafeSteps.'
                : emergencyState === 'FAILED'
                  ? 'SafeSteps could not confirm that the alert was recorded. Check your connection and try again.'
                  : holdActive
                    ? 'Keep holding to activate SOS.'
                    : 'Hold the button for 3 seconds or say your Voice SOS phrase while this screen is open.'}
        </Text>
      </View>

      {emergencyState !== 'IDLE' ? (
        <View style={styles.activationDetails} accessibilityLiveRegion="polite">
          <Text style={styles.activationDetailText}>SOS: {alertActive ? 'EMERGENCY ACTIVE' : emergencyState.replaceAll('_', ' ')}</Text>
          <Text style={styles.activationDetailText}>GPS: {runtimeDiagnostics.gps.startsWith('captured') ? 'LOCATION CAPTURED' : runtimeDiagnostics.gps.toUpperCase()}</Text>
          <Text style={styles.activationDetailText}>Backend: {runtimeDiagnostics.backend}</Text>
          <Text style={styles.activationDetailText}>SMS: {smsStatus ? getSmsDeliveryLabel(smsStatus) : 'NOT SENT'}</Text>
          <Text style={styles.activationDetailText}>Evidence: {evidenceStatusLabel}</Text>
          {Number.isInteger(lastConfirmedAlertIdRef.current) ? <Text style={styles.activationDetailText}>SOS record: #{lastConfirmedAlertIdRef.current}</Text> : null}
          {runtimeDiagnostics.lastError ? <Text accessibilityRole="alert" style={styles.activationFailure}>{runtimeDiagnostics.lastError}</Text> : null}
        </View>
      ) : null}

      {smsStatus ? (
        <View style={styles.smsCard}>
          <Text style={styles.smsTitle}>Emergency contact SMS</Text>
          <Text accessibilityLiveRegion="polite" style={styles.smsStatus}>
            {getSmsDeliveryLabel(smsStatus)} · {getSmsStatusMessage(smsStatus)}
          </Text>
          {smsDeliveries.map((delivery) => (
            <View key={delivery.id} style={styles.smsDelivery}>
              <Text style={styles.smsDeliveryLabel}>
                {delivery.contact_name} - {delivery.phone}
              </Text>
              <Text style={styles.smsDeliveryStatus}>
                {getSmsDeliveryLabel(delivery.status)}
                {delivery.error_code ? ` — ${delivery.error_code}` : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Main Trigger Button */}
      <View style={styles.triggerContainer}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPressIn={handlePanicPressIn}
          onPressOut={handlePanicPressOut}
          style={[
            styles.sosButton,
            alertActive && styles.sosButtonActive,
            holdActive && styles.sosButtonHolding,
          ]}
        >
          <Text style={styles.sosButtonText}>
            {alertActive
              ? 'ACTIVE'
              : holdActive
                ? `${countdownRemaining ?? 0}`
                : 'HOLD FOR SOS'}
          </Text>
          <Text style={styles.sosSubText}>
            {alertActive ? 'Recorded by SafeSteps' : '(Hold 3 Seconds)'}
          </Text>
        </TouchableOpacity>

        {holdActive ? (
          <>
            <View style={styles.progressBarBackground}>
              <View style={[styles.progressBarFill, { width: `${holdProgress}%` }]} />
            </View>
            <Text accessibilityLiveRegion="polite" style={styles.countdownLabel}>
              SOS in {countdownRemaining}…
            </Text>
          </>
        ) : null}
      </View>

      {/* Response Control & Acknowledge */}
      {alertActive && (
        <TouchableOpacity style={styles.deactivateButton} onPress={acknowledgeResponse}>
          <Text style={styles.deactivateButtonText}>Dismiss this screen</Text>
        </TouchableOpacity>
      )}

      <View style={styles.evidenceCard}>
        <Text style={styles.evidenceTitle}>SOS video evidence</Text>
        <Text style={styles.evidenceDescription}>
          When enabled, SafeSteps automatically records one visible {recordingDuration}-second
          video with audio after each SOS is confirmed. Enabled by default; camera and microphone
          permissions are requested after the SOS is confirmed. You can turn recording off here.
          Camera permission: {cameraPermission?.granted ? 'granted' : 'not granted'}. Microphone permission: {microphonePermission?.granted ? 'granted' : 'not granted'}.
        </Text>
        <View style={styles.thresholdRow}>
          <Text style={styles.thresholdLabel}>Recording duration: {recordingDuration}s</Text>
          <View style={styles.thresholdControls}>
            {[30, 60, 90].map((seconds) => (
              <TouchableOpacity key={seconds} accessibilityRole="button" accessibilityState={{ selected: recordingDuration === seconds }} onPress={() => setEvidenceDuration(seconds)} style={[styles.thresholdButton, recordingDuration === seconds && styles.toggleButtonActive]}>
                <Text style={styles.thresholdButtonText}>{seconds}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        <View style={styles.evidenceConsentRow}>
          <Text style={styles.evidenceConsentText}>
          Automatically record each confirmed SOS
          </Text>
          <Switch
            accessibilityLabel="Enable optional SOS video and audio recording"
            value={evidenceConsent}
            onValueChange={enableEvidenceRecording}
            trackColor={{ false: '#64748b', true: '#EC167B' }}
            thumbColor={evidenceConsent ? '#FFFFFF' : '#CBD5E1'}
          />
        </View>
        <Text style={styles.evidenceStatus}>
          Evidence status: {evidenceStatusLabel}
          {evidenceState === 'UPLOADING' ? ` (${evidenceUploadProgress}%)` : ''}
        </Text>
        {evidenceError ? (
          <Text accessibilityRole="alert" style={styles.evidenceError}>
            {evidenceError}
          </Text>
        ) : null}
        {evidenceState === 'FAILED' && pendingEvidenceUri ? (
          <TouchableOpacity style={styles.evidenceRetry} onPress={retryEvidenceUpload}>
            <Text style={styles.evidenceRetryText}>Retry evidence upload</Text>
          </TouchableOpacity>
        ) : evidenceState === 'FAILED' && evidenceConsent ? (
          <TouchableOpacity style={styles.evidenceRetry} onPress={retryEvidenceCapture}>
            <Text style={styles.evidenceRetryText}>Retry {recordingDuration}-second recording</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Shake SOS settings */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Shake SOS</Text>
        <Text style={styles.voiceHelp}>
          When enabled, shake the phone three times while this screen is visible and the app is in the foreground to activate SOS.
        </Text>
        <View style={styles.evidenceConsentRow}>
          <Text style={styles.evidenceConsentText}>Enable Shake SOS</Text>
          <Switch
            accessibilityLabel="Enable Shake SOS"
            value={shakeEnabled}
            disabled={!shakePreferenceLoaded}
            onValueChange={toggleShakeSOS}
            trackColor={{ false: '#64748b', true: '#EC167B' }}
            thumbColor={shakeEnabled ? '#FFFFFF' : '#CBD5E1'}
          />
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.voiceStatus}>
          Shake SOS: {shakeStatus}
        </Text>
      </View>

      {/* Voice SOS settings */}
      <View style={styles.sectionCard}>
        <Text style={styles.sectionTitle}>Voice SOS</Text>
        <Text style={styles.voiceHelp}>When enabled, SafeSteps listens only while the SOS screen is visible and the app is in the foreground. Voice SOS does not work on the lock screen or in the background.</Text>
        <View style={styles.evidenceConsentRow}>
          <Text style={styles.evidenceConsentText}>Enable Voice SOS</Text>
          <Switch
            accessibilityLabel="Enable Voice SOS"
            value={voiceEnabled}
            disabled={!voicePreferenceLoaded}
            onValueChange={toggleVoiceSOS}
            trackColor={{ false: '#64748b', true: '#EC167B' }}
            thumbColor={voiceEnabled ? '#FFFFFF' : '#CBD5E1'}
          />
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.voiceStatus}>Voice SOS: {voiceStatus}</Text>
        <Text style={styles.voiceHelp}>Recognition mode: {displayedVoiceMode}{displayedVoiceMode === 'TEST' ? ' — recognition only; SOS cannot activate.' : displayedVoiceMode === 'ACTUAL' ? ' — the exact saved phrase activates the real SOS workflow.' : ''}</Text>
        <Text style={styles.voicePermission}>Microphone permission: {voicePermissionStatus}</Text>
        <Text style={styles.voiceLabel}>Emergency phrase (default: “Help me, activate SOS”)</Text>
        <TextInput
          accessibilityLabel="Custom Voice SOS emergency phrase"
          value={voicePhraseDraft}
          onChangeText={setVoicePhraseDraft}
          placeholder="Help me, activate SOS"
          placeholderTextColor="#94A3B8"
          autoCapitalize="sentences"
          style={styles.voiceInput}
        />
        <TouchableOpacity style={styles.voiceButton} onPress={saveVoicePhrase}>
          <Text style={styles.voiceButtonText}>Save emergency phrase</Text>
        </TouchableOpacity>
        <View style={styles.voiceButtonRow}>
          <TouchableOpacity disabled={voiceEnabled || voiceEndToEndTestMode} style={[styles.voiceButton, styles.voiceTestButton, (voiceEnabled || voiceEndToEndTestMode) && styles.voiceButtonDisabled]} onPress={testVoiceRecognition}>
            <Text style={styles.voiceButtonText}>{voiceTestMode ? 'TEST MODE — no SOS' : voiceEnabled ? 'Turn off Voice SOS to run recognition-only test' : 'Test Voice Recognition (recognition only)'}</Text>
          </TouchableOpacity>
          {voiceTestMode ? <TouchableOpacity style={styles.voiceCancelButton} onPress={() => { voiceTestModeRef.current = false; setVoiceTestMode(false); try { ExpoSpeechRecognitionModule.abort(); } catch {} }}><Text style={styles.voiceButtonText}>Stop</Text></TouchableOpacity> : null}
        </View>
        {__DEV__ ? (
          <>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={voiceEndToEndTestMode ? 'Stop development Voice SOS end-to-end test' : 'Arm development Voice SOS end-to-end test'}
              disabled={voiceTestMode || voiceEnabled}
              style={[styles.voiceButton, voiceEndToEndTestMode && styles.voiceE2EActive, (voiceTestMode || voiceEnabled) && styles.voiceButtonDisabled]}
              onPress={confirmVoiceEndToEndTest}
            >
              <Text style={styles.voiceButtonText}>{voiceEndToEndTestMode ? 'Stop development end-to-end test' : 'Development-only: Test full Voice SOS'}</Text>
            </TouchableOpacity>
            {voiceEndToEndTestMode ? <Text accessibilityLiveRegion="polite" style={styles.voiceHelp}>End-to-end test armed. Say the complete saved phrase to create one test SOS record and run location, allowlisted SMS, and enabled evidence capture.</Text> : null}
          </>
        ) : null}
        {voiceTranscript ? <Text style={styles.voiceHelp}>Last recognized: {voiceTranscript}</Text> : null}
        <View accessibilityLiveRegion="polite" style={styles.voiceDiagnostics}>
          <Text style={styles.voiceDiagnosticText}>Recognition mode: {runtimeDiagnostics.voiceMode}</Text>
          <Text style={styles.voiceDiagnosticText}>Recognized phrase: {runtimeDiagnostics.recognizedPhrase}</Text>
          <Text style={styles.voiceDiagnosticText}>Phrase match: {runtimeDiagnostics.phraseMatch}</Text>
          <Text style={styles.voiceDiagnosticText}>SOS handler: {runtimeDiagnostics.handler}</Text>
          <Text style={styles.voiceDiagnosticText}>Backend event: {runtimeDiagnostics.backend}</Text>
          <Text style={styles.voiceDiagnosticText}>SMS result: {runtimeDiagnostics.sms}</Text>
          <Text style={styles.voiceDiagnosticText}>Camera navigation: {runtimeDiagnostics.cameraNavigation}</Text>
          <Text style={styles.voiceDiagnosticText}>Recording: {runtimeDiagnostics.recording}</Text>
          <Text style={styles.voiceDiagnosticText}>Evidence upload: {runtimeDiagnostics.evidenceUpload}</Text>
        </View>
        {voiceError ? <Text accessibilityRole="alert" style={styles.voiceError}>{voiceError}</Text> : null}
        <Text style={styles.voiceHelp}>Speak the complete saved phrase clearly. Partial or similar phrases are ignored. Recognition may depend on an Android speech service or network. The test only reports phrase recognition; it does not create an SOS or send SMS.</Text>
      </View>

      {notificationMessage ? (
        <View style={styles.notificationBox}>
          <Text style={styles.notificationText}>{notificationMessage}</Text>
        </View>
      ) : null}
    </ScrollView>
    {Number.isInteger(captureAlertId) ? (
      <SOSEvidenceCapture
        key={captureAttempt}
        alertId={captureAlertId}
        durationSeconds={recordingDuration}
        onUploadProgress={setEvidenceUploadProgress}
        onComplete={completeEvidenceCapture}
        onRecordingReady={prepareEvidenceRetry}
        onStatus={(status) => {
          const evidenceStateForStatus = {
            camera_initializing: 'CAMERA_INITIALIZING',
            camera_ready: 'CAMERA_READY',
            recording: 'RECORDING',
            saving: 'SAVING',
            uploading: 'UPLOADING',
            stored: 'STORED',
            failed: 'FAILED',
          }[status] || status.toUpperCase();
          setEvidenceState(evidenceStateForStatus);
          setRuntimeDiagnostics((current) => ({
            ...current,
            evidence: status.replaceAll('_', ' '),
            cameraNavigation: status === 'camera_ready'
              ? 'camera preview opened'
              : current.cameraNavigation,
            recording: status === 'recording'
              ? 'video and audio recording'
              : status === 'saving'
                ? 'recording complete; saving encrypted retry copy'
                : status === 'failed'
                  ? 'recording/capture failed; details below'
                  : current.recording,
            evidenceUpload: status === 'uploading'
              ? 'uploading encrypted evidence'
              : status === 'stored'
                ? 'stored on backend'
                : current.evidenceUpload,
          }));
          if (status === 'recording') {
            console.info(`[SOS evidence] stage=recording_started alert_id=${captureAlertId}`);
            setNotificationMessage('SOS confirmed. Video/audio recording started.');
          } else if (status === 'uploading') {
            console.info(`[SOS evidence] stage=upload_in_progress alert_id=${captureAlertId}`);
            setNotificationMessage('Recording completed. Upload in progress...');
          }
        }}
      />
    ) : null}
    </>
  );
};

export default SOSScreen;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#121212',
  },
  contentContainer: {
    padding: 18,
    alignItems: 'center',
  },
  statusCard: {
    width: '100%',
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
    alignItems: 'center',
  },
  statusCardIdle: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
  },
  statusCardActive: {
    backgroundColor: '#7f1d1d',
    borderWidth: 1,
    borderColor: '#f87171',
  },
  statusTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#ffffff',
    marginBottom: 4,
  },
  statusSubtitle: {
    fontSize: 12,
    color: '#cbd5e1',
    textAlign: 'center',
  },
  activationDetails: {
    alignSelf: 'stretch',
    backgroundColor: '#172033',
    borderColor: '#475569',
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
    marginBottom: 16,
    padding: 12,
  },
  activationDetailText: { color: '#E2E8F0', fontSize: 12, lineHeight: 18 },
  activationFailure: { color: '#FCA5A5', fontSize: 12, lineHeight: 18, marginTop: 3 },
  triggerContainer: {
    alignItems: 'center',
    marginVertical: 20,
    width: '100%',
  },
  sosButton: {
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: '#dc2626',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#ef4444',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 12,
    borderWidth: 6,
    borderColor: '#fca5a5',
  },
  sosButtonHolding: {
    backgroundColor: '#991b1b',
    borderColor: '#f87171',
  },
  sosButtonActive: {
    backgroundColor: '#b91c1c',
    borderColor: '#ef4444',
  },
  sosButtonText: {
    color: '#ffffff',
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: 1,
  },
  sosSubText: {
    color: '#fecaca',
    fontSize: 12,
    marginTop: 4,
  },
  progressBarBackground: {
    width: '80%',
    height: 10,
    backgroundColor: '#334155',
    borderRadius: 5,
    marginTop: 20,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#ef4444',
  },
  countdownLabel: {
    color: '#fecaca',
    fontSize: 16,
    fontWeight: '800',
    marginTop: 10,
  },
  deactivateButton: {
    width: '100%',
    backgroundColor: '#16a34a',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    marginBottom: 20,
  },
  deactivateButtonText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 15,
  },
  sectionCard: {
    width: '100%',
    backgroundColor: '#1e293b',
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
  },
  sectionTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  toggleButtonActive: {
    backgroundColor: '#2563eb',
  },
  voiceHelp: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 12,
  },
  voiceDiagnostics: { backgroundColor: '#0F172A', borderColor: '#334155', borderRadius: 8, borderWidth: 1, gap: 4, marginTop: 12, padding: 10 },
  voiceDiagnosticText: { color: '#CBD5E1', fontSize: 11, lineHeight: 16 },
  voiceStatus: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', marginTop: 12 },
  voicePermission: { color: '#CBD5E1', fontSize: 12, marginTop: 5 },
  voiceLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', marginTop: 14, marginBottom: 7 },
  voiceInput: { backgroundColor: '#0F172A', borderColor: '#475569', borderRadius: 8, borderWidth: 1, color: '#FFFFFF', minHeight: 48, paddingHorizontal: 12, width: '100%' },
  voiceButtonRow: { alignItems: 'center', flexDirection: 'row', gap: 8, width: '100%' },
  voiceButton: { alignItems: 'center', backgroundColor: '#7E2258', borderRadius: 8, justifyContent: 'center', marginTop: 10, minHeight: 44, paddingHorizontal: 12, width: '100%' },
  voiceTestButton: { flex: 1 },
  voiceButtonDisabled: { opacity: 0.5 },
  voiceE2EActive: { backgroundColor: '#9A3412' },
  voiceCancelButton: { alignItems: 'center', backgroundColor: '#475569', borderRadius: 8, justifyContent: 'center', marginTop: 10, minHeight: 44, paddingHorizontal: 18 },
  voiceButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  voiceError: { color: '#FCA5A5', fontSize: 12, lineHeight: 18, marginTop: 9 },
  thresholdRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  thresholdLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  thresholdControls: {
    flexDirection: 'row',
    gap: 10,
  },
  thresholdButton: {
    alignItems: 'center',
    backgroundColor: '#475569',
    borderRadius: 8,
    height: 40,
    justifyContent: 'center',
    width: 44,
  },
  thresholdButtonText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
  },
  simulatedButton: {
    backgroundColor: '#334155',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  simulatedButtonText: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '600',
  },
  notificationBox: {
    width: '100%',
    backgroundColor: '#334155',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  notificationText: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  smsCard: {
    width: '100%',
    backgroundColor: '#1e293b',
    borderColor: '#475569',
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
    padding: 16,
  },
  smsTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  smsStatus: { color: '#CBD5E1', fontSize: 13, lineHeight: 19, marginTop: 6 },
  smsDelivery: { borderTopColor: '#334155', borderTopWidth: 1, marginTop: 10, paddingTop: 8 },
  smsDeliveryLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  smsDeliveryStatus: { color: '#CBD5E1', fontSize: 12, marginTop: 3 },
  smsRetry: {
    alignItems: 'center',
    backgroundColor: '#7f1d1d',
    borderRadius: 8,
    marginTop: 12,
    padding: 11,
  },
  smsRetryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  evidenceCard: {
    width: '100%',
    backgroundColor: '#1e293b',
    borderColor: '#6d4b78',
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 20,
    padding: 16,
  },
  evidenceTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  evidenceDescription: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
  },
  evidenceConsentRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    marginTop: 12,
  },
  evidenceConsentText: {
    color: '#FFFFFF',
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  evidenceStatus: {
    color: '#F5D0FE',
    fontSize: 13,
    fontWeight: '800',
    marginTop: 8,
  },
  evidenceError: {
    color: '#FCA5A5',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
  evidenceRetry: {
    alignItems: 'center',
    backgroundColor: '#7417C9',
    borderRadius: 10,
    justifyContent: 'center',
    marginTop: 10,
    minHeight: 44,
  },
  disabledButton: { opacity: 0.5 },
  evidenceRetryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
