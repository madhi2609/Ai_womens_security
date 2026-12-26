import { useRef, useState } from "react";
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
import { LinearGradient } from "expo-linear-gradient";

import { useAuth } from "../context/AuthContext";
import WomensSecurityLogo from "../components/WomensSecurityLogo";
import PasswordInput from "../components/PasswordInput";
import {
  isValidEmail,
  isValidIndianMobile,
  normalizeIndianMobile,
} from "../services/validation";

const palette = {
  background: "#F8F6FF",
  backgroundDeep: "#101B3A",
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

function validateCredentials(identifier, password) {
  const errors = {};
  const value = identifier.trim();

  if (!value) {
    errors.identifier = "Enter your email address or phone number.";
  } else if (value.includes("@") || /[a-z]/i.test(value)) {
    if (!isValidEmail(value)) {
      errors.identifier = "Please enter a valid email address.";
    }
  } else {
    if (!isValidIndianMobile(value)) {
      errors.identifier = "Enter a valid 10-digit Indian mobile number.";
    }
  }

  if (!password) {
    errors.password = "Enter your password.";
  }

  return errors;
}

function getLoginErrorMessage(error) {
  const message = error instanceof Error ? error.message : "";
  if (/^HTTP 401\b/.test(message)) {
    return "The email address or phone number and password do not match.";
  }
  return message || "Unable to sign in. Please try again.";
}

export default function LoginScreen({ navigation }) {
  const {
    isLoading: isSessionLoading,
    clearSessionError,
    retrySessionRestore,
    signIn,
    sessionError,
  } = useAuth();
  const passwordInput = useRef(null);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const [authError, setAuthError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleLogin = async () => {
    if (isLoading || isSessionLoading) {
      return;
    }
    const validationErrors = validateCredentials(identifier, password);
    setErrors(validationErrors);
    setAuthError("");
    clearSessionError();

    if (Object.keys(validationErrors).length > 0) {
      if (validationErrors.identifier) {
        return;
      }
      passwordInput.current?.focus();
      return;
    }

    setIsLoading(true);
    try {
      await signIn({
        identifier: identifier.includes("@")
          ? identifier.trim().toLowerCase()
          : normalizeIndianMobile(identifier),
        password,
      });
    } catch (error) {
      if (__DEV__) {
        console.error("Sign-in failed.", error);
      }
      setAuthError(getLoginErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateAccount = () => {
    navigation.navigate("Register");
  };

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
              <WomensSecurityLogo style={styles.logoImage} />
            </View>

            <View style={styles.card}>
              <Text style={styles.title}>Login</Text>
              <Text style={styles.subtitle}>
                Sign in to continue to your account
              </Text>

              <View style={styles.form}>
                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>
                    Email address or mobile number
                  </Text>
                  <TextInput
                    accessibilityLabel="Email address or phone number"
                    accessibilityHint="Enter a valid email address or a 10-digit Indian mobile number."
                    autoCapitalize="none"
                    autoComplete="email"
                    autoCorrect={false}
                    keyboardType="email-address"
                    onChangeText={(value) => {
                      setIdentifier(value);
                      if (errors.identifier) {
                        setErrors((current) => ({
                          ...current,
                          identifier: undefined,
                        }));
                      }
                      setAuthError("");
                      clearSessionError();
                    }}
                    onSubmitEditing={() => passwordInput.current?.focus()}
                    returnKeyType="next"
                    style={[
                      styles.input,
                      errors.identifier && styles.inputError,
                    ]}
                    value={identifier}
                    placeholder="you@example.com or 9876543210"
                    placeholderTextColor="#9299A9"
                    textContentType="emailAddress"
                  />
                  {errors.identifier ? (
                    <Text style={styles.fieldError} accessibilityRole="alert">
                      {errors.identifier}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.label}>Password</Text>
                  <PasswordInput
                      ref={passwordInput}
                      accessibilityLabel="Password"
                      autoCapitalize="none"
                      autoComplete="password"
                      onChangeText={(value) => {
                        setPassword(value);
                        if (errors.password) {
                          setErrors((current) => ({
                            ...current,
                            password: undefined,
                          }));
                        }
                        setAuthError("");
                        clearSessionError();
                      }}
                      onSubmitEditing={handleLogin}
                      returnKeyType="done"
                      visible={showPassword}
                      onToggleVisibility={() => setShowPassword((visible) => !visible)}
                      containerStyle={[
                        styles.passwordInputWrap,
                        errors.password && styles.inputError,
                      ]}
                      inputStyle={styles.passwordInput}
                      value={password}
                      placeholder="Enter your password"
                      placeholderTextColor="#9299A9"
                      textContentType="password"
                    />
                  {errors.password ? (
                    <Text style={styles.fieldError} accessibilityRole="alert">
                      {errors.password}
                    </Text>
                  ) : null}
                </View>
              </View>

              {authError || sessionError ? (
                <View
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  style={styles.authError}
                >
                  <Text style={styles.authErrorText}>
                    {authError || sessionError}
                  </Text>
                </View>
              ) : null}
              {sessionError ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: isLoading || isSessionLoading,
                    busy: isLoading || isSessionLoading,
                  }}
                  disabled={isLoading || isSessionLoading}
                  onPress={retrySessionRestore}
                >
                  <Text style={styles.link}>Retry session check</Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  disabled: isLoading || isSessionLoading,
                  busy: isLoading || isSessionLoading,
                }}
                disabled={isLoading || isSessionLoading}
                onPress={handleLogin}
                style={({ pressed }) => [
                  styles.loginButton,
                  pressed && !isLoading && !isSessionLoading && styles.loginButtonPressed,
                  (isLoading || isSessionLoading) && styles.loginButtonDisabled,
                ]}
              >
                <LinearGradient
                  colors={["#EC167B", "#7417C9"]}
                  end={{ x: 1, y: 0.5 }}
                  start={{ x: 0, y: 0.5 }}
                  style={StyleSheet.absoluteFill}
                />
                {isLoading ? (
                  <ActivityIndicator color={palette.surface} />
                ) : (
                  <Text style={styles.loginButtonText}>Login →</Text>
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                disabled={isSessionLoading || isLoading}
                onPress={() => navigation.navigate("ForgotPassword")}
                style={styles.welcomeLinkButton}
              >
                <Text style={styles.createAccountLink}>Forgot password?</Text>
              </Pressable>

              <View style={styles.createAccountRow}>
                <Text style={styles.createAccountText}>
                  Don&apos;t have an account?
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={isSessionLoading}
                  onPress={handleCreateAccount}
                  hitSlop={6}
                >
                  <Text style={styles.createAccountLink}>Register</Text>
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={isSessionLoading}
                onPress={() => navigation.navigate("Welcome")}
                style={styles.welcomeLinkButton}
              >
                <Text style={styles.createAccountLink}>Back to Welcome</Text>
              </Pressable>
            </View>

            <View style={styles.footer}>
              <Text style={styles.footerMark}>✓</Text>
              <Text style={styles.footerText}>
                Your safety and privacy matter.
              </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: palette.background,
    flex: 1,
  },
  keyboardArea: {
    flex: 1,
  },
  scrollContent: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 22,
    paddingVertical: 28,
  },
  content: {
    alignSelf: "center",
    maxWidth: 460,
    width: "100%",
  },
  brand: {
    alignItems: "center",
    marginBottom: 25,
  },
  logoImage: {
    height: 205,
    width: 190,
  },
  card: {
    backgroundColor: palette.surface,
    borderRadius: 24,
    padding: 24,
    shadowColor: palette.backgroundDeep,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.2,
    shadowRadius: 22,
    elevation: 7,
  },
  title: {
    color: palette.text,
    fontSize: 26,
    fontWeight: "800",
  },
  subtitle: {
    color: palette.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 7,
  },
  form: {
    gap: 18,
    marginTop: 25,
  },
  fieldGroup: {
    gap: 8,
  },
  label: {
    color: palette.text,
    fontSize: 13,
    fontWeight: "700",
  },
  input: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    color: palette.text,
    fontSize: 15,
    minHeight: 52,
    paddingHorizontal: 15,
  },
  inputError: {
    borderColor: palette.error,
  },
  passwordInputWrap: {
    alignItems: "center",
    borderColor: palette.border,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    minHeight: 52,
    paddingLeft: 15,
  },
  passwordInput: {
    color: palette.text,
    flex: 1,
    fontSize: 15,
    minHeight: 50,
    paddingVertical: 10,
  },
  fieldError: {
    color: palette.error,
    fontSize: 12,
    lineHeight: 17,
  },
  link: {
    color: palette.accentDark,
    fontSize: 13,
    fontWeight: "700",
  },
  authError: {
    backgroundColor: palette.errorSoft,
    borderRadius: 10,
    marginTop: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  authErrorText: {
    color: palette.error,
    fontSize: 13,
    lineHeight: 19,
  },
  loginButton: {
    alignItems: "center",
    borderRadius: 13,
    justifyContent: "center",
    marginTop: 23,
    minHeight: 54,
    overflow: "hidden",
  },
  loginButtonPressed: {
    opacity: 0.88,
  },
  loginButtonDisabled: {
    opacity: 0.75,
  },
  loginButtonText: {
    color: palette.surface,
    fontSize: 16,
    fontWeight: "800",
  },
  createAccountRow: {
    alignItems: "center",
    flexWrap: "wrap",
    flexDirection: "row",
    gap: 5,
    justifyContent: "center",
    marginTop: 22,
  },
  createAccountText: {
    color: palette.muted,
    fontSize: 13,
  },
  createAccountLink: {
    color: palette.accentDark,
    fontSize: 13,
    fontWeight: "800",
  },
  welcomeLinkButton: {
    alignSelf: "center",
    marginTop: 14,
    padding: 6,
  },
  footer: {
    alignItems: "center",
    flexDirection: "row",
    gap: 7,
    justifyContent: "center",
    marginTop: 22,
  },
  footerMark: {
    color: palette.pink,
    fontSize: 14,
    fontWeight: "800",
  },
  footerText: {
    color: palette.muted,
    fontSize: 12,
  },
});
