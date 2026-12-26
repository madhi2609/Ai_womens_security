import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import ModuleLayout, { moduleStyles as styles } from "../components/ModuleLayout";
import PasswordInput from "../components/PasswordInput";
import { changePassword } from "../services/auth";
import { getPasswordConfirmationMessage, getPasswordValidationMessage } from "../services/passwordPolicy.cjs";

export default function ChangePasswordScreen({ navigation }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [visibility, setVisibility] = useState({ current: false, new: false, confirmation: false });

  const submit = async () => {
    if (busy) return;
    setError("");
    setNotice("");
    if (!currentPassword) { setError("Enter your current password."); return; }
    const passwordError = getPasswordValidationMessage(newPassword);
    if (passwordError) { setError(passwordError); return; }
    const confirmError = getPasswordConfirmationMessage(newPassword, confirmation);
    if (confirmError) { setError(confirmError); return; }
    setBusy(true);
    try {
      const result = await changePassword({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setNotice(result?.message || "Password changed successfully.");
    } catch (e) {
      setError(e.message || "Could not change your password. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const field = (label, value, onChangeText, autoComplete, visibilityKey) => (
    <View key={label}>
      <Text style={styles.label}>{label}</Text>
      <PasswordInput
          accessibilityLabel={label}
          label={label}
          autoCapitalize="none"
          autoComplete={autoComplete}
          onChangeText={onChangeText}
          visible={visibility[visibilityKey]}
          onToggleVisibility={() => setVisibility((current) => ({
            ...current,
            [visibilityKey]: !current[visibilityKey],
          }))}
          value={value}
        />
    </View>
  );

  return (
    <ModuleLayout navigation={navigation} title="Change password" subtitle="Update the password for your SafeSteps account">
      <View style={styles.card}>
        <Text style={styles.body}>Use a new password with at least 8 characters, including uppercase and lowercase letters, a number, and a special character.</Text>
        {field("Current password", currentPassword, setCurrentPassword, "current-password", "current")}
        {field("New password", newPassword, setNewPassword, "new-password", "new")}
        {field("Confirm new password", confirmation, setConfirmation, "new-password", "confirmation")}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {notice ? <Text accessibilityRole="alert" style={styles.success}>{notice}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.button, busy && styles.buttonDisabled]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Change password</Text>}
        </Pressable>
      </View>
    </ModuleLayout>
  );
}

