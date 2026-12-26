import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useAuth } from "../context/AuthContext";
import PasswordInput from "../components/PasswordInput";
import {
  getPasswordValidationMessage,
  isValidEmail,
  isValidIndianMobile,
  normalizeIndianMobile,
} from "../services/validation";

const palette = {
  background: "#F8F6FF",
  surface: "#FFFFFF",
  text: "#101B3A",
  muted: "#687386",
  accent: "#EC167B",
  accentDark: "#7417C9",
  pink: "#EC167B",
  border: "#E8D5F8",
  error: "#B4233A",
  errorSoft: "#FFF0F2",
};

function validate(details) {
  const errors = {};
  if (!details.name.trim()) {
    errors.name = "Enter your name.";
  }
  if (details.email.trim() && !isValidEmail(details.email)) {
    errors.email = "Please enter a valid email address.";
  }
  if (details.phone.trim()) {
    if (!isValidIndianMobile(details.phone)) {
      errors.phone = "Enter a valid 10-digit Indian mobile number.";
    }
  } else if (!details.email.trim()) {
    errors.phone = "Enter an email address or phone number.";
  }
  const passwordError = getPasswordValidationMessage(details.password);
  if (passwordError) {
    errors.password = passwordError;
  }
  if (details.password !== details.confirmPassword) {
    errors.confirmPassword = "Passwords do not match.";
  }
  return errors;
}

