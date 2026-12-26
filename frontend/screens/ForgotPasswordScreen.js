import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

import ModuleLayout, { moduleStyles as styles } from "../components/ModuleLayout";
import { requestPasswordReset } from "../services/auth";
import { isValidEmail } from "../services/validation";

export default function ForgotPasswordScreen({ navigation }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError("");
    setResult(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmail(normalizedEmail)) { setError("Enter a valid registered email address."); return; }
    setBusy(true);
    try {
      setResult(await requestPasswordReset(normalizedEmail));
    } catch (e) {
      setError(e.message || "Could not submit the reset request. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModuleLayout navigation={navigation} title="Forgot password" subtitle="Request a single-use password reset code">
      <View style={styles.card}>
        <Text style={styles.body}>Enter the email address on your account. The response will not confirm whether an account uses that address.</Text>
        <Text style={styles.label}>Email address</Text>
        <TextInput
          accessibilityLabel="Email address"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          onChangeText={(value) => { setEmail(value); setError(""); setResult(null); }}
          style={styles.input}
          value={email}
        />
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {result ? (
          <>
            <Text accessibilityRole="alert" style={result.email_delivery_configured ? styles.success : styles.error}>{result.message}</Text>
            {result.email_delivery_configured ? (
              <Text style={styles.body}>If a reset email arrives, copy its code into the next screen. Codes expire and can only be used once.</Text>
            ) : (
              <Text style={styles.body}>The backend administrator must configure SMTP_HOST, SMTP_PORT, SMTP_FROM_EMAIL, and SMTP credentials if required.</Text>
            )}
          </>
        ) : null}
        <Pressable accessibilityRole="button" disabled={busy} onPress={submit} style={[styles.button, busy && styles.buttonDisabled]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Request reset code</Text>}
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => navigation.navigate("ResetPassword")} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>I have a reset code</Text>
        </Pressable>
      </View>
    </ModuleLayout>
  );
}
