import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Switch,
} from 'react-native';
import { Accelerometer } from 'expo-sensors';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from '../context/AuthContext';
import * as Location from 'expo-location';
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
  formatSosSmsMessage,
  getPermissionDeniedDeliveries,
} from '../services/smsPolicy.cjs';
import {
  getEmergencyContacts,
  resolveSOSAlert,
  getSOSAlertSmsStatus,
  retrySOSAlertSms,
  submitSOSAlert,
  uploadSOSEvidence,
} from '../services/safety';
import { isValidIndianMobile, normalizeIndianMobile } from '../services/validation';

const PENDING_EVIDENCE_KEY = 'pendingSOSEvidenceUpload_v1';
const PENDING_SOS_REQUEST_KEY = 'pendingSOSRequestId_v1';
const EVIDENCE_CONSENT_KEY = 'sosEvidenceConsent_v1';
const SHAKE_SOS_ENABLED_KEY = 'shakeSosEnabled_v1';
const VOICE_SOS_ENABLED_KEY = 'voiceSosEnabled_v1';
const SIM_SMS_STATUS_PREFIX = 'directSimSmsStatus_v2:';
const getSmsStatusMessage = (status) => ({
  sending: 'Sending SOS SMS to your saved emergency contacts…',
  sent: 'Android confirmed SMS transmission. Carrier delivery is not yet confirmed.',
  accepted: 'SMS provider accepted the request; carrier delivery may be unconfirmed.',
  delivered: 'Carrier confirmed SMS delivery.',
  partially_accepted: 'SMS provider accepted some contacts and rejected or could not send others.',
  partial: 'Some contacts were sent an SMS; check individual results below.',
  accepted_by_android: 'Android accepted the SMS request. Carrier delivery confirmation is unavailable.',
  partial_by_android: 'Android accepted some SMS requests. Check each contact below.',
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
  if (status === 'sent') return 'SENT — Android confirmed transmission; delivery unconfirmed';
  if (status === 'delivered') return 'DELIVERED — Android confirmed delivery';
  if (status === 'partial') return 'PARTIALLY SENT';
  if (['sending', 'pending'].includes(status)) return 'SENDING';
  if (['sent', 'accepted', 'delivered', 'accepted_by_android', 'partial', 'partially_accepted', 'partial_by_android'].includes(status)) {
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
  const [alertActive, setAlertActive] = useState(false);
  const [emergencyState, setEmergencyState] = useState('IDLE');
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState({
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
  const [shakeEnabled, setShakeEnabled] = useState(true);
  const [shakePreferenceLoaded, setShakePreferenceLoaded] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('Voice SOS is off');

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
  const lastConfirmedAlertIdRef = useRef(null);
  const sosRequestIdRef = useRef(null);
  const sentSimSmsAlertIdsRef = useRef(new Set());
  const currentUserIdRef = useRef(user?.id);
  const activateEmergencyRef = useRef(null);
  const shakePeaksRef = useRef([]);
  const lastShakePeakRef = useRef(0);

  const [notificationMessage, setNotificationMessage] = useState('');
  const [smsStatus, setSmsStatus] = useState('');
  const [smsAlertId, setSmsAlertId] = useState(null);
  const [smsDeliveries, setSmsDeliveries] = useState([]);
  const [lastLocationUpdate, setLastLocationUpdate] = useState(null);
  const locationShareTimerRef = useRef(null);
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
    let active = true;
    AsyncStorage.multiGet([SHAKE_SOS_ENABLED_KEY, VOICE_SOS_ENABLED_KEY]).then(([shake, voice]) => {
      if (!active) return;
      setShakeEnabled(shake?.[1] !== 'false');
      setVoiceEnabled(voice?.[1] === 'true');
      setShakePreferenceLoaded(true);
    }).catch(() => setShakePreferenceLoaded(true));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!shakePreferenceLoaded || !shakeEnabled || !appIsActive || alertActive) {
      shakePeaksRef.current = [];
      return undefined;
    }
    Accelerometer.setUpdateInterval(200);
    const subscription = Accelerometer.addListener(({ x, y, z }) => {
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      const now = Date.now();
      if (magnitude < 2.4 || now - lastShakePeakRef.current < 280) return;
      lastShakePeakRef.current = now;
      shakePeaksRef.current = [...shakePeaksRef.current.filter((time) => now - time < 1700), now];
      if (shakePeaksRef.current.length >= 3) {
        shakePeaksRef.current = [];
        activateEmergencyRef.current?.('shake');
      }
    });
    return () => subscription.remove();
  }, [shakePreferenceLoaded, shakeEnabled, appIsActive, alertActive]);

  useEffect(() => {
    if (!voiceEnabled || !appIsActive || alertActive) {
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
      return undefined;
    }
    let active = true;
    let listening = false;
    let restartTimer;
    const subscriptions = [];
    const start = () => {
      if (!active || listening || alertActiveRef.current) return;
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        setVoiceStatus('Speech recognition unavailable');
        return;
      }
      try {
        listening = true;
        ExpoSpeechRecognitionModule.start({ lang: 'en-IN', interimResults: true, maxAlternatives: 3, continuous: false, contextualStrings: ['Help me activate SOS'] });
        setVoiceStatus('Listening for “Help me activate SOS”');
      } catch (error) {
        listening = false;
        setVoiceStatus(error?.message || 'Voice recognition failed');
      }
    };
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('result', (event) => {
      const heard = (event?.results || []).flatMap((item) => item?.alternatives || [item])
        .map((item) => String(item?.transcript || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim());
      if (heard.some((phrase) => phrase.includes('help me activate sos'))) {
        listening = false;
        setVoiceStatus('SOS phrase recognized');
        activateEmergencyRef.current?.('voice');
      }
    }));
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('end', () => {
      listening = false;
      if (active && !alertActiveRef.current) restartTimer = setTimeout(start, 500);
    }));
    subscriptions.push(ExpoSpeechRecognitionModule.addListener('error', () => {
      listening = false;
      if (active && !alertActiveRef.current) restartTimer = setTimeout(start, 1200);
    }));
    start();
    return () => {
      active = false;
      if (restartTimer) clearTimeout(restartTimer);
      subscriptions.forEach((subscription) => subscription.remove());
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
    };
  }, [voiceEnabled, appIsActive, alertActive]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !NativeModules.DirectSms) return undefined;
    const emitter = new NativeEventEmitter(NativeModules.DirectSms);
    const subscription = emitter.addListener('DirectSmsStatus', (event) => {
      const parts = String(event?.deliveryId || '').split(':');
      const [eventUserId, eventAlertId, eventContactId, eventKind] = parts;
      if (eventUserId !== String(currentUserIdRef.current) || Number(eventAlertId) !== smsAlertId) return;
      if (event?.updatedAt) {
        const parsedTimestamp = Date.parse(event.updatedAt);
        if (Number.isFinite(parsedTimestamp)) setLastLocationUpdate(new Date(parsedTimestamp).toISOString());
      }
      setSmsDeliveries((current) => {
        const isLocationUpdate = eventKind === 'location';
        const found = current.some((delivery) => delivery.deliveryId === event.deliveryId);
        let next = current;
        if (found) {
          next = current.map((delivery) => delivery.deliveryId !== event.deliveryId ? delivery : ({
            ...delivery,
            status: event.status,
            error_code: event.errorCode || (event.status === 'sent' || event.status === 'delivered' ? null : delivery.error_code),
            error_message: event.errorMessage || (event.status === 'sent' || event.status === 'delivered' ? null : delivery.error_message),
          }));
        } else if (isLocationUpdate) {
          const matchesRow = (delivery) => (
            delivery.contact_id != null
              ? String(delivery.contact_id) === eventContactId
              : String(delivery.id) === eventContactId
          );
          if (!current.some(matchesRow)) return current;
          next = current.map((delivery) => (
            !matchesRow(delivery)
              ? delivery
              : ({
                ...delivery,
                deliveryId: event.deliveryId,
                status: event.status,
                error_code: event.errorCode || null,
                error_message: event.errorMessage || null,
              })
          ));
        } else {
          return current;
        }
        const sentCount = next.filter((item) => ['sent', 'delivered', 'accepted', 'accepted_by_android'].includes(item.status)).length;
        const failedCount = next.filter((item) => ['failed', 'invalid_number', 'permission_denied'].includes(item.status)).length;
        const status = failedCount && sentCount ? 'partial' : failedCount === next.length && next.length ? 'failed' : sentCount === next.length && next.length ? 'sent' : 'sending';
        setSmsStatus(status);
        AsyncStorage.setItem(`${SIM_SMS_STATUS_PREFIX}${eventUserId}:${eventAlertId}`, JSON.stringify({ status, deliveries: next })).catch(() => {});
        return next;
      });
    });
    return () => subscription.remove();
  }, [smsAlertId]);

  useEffect(() => {
    if (locationShareTimerRef.current) clearInterval(locationShareTimerRef.current);
    if (Platform.OS === 'android' || !NativeModules.DirectSms?.sendSms || !alertActive || !appIsActive || !Number.isInteger(smsAlertId) || !user?.id) return undefined;
    const interval = setInterval(async () => {
      const userId = user.id;
      try {
        const position = await getForegroundLocation({ accuracy: Location.Accuracy.High, timeoutMs: 15000 });
        if (!alertActiveRef.current || currentUserIdRef.current !== userId) return;
        const coords = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)
          || coords.latitude < -90 || coords.latitude > 90
          || coords.longitude < -180 || coords.longitude > 180) {
          throw new Error('GPS returned invalid coordinates; no location SMS was sent.');
        }
        const timestamp = new Date().toISOString();
        setLastLocationUpdate(timestamp);
        const contacts = await getEmergencyContacts();
        const outcomes = [];
        for (const contact of contacts) {
          if (!alertActiveRef.current || currentUserIdRef.current !== userId) break;
          const phone = contact.phone || contact.phone_number || '';
          const normalizedPhone = normalizeIndianMobile(phone);
          if (!normalizedPhone) continue;
          const deliveryId = `${userId}:${smsAlertId}:${contact.id}:location:${Date.now()}`;
          const entry = { id: contact.id, contact_name: contact.name || 'Emergency contact', phone: normalizedPhone, deliveryId, status: 'sending' };
          setSmsDeliveries((current) => [...current.filter((row) => row.id !== contact.id), entry]);
          try {
            await NativeModules.DirectSms.sendSms(normalizedPhone, `SafeSteps SOS location update · ${timestamp}\nhttps://www.google.com/maps?q=${coords.latitude},${coords.longitude}`, deliveryId);
            outcomes.push({ ...entry, status: 'sent' });
          } catch (error) {
            outcomes.push({ ...entry, status: 'failed', error_code: error?.code || 'SMS_SEND_FAILED' });
          }
        }
        setSmsDeliveries((current) => current.map((row) => outcomes.find((entry) => entry.id === row.id) || row));
        setNotificationMessage(`Live location update sent at ${new Date(timestamp).toLocaleTimeString()}.`);
      } catch (error) {
        setRuntimeDiagnostics((current) => ({ ...current, gps: 'unavailable', lastError: error?.message || 'Location update unavailable.' }));
      }
    }, 120000);
    locationShareTimerRef.current = interval;
    return () => clearInterval(interval);
  }, [alertActive, appIsActive, smsAlertId, user?.id]);

  useEffect(() => {
    const previousUserId = currentUserIdRef.current;
    if (previousUserId && String(previousUserId) !== String(user?.id) && Platform.OS === 'android' && Number.isInteger(lastConfirmedAlertIdRef.current)) {
      try {
        const stopRequest = NativeModules.DirectSms?.stopLiveLocationSharing?.(lastConfirmedAlertIdRef.current);
        stopRequest?.catch?.((error) => console.warn('Could not stop prior user SOS location service during account change:', error?.message || error));
      } catch (error) {
        console.warn('Could not stop prior user SOS location service during account change:', error?.message || error);
      }
      lastConfirmedAlertIdRef.current = null;
    }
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
      const stored = await AsyncStorage.getItem(`${SIM_SMS_STATUS_PREFIX}${user.id}:${session.id}`);
      if (!mounted) return;
      let hasLocalSmsResult = false;
      if (stored) {
        const sms = JSON.parse(stored);
        const restoredStatus = sms.status === 'sending' ? 'unknown' : sms.status;
        setSmsStatus(restoredStatus);
        setSmsDeliveries(sms.deliveries || []);
        hasLocalSmsResult = Array.isArray(sms.deliveries) && sms.deliveries.some((row) => Boolean(row?.deliveryId));
      }
      try {
        const backendSms = await getSOSAlertSmsStatus(session.id);
        if (!mounted || currentUserIdRef.current !== user.id) return;
        const backendActuallySent = ['accepted', 'delivered'].includes(backendSms.sms_status);
        if (backendSms.sms_status !== 'device_managed' && (backendActuallySent || !hasLocalSmsResult)) {
          setSmsStatus(backendSms.sms_status || 'unknown');
          setSmsDeliveries(backendSms.sms_deliveries || []);
          await AsyncStorage.setItem(`${SIM_SMS_STATUS_PREFIX}${user.id}:${session.id}`, JSON.stringify(backendSms));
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
    const alertId = lastConfirmedAlertIdRef.current;
    if (Number.isInteger(alertId)) {
      try {
        await resolveSOSAlert(alertId);
      } catch (error) {
        Alert.alert('Could not resolve SOS', error?.message || 'The server did not confirm resolution. Location sharing remains active.');
        return;
      }
      if (Platform.OS === 'android' && NativeModules.DirectSms?.stopLiveLocationSharing) {
        try { await NativeModules.DirectSms.stopLiveLocationSharing(alertId); }
        catch (error) { console.warn('Could not stop Android SOS location service:', error?.message || error); }
      }
    }
    setAlertActive(false);
    alertActiveRef.current = false;
    setEmergencyState('IDLE');
    if (locationShareTimerRef.current) clearInterval(locationShareTimerRef.current);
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
      'Emergency resolved',
      'SOS is marked resolved and periodic location SMS has stopped. Emergency services were not contacted by the backend.'
    );
  };

  const startAndroidLiveLocationSharing = async (alertId, userId, loadedContacts = null) => {
    if (Platform.OS !== 'android' || !NativeModules.DirectSms?.startLiveLocationSharing) return;
    try {
      const alreadyHasSmsPermission = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS);
      const smsPermission = alreadyHasSmsPermission
        ? PermissionsAndroid.RESULTS.GRANTED
        : await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS, {
          title: 'Allow SIM location updates during SOS',
          message: 'SafeSteps uses your SIM to text updated GPS links to your saved emergency contacts every two minutes while SOS is active.',
          buttonPositive: 'Allow', buttonNegative: 'Not now',
        });
      if (smsPermission !== PermissionsAndroid.RESULTS.GRANTED) {
        setNotificationMessage('Android SMS permission was denied, so periodic SIM location SMS updates cannot run.');
        return;
      }
      if (Number(Platform.Version) >= 33) {
        const alreadyHasNotifications = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        const notificationPermission = alreadyHasNotifications
          ? PermissionsAndroid.RESULTS.GRANTED
          : await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS, {
            title: 'Keep SOS location sharing visible',
            message: 'Android uses an ongoing notification while SafeSteps shares your location during an active SOS.',
            buttonPositive: 'Allow', buttonNegative: 'Not now',
          });
        if (notificationPermission !== PermissionsAndroid.RESULTS.GRANTED) setNotificationMessage('Android notification permission is denied; location sharing will run only if Android allows its foreground service notification.');
      }
      const contacts = Array.isArray(loadedContacts) ? loadedContacts : await getEmergencyContacts();
      if (currentUserIdRef.current !== userId || !alertActiveRef.current || !Array.isArray(contacts) || !contacts.length) return;
      const recipients = contacts
        .map((contact) => ({
          id: contact.id,
          name: contact.name || 'Emergency contact',
          phone: normalizeIndianMobile(contact.phone || contact.phone_number || ''),
        }))
        .filter((contact) => Boolean(contact.phone));
      if (!recipients.length) return;
      await NativeModules.DirectSms.startLiveLocationSharing(alertId, String(userId), JSON.stringify(recipients));
    } catch (error) {
      const reason = error?.message || 'Android could not start background location sharing.';
      setRuntimeDiagnostics((current) => ({ ...current, lastError: reason }));
      setNotificationMessage(`SOS is active, but background location sharing did not start: ${reason}`);
    }
  };

  const sendDirectSmsWithTimeout = (phone, message, deliveryId, timeoutMs = 25000) => (
    new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const err = new Error('Timed out waiting for Android SMS confirmation.');
        err.code = 'SMS_TIMEOUT';
        reject(err);
      }, timeoutMs);
      NativeModules.DirectSms.sendSms(phone, message, deliveryId)
        .then((result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        })
        .catch((error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        });
    })
  );

  const sendDirectSimSms = async (alertId, coords, occurredAt, userId, userName, { isRetry = false, onlyContacts = null } = {}) => {
    if (!userId || currentUserIdRef.current !== userId) {
      return { status: 'failed', deliveries: [], contacts: [] };
    }
    if (!isRetry && !claimSmsAlert(sentSimSmsAlertIdsRef.current, userId, alertId)) {
      console.info(`[SOS SIM SMS] stage=duplicate_send_blocked alert_id=${alertId}`);
      return { status: 'unknown', deliveries: [], contacts: [] };
    }
    const persistStatus = async (status, deliveries) => {
      if (currentUserIdRef.current !== userId) return status;
      setSmsStatus(status);
      setSmsDeliveries(deliveries);
      try {
        await AsyncStorage.setItem(
          `${SIM_SMS_STATUS_PREFIX}${userId}:${alertId}`,
          JSON.stringify({ status, deliveries }),
        );
      } catch (error) {
        console.warn('[SOS SIM SMS] stage=status_persist_failed exception_type=%s', error?.name || 'Error');
      }
      return status;
    };

    if (Platform.OS !== 'android' || !NativeModules.DirectSms?.sendSms) {
      console.error('[SOS SIM SMS] stage=native_module_unavailable');
      const status = await persistStatus('unavailable', []);
      return { status, deliveries: [], contacts: [] };
    }

    await persistStatus('sending', isRetry ? smsDeliveries : []);
    let contacts;
    try {
      contacts = Array.isArray(onlyContacts) ? onlyContacts : await getEmergencyContacts();
      if (!Array.isArray(contacts)) throw new Error('Saved emergency contacts response was invalid.');
    } catch (error) {
      console.error(`[SOS SIM SMS] stage=contacts_load_failed exception_type=${error?.name || 'Error'}`);
      const deliveries = [{ id: 'contacts', contact_name: 'Saved contacts', phone: '', status: 'failed', error_message: 'Could not load saved emergency contacts.' }];
      const status = await persistStatus('failed', deliveries);
      return { status, deliveries, contacts: [] };
    }
    if (currentUserIdRef.current !== userId) return { status: 'failed', deliveries: [], contacts: [] };

    const recipients = contacts.map((contact) => ({
      id: contact.id,
      contact_name: contact.name || contact.contact_name || 'Emergency contact',
      phone: String(contact.phone || contact.phone_number || '').trim(),
    }));
    if (recipients.length === 0) {
      console.info(`[SOS SIM SMS] stage=no_contacts alert_id=${alertId}`);
      const status = await persistStatus('no_contacts', []);
      return { status, deliveries: [], contacts };
    }

    try {
      const alreadyGranted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.SEND_SMS);
      const permission = alreadyGranted
        ? PermissionsAndroid.RESULTS.GRANTED
        : await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.SEND_SMS, {
          title: 'Allow SafeSteps to send SOS SMS',
          message: 'SafeSteps uses your SIM to text your saved emergency contacts and share your live location when you activate SOS.',
          buttonPositive: 'Allow',
          buttonNegative: 'Not now',
        });
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        console.warn(`[SOS SIM SMS] stage=permission_denied alert_id=${alertId} permission_status=${permission}`);
        const deliveries = getPermissionDeniedDeliveries(recipients);
        const status = await persistStatus('permission_denied', deliveries);
        return { status, deliveries, contacts };
      }
    } catch (error) {
      console.error(`[SOS SIM SMS] stage=permission_request_failed exception_type=${error?.name || 'Error'}`);
      const deliveries = getPermissionDeniedDeliveries(recipients);
      const status = await persistStatus('permission_denied', deliveries);
      return { status, deliveries, contacts };
    }

    if (currentUserIdRef.current !== userId) return { status: 'failed', deliveries: [], contacts };
    const message = formatSosSmsMessage(alertId, coords, occurredAt, userName);
    const hasCoordinates = Number.isFinite(coords?.latitude) && Number.isFinite(coords?.longitude);
    console.info(`[SOS SIM SMS] stage=message_location alert_id=${alertId} available=${hasCoordinates} recipient_count=${recipients.length}`);

    const outcomes = [];
    for (const recipient of recipients) {
      if (currentUserIdRef.current !== userId) {
        return { status: 'failed', deliveries: outcomes, contacts };
      }
      if (!isValidIndianMobile(recipient.phone)) {
        console.warn(`[SOS SIM SMS] stage=invalid_number alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'}`);
        outcomes.push({ ...recipient, status: 'invalid_number', error_code: 'invalid_indian_mobile', delivery_confirmation: 'unavailable' });
        continue;
      }
      const normalizedPhone = normalizeIndianMobile(recipient.phone);
      const deliveryId = `${userId}:${alertId}:${recipient.id}:initial:${Date.now()}`;
      const pendingEntry = { ...recipient, phone: normalizedPhone, deliveryId, status: 'sending' };
      setSmsDeliveries((current) => [...current.filter((row) => String(row.id) !== String(recipient.id)), pendingEntry]);
      try {
        await sendDirectSmsWithTimeout(normalizedPhone, message, deliveryId);
        console.info(`[SOS SIM SMS] stage=sent_by_android alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'}`);
        outcomes.push({ ...pendingEntry, status: 'sent', error_code: null, error_message: null });
      } catch (error) {
        console.error(`[SOS SIM SMS] stage=send_failed alert_id=${alertId} contact_id=${recipient.id ?? 'unknown'} code=${error?.code || 'unknown'}`);
        outcomes.push({
          ...pendingEntry,
          status: 'failed',
          error_code: error?.code || 'SMS_SEND_FAILED',
          error_message: error?.message || 'Android could not send this SMS.',
        });
      }
    }

    const mergeRetriedDeliveries = (retriedOutcomes) => {
      if (!isRetry || !Array.isArray(onlyContacts)) return retriedOutcomes;
      const retriedIds = new Set(retriedOutcomes.map((row) => String(row.contact_id ?? row.id)));
      const preserved = smsDeliveries.filter((row) => !retriedIds.has(String(row.contact_id ?? row.id)));
      return [...preserved, ...retriedOutcomes];
    };
    const mergedOutcomes = mergeRetriedDeliveries(outcomes);
    const sentCount = mergedOutcomes.filter((item) => ['sent', 'delivered'].includes(item.status)).length;
    const finalStatus = sentCount === mergedOutcomes.length ? 'sent' : sentCount > 0 ? 'partial' : 'failed';
    await persistStatus(finalStatus, mergedOutcomes);
    return { status: finalStatus, deliveries: mergedOutcomes, contacts };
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

  const retryFailedSimSms = async () => {
    const userId = user?.id;
    const alertId = smsAlertId;
    if (!Number.isInteger(alertId) || !userId || currentUserIdRef.current !== userId) return;
    if (Platform.OS === 'android' && NativeModules.DirectSms?.sendSms) {
      let coords = null;
      try {
        const position = await getForegroundLocation({ accuracy: Location.Accuracy.High, timeoutMs: 10000 });
        if (Number.isFinite(position?.coords?.latitude) && Number.isFinite(position?.coords?.longitude)) {
          coords = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        }
      } catch {
        try {
          const rawSession = await AsyncStorage.getItem(`currentSOSSession:${userId}`);
          const parsed = rawSession ? JSON.parse(rawSession) : null;
          if (parsed?.id === alertId && parsed?.coords) coords = parsed.coords;
        } catch {}
      }
      const retryableStatuses = new Set(['failed', 'permission_denied', 'invalid_number', 'blocked_development', 'not_configured', 'simulated']);
      const failedRows = smsDeliveries.filter((row) => retryableStatuses.has(row.status) && row.id !== 'contacts' && (row.phone || row.phone_number));
      const hasSucceededRows = smsDeliveries.some((row) => ['sent', 'delivered'].includes(row.status));
      const onlyContacts = hasSucceededRows && failedRows.length > 0
        ? failedRows.map((row) => ({ id: row.contact_id ?? row.id, name: row.contact_name, phone: row.phone || row.phone_number }))
        : null;
      const result = await sendDirectSimSms(alertId, coords, new Date().toISOString(), userId, user?.name, { isRetry: true, onlyContacts });
      setNotificationMessage(getSmsStatusMessage(result.status));
      if (alertActiveRef.current && result.status !== 'permission_denied' && result.status !== 'no_contacts') {
        await startAndroidLiveLocationSharing(alertId, userId, onlyContacts ? null : result.contacts);
      }
      return;
    }
    try {
      setSmsStatus('sending');
      const result = await retrySOSAlertSms(alertId);
      if (currentUserIdRef.current !== userId) return;
      setSmsStatus(result.sms_status || 'unknown');
      setSmsDeliveries(result.sms_deliveries || []);
      await AsyncStorage.setItem(`${SIM_SMS_STATUS_PREFIX}${userId}:${alertId}`, JSON.stringify(result));
    } catch (error) {
      setSmsStatus('failed');
      setNotificationMessage(error?.message || 'The SMS provider retry request failed.');
    }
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
      setNotificationMessage('Getting your current location for the SOS alert...');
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
        if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)
          || coords.latitude < -90 || coords.latitude > 90
          || coords.longitude < -180 || coords.longitude > 180) {
          throw new Error('GPS returned invalid coordinates.');
        }
        setLastLocationUpdate(occurredAt);
        console.info(
          `[SOS] stage=location_acquired available=true accuracy_meters=${Number.isFinite(coords.accuracy_meters) ? coords.accuracy_meters : 'unknown'}`
        );
        setRuntimeDiagnostics((current) => ({ ...current, gps: `captured (${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)})` }));
      } catch (error) {
        coords = null;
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
          activation_method: trigger === 'voice' || trigger === 'shake' ? trigger : 'button',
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
        setSmsStatus('pending');
        setSmsAlertId(response.alert_id);
        setSmsDeliveries([]);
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
        setRuntimeDiagnostics((current) => ({ ...current, backend: `CONFIRMED (#${response.alert_id})`, sms: 'SENDING' }));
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
        let effectiveSmsStatus = response.sms_status || 'unknown';
        let effectiveSmsDeliveries = Array.isArray(response.sms_deliveries) ? response.sms_deliveries : [];
        let loadedContacts = null;
        const backendDispatchedSms = ['accepted', 'delivered'].includes(effectiveSmsStatus);
        if (Platform.OS === 'android' && !backendDispatchedSms && effectiveSmsStatus !== 'no_contacts') {
          console.info(`[SOS SMS] backend status=${effectiveSmsStatus}; dispatching direct SIM SMS to saved emergency contacts`);
          const simResult = await sendDirectSimSms(
            response.alert_id,
            coords,
            occurredAt,
            activationUserId,
            response.user_name || user?.name,
          );
          effectiveSmsStatus = simResult.status;
          effectiveSmsDeliveries = simResult.deliveries;
          loadedContacts = simResult.contacts;
        }
        const smsSummary = getSmsStatusMessage(effectiveSmsStatus);
        setSmsStatus(effectiveSmsStatus);
        setSmsDeliveries(effectiveSmsDeliveries);
        AsyncStorage.setItem(
          `${SIM_SMS_STATUS_PREFIX}${activationUserId}:${response.alert_id}`,
          JSON.stringify({ status: effectiveSmsStatus, deliveries: effectiveSmsDeliveries }),
        ).catch((error) => console.warn('[SOS SMS] stage=status_persist_failed exception_type=%s', error?.name || 'Error'));
        setRuntimeDiagnostics((current) => ({ ...current, sms: getSmsDeliveryLabel(effectiveSmsStatus) }));
        console.info(`[SOS SMS] stage=final_status alert_id=${response.alert_id} result=${getSmsDeliveryLabel(effectiveSmsStatus)} raw_status=${effectiveSmsStatus}`);
        if (effectiveSmsStatus !== 'no_contacts' && effectiveSmsStatus !== 'permission_denied' && alertActiveRef.current) {
          await startAndroidLiveLocationSharing(response.alert_id, activationUserId, loadedContacts);
        }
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

  const setShakeSOS = async (enabled) => {
    setShakeEnabled(enabled);
    shakePeaksRef.current = [];
    try { await AsyncStorage.setItem(SHAKE_SOS_ENABLED_KEY, String(enabled)); }
    catch { Alert.alert('Setting not saved', 'Shake SOS preference could not be saved.'); }
  };

  const setVoiceSOS = async (enabled) => {
    if (!enabled) {
      setVoiceEnabled(false);
      setVoiceStatus('Voice SOS is off');
      try { await AsyncStorage.setItem(VOICE_SOS_ENABLED_KEY, 'false'); } catch {}
      try { ExpoSpeechRecognitionModule.abort(); } catch {}
      return;
    }
    try {
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) throw new Error('Speech recognition is unavailable on this device.');
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone permission is required for Voice SOS.');
      await AsyncStorage.setItem(VOICE_SOS_ENABLED_KEY, 'true');
      setVoiceEnabled(true);
      setVoiceStatus('Voice SOS is starting');
    } catch (error) {
      setVoiceEnabled(false);
      setVoiceStatus(error?.message || 'Voice SOS could not be enabled');
      Alert.alert('Voice SOS unavailable', error?.message || 'Speech recognition could not be enabled.');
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
                    : 'Hold the button for 3 seconds to activate SOS.'}
        </Text>
      </View>

      {emergencyState !== 'IDLE' ? (
        <View style={styles.activationDetails} accessibilityLiveRegion="polite">
          <Text style={styles.activationDetailText}>SOS Status: {alertActive ? 'ACTIVE' : emergencyState.replaceAll('_', ' ')}</Text>
          <Text style={styles.activationDetailText}>GPS: {runtimeDiagnostics.gps.startsWith('captured') ? 'LOCATION CAPTURED' : runtimeDiagnostics.gps.toUpperCase()}</Text>
          <Text style={styles.activationDetailText}>Backend Status: {runtimeDiagnostics.backend}</Text>
          <Text style={styles.activationDetailText}>Emergency Contact SMS: {smsStatus ? getSmsDeliveryLabel(smsStatus) : 'PENDING'}</Text>
          <Text style={styles.activationDetailText}>Last Location Update: {lastLocationUpdate ? new Date(lastLocationUpdate).toLocaleTimeString() : 'Not updated yet'}</Text>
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
                {delivery.error_message || delivery.error_code ? ` — ${delivery.error_message || delivery.error_code}` : ''}
              </Text>
            </View>
          ))}
          {(smsDeliveries.some((delivery) => ['failed', 'permission_denied', 'invalid_number', 'blocked_development', 'not_configured', 'simulated'].includes(delivery.status))
            || (smsDeliveries.length === 0 && ['failed', 'permission_denied'].includes(smsStatus))) ? (
            <TouchableOpacity style={styles.smsRetry} onPress={retryFailedSimSms}>
              <Text style={styles.smsRetryText}>Retry failed SMS</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      <View style={styles.triggerSettings}>
        <View style={styles.triggerSettingRow}>
          <View style={styles.triggerSettingText}>
            <Text style={styles.activationDetailText}>Shake SOS</Text>
            <Text style={styles.triggerHint}>Three firm shakes activate SOS while this screen is open.</Text>
          </View>
          <Switch accessibilityLabel="Enable Shake SOS" value={shakeEnabled} onValueChange={setShakeSOS} />
        </View>
        <View style={styles.triggerSettingRow}>
          <View style={styles.triggerSettingText}>
            <Text style={styles.activationDetailText}>Voice SOS</Text>
            <Text style={styles.triggerHint}>{voiceStatus}</Text>
          </View>
          <Switch accessibilityLabel="Enable Voice SOS" value={voiceEnabled} onValueChange={setVoiceSOS} />
        </View>
      </View>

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
          <Text style={styles.deactivateButtonText}>Resolve emergency and stop sharing</Text>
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
  triggerSettings: {
    alignSelf: 'stretch',
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  triggerSettingRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  triggerSettingText: { flex: 1, paddingRight: 10 },
  triggerHint: { color: '#CBD5E1', fontSize: 11, lineHeight: 15, marginTop: 3 },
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
