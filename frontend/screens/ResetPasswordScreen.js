import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

import ModuleLayout, { moduleStyles as styles } from "../components/ModuleLayout";
import PasswordInput from "../components/PasswordInput";
import { confirmPasswordReset } from "../services/auth";
import { getPasswordConfirmationMessage, getPasswordValidationMessage } from "../services/passwordPolicy.cjs";

export default function ResetPasswordScreen({ navigation }) {
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [newPasswordVisible, setNewPasswordVisible] = useState(false);
  const [confirmationVisible, setConfirmationVisible] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError("");
    setNotice("");
    if (token.trim().length < 32) { setError("Enter the reset code from your email."); return; }
    const passwordError = getPasswordValidationMessage(newPassword);
    if (passwordError) { setError(passwordError); return; }
    const confirmError = getPasswordConfirmationMessage(newPassword, confirmation);
    if (confirmError) { setError(confirmError); return; }
    setBusy(true);
    try {
      const result = await confirmPasswordReset({ token: token.trim(), newPassword });
      setToken("");
      setNewPassword("");
      setConfirmation("");
      setNotice(result?.message || "Password reset successfully. Sign in with your new password.");
    } catch (e) {
      setError(e.message || "The reset code is invalid or expired. Request a new code and try again.");
    } finally {
      setBusy(false);
    }
  };

  const field = (label, value, onChangeText, autoComplete, props = {}) => {
    const isPassword = props.passwordVisibility !== undefined;
    const visible = isPassword ? props.passwordVisibility : false;
    const toggleVisibility = isPassword ? props.onToggleVisibility : undefined;
    const { passwordVisibility, onToggleVisibility, ...inputProps } = props;
    return (
      <View key={label}>
        <Text style={styles.label}>{label}</Text>
        {isPassword ? (
          <PasswordInput
            accessibilityLabel={label}
            label={label}
            autoCapitalize="none"
            autoComplete={autoComplete}
            onChangeText={onChangeText}
            value={value}
            visible={visible}
            onToggleVisibility={toggleVisibility}
            {...inputProps}
          />
        ) : (
          <TextInput accessibilityLabel={label} autoCapitalize="none" autoComplete={autoComplete} onChangeText={onChangeText} style={styles.input} value={value} {...inputProps} />
        )}
      </View>
    );
  };

  return (
    <ModuleLayout navigation={navigation} title="Reset password" subtitle="Use the code sent to your registered email">
      <View style={styles.card}>
        {field("Reset code", token, setToken, "one-time-code", { autoCorrect: false })}
        <Text style={styles.body}>Choose at least 8 characters with uppercase and lowercase letters, a number, and a special character.</Text>
        {field("New password", newPassword, setNewPassword, "new-password", { passwordVisibility: newPasswordVisible, onToggleVisibility: () => setNewPasswordVisible((visible) => !visible) })}
        {field("Confirm new password", confirmation, setConfirmation, "new-password", { passwordVisibility: confirmationVisible, onToggleVisibility: () => setConfirmationVisible((visible) => !visible) })}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {notice ? <Text accessibilityRole="alert" style={styles.success}>{notice}</Text> : null}
        {notice ? <Pressable accessibilityRole="button" onPress={() => navigation.navigate("Login")} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Return to login</Text></Pressable> : null}
        {!notice ? <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.button, busy && styles.buttonDisabled]}>{busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Reset password</Text>}</Pressable> : null}
      </View>
    </ModuleLayout>
  );
}