export default function RegisterScreen({ navigation }) {
  const { register } = useAuth();
  const [details, setDetails] = useState({
    name: "",
    email: "",
    phone: "",
    password: "",
    confirmPassword: "",
  });
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const update = (field, value) => {
    setDetails((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setAuthError("");
  };

  const handleRegister = async () => {
    if (isLoading) {
      return;
    }
    setAuthError("");
    let stage = "validating the form";

    try {
      const validationErrors = validate(details);
      setErrors(validationErrors);
      if (Object.keys(validationErrors).length) {
        return;
      }

      setIsLoading(true);
      stage = "sending the registration request";
      await register({
        name: details.name.trim(),
        email: details.email.trim().toLowerCase() || null,
        phone: details.phone.trim()
          ? normalizeIndianMobile(details.phone)
          : null,
        password: details.password,
      });
    } catch (error) {
      if (__DEV__) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        console.error(
          `Account registration failed while ${stage}: ${errorMessage}`,
          error?.stack || "No JavaScript stack was provided."
        );
      }
      setAuthError(
        error instanceof Error
          ? error.message
          : "Unable to create your account. Please try again."
      );
    } finally {
      setIsLoading(false);
    }
  };

  const renderField = (field, label, options = {}) => (
    <View style={styles.fieldGroup} key={field}>
      <Text style={styles.label}>{label}</Text>
      {options.toggleVisibility ? (
        <PasswordInput
            accessibilityLabel={label}
            label={label}
            autoCapitalize={options.autoCapitalize || "none"}
            autoComplete={options.autoComplete}
            autoCorrect={false}
            keyboardType={options.keyboardType || "default"}
            onChangeText={(value) => update(field, value)}
            onSubmitEditing={options.onSubmitEditing}
            returnKeyType={options.returnKeyType || "next"}
            visible={options.isVisible}
            onToggleVisibility={options.onToggleVisibility}
            containerStyle={[
              styles.passwordInputWrap,
              errors[field] && styles.inputError,
            ]}
            inputStyle={styles.passwordInput}
            value={details[field]}
            placeholder={options.placeholder}
            placeholderTextColor="#9299A9"
            textContentType={options.textContentType}
          />
      ) : (
        <TextInput
          accessibilityLabel={label}
          autoCapitalize={options.autoCapitalize || "none"}
          autoComplete={options.autoComplete}
          autoCorrect={false}
          keyboardType={options.keyboardType || "default"}
          onChangeText={(value) => update(field, value)}
          onSubmitEditing={options.onSubmitEditing}
          returnKeyType={options.returnKeyType || "next"}
          secureTextEntry={options.secureTextEntry}
          style={[styles.input, errors[field] && styles.inputError]}
          value={details[field]}
          placeholder={options.placeholder}
          placeholderTextColor="#9299A9"
          textContentType={options.textContentType}
        />
      )}
      {errors[field] ? (
        <Text style={styles.fieldError} accessibilityRole="alert">
          {errors[field]}
        </Text>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.keyboardArea}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            <View style={styles.brand}>
              <Text style={styles.brandName}>SafeSteps</Text>
              <Text style={styles.brandCaption}>CREATE YOUR ACCOUNT</Text>
            </View>
            <View style={styles.card}>
              <Text style={styles.title}>Join SafeSteps</Text>
              <Text style={styles.subtitle}>
                Create an account to continue to your safety companion.
              </Text>
              <View style={styles.form}>
                {renderField("name", "Full name", {
                  autoCapitalize: "words",
                  autoComplete: "name",
                  textContentType: "name",
                  placeholder: "Enter your full name",
                })}
                {renderField("email", "Email address (optional)", {
                  autoComplete: "email",
                  keyboardType: "email-address",
                  textContentType: "emailAddress",
                  placeholder: "Enter your email address",
                })}
                {renderField("phone", "Indian mobile number (optional)", {
                  autoComplete: "tel",
                  keyboardType: "phone-pad",
                  textContentType: "telephoneNumber",
                  placeholder: "Enter mobile number",
                })}
                {renderField("password", "Password", {
                  autoComplete: "new-password",
                  toggleVisibility: true,
                  isVisible: showPassword,
                  onToggleVisibility: () => setShowPassword((visible) => !visible),
                  textContentType: "newPassword",
                  placeholder: "Enter your password",
                })}
                {renderField("confirmPassword", "Confirm password", {
                  autoComplete: "new-password",
                  returnKeyType: "done",
                  toggleVisibility: true,
                  isVisible: showConfirmPassword,
                  onToggleVisibility: () =>
                    setShowConfirmPassword((visible) => !visible),
                  textContentType: "newPassword",
                  placeholder: "Confirm your password",
                  onSubmitEditing: handleRegister,
                })}
              </View>
              <Text style={styles.contactHint}>
                Provide at least one contact method: email or phone.
              </Text>
              {authError ? (
                <View
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  style={styles.authError}
                >
                  <Text style={styles.authErrorText}>{authError}</Text>
                </View>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: isLoading, busy: isLoading }}
                disabled={isLoading}
                onPress={handleRegister}
                style={({ pressed }) => [
                  styles.submitButton,
                  pressed && !isLoading && styles.submitPressed,
                  isLoading && styles.submitDisabled,
                ]}
              >
                {isLoading ? (
                  <ActivityIndicator color={palette.surface} />
                ) : (
                  <Text style={styles.submitText}>Create account</Text>
                )}
              </Pressable>
              <View style={styles.loginRow}>
                <Text style={styles.loginText}>Already have an account?</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => navigation.navigate("Login")}
                  hitSlop={6}
                >
                  <Text style={styles.loginLink}>Log in</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: palette.background, flex: 1 },
  keyboardArea: { flex: 1 },
  scrollContent: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 22,
    paddingVertical: 24,
  },
  content: { alignSelf: "center", maxWidth: 460, width: "100%" },
  brand: { alignItems: "center", marginBottom: 20 },
  brandName: {
    color: palette.text,
    fontSize: 25,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  brandCaption: {
    color: palette.accentDark,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.5,
    marginTop: 4,
  },
  card: {
    backgroundColor: palette.surface,
    borderRadius: 24,
    padding: 24,
    shadowColor: "#0B1226",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 22,
    elevation: 7,
  },
  title: { color: palette.text, fontSize: 26, fontWeight: "800" },
  subtitle: { color: palette.muted, fontSize: 14, lineHeight: 21, marginTop: 7 },
  form: { gap: 14, marginTop: 22 },
  fieldGroup: { gap: 7 },
  label: { color: palette.text, fontSize: 13, fontWeight: "700" },
  input: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    color: palette.text,
    fontSize: 15,
    minHeight: 50,
    paddingHorizontal: 15,
  },
  passwordInputWrap: {
    alignItems: "center",
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    minHeight: 50,
    paddingLeft: 15,
  },
  passwordInput: {
    color: palette.text,
    flex: 1,
    fontSize: 15,
    minHeight: 48,
    paddingVertical: 10,
  },
  inputError: { borderColor: palette.error },
  fieldError: { color: palette.error, fontSize: 12, lineHeight: 17 },
  contactHint: { color: palette.muted, fontSize: 12, marginTop: 10 },
  authError: {
    backgroundColor: palette.errorSoft,
    borderRadius: 10,
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  authErrorText: { color: palette.error, fontSize: 13, lineHeight: 19 },
  submitButton: {
    alignItems: "center",
    backgroundColor: palette.accent,
    borderRadius: 13,
    justifyContent: "center",
    marginTop: 20,
    minHeight: 54,
  },
  submitPressed: { backgroundColor: palette.accentDark },
  submitDisabled: { opacity: 0.75 },
  submitText: { color: palette.surface, fontSize: 16, fontWeight: "800" },
  loginRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    justifyContent: "center",
    marginTop: 20,
  },
  loginText: { color: palette.muted, fontSize: 13 },
  loginLink: { color: palette.accentDark, fontSize: 13, fontWeight: "800" },
});
