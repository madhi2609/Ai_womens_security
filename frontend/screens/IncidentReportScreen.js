import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  Switch,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { useAuth } from '../context/AuthContext';
import IncidentEvidenceCapture from '../components/IncidentEvidenceCapture';
import { submitIncidentReport, uploadIncidentEvidence } from '../services/safety';

const INCIDENT_DRAFT_KEY_PREFIX = 'incidentEvidenceDraft_v1';

export default function IncidentReportScreen({ route, navigation }) {
  const { user } = useAuth();
  const incidentDraftKey = `${INCIDENT_DRAFT_KEY_PREFIX}:${user?.id ?? user?.email ?? 'guest'}`;
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState('medium'); // 'low', 'medium', 'high'

  // Anonymous reporting toggle and reporter fields
  const [anonymous, setAnonymous] = useState(route?.params?.anonymous ?? false);
  const [reporterName, setReporterName] = useState('');
  const [reporterPhone, setReporterPhone] = useState('');

  // Keep anonymous in sync with navigation params (if provided)
  useEffect(() => {
    if (route?.params?.anonymous !== undefined) {
      setAnonymous(!!route.params.anonymous);
    }
  }, [route?.params?.anonymous]);

  const handleAnonymousToggle = (value) => {
    setAnonymous(value);
    if (value) {
      // Clear any personal contact fields when enabling anonymous reporting
      setReporterName('');
      setReporterPhone('');
    }
  };

  // Attachments
  const [photoAttached, setPhotoAttached] = useState(false);
  const [videoAttached, setVideoAttached] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [captureMode, setCaptureMode] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadError, setUploadError] = useState('');
  const [pendingIncidentId, setPendingIncidentId] = useState(null);
  const [pendingClientRequestId, setPendingClientRequestId] = useState(null);
  const [pendingReportPayload, setPendingReportPayload] = useState(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const attachmentsRef = useRef([]);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(incidentDraftKey).then((raw) => {
      if (!active || !raw) return;
      const draft = JSON.parse(raw);
      const restoredAttachments = Array.isArray(draft.attachments)
        ? draft.attachments.map((item) => ({
            ...item,
            status: item.evidenceId ? 'uploaded' : item.status === 'uploading' ? 'failed' : (item.status || 'pending'),
          }))
        : [];
      attachmentsRef.current = restoredAttachments;
      setAttachments(restoredAttachments);
      setPhotoAttached(restoredAttachments.some((item) => item.type === 'photo'));
      setVideoAttached(restoredAttachments.some((item) => item.type === 'video'));
      setPendingIncidentId(draft.incidentId || null);
      setPendingClientRequestId(draft.clientRequestId || null);
    }).catch((error) => {
      console.warn('[Incident evidence] stage=draft_restore_failed exception_type=' + (error?.name || 'Error'));
    }).finally(() => { if (active) setDraftRestored(true); });
    return () => { active = false; };
  }, [incidentDraftKey]);

  const saveDraft = async (updates = {}) => {
    const current = await AsyncStorage.getItem(incidentDraftKey);
    const draft = current ? JSON.parse(current) : {};
    await AsyncStorage.setItem(incidentDraftKey, JSON.stringify({
      ...draft,
      attachments: attachmentsRef.current,
      ...updates,
    }));
  };

  const updateAttachments = async (next) => {
    attachmentsRef.current = next;
    setAttachments(next);
    await saveDraft({ attachments: next });
  };

  const saveEvidenceAsset = async (asset, type = 'photo') => {
    const source = new File(asset.uri);
    const extension = type === 'video' ? 'mp4' : (asset.mimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const selectedName = asset.fileName?.split(/[\\/]/).pop()?.replace(/[^a-zA-Z0-9._-]/g, '_');
    const name = selectedName
      ? `incident-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${selectedName}`
      : `incident-${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${extension}`;
    const saved = new File(Paths.document, name);
    await source.copy(saved);
    if (!saved.exists || saved.size <= 0) throw new Error('The selected or captured file could not be saved.');
    const attachment = {
      uri: saved.uri,
      originalUri: asset.uri,
      originalName: asset.fileName || name,
      mimeType: asset.mimeType || (type === 'video' ? 'video/mp4' : 'image/jpeg'),
      name,
      type,
      capturedAt: new Date().toISOString(),
      status: 'pending',
    };
    await updateAttachments([...attachmentsRef.current, attachment]);
    setPhotoAttached((previous) => previous || type === 'photo');
    setVideoAttached((previous) => previous || type === 'video');
  };

  const selectPhotoFromLibrary = async () => {
    try {
      // Android's system photo picker grants access only to the selected items.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 5,
        quality: 1,
      });
      if (result.canceled || !result.assets?.length) return;
      const accepted = result.assets.filter((asset) => !asset.mimeType || ['image/jpeg', 'image/png'].includes(asset.mimeType));
      if (accepted.length !== result.assets.length) {
        Alert.alert('Unsupported photo format', 'The server accepts JPEG and PNG images. Unsupported selections were skipped.');
      }
      for (const asset of accepted) await saveEvidenceAsset(asset, 'photo');
      if (accepted.length) Alert.alert('Photos selected', `${accepted.length} photo(s) are ready. They will be marked uploaded after server confirmation.`);
    } catch (error) {
      Alert.alert('Photo selection failed', error?.message || 'Could not select photos from the library.');
    }
  };

  const startCapture = async (mode) => {
    try {
      const camera = cameraPermission?.granted ? cameraPermission : await requestCameraPermission();
      if (!camera?.granted) throw new Error('Camera permission is required to capture incident evidence.');
      if (mode === 'video') {
        const microphone = microphonePermission?.granted ? microphonePermission : await requestMicrophonePermission();
        if (!microphone?.granted) throw new Error('Microphone permission is required to record video evidence.');
      }
      setCaptureMode(mode);
    } catch (error) { Alert.alert('Permission required', error.message); }
  };

  const onEvidenceCaptured = async (attachment, error) => {
    if (error) { Alert.alert('Capture failed', error); return; }
    if (!attachment) return;
    try {
      await saveEvidenceAsset(attachment, attachment.type);
      Alert.alert('Evidence captured', 'The file is ready and will be marked uploaded only after server confirmation.');
    } catch (copyError) { Alert.alert('Capture failed', copyError.message || 'Could not save evidence locally.'); }
  };

  const validateForm = () => {
    if (!title.trim()) {
      Alert.alert('Error', 'Please enter an incident title');
      return false;
    }
    if (!location.trim()) {
      Alert.alert('Error', 'Please enter the incident location');
      return false;
    }
    if (!description.trim()) {
      Alert.alert('Error', 'Please provide a detailed description');
      return false;
    }
    return true;
  };

  // AI Fake Report Detection for incident reports
  const INCIDENT_HISTORY_KEY = 'recentIncidentReports_v1';
  const aiFakeReportCheck = async ({ title, description, attachments = [] }) => {
    const reasons = [];
    let score = 0; // higher score -> more likely fake/accidental/spam

    const descLen = (description || '').trim().length;
    if (descLen < 30) {
      score += 30;
      reasons.push('Very short description — may lack detail.');
    }

    if (!attachments || attachments.length === 0) {
      score += 20;
      reasons.push('No supporting media attached.');
    }

    // Load history to detect duplicates/spam
    try {
      const raw = await AsyncStorage.getItem(INCIDENT_HISTORY_KEY);
      const list = raw ? JSON.parse(raw) : [];
      const fingerprint = (title + '|' + description).toLowerCase().replace(/\s+/g, ' ').trim();

      // duplicate exact match within last 24 hours
      const now = Date.now();
      const duplicate = list.find((r) => r.fingerprint === fingerprint && now - r.ts < 24 * 60 * 60 * 1000);
      if (duplicate) {
        score += 50;
        reasons.push('Duplicate of a recent report.');
      }

      // frequency check: too many reports in short window
      const recentCount = list.filter((r) => now - r.ts < 5 * 60 * 1000).length; // last 5 minutes
      if (recentCount >= 3) {
        score += 60;
        reasons.push('Multiple reports submitted recently from this device — possible spam.');
      }
    } catch (e) {
      // non-fatal
      console.warn('Incident history check failed', e?.message || e);
    }

    const flagged = score >= 50;
    return { flagged, score, reasons };
  };

  const handleSubmitReport = async () => {
    if (pendingIncidentId) {
      await finalizeSubmit();
      return;
    }
    if (!validateForm()) {
      return;
    }

    // Run AI fake report check before submitting
    const check = await aiFakeReportCheck({ title, description, attachments });
    if (check.flagged) {
      Alert.alert(
        'Potential False/Spam Report Detected',
        `The report appears suspicious for the following reasons:\n- ${check.reasons.join('\n- ')}\n\nDo you still want to submit?`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Submit Anyway',
            onPress: async () => {
              await finalizeSubmit();
            },
          },
        ]
      );
      return;
    }

    // proceed normally
    await finalizeSubmit();
  };

  // finalizeSubmit separates actual submission and history persistence
  const finalizeSubmit = async () => {
    // Build the submission payload. If anonymous, exclude personal identifiers.
    setSubmitting(true); setUploadError('');
    try {
      const clientRequestId = pendingClientRequestId || `incident-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
      const reportPayload = pendingReportPayload || {
        client_request_id: clientRequestId,
        incident_type: title.trim().slice(0, 80),
        description: `Location: ${location.trim()}\nSeverity: ${severity}\n${description.trim()}`,
        occurred_at: new Date().toISOString(),
      };
      setPendingClientRequestId(clientRequestId);
      setPendingReportPayload(reportPayload);
      await saveDraft({ clientRequestId });
      const report = pendingIncidentId ? { id: pendingIncidentId } : await submitIncidentReport(reportPayload);
      setPendingIncidentId(report.id);
      await saveDraft({ clientRequestId, incidentId: report.id });
      const uploadQueue = [...attachmentsRef.current];
      for (let index = 0; index < uploadQueue.length; index += 1) {
        const item = uploadQueue[index];
        if (item.evidenceId) continue;
        const uploadingItem = { ...item, status: 'uploading' };
        await updateAttachments(attachmentsRef.current.map((attachment) => attachment.uri === item.uri ? uploadingItem : attachment));
        setUploadProgress({ index: index + 1, total: uploadQueue.length, percent: 0 });
        try {
          const stored = await uploadIncidentEvidence(report.id, item, (percent) => setUploadProgress({ index: index + 1, total: uploadQueue.length, percent }));
          await updateAttachments(attachmentsRef.current.map((attachment) => attachment.uri === item.uri ? { ...attachment, evidenceId: stored.id, status: 'uploaded' } : attachment));
        } catch (error) {
          await updateAttachments(attachmentsRef.current.map((attachment) => attachment.uri === item.uri ? { ...attachment, status: 'failed' } : attachment));
          throw error;
        }
      }
      const fingerprint = (title + '|' + description).toLowerCase().replace(/\s+/g, ' ').trim();
      try {
        const raw = await AsyncStorage.getItem(INCIDENT_HISTORY_KEY);
        const history = raw ? JSON.parse(raw) : [];
        history.unshift({ fingerprint, ts: Date.now() });
        await AsyncStorage.setItem(INCIDENT_HISTORY_KEY, JSON.stringify(history.slice(0, 50)));
      } catch (error) { console.warn('Incident history persistence failed', error?.message || error); }
      setTitle(''); setLocation(''); setDescription(''); setSeverity('medium');
      setPhotoAttached(false); setVideoAttached(false); attachmentsRef.current = []; setAttachments([]);
      setPendingIncidentId(null);
      setPendingClientRequestId(null); setPendingReportPayload(null);
      await AsyncStorage.removeItem(incidentDraftKey);
      Alert.alert('Report submitted', attachments.length ? 'The report and evidence were received by the server.' : 'The report was received by the server.');
    } catch (error) {
      const message = error?.message || 'Report submission failed.';
      setUploadError(message);
      Alert.alert('Submission incomplete', message);
    } finally { setSubmitting(false); setUploadProgress(null); }
  };

  const getSeverityColor = (level) => {
    switch (level) {
      case 'low':
        return '#4caf50';
      case 'medium':
        return '#ff9800';
      case 'high':
        return '#f44336';
      default:
        return '#666';
    }
  };

  const getSeverityLabel = (level) => {
    return level.charAt(0).toUpperCase() + level.slice(1);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Report an Incident</Text>
        <Text style={styles.subtitle}>
          Provide details to help emergency responders assist you
        </Text>
      </View>

      {/* Incident Title */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>Incident Title *</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g., Harassment on street, Suspicious activity"
          placeholderTextColor="#999"
          value={title}
          onChangeText={setTitle}
          editable={true}
        />
      </View>

      {/* Location */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>Location *</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g., Main Street and 5th Avenue"
          placeholderTextColor="#999"
          value={location}
          onChangeText={setLocation}
          editable={true}
        />
      </View>

      {/* Anonymous Reporting Toggle */}
      <View style={styles.formGroup}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={styles.label}>Submit Anonymously</Text>
          <Switch value={anonymous} onValueChange={handleAnonymousToggle} />
        </View>
        <Text style={styles.helperText}>When enabled, personal identifiers will be hidden from this report.</Text>
      </View>

      {/* Reporter Contact Info (hidden when anonymous) */}
      {!anonymous && (
        <View style={styles.formGroup}>
          <Text style={styles.label}>Your Contact Info (Optional)</Text>
          <TextInput
            style={styles.input}
            placeholder="Your name"
            placeholderTextColor="#999"
            value={reporterName}
            onChangeText={setReporterName}
            editable={true}
          />
          <View style={{ height: 10 }} />
          <TextInput
            style={styles.input}
            placeholder="Phone number (optional)"
            placeholderTextColor="#999"
            value={reporterPhone}
            onChangeText={setReporterPhone}
            keyboardType="phone-pad"
            editable={true}
          />
        </View>
      )}

      {/* Severity Level */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>Severity Level *</Text>
        <View style={styles.severityContainer}>
          {['low', 'medium', 'high'].map((level) => (
            <TouchableOpacity
              key={level}
              style={[
                styles.severityButton,
                severity === level && [
                  styles.severityButtonActive,
                  { backgroundColor: getSeverityColor(level) },
                ],
              ]}
              onPress={() => setSeverity(level)}
            >
              <Text
                style={[
                  styles.severityButtonText,
                  severity === level && styles.severityButtonTextActive,
                ]}
              >
                {getSeverityLabel(level)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Description */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>Detailed Description *</Text>
        <TextInput
          style={[styles.input, styles.descriptionInput]}
          placeholder="Describe what happened, any identifiable information, witness details, etc."
          placeholderTextColor="#999"
          value={description}
          onChangeText={setDescription}
          multiline={true}
          numberOfLines={6}
          textAlignVertical="top"
          editable={true}
        />
      </View>

      {/* Attachments (Photo / Video) */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>Attachments (Optional)</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <TouchableOpacity
            style={[
              styles.photoButton,
              photoAttached && styles.photoButtonActive,
              { flex: 1, marginRight: 6 },
            ]}
            onPress={() => startCapture('photo')}
          disabled={!draftRestored || submitting}
          >
            <Text style={styles.photoButtonIcon}>📷</Text>
            <View style={styles.photoButtonContent}>
              <Text style={styles.photoButtonText}>
                {photoAttached ? '✓ Photo Captured' : 'Capture Photo'}
              </Text>
              <Text style={styles.photoButtonSubtext}>
                {photoAttached ? 'Waiting for server receipt' : 'Take an incident photo'}
              </Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.photoButton,
              videoAttached && styles.photoButtonActive,
              { flex: 1, marginLeft: 6 },
            ]}
            onPress={() => startCapture('video')}
          disabled={!draftRestored || submitting}
          >
            <Text style={styles.photoButtonIcon}>🎥</Text>
            <View style={styles.photoButtonContent}>
              <Text style={styles.photoButtonText}>
                {videoAttached ? '✓ Video Captured' : 'Record Video'}
              </Text>
              <Text style={styles.photoButtonSubtext}>
                {videoAttached ? 'Waiting for server receipt' : 'Up to 10 seconds'}
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Choose existing photos from the phone photo library"
          style={[styles.photoButton, { marginTop: 10 }]}
          onPress={selectPhotoFromLibrary}
          disabled={!draftRestored || submitting || !!pendingClientRequestId}
        >
          <Text style={styles.photoButtonText}>Choose from photo library</Text>
          <Text style={styles.photoButtonSubtext}>Select up to 5 existing images</Text>
        </TouchableOpacity>

        {attachments.map((item) => <Text key={item.uri} style={styles.attachmentSummary}>{item.originalName || item.name} · {item.mimeType} · {item.status || (item.evidenceId ? 'uploaded' : 'pending')}</Text>)}
        {uploadProgress ? <Text style={styles.attachmentSummary}>Uploading {uploadProgress.index}/{uploadProgress.total}: {uploadProgress.percent}%</Text> : null}
        {uploadError ? <Text accessibilityRole="alert" style={styles.attachmentSummary}>{uploadError} Your captured files remain available; retry submission.</Text> : null}
      </View>

      {/* Info Box */}
      <View style={styles.infoBox}>
        <Text style={styles.infoTitle}>📋 Report Information</Text>
        <Text style={styles.infoText}>
          • Your report will be sent to emergency contacts and local authorities
        </Text>
        <Text style={styles.infoText}>
          • Include as many details as possible to help responders
        </Text>
        <Text style={styles.infoText}>
          • Your location will be automatically included
        </Text>
        <Text style={styles.infoText}>
          • Photos help verify and respond to incidents faster
        </Text>
      </View>

      {/* Submit Button */}
      <TouchableOpacity
        style={styles.submitButton}
        onPress={handleSubmitReport}
        disabled={!draftRestored || submitting}
      >
        {submitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitButtonText}>{pendingIncidentId ? 'Retry Pending Submission' : 'Submit Report'}</Text>}
      </TouchableOpacity>
      <IncidentEvidenceCapture visible={!!captureMode} mode={captureMode} onCaptured={onEvidenceCaptured} onClose={() => setCaptureMode(null)} />

      {/* Clear Button */}
      <TouchableOpacity
        style={styles.clearButton}
        disabled={submitting || !!pendingClientRequestId}
        onPress={async () => {
          setTitle('');
          setLocation('');
          setDescription('');
          setSeverity('medium');
          setPhotoAttached(false);
          setVideoAttached(false);
          attachmentsRef.current = [];
          setAttachments([]);
          setPendingIncidentId(null);
          setPendingClientRequestId(null);
          setPendingReportPayload(null);
          await AsyncStorage.removeItem(incidentDraftKey);
          setAnonymous(false);
          setReporterName('');
          setReporterPhone('');
        }}
      >
        <Text style={styles.clearButtonText}>Clear Form</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 40,
  },
  header: {
    marginBottom: 28,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#1a1a1a',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 14,
    color: '#666',
    lineHeight: 20,
  },
  formGroup: {
    marginBottom: 22,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1a1a1a',
    marginBottom: 10,
  },
  input: {
    backgroundColor: '#fff',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    color: '#1a1a1a',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  descriptionInput: {
    minHeight: 120,
    paddingTop: 12,
  },
  severityContainer: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  severityButton: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#e0e0e0',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  severityButtonActive: {
    borderColor: 'transparent',
  },
  severityButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#666',
  },
  severityButtonTextActive: {
    color: '#fff',
  },
  photoButton: {
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#e0e0e0',
    borderStyle: 'dashed',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  photoButtonActive: {
    borderColor: '#4caf50',
    backgroundColor: '#f1f8f4',
  },
  photoButtonIcon: {
    fontSize: 32,
    marginRight: 14,
  },
  photoButtonContent: {
    flex: 1,
  },
  photoButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1a1a1a',
    marginBottom: 4,
  },
  photoButtonSubtext: {
    fontSize: 12,
    color: '#999',
  },
  helperText: {
    fontSize: 12,
    color: '#666',
    marginTop: 6,
  },
  attachmentSummary: {
    marginTop: 8,
    fontSize: 13,
    color: '#2e7d32',
    fontWeight: '600',
  },
  infoBox: {
    backgroundColor: '#e3f2fd',
    borderRadius: 10,
    padding: 14,
    marginBottom: 24,
    borderLeftWidth: 4,
    borderLeftColor: '#2196f3',
  },
  infoTitle: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#1565c0',
    marginBottom: 10,
  },
  infoText: {
    fontSize: 12,
    color: '#0d47a1',
    marginBottom: 6,
    lineHeight: 16,
  },
  submitButton: {
    backgroundColor: '#f44336',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#fff',
    letterSpacing: 0.5,
  },
  clearButton: {
    backgroundColor: '#e0e0e0',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  clearButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#666',
  },
});
