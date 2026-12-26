import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import ModuleLayout from "../components/ModuleLayout";
import { useAuth } from "../context/AuthContext";
import { useSettings } from "../context/SettingsContext";
import { translate } from "../localization/translations";
import { isValidEmail, isValidIndianMobile } from "../services/validation";
import { getProfile, getStoredToken } from "../services/auth";

function initialsFor(name) {
  const parts = typeof name === "string" ? name.trim().split(/\s+/).filter(Boolean) : [];
  return parts.slice(0, 2).map((part) => part[0].toUpperCase()).join("") || "U";
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
}

export default function ProfileScreen({ navigation }) {
  const { user, signOut } = useAuth();
  const { colors, preferences } = useSettings();
  const t = (key) => translate(preferences.language, key);
  const [profile, setProfile] = useState(user || {});
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
  });
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [isRefreshing, setIsRefreshing] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = await getStoredToken();
        if (!token) throw new Error("The saved session is unavailable.");
        const fresh = await getProfile(token);
        if (active && fresh && typeof fresh === "object") {
          setProfile(fresh);
          setForm({
            name: fresh.name || "",
            email: fresh.email || "",
            phone: fresh.phone || "",
          });
        }
      } catch (error) {
        if (__DEV__) console.warn("Could not refresh profile details.", error?.message || error);
        if (active) setLoadError(t("profile.loadFailed"));
      } finally {
        if (active) setIsRefreshing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!editing) {
      setForm({
        name: profile?.name || "",
        email: profile?.email || "",
        phone: profile?.phone || "",
      });
      setErrors({});
      setNotice("");
    }
  }, [editing, profile]);

  const displayName = profile?.name || user?.name || "SafeSteps user";
  const photoUri = profile?.profile_photo_url || profile?.avatar_url;
  const textScale = preferences.textSize === "large" ? 1.15 : 1;
  const styles = useMemo(() => makeStyles(colors, textScale), [colors, textScale]);
  const accountDate = formatDate(profile?.created_at || profile?.account_created_at);

  const validate = () => {
    const next = {};
    if (!form.name.trim()) next.name = t("profile.nameError");
    if (form.email.trim() && !isValidEmail(form.email)) {
      next.email = t("profile.emailError");
    }
    if (form.phone.trim() && !isValidIndianMobile(form.phone)) {
      next.phone = t("profile.phoneError");
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const saveProfile = () => {
    setNotice("");
    if (!validate()) return;
    setNotice(t("profile.updateUnavailable"));
  };

  const cancelEditing = () => {
    setEditing(false);
    setNotice("");
  };

  const confirmSignOut = () => {
    Alert.alert("Sign out?", "You will need to sign in again to access your account.", [
      { text: "Cancel", style: "cancel" },
      {
        text: t("profile.signOut"),
        style: "destructive",
        onPress: async () => {
          try {
            await signOut();
          } catch (error) {
            Alert.alert(
              "Sign out failed",
              error instanceof Error ? error.message : "Unable to clear the saved session."
            );
          }
        },
      },
    ]);
  };

  const field = (key, label, keyboardType = "default", autoCapitalize = "words") => (
    <View style={styles.field} key={key}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
        autoComplete={key === "phone" ? "tel" : key}
        keyboardType={keyboardType}
        onChangeText={(value) => {
          setForm((previous) => ({ ...previous, [key]: value }));
          setErrors((previous) => ({ ...previous, [key]: "" }));
          setNotice("");
        }}
        style={[styles.input, errors[key] ? styles.inputError : null]}
        value={form[key]}
      />
      {errors[key] ? <Text accessibilityRole="alert" style={styles.errorText}>{errors[key]}</Text> : null}
    </View>
  );

  const infoRow = (label, value) => (
    <View style={styles.infoRow} key={label}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{String(value)}</Text>
    </View>
  );

  return (
    <ModuleLayout
      navigation={navigation}
      title={t("profile.title")}
      subtitle={t("profile.subtitle")}
    >
      <View style={styles.card}>
        <View style={styles.headerRow}>
          {photoUri ? (
            <Image accessibilityLabel="Profile photo" source={{ uri: photoUri }} style={styles.avatar} />
          ) : (
            <View accessibilityLabel={`Initials ${initialsFor(displayName)}`} style={styles.avatar}>
              <Text style={styles.initials}>{initialsFor(displayName)}</Text>
            </View>
          )}
          <View style={styles.identity}>
            <Text style={styles.name}>{displayName}</Text>
            <Text style={styles.detail}>{profile?.email || user?.email || t("profile.emailMissing")}</Text>
            <Text style={styles.detail}>{profile?.phone || user?.phone || t("profile.phoneMissing")}</Text>
          </View>
        </View>
        {!editing ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setEditing(true)}
            style={styles.primaryButton}
          >
            <Text style={styles.primaryText}>{t("profile.edit")}</Text>
          </Pressable>
        ) : (
          <>
            {field("name", t("profile.nameLabel"))}
            {field("email", t("profile.emailLabel"), "email-address", "none")}
            {field("phone", t("profile.phoneLabel"), "phone-pad", "phone-pad")}
            <Text style={styles.mutedNote}>{t("profile.updateUnavailable")}</Text>
            {notice ? <Text accessibilityRole="alert" style={styles.warning}>{notice}</Text> : null}
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                onPress={saveProfile}
                style={styles.primaryButton}
              >
                <Text style={styles.primaryText}>{t("profile.save")}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={cancelEditing} style={styles.secondaryButton}>
                <Text style={styles.secondaryText}>{t("profile.cancel")}</Text>
              </Pressable>
            </View>
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("profile.account")}</Text>
        {accountDate ? infoRow(t("profile.created"), accountDate) : null}
        {typeof profile?.email_verified === "boolean"
          ? infoRow(t("profile.emailStatus"), profile.email_verified ? t("profile.verified") : t("profile.notVerified"))
          : null}
        {typeof profile?.phone_verified === "boolean"
          ? infoRow(t("profile.phoneStatus"), profile.phone_verified ? t("profile.verified") : t("profile.notVerified"))
          : null}
        {typeof profile?.is_active === "boolean"
          ? infoRow(t("profile.status"), profile.is_active ? t("profile.active") : t("profile.inactive"))
          : typeof profile?.status === "string"
            ? infoRow(t("profile.status"), profile.status)
            : null}
        {!accountDate &&
        typeof profile?.email_verified !== "boolean" &&
        typeof profile?.phone_verified !== "boolean" &&
        typeof profile?.is_active !== "boolean" &&
        typeof profile?.status !== "string" ? (
          <Text style={styles.detail}>{t("profile.additionalUnavailable")}</Text>
        ) : null}
        {isRefreshing ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.primary} size="small" />
            <Text style={styles.detail}>{t("profile.loading")}</Text>
          </View>
        ) : null}
        {loadError ? <Text accessibilityRole="alert" style={styles.warning}>{loadError}</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("profile.changePassword")}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Open the secure password change form."
          onPress={() => navigation.navigate("ChangePassword")}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryText}>{t("profile.changePassword")}</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>{t("profile.accountActions")}</Text>
        <Text style={styles.detail}>{t("profile.deleteUnavailable")}</Text>
        <Pressable accessibilityRole="button" onPress={confirmSignOut} style={styles.secondaryButton}>
          <Text style={styles.secondaryText}>{t("profile.signOut")}</Text>
        </Pressable>
      </View>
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
    headerRow: { alignItems: "center", flexDirection: "row", gap: 16 },
    avatar: {
      alignItems: "center",
      backgroundColor: colors.accent,
      borderColor: colors.border,
      borderRadius: 34,
      borderWidth: 1,
      height: 68,
      justifyContent: "center",
      width: 68,
    },
    initials: { color: colors.secondary, fontSize: 24 * textScale, fontWeight: "800" },
    identity: { flex: 1, gap: 4 },
    name: { color: colors.text, fontSize: 20 * textScale, fontWeight: "800" },
    detail: { color: colors.muted, fontSize: 14 * textScale, lineHeight: 21 },
    sectionTitle: { color: colors.text, fontSize: 17 * textScale, fontWeight: "800" },
    field: { gap: 6 },
    label: { color: colors.text, fontSize: 13 * textScale, fontWeight: "700" },
    input: {
      backgroundColor: colors.background,
      borderColor: colors.border,
      borderRadius: 12,
      borderWidth: 1,
      color: colors.text,
      fontSize: 15 * textScale,
      minHeight: 50,
      paddingHorizontal: 14,
    },
    inputError: { borderColor: colors.error },
    errorText: { color: colors.error, fontSize: 12 * textScale },
    mutedNote: { color: colors.muted, fontSize: 13 * textScale, lineHeight: 19 },
    warning: { color: colors.error, fontSize: 13 * textScale, lineHeight: 19 },
    actions: { gap: 10 },
    loadingRow: { alignItems: "center", flexDirection: "row", gap: 9 },
    primaryButton: {
      alignItems: "center",
      backgroundColor: colors.primary,
      borderRadius: 13,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
    },
    primaryText: { color: "#FFFFFF", fontSize: 14 * textScale, fontWeight: "800" },
    secondaryButton: {
      alignItems: "center",
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderRadius: 13,
      borderWidth: 1,
      justifyContent: "center",
      minHeight: 48,
      paddingHorizontal: 16,
    },
    secondaryText: { color: colors.secondary, fontSize: 14 * textScale, fontWeight: "700" },
    disabled: { opacity: 0.55 },
    infoRow: { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, gap: 3, paddingVertical: 7 },
    infoLabel: { color: colors.muted, fontSize: 12 * textScale },
    infoValue: { color: colors.text, fontSize: 14 * textScale, fontWeight: "600" },
  });
}
