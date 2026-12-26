import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Camera, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import * as Location from "expo-location";

import ModuleLayout from "../components/ModuleLayout";
import WomensSecurityLogo from "../components/WomensSecurityLogo";
import { useSettings } from "../context/SettingsContext";
import { translate } from "../localization/translations";
import packageInfo from "../package.json";

const EVIDENCE_CONSENT_KEY = "sosEvidenceConsent_v1";
const NOTIFICATION_KEY_MAP = {
  emergency: "emergency",
  reminders: "reminders",
  general: "general",
};

function permissionLabel(permission, t) {
  if (!permission) return t("settings.checking");
  if (permission.granted) return t("settings.granted");
  if (permission.canAskAgain === false) return t("settings.enableInDeviceSettings");
  return t("settings.notGranted");
}

export default function SettingsScreen({ navigation }) {
  const { preferences, loaded, updatePreferences, resetPreferences, colors } = useSettings();
  const t = (key) => translate(preferences.language, key);
  const [evidenceEnabled, setEvidenceEnabled] = useState(false);
  const [permissionStatus, setPermissionStatus] = useState({
    location: null,
    camera: null,
    microphone: null,
  });
  const [saving, setSaving] = useState("");
  const [feedback, setFeedback] = useState("");
  const [cameraPermission] = useCameraPermissions();
  const [microphonePermission] = useMicrophonePermissions();
  const textScale = preferences.textSize === "large" ? 1.15 : 1;
  const styles = useMemo(() => makeStyles(colors, textScale), [colors, textScale]);

  useEffect(() => {
    let active = true;
    AsyncStorage.multiGet([EVIDENCE_CONSENT_KEY])
      .then((values) => {
        if (!active) return;
        setEvidenceEnabled(values[0]?.[1] === "true");
      })
      .catch((error) => {
        if (__DEV__) console.warn("Could not load saved safety preferences.", error?.message || error);
        if (active) setFeedback(t("settings.loadingStatusFailed"));
      });
    Promise.all([
      Location.getForegroundPermissionsAsync(),
      Camera.getCameraPermissionsAsync(),
      Camera.getMicrophonePermissionsAsync(),
    ])
      .then(([location, camera, microphone]) => {
        if (active) setPermissionStatus({ location, camera, microphone });
      })
      .catch((error) => {
        if (__DEV__) console.warn("Could not load permission status.", error?.message || error);
        if (active) setFeedback(t("settings.loadingStatusFailed"));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setPermissionStatus((previous) => ({
      ...previous,
      camera: cameraPermission || previous.camera,
      microphone: microphonePermission || previous.microphone,
    }));
  }, [cameraPermission, microphonePermission]);

  const persist = async (key, operation) => {
    setSaving(key);
    setFeedback("");
    try {
      await operation();
      setFeedback(t("settings.saved"));
    } catch (error) {
      if (__DEV__) console.warn(`Could not save setting ${key}.`, error?.message || error);
      setFeedback(t("settings.saveFailed"));
    } finally {
      setSaving("");
    }
  };

  const selectPreference = (key, value) =>
    persist(key, () => updatePreferences({ [key]: value }));

  const toggleNotification = (key, value) =>
    persist(`notification-${key}`, () =>
      updatePreferences({
        notifications: { [NOTIFICATION_KEY_MAP[key]]: value },
      })
    );

  const toggleEvidence = (value) =>
    persist("sos-evidence", async () => {
      await AsyncStorage.setItem(EVIDENCE_CONSENT_KEY, String(value));
      setEvidenceEnabled(value);
    });

  const reset = () => {
    Alert.alert(
      t("settings.resetConfirmTitle"),
      t("settings.resetConfirmBody"),
      [
        { text: t("settings.cancelAction"), style: "cancel" },
        {
          text: t("settings.resetAction"),
          style: "destructive",
          onPress: () =>
            persist("reset", async () => {
              await Promise.all([
                resetPreferences(),
                AsyncStorage.setItem(EVIDENCE_CONSENT_KEY, "false"),
              ]);
              setEvidenceEnabled(false);
            }),
        },
      ]
    );
  };

  const preferenceRow = (title, detail, value, onValueChange, disabled = false) => (
    <View style={styles.preferenceRow} key={title}>
      <View style={styles.preferenceCopy}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.description}>{detail}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={title}
        disabled={disabled || Boolean(saving) || !loaded}
        onValueChange={onValueChange}
        thumbColor={value ? "#FFFFFF" : "#D3D0DA"}
        trackColor={{ false: "#A7A2B2", true: colors.primary }}
        value={value}
      />
    </View>
  );

  const optionPicker = (label, options, value, onSelect) => (
    <View style={styles.optionGroup} key={label}>
      <Text style={styles.rowTitle}>{label}</Text>
      <View style={styles.options}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              disabled={Boolean(saving) || !loaded}
              key={option.value}
              onPress={() => onSelect(option.value)}
              style={[styles.option, selected && styles.optionSelected]}
            >
              <Text style={[styles.optionText, selected && styles.optionTextSelected]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const statusRow = (label, permission) => (
    <View style={styles.statusRow} key={label}>
      <Text style={styles.description}>{label}</Text>
      <Text style={styles.statusValue}>{permissionLabel(permission, t)}</Text>
    </View>
  );

  return (
    <ModuleLayout navigation={navigation} title={t("settings.title")} subtitle={t("settings.subtitle")}>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.appearance")}</Text>
        {optionPicker(t("settings.theme"), [
          { value: "light", label: t("settings.light") },
          { value: "dark", label: t("settings.dark") },
          { value: "system", label: t("settings.system") },
        ], preferences.theme, (value) => selectPreference("theme", value))}
        {optionPicker(t("settings.language"), [
          { value: "en", label: t("settings.english") },
          { value: "ta", label: t("settings.tamil") },
          { value: "kn", label: t("settings.kannada") },
        ], preferences.language, (value) => selectPreference("language", value))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.notifications")}</Text>
        {preferenceRow(t("settings.emergency"), "", preferences.notifications.emergency,
          (value) => toggleNotification("emergency", value))}
        {preferenceRow(t("settings.reminders"), "", preferences.notifications.reminders,
          (value) => toggleNotification("reminders", value))}
        {preferenceRow(t("settings.general"), "", preferences.notifications.general,
          (value) => toggleNotification("general", value))}
        <Text style={styles.description}>{t("settings.notificationNote")}</Text>
        <Text style={styles.availabilityNote}>{t("settings.pushUnavailable")}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.safety")}</Text>
        {preferenceRow(
          t("settings.evidence"),
          `${evidenceEnabled ? t("settings.enabled") : t("settings.disabled")} — ${t("settings.evidenceNote")}`,
          evidenceEnabled,
          toggleEvidence
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.privacy")}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate("Profile")}
          style={styles.navigationRow}
        >
          <Text style={styles.rowTitle}>{t("settings.changePassword")}</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
        <Text style={styles.rowTitle}>{t("settings.permissions")}</Text>
        {statusRow(t("settings.location"), permissionStatus.location)}
        {statusRow(t("settings.camera"), permissionStatus.camera)}
        {statusRow(t("settings.microphone"), permissionStatus.microphone)}
        <Text style={styles.description}>{t("settings.whyPermissions")}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.accessibility")}</Text>
        {optionPicker(t("settings.textSize"), [
          { value: "normal", label: t("settings.normal") },
          { value: "large", label: t("settings.large") },
        ], preferences.textSize, (value) => selectPreference("textSize", value))}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("settings.about")}</Text>
        <View style={styles.aboutHeader}>
          <WomensSecurityLogo style={styles.logo} />
          <View>
            <Text style={styles.rowTitle}>SafeSteps</Text>
            <Text style={styles.description}>{t("settings.version")} {packageInfo.version}</Text>
          </View>
        </View>
        <View style={styles.navigationRow}>
          <Text style={styles.description}>{t("settings.privacyPolicy")}</Text>
          <Text style={styles.availabilityNote}>{t("settings.notConfigured")}</Text>
        </View>
        <View style={styles.navigationRow}>
          <Text style={styles.description}>{t("settings.terms")}</Text>
          <Text style={styles.availabilityNote}>{t("settings.notConfigured")}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => navigation.navigate("HelpSupport")}
          style={styles.navigationRow}
        >
          <Text style={styles.rowTitle}>{t("settings.help")}</Text>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </View>

      {feedback ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>{feedback}</Text> : null}
      {!loaded ? <Text accessibilityLiveRegion="polite" style={styles.description}>{t("settings.loadingPreferences")}</Text> : null}
      {saving ? <Text accessibilityLiveRegion="polite" style={styles.description}>{t("settings.saving")}</Text> : null}
      <Pressable accessibilityRole="button" disabled={!loaded || Boolean(saving)} onPress={reset} style={[styles.resetButton, (!loaded || Boolean(saving)) && styles.disabled]}>
        <Text style={styles.resetText}>{t("settings.reset")}</Text>
      </Pressable>
    </ModuleLayout>
  );
}

function makeStyles(colors, textScale) {
  return StyleSheet.create({
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 20,
      borderWidth: 1,
      elevation: 2,
      gap: 14,
      padding: 18,
      shadowColor: "#21163B",
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: 0.06,
      shadowRadius: 8,
    },
    sectionTitle: { color: colors.text, fontSize: 17 * textScale, fontWeight: "800" },
    rowTitle: { color: colors.text, fontSize: 14 * textScale, fontWeight: "700" },
    description: { color: colors.muted, fontSize: 13 * textScale, lineHeight: 19 * textScale },
    availabilityNote: { color: colors.muted, fontSize: 12 * textScale, lineHeight: 18 * textScale },
    optionGroup: { gap: 9 },
    options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    option: {
      alignItems: "center",
      backgroundColor: colors.background,
      borderColor: colors.border,
      borderRadius: 12,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 13,
    },
    optionSelected: { backgroundColor: colors.accent, borderColor: colors.primary },
    optionText: { color: colors.muted, fontSize: 13 * textScale, fontWeight: "600" },
    optionTextSelected: { color: colors.secondary, fontWeight: "800" },
    preferenceRow: { alignItems: "center", flexDirection: "row", gap: 10, minHeight: 54 },
    preferenceCopy: { flex: 1, gap: 4 },
    statusRow: { alignItems: "center", borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: "row", justifyContent: "space-between", minHeight: 36 },
    statusValue: { color: colors.text, fontSize: 12 * textScale, fontWeight: "600", textAlign: "right" },
    navigationRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", minHeight: 42 },
    chevron: { color: colors.secondary, fontSize: 27, fontWeight: "500" },
    aboutHeader: { alignItems: "center", flexDirection: "row", gap: 12 },
    logo: { height: 58, width: 58 },
    feedback: { color: colors.success, fontSize: 14 * textScale, fontWeight: "700", textAlign: "center" },
    resetButton: { alignItems: "center", borderColor: colors.error, borderRadius: 13, borderWidth: 1, justifyContent: "center", minHeight: 48 },
    disabled: { opacity: 0.55 },
    resetText: { color: colors.error, fontSize: 14 * textScale, fontWeight: "700" },
  });
}
